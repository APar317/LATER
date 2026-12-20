import json
import os
import re
import secrets
import uuid
from datetime import datetime, timezone
from functools import wraps
from urllib.parse import urlparse

from flask import (
    Flask,
    jsonify,
    render_template,
    request,
    send_from_directory,
    session,
)
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from auth_helpers import (
    error_response,
    get_current_user,
    is_valid_url,
    require_auth,
    utc_now_iso,
)
from mailer import (
    create_notification,
    get_app_base_url,
    notifications_bp,
    send_html_email,
)
from db import (
    AVATAR_COLORS,
    BASE_DIR,
    DATA_DIR,
    DEFAULT_CATEGORIES,
    IS_VERCEL,
    db_session,
    generate_invite_code,
    init_db,
)

UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)
SECRET_FILE = os.path.join(DATA_DIR, ".secret_key")

ALLOWED_IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "gif"}
VALID_CURRENCIES = {"INR", "USD", "EUR", "GBP", "JPY", "AED"}
VALID_THEMES = {"obsidian", "graphite", "pure"}
VALID_PRIORITIES = {"Must Have", "Important", "Someday"}
VALID_STATUSES = {"Want to Buy", "Saving", "Purchased"}


def _get_or_create_secret() -> str:
    env_key = os.environ.get("LATER_SECRET_KEY")
    if env_key:
        return env_key
    if os.path.exists(SECRET_FILE):
        try:
            with open(SECRET_FILE, "r", encoding="utf-8") as f:
                val = f.read().strip()
                if val:
                    return val
        except OSError:
            pass
    if IS_VERCEL:
        import hashlib
        seed = os.environ.get("VERCEL_PROJECT_PRODUCTION_URL") or os.environ.get("VERCEL_URL") or "later-vercel-session"
        return hashlib.sha256(seed.encode("utf-8")).hexdigest()
    val = secrets.token_hex(32)
    try:
        with open(SECRET_FILE, "w", encoding="utf-8") as f:
            f.write(val)
    except OSError:
        pass
    return val


app = Flask(
    __name__,
    template_folder=os.path.join(BASE_DIR, "templates"),
    static_folder=os.path.join(BASE_DIR, "static"),
)
app.secret_key = _get_or_create_secret()
app.config["MAX_CONTENT_LENGTH"] = 6 * 1024 * 1024  # 6 MB max upload
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

init_db()


def extract_invite_code(raw: str) -> str:
    if not raw:
        return ""
    cleaned = raw.strip()
    if "/join/" in cleaned:
        cleaned = cleaned.split("/join/")[-1].split("?")[0].split("#")[0]
    return cleaned.strip().upper()


def log_activity(
    conn,
    wishlist_id: str,
    user_id: str,
    action_type: str,
    target_type: str,
    target_id: str | None,
    description: str,
    metadata: dict | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO activity_logs (id, wishlist_id, user_id, action_type, target_type, target_id, description, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            str(uuid.uuid4()),
            wishlist_id,
            user_id,
            action_type,
            target_type,
            target_id,
            description,
            json.dumps(metadata or {}),
            utc_now_iso(),
        ),
    )


def serialize_wishlist(conn, wishlist_row, current_user_id: str) -> dict:
    wid = wishlist_row["id"]
    members_rows = conn.execute(
        """
        SELECT wm.user_id, wm.role, wm.joined_at, u.display_name, u.email, u.avatar_url, u.avatar_color
        FROM wishlist_members wm
        JOIN users u ON u.id = wm.user_id
        WHERE wm.wishlist_id = ?
        ORDER BY CASE WHEN wm.role = 'owner' THEN 0 ELSE 1 END, wm.joined_at ASC
        """,
        (wid,),
    ).fetchall()
    members = []
    my_role = "member"
    for m in members_rows:
        md = dict(m)
        md["is_me"] = md["user_id"] == current_user_id
        if md["is_me"]:
            my_role = md["role"]
        members.append(md)

    custom_cats = []
    try:
        custom_cats = json.loads(wishlist_row["custom_categories_json"] or "[]")
    except Exception:
        custom_cats = []

    return {
        "id": wid,
        "name": wishlist_row["name"],
        "invite_code": wishlist_row["invite_code"],
        "created_by": wishlist_row["created_by"],
        "created_at": wishlist_row["created_at"],
        "my_role": my_role,
        "members": members,
        "custom_categories": custom_cats,
        "categories": DEFAULT_CATEGORIES + [c for c in custom_cats if c not in DEFAULT_CATEGORIES],
    }


def get_user_wishlists(conn, user_id: str) -> list[dict]:
    rows = conn.execute(
        """
        SELECT sw.*
        FROM shared_wishlists sw
        JOIN wishlist_members wm ON wm.wishlist_id = sw.id
        WHERE wm.user_id = ?
        ORDER BY wm.joined_at ASC
        """,
        (user_id,),
    ).fetchall()
    return [serialize_wishlist(conn, r, user_id) for r in rows]


def is_member(conn, wishlist_id: str, user_id: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM wishlist_members WHERE wishlist_id = ? AND user_id = ?",
        (wishlist_id, user_id),
    ).fetchone()
    return row is not None


def notify_wishlist_co_members(conn, wid: str, actor_user_id: str, ntype: str, title: str, message: str, link_route: str = "/shared") -> None:
    rows = conn.execute(
        "SELECT user_id FROM wishlist_members WHERE wishlist_id = ? AND user_id != ?",
        (wid, actor_user_id),
    ).fetchall()
    for r in rows:
        create_notification(conn, r["user_id"], ntype, title, message, link_route)


def enrich_product(row, current_user_id: str) -> dict:
    d = dict(row)
    expected = float(d["expected_price"] or 0)
    qty = int(d["quantity"] or 1)
    total_expected = expected * qty
    saved = float(d.get("amount_saved") or 0)
    remaining = max(0.0, total_expected - saved)
    progress = min(100.0, round((saved / total_expected) * 100, 1)) if total_expected > 0 else 0.0
    actual_price = d.get("actual_price")
    price_diff = (float(actual_price) - total_expected) if actual_price is not None else None
    return {
        "id": d["id"],
        "wishlist_id": d["wishlist_id"],
        "owner_id": d["owner_id"],
        "owner_name": d["owner_name"],
        "owner_avatar_url": d["owner_avatar_url"],
        "owner_avatar_color": d["owner_avatar_color"],
        "is_mine": d["owner_id"] == current_user_id,
        "name": d["name"],
        "brand": d["brand"],
        "expected_price": expected,
        "total_expected_price": total_expected,
        "category": d["category"],
        "image_url": d["image_url"] or "",
        "purchase_url": d["purchase_url"] or "",
        "priority": d["priority"],
        "target_date": d["target_date"] or "",
        "notes": d["notes"] or "",
        "quantity": qty,
        "store_name": d["store_name"] or "",
        "status": d["status"],
        "created_at": d["created_at"],
        "updated_at": d["updated_at"],
        "amount_saved": saved,
        "remaining_amount": remaining,
        "progress_percent": progress,
        "savings_note": d.get("savings_note") or "",
        "savings_updated_at": d.get("savings_updated_at") or "",
        "purchase_record_id": d.get("purchase_record_id"),
        "actual_price": float(actual_price) if actual_price is not None else None,
        "purchase_date": d.get("purchase_date"),
        "purchased_by": d.get("purchased_by"),
        "purchased_by_name": d.get("purchased_by_name"),
        "purchased_by_avatar_color": d.get("purchased_by_avatar_color"),
        "price_difference": price_diff,
        "comment_count": int(d.get("comment_count") or 0),
    }


def fetch_products_for_wishlist(conn, wishlist_id: str, current_user_id: str) -> list[dict]:
    rows = conn.execute(
        """
        SELECT
            p.*,
            u.display_name AS owner_name,
            u.avatar_url AS owner_avatar_url,
            u.avatar_color AS owner_avatar_color,
            sr.amount_saved AS amount_saved,
            sr.note AS savings_note,
            sr.updated_at AS savings_updated_at,
            pr.id AS purchase_record_id,
            pr.actual_price AS actual_price,
            pr.purchase_date AS purchase_date,
            pr.purchased_by AS purchased_by,
            pu.display_name AS purchased_by_name,
            pu.avatar_color AS purchased_by_avatar_color,
            (SELECT COUNT(*) FROM comments c WHERE c.product_id = p.id) AS comment_count
        FROM products p
        JOIN users u ON u.id = p.owner_id
        LEFT JOIN savings_records sr ON sr.product_id = p.id
        LEFT JOIN purchase_records pr ON pr.product_id = p.id
        LEFT JOIN users pu ON pu.id = pr.purchased_by
        WHERE p.wishlist_id = ?
        ORDER BY p.created_at DESC
        """,
        (wishlist_id,),
    ).fetchall()
    return [enrich_product(r, current_user_id) for r in rows]


# ---------- FRONTEND ROUTES ----------

@app.route("/uploads/<path:filename>")
def serve_upload(filename):
    return send_from_directory(UPLOAD_DIR, filename)


@app.route("/")
@app.route("/join/<invite_code>")
@app.route("/trip-join/<trip_code>")
@app.route("/dashboard")
@app.route("/my-wishlist")
@app.route("/shared")
@app.route("/purchased")
@app.route("/analytics")
@app.route("/trips")
@app.route("/trips/<trip_id>")
@app.route("/expenses")
@app.route("/budget-planner")
@app.route("/settings")
def index(invite_code=None, trip_code=None, trip_id=None):
    return render_template("index.html")


# ---------- FILE UPLOAD ----------

@app.route("/api/upload", methods=["POST"])
@require_auth
def upload_image(conn, user):
    if "file" not in request.files:
        return error_response("No image file provided.")
    file = request.files["file"]
    if not file or not file.filename:
        return error_response("No selected file.")
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return error_response("Unsupported image format. Use PNG, JPG, WEBP, or GIF.")
    safe_name = f"{uuid.uuid4().hex}.{ext}"
    target_path = os.path.join(UPLOAD_DIR, secure_filename(safe_name))
    file.save(target_path)
    return jsonify({"url": f"/uploads/{safe_name}"}), 201


# ---------- AUTH ENDPOINTS ----------

@app.route("/api/auth/me", methods=["GET"])
def auth_me():
    with db_session() as conn:
        user = get_current_user(conn)
        if not user:
            return jsonify({"authenticated": False, "user": None, "wishlists": []})
        wishlists = get_user_wishlists(conn, user["id"])
        return jsonify({
            "authenticated": True,
            "user": user,
            "wishlists": wishlists,
        })


@app.route("/api/auth/register", methods=["POST"])
def auth_register():
    data = request.get_json(silent=True) or {}
    display_name = (data.get("display_name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    wishlist_name = (data.get("wishlist_name") or "").strip()
    invite_code = extract_invite_code(data.get("invite_code") or "")
    trip_invite_code = (data.get("trip_invite_code") or "").strip().upper()
    if "/trip-join/" in trip_invite_code.lower():
        trip_invite_code = trip_invite_code.split("/TRIP-JOIN/")[-1].split("?")[0].strip()

    if not display_name or len(display_name) < 2:
        return error_response("Please enter your name (at least 2 characters).")
    if not email or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        return error_response("Please enter a valid email address.")
    if len(password) < 6:
        return error_response("Password must be at least 6 characters.")

    with db_session() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            return error_response("An account with this email already exists. Please sign in instead.", 409)

        target_wishlist = None
        if invite_code:
            target_wishlist = conn.execute(
                "SELECT * FROM shared_wishlists WHERE UPPER(invite_code) = ?",
                (invite_code,),
            ).fetchone()
            if not target_wishlist:
                return error_response("Invalid invitation code. Please double-check with your friend.", 404)

        user_id = str(uuid.uuid4())
        # Assign distinct accent colors: Friend 2 gets soft blue when joining!
        avatar_color = "#60A5FA" if target_wishlist else "#8B5CF6"
        conn.execute(
            """
            INSERT INTO users (id, email, password_hash, display_name, avatar_color, currency, theme, created_at)
            VALUES (?, ?, ?, ?, ?, 'INR', 'obsidian', ?)
            """,
            (
                user_id,
                email,
                generate_password_hash(password),
                display_name,
                avatar_color,
                utc_now_iso(),
            ),
        )

        if target_wishlist:
            wid = target_wishlist["id"]
            conn.execute(
                """
                INSERT INTO wishlist_members (id, wishlist_id, user_id, role, joined_at)
                VALUES (?, ?, ?, 'member', ?)
                """,
                (str(uuid.uuid4()), wid, user_id, utc_now_iso()),
            )
            log_activity(
                conn,
                wid,
                user_id,
                "member_joined",
                "wishlist",
                wid,
                f"{display_name} joined the shared wishlist",
            )
        else:
            wid = str(uuid.uuid4())
            code = generate_invite_code()
            while conn.execute("SELECT 1 FROM shared_wishlists WHERE invite_code = ?", (code,)).fetchone():
                code = generate_invite_code()
            final_name = wishlist_name or f"{display_name}'s Shared Wishlist"
            conn.execute(
                """
                INSERT INTO shared_wishlists (id, name, invite_code, custom_categories_json, created_by, created_at)
                VALUES (?, ?, ?, '[]', ?, ?)
                """,
                (wid, final_name, code, user_id, utc_now_iso()),
            )
            conn.execute(
                """
                INSERT INTO wishlist_members (id, wishlist_id, user_id, role, joined_at)
                VALUES (?, ?, ?, 'owner', ?)
                """,
                (str(uuid.uuid4()), wid, user_id, utc_now_iso()),
            )
            log_activity(
                conn,
                wid,
                user_id,
                "wishlist_created",
                "wishlist",
                wid,
                f"{display_name} created '{final_name}'",
            )

        session["user_id"] = user_id
        session.permanent = True

        joined_trip_id = None
        if trip_invite_code:
            trip_row = conn.execute("SELECT * FROM trips WHERE UPPER(invite_code) = ?", (trip_invite_code,)).fetchone()
            if trip_row:
                joined_trip_id = trip_row["id"]
                unlinked = conn.execute(
                    "SELECT id FROM trip_members WHERE trip_id = ? AND user_id IS NULL AND LOWER(email) = ?",
                    (joined_trip_id, email),
                ).fetchone()
                if unlinked:
                    conn.execute(
                        "UPDATE trip_members SET user_id = ?, display_name = ?, avatar_color = ? WHERE id = ?",
                        (user_id, display_name, avatar_color, unlinked["id"]),
                    )
                else:
                    conn.execute(
                        "INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_color, role, joined_at) VALUES (?, ?, ?, ?, ?, ?, 'member', ?)",
                        (str(uuid.uuid4()), joined_trip_id, user_id, display_name, email, avatar_color, utc_now_iso()),
                    )

        user = get_current_user(conn)
        wishlists = get_user_wishlists(conn, user_id)
        return jsonify({"user": user, "wishlists": wishlists, "active_wishlist_id": wid, "joined_trip_id": joined_trip_id}), 201


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    invite_code = extract_invite_code(data.get("invite_code") or "")

    if not email or not password:
        return error_response("Email and password are required.")

    with db_session() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if not row or not check_password_hash(row["password_hash"], password):
            return error_response("Invalid email or password.", 401)

        user_id = row["id"]
        joined_wid = None
        if invite_code:
            wl = conn.execute(
                "SELECT * FROM shared_wishlists WHERE UPPER(invite_code) = ?",
                (invite_code,),
            ).fetchone()
            if not wl:
                return error_response("Invalid invitation code.", 404)
            joined_wid = wl["id"]
            if not is_member(conn, joined_wid, user_id):
                conn.execute(
                    """
                    INSERT INTO wishlist_members (id, wishlist_id, user_id, role, joined_at)
                    VALUES (?, ?, ?, 'member', ?)
                    """,
                    (str(uuid.uuid4()), joined_wid, user_id, utc_now_iso()),
                )
                log_activity(
                    conn,
                    joined_wid,
                    user_id,
                    "member_joined",
                    "wishlist",
                    joined_wid,
                    f"{row['display_name']} joined the shared wishlist",
                )

        session["user_id"] = user_id
        session.permanent = True

        trip_invite_code = (data.get("trip_invite_code") or "").strip().upper()
        joined_trip_id = None
        if trip_invite_code:
            trip_row = conn.execute("SELECT * FROM trips WHERE UPPER(invite_code) = ?", (trip_invite_code,)).fetchone()
            if trip_row:
                joined_trip_id = trip_row["id"]
                existing_tm = conn.execute(
                    "SELECT 1 FROM trip_members WHERE trip_id = ? AND user_id = ?",
                    (joined_trip_id, user_id),
                ).fetchone()
                if not existing_tm:
                    conn.execute(
                        "INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_color, role, joined_at) VALUES (?, ?, ?, ?, ?, ?, 'member', ?)",
                        (str(uuid.uuid4()), joined_trip_id, user_id, row["display_name"], row["email"], row["avatar_color"], utc_now_iso()),
                    )

        user = get_current_user(conn)
        wishlists = get_user_wishlists(conn, user_id)
        return jsonify({
            "user": user,
            "wishlists": wishlists,
            "active_wishlist_id": joined_wid or (wishlists[0]["id"] if wishlists else None),
            "joined_trip_id": joined_trip_id,
        })


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    session.pop("user_id", None)
    return jsonify({"ok": True})


@app.route("/api/auth/profile", methods=["PATCH"])
@require_auth
def update_profile(conn, user):
    data = request.get_json(silent=True) or {}
    display_name = (data.get("display_name") if "display_name" in data else user["display_name"]).strip()
    avatar_url = data.get("avatar_url", user["avatar_url"])
    avatar_color = data.get("avatar_color", user["avatar_color"])
    currency = data.get("currency", user["currency"])
    theme = data.get("theme", user["theme"])

    if not display_name or len(display_name) < 2:
        return error_response("Display name must be at least 2 characters.")
    if avatar_url and not is_valid_url(avatar_url):
        return error_response("Please provide a valid avatar URL.")
    if avatar_color not in AVATAR_COLORS:
        avatar_color = user["avatar_color"]
    if currency not in VALID_CURRENCIES:
        return error_response("Unsupported currency.")
    if theme not in VALID_THEMES:
        return error_response("Unsupported theme.")

    new_password = data.get("new_password")
    current_password = data.get("current_password")
    if new_password:
        if len(new_password) < 6:
            return error_response("New password must be at least 6 characters.")
        row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not current_password or not check_password_hash(row["password_hash"], current_password):
            return error_response("Current password is incorrect.", 403)
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (generate_password_hash(new_password), user["id"]),
        )

    conn.execute(
        """
        UPDATE users
        SET display_name = ?, avatar_url = ?, avatar_color = ?, currency = ?, theme = ?
        WHERE id = ?
        """,
        (display_name, avatar_url or None, avatar_color, currency, theme, user["id"]),
    )

    updated = get_current_user(conn)
    wishlists = get_user_wishlists(conn, user["id"])
    return jsonify({"user": updated, "wishlists": wishlists})


# ---------- WISHLIST & INVITE ENDPOINTS ----------

@app.route("/api/wishlists/preview/<code>", methods=["GET"])
def preview_wishlist(code):
    cleaned = extract_invite_code(code)
    with db_session() as conn:
        wl = conn.execute(
            """
            SELECT sw.id, sw.name, sw.invite_code, u.display_name AS creator_name,
                   (SELECT COUNT(*) FROM wishlist_members wm WHERE wm.wishlist_id = sw.id) AS member_count
            FROM shared_wishlists sw
            JOIN users u ON u.id = sw.created_by
            WHERE UPPER(sw.invite_code) = ?
            """,
            (cleaned,),
        ).fetchone()
        if not wl:
            return error_response("Invite code not found.", 404)
        return jsonify(dict(wl))


@app.route("/api/wishlists", methods=["POST"])
@require_auth
def create_wishlist(conn, user):
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip() or f"{user['display_name']}'s Shared Wishlist"
    wid = str(uuid.uuid4())
    code = generate_invite_code()
    while conn.execute("SELECT 1 FROM shared_wishlists WHERE invite_code = ?", (code,)).fetchone():
        code = generate_invite_code()

    conn.execute(
        """
        INSERT INTO shared_wishlists (id, name, invite_code, custom_categories_json, created_by, created_at)
        VALUES (?, ?, ?, '[]', ?, ?)
        """,
        (wid, name, code, user["id"], utc_now_iso()),
    )
    conn.execute(
        """
        INSERT INTO wishlist_members (id, wishlist_id, user_id, role, joined_at)
        VALUES (?, ?, ?, 'owner', ?)
        """,
        (str(uuid.uuid4()), wid, user["id"], utc_now_iso()),
    )
    log_activity(
        conn,
        wid,
        user["id"],
        "wishlist_created",
        "wishlist",
        wid,
        f"{user['display_name']} created '{name}'",
    )
    wishlists = get_user_wishlists(conn, user["id"])
    created = next((w for w in wishlists if w["id"] == wid), None)
    return jsonify({"wishlist": created, "wishlists": wishlists}), 201


@app.route("/api/wishlists/join", methods=["POST"])
@require_auth
def join_wishlist(conn, user):
    data = request.get_json(silent=True) or {}
    code = extract_invite_code(data.get("invite_code") or "")
    if not code:
        return error_response("Please enter an invite code or invitation link.")

    wl = conn.execute(
        "SELECT * FROM shared_wishlists WHERE UPPER(invite_code) = ?",
        (code,),
    ).fetchone()
    if not wl:
        return error_response("Invalid invite code or link. Please check with your friend.", 404)

    wid = wl["id"]
    if not is_member(conn, wid, user["id"]):
        conn.execute(
            """
            INSERT INTO wishlist_members (id, wishlist_id, user_id, role, joined_at)
            VALUES (?, ?, ?, 'member', ?)
            """,
            (str(uuid.uuid4()), wid, user["id"], utc_now_iso()),
        )
        log_activity(
            conn,
            wid,
            user["id"],
            "member_joined",
            "wishlist",
            wid,
            f"{user['display_name']} joined '{wl['name']}'",
        )
        notify_wishlist_co_members(
            conn,
            wid,
            user["id"],
            "wishlist_joined",
            "Friend Joined Wishlist",
            f"{user['display_name']} joined '{wl['name']}'",
            "/shared",
        )
    wishlists = get_user_wishlists(conn, user["id"])
    joined = next((w for w in wishlists if w["id"] == wid), None)
    return jsonify({"wishlist": joined, "wishlists": wishlists})


@app.route("/api/wishlists/<wid>/invite-email", methods=["POST"])
@require_auth
def invite_wishlist_by_email(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied to this wishlist.", 403)
    wl = conn.execute("SELECT * FROM shared_wishlists WHERE id = ?", (wid,)).fetchone()
    if not wl:
        return error_response("Wishlist not found.", 404)

    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    if not email or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        return error_response("Please enter a valid email address.")

    base_url = get_app_base_url()
    join_url = f"{base_url}/join/{wl['invite_code']}"
    mail_res = send_html_email(
        conn,
        recipient_email=email,
        subject=f"{user['display_name']} invited you to '{wl['name']}' on LATER.",
        title=f"Join \"{wl['name']}\" on LATER.",
        subtitle=f"Invited by {user['display_name']}",
        body_paragraphs=[
            f"{user['display_name']} wants to share a future purchase wishlist with you on LATER.",
            "Click below to create your account (or sign in) and start saving products, tracking goals, and discussing items together.",
        ],
        cta_label="Join Shared Wishlist",
        cta_url=join_url,
        invite_code=wl["invite_code"],
        created_by=user["id"],
    )

    # Also create an in-app notification if this email already has a LATER. account
    target_user = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
    if target_user and target_user["id"] != user["id"]:
        create_notification(
            conn,
            target_user["id"],
            "wishlist_invite",
            f"Invited to {wl['name']}",
            f"{user['display_name']} invited you to join '{wl['name']}' (Code: {wl['invite_code']})",
            f"/join/{wl['invite_code']}",
        )

    return jsonify({"email_result": mail_res}), 201


@app.route("/api/wishlists/<wid>", methods=["PATCH"])
@require_auth
def update_wishlist(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied to this wishlist.", 403)
    wl = conn.execute("SELECT * FROM shared_wishlists WHERE id = ?", (wid,)).fetchone()
    if not wl:
        return error_response("Wishlist not found.", 404)

    data = request.get_json(silent=True) or {}
    name = wl["name"]
    if "name" in data:
        candidate = (data.get("name") or "").strip()
        if not candidate or len(candidate) < 2:
            return error_response("Wishlist name must be at least 2 characters.")
        name = candidate

    invite_code = wl["invite_code"]
    if data.get("regenerate_invite"):
        invite_code = generate_invite_code()
        while conn.execute("SELECT 1 FROM shared_wishlists WHERE invite_code = ?", (invite_code,)).fetchone():
            invite_code = generate_invite_code()

    custom_cats = json.loads(wl["custom_categories_json"] or "[]")
    if "add_category" in data:
        new_cat = (data.get("add_category") or "").strip()
        if not new_cat or len(new_cat) > 30:
            return error_response("Category name must be 1-30 characters.")
        if new_cat not in DEFAULT_CATEGORIES and new_cat not in custom_cats:
            custom_cats.append(new_cat)
    if "remove_category" in data:
        rem = (data.get("remove_category") or "").strip()
        custom_cats = [c for c in custom_cats if c != rem]

    conn.execute(
        """
        UPDATE shared_wishlists
        SET name = ?, invite_code = ?, custom_categories_json = ?
        WHERE id = ?
        """,
        (name, invite_code, json.dumps(custom_cats), wid),
    )

    if name != wl["name"]:
        log_activity(
            conn,
            wid,
            user["id"],
            "wishlist_renamed",
            "wishlist",
            wid,
            f"{user['display_name']} renamed wishlist to '{name}'",
        )

    wishlists = get_user_wishlists(conn, user["id"])
    updated = next((w for w in wishlists if w["id"] == wid), None)
    return jsonify({"wishlist": updated, "wishlists": wishlists})


@app.route("/api/wishlists/<wid>/members/<target_uid>", methods=["DELETE"])
@require_auth
def remove_wishlist_member(conn, user, wid, target_uid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied.", 403)
    my_row = conn.execute(
        "SELECT role FROM wishlist_members WHERE wishlist_id = ? AND user_id = ?",
        (wid, user["id"]),
    ).fetchone()
    if target_uid != user["id"] and my_row["role"] != "owner":
        return error_response("Only the wishlist owner can remove another member.", 403)

    target_user = conn.execute("SELECT display_name FROM users WHERE id = ?", (target_uid,)).fetchone()
    if not target_user:
        return error_response("Member not found.", 404)

    count = conn.execute(
        "SELECT COUNT(*) AS cnt FROM wishlist_members WHERE wishlist_id = ?",
        (wid,),
    ).fetchone()["cnt"]
    if count <= 1:
        return error_response("Cannot remove the only remaining member of a wishlist.", 400)

    conn.execute(
        "DELETE FROM wishlist_members WHERE wishlist_id = ? AND user_id = ?",
        (wid, target_uid),
    )
    log_activity(
        conn,
        wid,
        user["id"],
        "member_removed",
        "wishlist",
        wid,
        f"{target_user['display_name']} left the wishlist",
    )
    wishlists = get_user_wishlists(conn, user["id"])
    return jsonify({"wishlists": wishlists})


# ---------- PRODUCT ENDPOINTS ----------

@app.route("/api/wishlists/<wid>/products", methods=["GET"])
@require_auth
def list_products(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied to this wishlist.", 403)
    products = fetch_products_for_wishlist(conn, wid, user["id"])
    return jsonify({"products": products})


@app.route("/api/wishlists/<wid>/products/check-duplicate", methods=["GET"])
@require_auth
def check_duplicate_product(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied.", 403)
    name = (request.args.get("name") or "").strip().lower()
    url = (request.args.get("url") or "").strip().lower()
    exclude_id = request.args.get("exclude_id") or ""

    if not name and not url:
        return jsonify({"duplicates": []})

    rows = conn.execute(
        """
        SELECT p.id, p.name, p.brand, p.expected_price, p.purchase_url, p.status, u.display_name AS owner_name
        FROM products p
        JOIN users u ON u.id = p.owner_id
        WHERE p.wishlist_id = ? AND p.id != ?
        """,
        (wid, exclude_id),
    ).fetchall()

    matches = []
    for r in rows:
        r_name = (r["name"] or "").strip().lower()
        r_url = (r["purchase_url"] or "").strip().lower()
        name_hit = bool(name and len(name) >= 3 and (name == r_name or name in r_name or r_name in name))
        url_hit = bool(url and r_url and url == r_url)
        if name_hit or url_hit:
            matches.append(dict(r))

    return jsonify({"duplicates": matches})


@app.route("/api/wishlists/<wid>/products", methods=["POST"])
@require_auth
def create_product(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied to this wishlist.", 403)

    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    brand = (data.get("brand") or "").strip()
    category = (data.get("category") or "").strip()
    image_url = (data.get("image_url") or "").strip()
    purchase_url = (data.get("purchase_url") or "").strip()
    priority = data.get("priority") or "Important"
    target_date = (data.get("target_date") or "").strip() or None
    notes = (data.get("notes") or "").strip()
    store_name = (data.get("store_name") or "").strip()

    try:
        expected_price = float(data.get("expected_price"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid expected price.")
    try:
        quantity = int(data.get("quantity") or 1)
    except (TypeError, ValueError):
        return error_response("Quantity must be a whole number.")

    if not name:
        return error_response("Product name is required.")
    if not brand:
        return error_response("Brand / Company name is required.")
    if expected_price <= 0:
        return error_response("Expected price must be greater than 0.")
    if not category:
        return error_response("Category is required.")
    if quantity < 1 or quantity > 999:
        return error_response("Quantity must be between 1 and 999.")
    if priority not in VALID_PRIORITIES:
        return error_response("Invalid priority value.")
    if image_url and not is_valid_url(image_url):
        return error_response("Please provide a valid image URL starting with http:// or https://.")
    if purchase_url and not is_valid_url(purchase_url):
        return error_response("Please provide a valid product link starting with http:// or https://.")

    # Auto-register custom category if new
    wl = conn.execute("SELECT custom_categories_json FROM shared_wishlists WHERE id = ?", (wid,)).fetchone()
    custom_cats = json.loads(wl["custom_categories_json"] or "[]")
    if category not in DEFAULT_CATEGORIES and category not in custom_cats:
        custom_cats.append(category)
        conn.execute(
            "UPDATE shared_wishlists SET custom_categories_json = ? WHERE id = ?",
            (json.dumps(custom_cats), wid),
        )

    pid = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO products (
            id, wishlist_id, owner_id, name, brand, expected_price, category,
            image_url, purchase_url, priority, target_date, notes, quantity,
            store_name, status, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Want to Buy', ?, ?)
        """,
        (
            pid,
            wid,
            user["id"],
            name,
            brand,
            expected_price,
            category,
            image_url or None,
            purchase_url or None,
            priority,
            target_date,
            notes or None,
            quantity,
            store_name or None,
            now,
            now,
        ),
    )

    log_activity(
        conn,
        wid,
        user["id"],
        "product_added",
        "product",
        pid,
        f"{user['display_name']} added {name}",
        {"brand": brand, "price": expected_price, "priority": priority},
    )
    notify_wishlist_co_members(
        conn,
        wid,
        user["id"],
        "wishlist_product_added",
        "New Wishlist Item",
        f"{user['display_name']} added {name} ({brand})",
        "/shared",
    )

    products = fetch_products_for_wishlist(conn, wid, user["id"])
    created = next((p for p in products if p["id"] == pid), None)
    return jsonify({"product": created, "custom_categories": custom_cats}), 201


@app.route("/api/products/<pid>", methods=["GET"])
@require_auth
def get_product_detail(conn, user, pid):
    row = conn.execute("SELECT wishlist_id FROM products WHERE id = ?", (pid,)).fetchone()
    if not row:
        return error_response("Product not found.", 404)
    if not is_member(conn, row["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)

    products = fetch_products_for_wishlist(conn, row["wishlist_id"], user["id"])
    product = next((p for p in products if p["id"] == pid), None)
    comments = conn.execute(
        """
        SELECT c.*, u.display_name AS user_name, u.avatar_url AS user_avatar_url, u.avatar_color AS user_avatar_color
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.product_id = ?
        ORDER BY c.created_at ASC
        """,
        (pid,),
    ).fetchall()
    comment_list = [
        {**dict(c), "is_mine": c["user_id"] == user["id"]} for c in comments
    ]
    return jsonify({"product": product, "comments": comment_list})


@app.route("/api/products/<pid>", methods=["PATCH"])
@require_auth
def update_product(conn, user, pid):
    existing = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    if not existing:
        return error_response("Product not found.", 404)
    if not is_member(conn, existing["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)
    if existing["owner_id"] != user["id"]:
        return error_response("Only the member who added this item can edit it.", 403)

    data = request.get_json(silent=True) or {}
    name = (data.get("name") if "name" in data else existing["name"]).strip()
    brand = (data.get("brand") if "brand" in data else existing["brand"]).strip()
    category = (data.get("category") if "category" in data else existing["category"]).strip()
    image_url = (data.get("image_url") if "image_url" in data else (existing["image_url"] or "")).strip()
    purchase_url = (data.get("purchase_url") if "purchase_url" in data else (existing["purchase_url"] or "")).strip()
    priority = data.get("priority", existing["priority"])
    target_date = (data.get("target_date") if "target_date" in data else (existing["target_date"] or "")).strip() or None
    notes = (data.get("notes") if "notes" in data else (existing["notes"] or "")).strip()
    store_name = (data.get("store_name") if "store_name" in data else (existing["store_name"] or "")).strip()

    try:
        expected_price = float(data.get("expected_price", existing["expected_price"]))
    except (TypeError, ValueError):
        return error_response("Please enter a valid expected price.")
    try:
        quantity = int(data.get("quantity", existing["quantity"]))
    except (TypeError, ValueError):
        return error_response("Quantity must be a whole number.")

    if not name or not brand or not category:
        return error_response("Product name, brand, and category are required.")
    if expected_price <= 0:
        return error_response("Expected price must be greater than 0.")
    if quantity < 1 or quantity > 999:
        return error_response("Quantity must be between 1 and 999.")
    if priority not in VALID_PRIORITIES:
        return error_response("Invalid priority.")
    if image_url and not is_valid_url(image_url):
        return error_response("Invalid image URL.")
    if purchase_url and not is_valid_url(purchase_url):
        return error_response("Invalid product purchase URL.")

    conn.execute(
        """
        UPDATE products
        SET name = ?, brand = ?, expected_price = ?, category = ?, image_url = ?,
            purchase_url = ?, priority = ?, target_date = ?, notes = ?, quantity = ?,
            store_name = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            name,
            brand,
            expected_price,
            category,
            image_url or None,
            purchase_url or None,
            priority,
            target_date,
            notes or None,
            quantity,
            store_name or None,
            utc_now_iso(),
            pid,
        ),
    )

    log_activity(
        conn,
        existing["wishlist_id"],
        user["id"],
        "product_updated",
        "product",
        pid,
        f"{user['display_name']} updated {name}",
    )

    products = fetch_products_for_wishlist(conn, existing["wishlist_id"], user["id"])
    updated = next((p for p in products if p["id"] == pid), None)
    return jsonify({"product": updated})


@app.route("/api/products/<pid>", methods=["DELETE"])
@require_auth
def delete_product(conn, user, pid):
    existing = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    if not existing:
        return error_response("Product not found.", 404)
    if not is_member(conn, existing["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)
    if existing["owner_id"] != user["id"]:
        return error_response("Only the member who added this item can delete it.", 403)

    conn.execute("DELETE FROM products WHERE id = ?", (pid,))
    log_activity(
        conn,
        existing["wishlist_id"],
        user["id"],
        "product_deleted",
        "product",
        pid,
        f"{user['display_name']} removed {existing['name']}",
    )
    return jsonify({"ok": True})


# ---------- SAVINGS TRACKER ----------

@app.route("/api/products/<pid>/savings", methods=["PUT"])
@require_auth
def update_savings(conn, user, pid):
    product = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    if not product:
        return error_response("Product not found.", 404)
    if not is_member(conn, product["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)

    data = request.get_json(silent=True) or {}
    try:
        amount_saved = float(data.get("amount_saved"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid savings amount.")
    if amount_saved < 0:
        return error_response("Saved amount cannot be negative.")
    note = (data.get("note") or "").strip()

    now = utc_now_iso()
    existing_sr = conn.execute("SELECT id FROM savings_records WHERE product_id = ?", (pid,)).fetchone()
    if existing_sr:
        conn.execute(
            """
            UPDATE savings_records
            SET amount_saved = ?, note = ?, updated_by = ?, updated_at = ?
            WHERE product_id = ?
            """,
            (amount_saved, note or None, user["id"], now, pid),
        )
    else:
        conn.execute(
            """
            INSERT INTO savings_records (id, product_id, wishlist_id, updated_by, amount_saved, note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), pid, product["wishlist_id"], user["id"], amount_saved, note or None, now),
        )

    if product["status"] != "Purchased":
        new_status = "Saving" if amount_saved > 0 else "Want to Buy"
        conn.execute(
            "UPDATE products SET status = ?, updated_at = ? WHERE id = ?",
            (new_status, now, pid),
        )

    log_activity(
        conn,
        product["wishlist_id"],
        user["id"],
        "savings_updated",
        "product",
        pid,
        f"{user['display_name']} updated savings on {product['name']}",
        {"amount_saved": amount_saved},
    )

    products = fetch_products_for_wishlist(conn, product["wishlist_id"], user["id"])
    updated = next((p for p in products if p["id"] == pid), None)
    return jsonify({"product": updated})


# ---------- PURCHASE FLOW ----------

@app.route("/api/products/<pid>/purchase", methods=["POST"])
@require_auth
def mark_purchased(conn, user, pid):
    product = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    if not product:
        return error_response("Product not found.", 404)
    if not is_member(conn, product["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)
    if product["status"] == "Purchased":
        return error_response("This item is already marked as purchased.", 409)

    data = request.get_json(silent=True) or {}
    try:
        actual_price = float(data.get("actual_price"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid actual purchase price.")
    if actual_price < 0:
        return error_response("Actual purchase price cannot be negative.")

    purchase_date = (data.get("purchase_date") or "").strip() or datetime.now().strftime("%Y-%m-%d")
    total_expected = float(product["expected_price"]) * int(product["quantity"] or 1)
    now = utc_now_iso()

    conn.execute(
        """
        INSERT INTO purchase_records (id, product_id, wishlist_id, purchased_by, expected_price, actual_price, purchase_date, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (str(uuid.uuid4()), pid, product["wishlist_id"], user["id"], total_expected, actual_price, purchase_date, now),
    )
    conn.execute(
        "UPDATE products SET status = 'Purchased', updated_at = ? WHERE id = ?",
        (now, pid),
    )

    log_activity(
        conn,
        product["wishlist_id"],
        user["id"],
        "product_purchased",
        "product",
        pid,
        f"{user['display_name']} marked {product['name']} as purchased",
        {"actual_price": actual_price, "expected_price": total_expected},
    )

    products = fetch_products_for_wishlist(conn, product["wishlist_id"], user["id"])
    updated = next((p for p in products if p["id"] == pid), None)
    return jsonify({"product": updated})


@app.route("/api/purchase-records/<prid>", methods=["DELETE"])
@require_auth
def delete_purchase_record(conn, user, prid):
    rec = conn.execute(
        """
        SELECT pr.*, p.name AS product_name, p.owner_id AS product_owner_id
        FROM purchase_records pr
        JOIN products p ON p.id = pr.product_id
        WHERE pr.id = ?
        """,
        (prid,),
    ).fetchone()
    if not rec:
        return error_response("Purchase record not found.", 404)
    if not is_member(conn, rec["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)
    if rec["purchased_by"] != user["id"] and rec["product_owner_id"] != user["id"]:
        return error_response("Only the buyer or product owner can remove this purchase record.", 403)

    pid = rec["product_id"]
    sr = conn.execute("SELECT amount_saved FROM savings_records WHERE product_id = ?", (pid,)).fetchone()
    restored_status = "Saving" if (sr and float(sr["amount_saved"]) > 0) else "Want to Buy"

    conn.execute("DELETE FROM purchase_records WHERE id = ?", (prid,))
    conn.execute(
        "UPDATE products SET status = ?, updated_at = ? WHERE id = ?",
        (restored_status, utc_now_iso(), pid),
    )
    log_activity(
        conn,
        rec["wishlist_id"],
        user["id"],
        "purchase_reverted",
        "product",
        pid,
        f"{user['display_name']} removed purchase record for {rec['product_name']}",
    )
    return jsonify({"ok": True})


# ---------- COMMENTS ----------

@app.route("/api/products/<pid>/comments", methods=["GET"])
@require_auth
def list_comments(conn, user, pid):
    product = conn.execute("SELECT wishlist_id FROM products WHERE id = ?", (pid,)).fetchone()
    if not product:
        return error_response("Product not found.", 404)
    if not is_member(conn, product["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)

    rows = conn.execute(
        """
        SELECT c.*, u.display_name AS user_name, u.avatar_url AS user_avatar_url, u.avatar_color AS user_avatar_color
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.product_id = ?
        ORDER BY c.created_at ASC
        """,
        (pid,),
    ).fetchall()
    return jsonify({"comments": [{**dict(r), "is_mine": r["user_id"] == user["id"]} for r in rows]})


@app.route("/api/products/<pid>/comments", methods=["POST"])
@require_auth
def add_comment(conn, user, pid):
    product = conn.execute("SELECT wishlist_id, name FROM products WHERE id = ?", (pid,)).fetchone()
    if not product:
        return error_response("Product not found.", 404)
    if not is_member(conn, product["wishlist_id"], user["id"]):
        return error_response("Access denied.", 403)

    data = request.get_json(silent=True) or {}
    content = (data.get("content") or "").strip()
    if not content:
        return error_response("Comment cannot be empty.")

    cid = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO comments (id, product_id, wishlist_id, user_id, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (cid, pid, product["wishlist_id"], user["id"], content, now),
    )
    log_activity(
        conn,
        product["wishlist_id"],
        user["id"],
        "comment_added",
        "product",
        pid,
        f"{user['display_name']} commented on {product['name']}",
    )
    notify_wishlist_co_members(
        conn,
        product["wishlist_id"],
        user["id"],
        "wishlist_comment",
        f"New Comment on {product['name']}",
        f"{user['display_name']}: {content[:90]}",
        "/shared",
    )
    comment = {
        "id": cid,
        "product_id": pid,
        "wishlist_id": product["wishlist_id"],
        "user_id": user["id"],
        "user_name": user["display_name"],
        "user_avatar_url": user["avatar_url"],
        "user_avatar_color": user["avatar_color"],
        "content": content,
        "created_at": now,
        "is_mine": True,
    }
    return jsonify({"comment": comment}), 201


@app.route("/api/comments/<cid>", methods=["DELETE"])
@require_auth
def delete_comment(conn, user, cid):
    c = conn.execute("SELECT * FROM comments WHERE id = ?", (cid,)).fetchone()
    if not c:
        return error_response("Comment not found.", 404)
    if c["user_id"] != user["id"]:
        return error_response("You can only delete your own comments.", 403)
    conn.execute("DELETE FROM comments WHERE id = ?", (cid,))
    return jsonify({"ok": True})


# ---------- ACTIVITY & ANALYTICS ----------

@app.route("/api/wishlists/<wid>/activity", methods=["GET"])
@require_auth
def get_activity(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied.", 403)
    rows = conn.execute(
        """
        SELECT a.*, u.display_name AS user_name, u.avatar_url AS user_avatar_url, u.avatar_color AS user_avatar_color
        FROM activity_logs a
        JOIN users u ON u.id = a.user_id
        WHERE a.wishlist_id = ?
        ORDER BY a.created_at DESC
        LIMIT 40
        """,
        (wid,),
    ).fetchall()
    items = []
    for r in rows:
        d = dict(r)
        try:
            d["metadata"] = json.loads(d.pop("metadata_json") or "{}")
        except Exception:
            d["metadata"] = {}
        items.append(d)
    return jsonify({"activities": items})


@app.route("/api/wishlists/<wid>/analytics", methods=["GET"])
@require_auth
def get_analytics(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied.", 403)

    products = fetch_products_for_wishlist(conn, wid, user["id"])
    members = conn.execute(
        """
        SELECT u.id, u.display_name, u.avatar_color, u.avatar_url
        FROM wishlist_members wm
        JOIN users u ON u.id = wm.user_id
        WHERE wm.wishlist_id = ?
        ORDER BY wm.joined_at ASC
        """,
        (wid,),
    ).fetchall()

    now_ym = datetime.now(timezone.utc).strftime("%Y-%m")
    active_items = [p for p in products if p["status"] != "Purchased"]
    purchased_items = [p for p in products if p["status"] == "Purchased"]

    total_wishlist_value = round(sum(p["total_expected_price"] for p in active_items), 2)
    total_saved = round(sum(p["amount_saved"] for p in active_items), 2)
    total_purchased_value = round(sum((p["actual_price"] if p["actual_price"] is not None else p["total_expected_price"]) for p in purchased_items), 2)
    total_purchased_expected = round(sum(p["total_expected_price"] for p in purchased_items), 2)
    added_this_month = sum(1 for p in products if (p["created_at"] or "").startswith(now_ym))

    highest_priced = max(active_items, key=lambda x: x["total_expected_price"], default=None)

    # Category breakdown
    cat_map = {}
    for p in products:
        c = p["category"]
        if c not in cat_map:
            cat_map[c] = {
                "category": c,
                "count": 0,
                "active_count": 0,
                "purchased_count": 0,
                "wishlist_value": 0.0,
                "purchased_value": 0.0,
            }
        cat_map[c]["count"] += 1
        if p["status"] == "Purchased":
            cat_map[c]["purchased_count"] += 1
            cat_map[c]["purchased_value"] += (p["actual_price"] if p["actual_price"] is not None else p["total_expected_price"])
        else:
            cat_map[c]["active_count"] += 1
            cat_map[c]["wishlist_value"] += p["total_expected_price"]

    categories_breakdown = sorted(
        cat_map.values(),
        key=lambda x: (x["wishlist_value"] + x["purchased_value"], x["count"]),
        reverse=True,
    )
    popular_categories = sorted(cat_map.values(), key=lambda x: x["count"], reverse=True)

    # Member breakdown
    member_stats = []
    for m in members:
        uid = m["id"]
        u_items = [p for p in products if p["owner_id"] == uid]
        u_active = [p for p in u_items if p["status"] != "Purchased"]
        u_purchased = [p for p in u_items if p["status"] == "Purchased"]
        member_stats.append({
            "user_id": uid,
            "display_name": m["display_name"],
            "avatar_color": m["avatar_color"],
            "avatar_url": m["avatar_url"],
            "is_me": uid == user["id"],
            "total_items": len(u_items),
            "active_items": len(u_active),
            "purchased_items": len(u_purchased),
            "wishlist_value": round(sum(p["total_expected_price"] for p in u_active), 2),
            "purchased_value": round(sum((p["actual_price"] if p["actual_price"] is not None else p["total_expected_price"]) for p in u_purchased), 2),
        })

    # Priority breakdown
    priority_stats = []
    for prio in ["Must Have", "Important", "Someday"]:
        p_items = [p for p in active_items if p["priority"] == prio]
        priority_stats.append({
            "priority": prio,
            "count": len(p_items),
            "value": round(sum(p["total_expected_price"] for p in p_items), 2),
        })

    return jsonify({
        "summary": {
            "total_items": len(products),
            "active_items": len(active_items),
            "purchased_items": len(purchased_items),
            "total_wishlist_value": total_wishlist_value,
            "total_saved": total_saved,
            "total_remaining": round(max(0.0, total_wishlist_value - total_saved), 2),
            "total_purchased_value": total_purchased_value,
            "total_purchased_expected": total_purchased_expected,
            "net_price_difference": round(total_purchased_value - total_purchased_expected, 2),
            "added_this_month": added_this_month,
            "highest_priced_item": highest_priced,
        },
        "categories": categories_breakdown,
        "popular_categories": popular_categories,
        "members": member_stats,
        "priorities": priority_stats,
    })


@app.route("/api/wishlists/<wid>/export", methods=["GET"])
@require_auth
def export_wishlist(conn, user, wid):
    if not is_member(conn, wid, user["id"]):
        return error_response("Access denied.", 403)
    wl = conn.execute("SELECT * FROM shared_wishlists WHERE id = ?", (wid,)).fetchone()
    products = fetch_products_for_wishlist(conn, wid, user["id"])
    return jsonify({
        "wishlist_name": wl["name"],
        "exported_at": utc_now_iso(),
        "currency": user["currency"],
        "items": products,
    })


from mailer import notifications_bp
from personal_finance import pf_bp
from trips import trips_bp

app.register_blueprint(trips_bp)
app.register_blueprint(pf_bp)
app.register_blueprint(notifications_bp)

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5050))
    app.run(host="127.0.0.1", port=port, debug=False)
