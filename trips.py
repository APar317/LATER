import json
import re
import uuid
from datetime import datetime, timezone
from urllib.parse import urlparse

from flask import Blueprint, jsonify, request

from auth_helpers import error_response, is_valid_url, require_auth, utc_now_iso
from db import (
    AVATAR_COLORS,
    TRIP_EXPENSE_CATEGORIES,
    db_session,
    generate_trip_invite_code,
)
from mailer import create_notification, get_app_base_url, send_html_email

trips_bp = Blueprint("trips", __name__)


def send_trip_invite_notification(conn, trip_id: str, trip_name: str, destination: str, start_date: str, end_date: str, invite_code: str, inviter_user: dict, recipient_email: str | None, recipient_name: str, matched_user_id: str | None = None):
    base_url = get_app_base_url()
    join_url = f"{base_url}/trip-join/{invite_code}"
    if matched_user_id and matched_user_id != inviter_user["id"]:
        create_notification(
            conn,
            matched_user_id,
            "trip_added",
            f"Added to Trip: {trip_name}",
            f"{inviter_user['display_name']} added you to {trip_name} ({destination}).",
            f"/trips/{trip_id}",
        )
    if recipient_email:
        send_html_email(
            conn,
            recipient_email=recipient_email,
            subject=f"{inviter_user['display_name']} added you to '{trip_name}' on LATER.",
            title=f"You're invited to {trip_name}",
            subtitle=f"{destination} · {start_date} to {end_date}",
            body_paragraphs=[
                f"Hi {recipient_name},",
                f"{inviter_user['display_name']} added you as a participant on '{trip_name}' in LATER. Trips & Expenses.",
                "Open the link below to view shared trip expenses, add bills, and settle balances effortlessly.",
            ],
            cta_label="Open Trip in LATER.",
            cta_url=join_url,
            invite_code=invite_code,
            created_by=inviter_user["id"],
        )


def to_cents(val) -> int:
    return int(round(float(val) * 100))


def from_cents(cents: int) -> float:
    return round(cents / 100.0, 2)


def extract_trip_code(raw: str) -> str:
    if not raw:
        return ""
    cleaned = raw.strip()
    if "/trip-join/" in cleaned:
        cleaned = cleaned.split("/trip-join/")[-1].split("?")[0].split("#")[0]
    return cleaned.strip().upper()


def is_trip_member(conn, trip_id: str, user_id: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM trip_members WHERE trip_id = ? AND user_id = ?",
        (trip_id, user_id),
    ).fetchone()
    return row is not None


def log_trip_activity(conn, trip_id: str, user_id: str, action_type: str, description: str, metadata: dict | None = None) -> None:
    conn.execute(
        """
        INSERT INTO trip_activity_logs (id, trip_id, user_id, action_type, description, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (str(uuid.uuid4()), trip_id, user_id, action_type, description, json.dumps(metadata or {}), utc_now_iso()),
    )


def compute_splits(amount_cents: int, split_method: str, raw_splits: list[dict], valid_member_ids: set[str]):
    if not raw_splits:
        raise ValueError("Please select at least one participant to split this expense with.")

    seen = set()
    cleaned = []
    for item in raw_splits:
        mid = item.get("member_id")
        if not mid or mid not in valid_member_ids:
            raise ValueError("Invalid participant in split list.")
        if mid in seen:
            raise ValueError("Duplicate participant in split list.")
        seen.add(mid)
        cleaned.append(item)

    n = len(cleaned)
    result = []

    if split_method == "equal":
        base = amount_cents // n
        rem = amount_cents % n
        pct_each = round(100.0 / n, 2)
        for idx, item in enumerate(cleaned):
            cents = base + (1 if idx < rem else 0)
            result.append({
                "member_id": item["member_id"],
                "share_cents": cents,
                "share_amount": from_cents(cents),
                "share_percentage": pct_each,
            })
        return result

    if split_method == "custom":
        total_split_cents = 0
        for item in cleaned:
            try:
                val = float(item.get("share_amount"))
            except (TypeError, ValueError):
                raise ValueError("All custom split amounts must be valid numbers.")
            if val < 0:
                raise ValueError("Custom split amounts cannot be negative.")
            c = to_cents(val)
            total_split_cents += c
            result.append({
                "member_id": item["member_id"],
                "share_cents": c,
                "share_amount": from_cents(c),
                "share_percentage": round((c / amount_cents) * 100, 2) if amount_cents > 0 else 0.0,
            })
        if total_split_cents != amount_cents:
            diff = from_cents(amount_cents - total_split_cents)
            raise ValueError(f"Custom split amounts must equal the expense total (difference: {diff:+.2f}).")
        return result

    if split_method == "percentage":
        total_pct = 0.0
        pct_items = []
        for item in cleaned:
            try:
                pct = float(item.get("share_percentage"))
            except (TypeError, ValueError):
                raise ValueError("All split percentages must be valid numbers.")
            if pct < 0 or pct > 100:
                raise ValueError("Split percentages must be between 0% and 100%.")
            total_pct += pct
            pct_items.append((item["member_id"], pct))
        if abs(total_pct - 100.0) > 0.05:
            raise ValueError(f"Split percentages must add up to 100% (currently {total_pct:.2f}%).")

        running_cents = 0
        for mid, pct in pct_items:
            c = int(round(amount_cents * pct / 100.0))
            running_cents += c
            result.append({
                "member_id": mid,
                "share_cents": c,
                "share_amount": from_cents(c),
                "share_percentage": round(pct, 2),
            })
        # Adjust rounding delta onto largest positive share
        delta = amount_cents - running_cents
        if delta != 0 and result:
            target = max(result, key=lambda x: x["share_cents"])
            target["share_cents"] += delta
            target["share_amount"] = from_cents(target["share_cents"])
        return result

    raise ValueError("Invalid split method.")


def calculate_min_transactions(net_cents_map: dict[str, int], member_map: dict[str, dict]) -> list[dict]:
    creditors = []
    debtors = []
    for mid, bal in net_cents_map.items():
        if bal > 0:
            creditors.append([mid, bal])
        elif bal < 0:
            debtors.append([mid, -bal])

    creditors.sort(key=lambda x: x[1], reverse=True)
    debtors.sort(key=lambda x: x[1], reverse=True)

    transfers = []
    i = 0
    j = 0
    while i < len(debtors) and j < len(creditors):
        d_id, d_amt = debtors[i]
        c_id, c_amt = creditors[j]
        pay = min(d_amt, c_amt)
        if pay > 0:
            dm = member_map[d_id]
            cm = member_map[c_id]
            transfers.append({
                "from_member_id": d_id,
                "from_name": dm["display_name"],
                "from_avatar_color": dm["avatar_color"],
                "from_user_id": dm["user_id"],
                "to_member_id": c_id,
                "to_name": cm["display_name"],
                "to_avatar_color": cm["avatar_color"],
                "to_user_id": cm["user_id"],
                "amount": from_cents(pay),
                "amount_cents": pay,
                "status": "pending",
            })
        debtors[i][1] -= pay
        creditors[j][1] -= pay
        if debtors[i][1] == 0:
            i += 1
        if creditors[j][1] == 0:
            j += 1
    return transfers


def build_trip_ledger(conn, trip_row, current_user_id: str) -> dict:
    tid = trip_row["id"]
    members_rows = conn.execute(
        """
        SELECT tm.*, u.avatar_url AS user_avatar_url
        FROM trip_members tm
        LEFT JOIN users u ON u.id = tm.user_id
        WHERE tm.trip_id = ?
        ORDER BY CASE WHEN tm.role = 'creator' THEN 0 ELSE 1 END, tm.joined_at ASC
        """,
        (tid,),
    ).fetchall()

    members = []
    member_map = {}
    my_member = None
    for r in members_rows:
        m = dict(r)
        m["avatar_url"] = m["avatar_url"] or m.pop("user_avatar_url", None)
        m["is_me"] = m["user_id"] == current_user_id
        m["is_registered"] = m["user_id"] is not None
        if m["is_me"]:
            my_member = m
        members.append(m)
        member_map[m["id"]] = m

    expenses_rows = conn.execute(
        """
        SELECT te.*, u.display_name AS created_by_name
        FROM trip_expenses te
        JOIN users u ON u.id = te.created_by
        WHERE te.trip_id = ?
        ORDER BY te.expense_date DESC, te.created_at DESC
        """,
        (tid,),
    ).fetchall()

    splits_rows = conn.execute(
        "SELECT * FROM expense_splits WHERE trip_id = ?",
        (tid,),
    ).fetchall()
    splits_by_exp = {}
    for s in splits_rows:
        sd = dict(s)
        m = member_map.get(sd["member_id"])
        sd["member_name"] = m["display_name"] if m else "Unknown"
        sd["member_color"] = m["avatar_color"] if m else "#8B5CF6"
        splits_by_exp.setdefault(sd["expense_id"], []).append(sd)

    settlement_rows = conn.execute(
        """
        SELECT s.*,
               mp.display_name AS marked_paid_by_name,
               cb.display_name AS confirmed_by_name
        FROM settlements s
        LEFT JOIN users mp ON mp.id = s.marked_paid_by
        LEFT JOIN users cb ON cb.id = s.confirmed_by
        WHERE s.trip_id = ?
        ORDER BY s.created_at DESC
        """,
        (tid,),
    ).fetchall()

    # Initialize per-member ledgers in integer cents
    paid_cents = {mid: 0 for mid in member_map}
    share_cents = {mid: 0 for mid in member_map}
    confirmed_paid_cents = {mid: 0 for mid in member_map}
    confirmed_received_cents = {mid: 0 for mid in member_map}
    unconfirmed_out_cents = {mid: 0 for mid in member_map}
    unconfirmed_in_cents = {mid: 0 for mid in member_map}
    member_cat_paid_cents = {mid: {} for mid in member_map}
    member_cat_share_cents = {mid: {} for mid in member_map}

    category_cents = {}
    daily_cents = {}
    total_expense_cents = 0

    expenses = []
    for er in expenses_rows:
        ed = dict(er)
        amt_c = to_cents(ed["amount"])
        total_expense_cents += amt_c
        payer = member_map.get(ed["paid_by_member_id"])
        ed["paid_by_name"] = payer["display_name"] if payer else "Unknown"
        ed["paid_by_color"] = payer["avatar_color"] if payer else "#8B5CF6"
        exp_splits = splits_by_exp.get(ed["id"], [])
        ed["splits"] = exp_splits

        if ed["paid_by_member_id"] in paid_cents:
            paid_cents[ed["paid_by_member_id"]] += amt_c
            mc = member_cat_paid_cents[ed["paid_by_member_id"]]
            mc[ed["category"]] = mc.get(ed["category"], 0) + amt_c

        category_cents[ed["category"]] = category_cents.get(ed["category"], 0) + amt_c
        daily_cents[ed["expense_date"]] = daily_cents.get(ed["expense_date"], 0) + amt_c

        for sp in exp_splits:
            mid = sp["member_id"]
            sc = to_cents(sp["share_amount"])
            if mid in share_cents:
                share_cents[mid] += sc
                mcs = member_cat_share_cents[mid]
                mcs[ed["category"]] = mcs.get(ed["category"], 0) + sc

        expenses.append(ed)

    recorded_settlements = []
    confirmed_total_cents = 0
    awaiting_confirm_cents = 0

    for sr in settlement_rows:
        sd = dict(sr)
        amt_c = to_cents(sd["amount"])
        fm = member_map.get(sd["from_member_id"])
        tm = member_map.get(sd["to_member_id"])
        sd["from_name"] = fm["display_name"] if fm else "Unknown"
        sd["from_color"] = fm["avatar_color"] if fm else "#8B5CF6"
        sd["from_user_id"] = fm["user_id"] if fm else None
        sd["to_name"] = tm["display_name"] if tm else "Unknown"
        sd["to_color"] = tm["avatar_color"] if tm else "#60A5FA"
        sd["to_user_id"] = tm["user_id"] if tm else None

        can_confirm = False
        if sd["status"] == "paid":
            if sd["to_user_id"]:
                can_confirm = sd["to_user_id"] == current_user_id
            else:
                can_confirm = trip_row["created_by"] == current_user_id
        sd["can_confirm"] = can_confirm
        sd["can_cancel"] = sd["status"] != "confirmed"

        if sd["status"] == "confirmed":
            confirmed_total_cents += amt_c
            if sd["from_member_id"] in confirmed_paid_cents:
                confirmed_paid_cents[sd["from_member_id"]] += amt_c
            if sd["to_member_id"] in confirmed_received_cents:
                confirmed_received_cents[sd["to_member_id"]] += amt_c
        elif sd["status"] == "paid":
            awaiting_confirm_cents += amt_c
            if sd["from_member_id"] in unconfirmed_out_cents:
                unconfirmed_out_cents[sd["from_member_id"]] += amt_c
            if sd["to_member_id"] in unconfirmed_in_cents:
                unconfirmed_in_cents[sd["to_member_id"]] += amt_c

        recorded_settlements.append(sd)

    raw_net_cents = {}
    outstanding_net_cents = {}
    participant_reports = []
    total_pending_settlement_cents = 0

    for m in members:
        mid = m["id"]
        p_c = paid_cents[mid]
        s_c = share_cents[mid]
        r_net = p_c - s_c
        o_net = r_net + confirmed_paid_cents[mid] - confirmed_received_cents[mid]
        raw_net_cents[mid] = r_net
        outstanding_net_cents[mid] = o_net
        if o_net > 0:
            total_pending_settlement_cents += o_net

        cats = sorted(
            set(list(member_cat_paid_cents[mid].keys()) + list(member_cat_share_cents[mid].keys()))
        )
        cat_details = [
            {
                "category": c,
                "paid": from_cents(member_cat_paid_cents[mid].get(c, 0)),
                "share": from_cents(member_cat_share_cents[mid].get(c, 0)),
            }
            for c in cats
        ]

        participant_reports.append({
            "member_id": mid,
            "user_id": m["user_id"],
            "display_name": m["display_name"],
            "avatar_url": m["avatar_url"],
            "avatar_color": m["avatar_color"],
            "is_me": m["is_me"],
            "role": m["role"],
            "total_paid": from_cents(p_c),
            "fair_share": from_cents(s_c),
            "raw_net_balance": from_cents(r_net),
            "amount_to_receive": from_cents(max(0, r_net)),
            "amount_to_pay": from_cents(max(0, -r_net)),
            "already_received": from_cents(confirmed_received_cents[mid]),
            "already_paid": from_cents(confirmed_paid_cents[mid]),
            "awaiting_confirm_in": from_cents(unconfirmed_in_cents[mid]),
            "awaiting_confirm_out": from_cents(unconfirmed_out_cents[mid]),
            "remaining_net_balance": from_cents(o_net),
            "category_breakdown": cat_details,
        })

    pending_transfers = calculate_min_transactions(outstanding_net_cents, member_map)
    has_expenses = len(expenses) > 0
    is_all_settled = has_expenses and all(v == 0 for v in outstanding_net_cents.values())

    # Duration days
    try:
        d1 = datetime.strptime(trip_row["start_date"], "%Y-%m-%d")
        d2 = datetime.strptime(trip_row["end_date"], "%Y-%m-%d")
        duration_days = max(1, (d2 - d1).days + 1)
    except Exception:
        duration_days = 1

    highest_expense = max(expenses, key=lambda x: float(x["amount"]), default=None)
    avg_per_person = from_cents(total_expense_cents // len(members)) if members else 0.0

    category_breakdown = sorted(
        [{"category": k, "amount": from_cents(v)} for k, v in category_cents.items()],
        key=lambda x: x["amount"],
        reverse=True,
    )
    daily_breakdown = sorted(
        [{"date": k, "amount": from_cents(v)} for k, v in daily_cents.items()],
        key=lambda x: x["date"],
    )

    trip_dict = dict(trip_row)
    trip_dict["duration_days"] = duration_days
    trip_dict["member_count"] = len(members)
    trip_dict["total_expenses"] = from_cents(total_expense_cents)
    trip_dict["pending_settlement_amount"] = from_cents(total_pending_settlement_cents)
    trip_dict["is_all_settled"] = is_all_settled
    trip_dict["settlement_status"] = (
        "Settled" if is_all_settled else ("No Expenses" if not has_expenses else "Pending Settlements")
    )
    trip_dict["is_creator"] = trip_row["created_by"] == current_user_id

    creator = conn.execute("SELECT display_name FROM users WHERE id = ?", (trip_row["created_by"],)).fetchone()
    trip_dict["created_by_name"] = creator["display_name"] if creator else "Unknown"

    return {
        "trip": trip_dict,
        "members": members,
        "my_member_id": my_member["id"] if my_member else None,
        "expenses": expenses,
        "participant_reports": participant_reports,
        "pending_transfers": pending_transfers,
        "recorded_settlements": recorded_settlements,
        "analytics": {
            "total_expenditure": from_cents(total_expense_cents),
            "avg_per_person": avg_per_person,
            "highest_expense": highest_expense,
            "category_breakdown": category_breakdown,
            "daily_breakdown": daily_breakdown,
            "paid_settlements_total": from_cents(confirmed_total_cents),
            "awaiting_confirm_total": from_cents(awaiting_confirm_cents),
            "pending_settlements_total": from_cents(total_pending_settlement_cents),
        },
        "categories": TRIP_EXPENSE_CATEGORIES,
    }


# ---------- ROUTES ----------

@trips_bp.route("/api/trips", methods=["GET"])
@require_auth
def list_trips(conn, user):
    rows = conn.execute(
        """
        SELECT t.*
        FROM trips t
        JOIN trip_members tm ON tm.trip_id = t.id
        WHERE tm.user_id = ?
        ORDER BY CASE WHEN t.status = 'active' THEN 0 ELSE 1 END, t.start_date DESC, t.created_at DESC
        """,
        (user["id"],),
    ).fetchall()

    trips_summary = []
    total_group_expenses = 0.0
    active_count = 0
    completed_count = 0
    pending_settlement_trips = 0

    for r in rows:
        ledger = build_trip_ledger(conn, r, user["id"])
        t = ledger["trip"]
        trips_summary.append(t)
        total_group_expenses += t["total_expenses"]
        if t["status"] == "active":
            active_count += 1
        else:
            completed_count += 1
        if t["pending_settlement_amount"] > 0:
            pending_settlement_trips += 1

    return jsonify({
        "trips": trips_summary,
        "summary": {
            "total_trips": len(trips_summary),
            "total_group_expenses": round(total_group_expenses, 2),
            "active_trips": active_count,
            "completed_trips": completed_count,
            "pending_settlements": pending_settlement_trips,
        },
    })


@trips_bp.route("/api/trips/preview/<code>", methods=["GET"])
def preview_trip_invite(code):
    cleaned = extract_trip_code(code)
    with db_session() as conn:
        t = conn.execute(
            """
            SELECT t.id, t.name, t.destination, t.start_date, t.end_date, u.display_name AS creator_name,
                   (SELECT COUNT(*) FROM trip_members tm WHERE tm.trip_id = t.id) AS member_count
            FROM trips t
            JOIN users u ON u.id = t.created_by
            WHERE UPPER(t.invite_code) = ?
            """,
            (cleaned,),
        ).fetchone()
        if not t:
            return error_response("Trip invite code not found.", 404)
        return jsonify(dict(t))


@trips_bp.route("/api/trips", methods=["POST"])
@require_auth
def create_trip(conn, user):
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    destination = (data.get("destination") or "").strip()
    start_date = (data.get("start_date") or "").strip()
    end_date = (data.get("end_date") or "").strip()
    currency = (data.get("currency") or user.get("currency") or "INR").strip()
    description = (data.get("description") or "").strip()
    cover_image_url = (data.get("cover_image_url") or "").strip()
    participants = data.get("participants") or []

    if not name or not destination:
        return error_response("Trip name and destination are required.")
    if not start_date or not end_date:
        return error_response("Starting date and ending date are required.")
    if end_date < start_date:
        return error_response("Ending date cannot be before starting date.")
    if cover_image_url and not is_valid_url(cover_image_url):
        return error_response("Please provide a valid cover image URL.")

    tid = str(uuid.uuid4())
    code = generate_trip_invite_code()
    while conn.execute("SELECT 1 FROM trips WHERE invite_code = ?", (code,)).fetchone():
        code = generate_trip_invite_code()

    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO trips (id, name, destination, start_date, end_date, currency, description, cover_image_url, invite_code, status, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
        """,
        (tid, name, destination, start_date, end_date, currency, description or None, cover_image_url or None, code, user["id"], now, now),
    )

    # Creator is automatically first trip member
    conn.execute(
        """
        INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_url, avatar_color, role, joined_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'creator', ?)
        """,
        (
            str(uuid.uuid4()),
            tid,
            user["id"],
            user["display_name"],
            user["email"],
            user["avatar_url"],
            user["avatar_color"],
            now,
        ),
    )

    # Add optional manual / invited friends
    for idx, p in enumerate(participants):
        p_name = (p.get("display_name") or "").strip()
        if not p_name:
            continue
        p_email = (p.get("email") or "").strip().lower() or None
        p_avatar = (p.get("avatar_url") or "").strip() or None
        if p_avatar and not is_valid_url(p_avatar):
            return error_response("Invalid participant avatar URL.")
        p_color = p.get("avatar_color") or AVATAR_COLORS[(idx + 1) % len(AVATAR_COLORS)]

        # If an existing registered user matches email, link them automatically!
        matched_user = None
        if p_email:
            matched_user = conn.execute("SELECT * FROM users WHERE email = ?", (p_email,)).fetchone()

        if matched_user:
            if matched_user["id"] == user["id"]:
                continue
            existing_m = conn.execute(
                "SELECT 1 FROM trip_members WHERE trip_id = ? AND user_id = ?",
                (tid, matched_user["id"]),
            ).fetchone()
            if existing_m:
                continue
            conn.execute(
                """
                INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_url, avatar_color, role, joined_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'member', ?)
                """,
                (
                    str(uuid.uuid4()),
                    tid,
                    matched_user["id"],
                    matched_user["display_name"],
                    matched_user["email"],
                    matched_user["avatar_url"],
                    matched_user["avatar_color"],
                    now,
                ),
            )
            send_trip_invite_notification(conn, tid, name, destination, start_date, end_date, code, user, matched_user["email"], matched_user["display_name"], matched_user["id"])
        else:
            conn.execute(
                """
                INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_url, avatar_color, role, joined_at)
                VALUES (?, ?, NULL, ?, ?, ?, ?, 'member', ?)
                """,
                (str(uuid.uuid4()), tid, p_name, p_email, p_avatar, p_color, now),
            )
            if p_email:
                send_trip_invite_notification(conn, tid, name, destination, start_date, end_date, code, user, p_email, p_name, None)

    log_trip_activity(conn, tid, user["id"], "trip_created", f"{user['display_name']} created trip '{name}'")
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    ledger = build_trip_ledger(conn, trip_row, user["id"])
    return jsonify(ledger), 201


@trips_bp.route("/api/trips/join", methods=["POST"])
@require_auth
def join_trip(conn, user):
    data = request.get_json(silent=True) or {}
    code = extract_trip_code(data.get("invite_code") or "")
    if not code:
        return error_response("Please enter a trip invite code or link.")

    trip_row = conn.execute("SELECT * FROM trips WHERE UPPER(invite_code) = ?", (code,)).fetchone()
    if not trip_row:
        return error_response("Invalid trip invite code.", 404)

    tid = trip_row["id"]
    if not is_trip_member(conn, tid, user["id"]):
        # Check if creator pre-added them manually by email
        unlinked = conn.execute(
            "SELECT id FROM trip_members WHERE trip_id = ? AND user_id IS NULL AND LOWER(email) = ?",
            (tid, user["email"].lower()),
        ).fetchone()
        if unlinked:
            conn.execute(
                "UPDATE trip_members SET user_id = ?, display_name = ?, avatar_url = ?, avatar_color = ? WHERE id = ?",
                (user["id"], user["display_name"], user["avatar_url"], user["avatar_color"], unlinked["id"]),
            )
        else:
            conn.execute(
                """
                INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_url, avatar_color, role, joined_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'member', ?)
                """,
                (
                    str(uuid.uuid4()),
                    tid,
                    user["id"],
                    user["display_name"],
                    user["email"],
                    user["avatar_url"],
                    user["avatar_color"],
                    utc_now_iso(),
                ),
            )
        log_trip_activity(conn, tid, user["id"], "member_joined", f"{user['display_name']} joined the trip")

    ledger = build_trip_ledger(conn, trip_row, user["id"])
    return jsonify(ledger)


@trips_bp.route("/api/trips/<tid>", methods=["GET"])
@require_auth
def get_trip_detail(conn, user, tid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied to this trip.", 403)
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    if not trip_row:
        return error_response("Trip not found.", 404)

    ledger = build_trip_ledger(conn, trip_row, user["id"])
    act_rows = conn.execute(
        """
        SELECT a.*, u.display_name AS user_name, u.avatar_color AS user_avatar_color
        FROM trip_activity_logs a
        JOIN users u ON u.id = a.user_id
        WHERE a.trip_id = ?
        ORDER BY a.created_at DESC
        LIMIT 50
        """,
        (tid,),
    ).fetchall()
    ledger["activities"] = [dict(r) for r in act_rows]
    return jsonify(ledger)


@trips_bp.route("/api/trips/<tid>", methods=["PATCH"])
@require_auth
def update_trip(conn, user, tid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied to this trip.", 403)
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    if not trip_row:
        return error_response("Trip not found.", 404)

    data = request.get_json(silent=True) or {}
    name = (data.get("name") if "name" in data else trip_row["name"]).strip()
    destination = (data.get("destination") if "destination" in data else trip_row["destination"]).strip()
    start_date = (data.get("start_date") if "start_date" in data else trip_row["start_date"]).strip()
    end_date = (data.get("end_date") if "end_date" in data else trip_row["end_date"]).strip()
    currency = data.get("currency", trip_row["currency"])
    description = (data.get("description") if "description" in data else (trip_row["description"] or "")).strip()
    cover_image_url = (data.get("cover_image_url") if "cover_image_url" in data else (trip_row["cover_image_url"] or "")).strip()
    status = data.get("status", trip_row["status"])

    if not name or not destination:
        return error_response("Trip name and destination are required.")
    if status not in {"active", "completed"}:
        return error_response("Invalid trip status.")
    if cover_image_url and not is_valid_url(cover_image_url):
        return error_response("Invalid cover image URL.")

    invite_code = trip_row["invite_code"]
    if data.get("regenerate_invite"):
        invite_code = generate_trip_invite_code()
        while conn.execute("SELECT 1 FROM trips WHERE invite_code = ?", (invite_code,)).fetchone():
            invite_code = generate_trip_invite_code()

    conn.execute(
        """
        UPDATE trips
        SET name = ?, destination = ?, start_date = ?, end_date = ?, currency = ?,
            description = ?, cover_image_url = ?, invite_code = ?, status = ?, updated_at = ?
        WHERE id = ?
        """,
        (name, destination, start_date, end_date, currency, description or None, cover_image_url or None, invite_code, status, utc_now_iso(), tid),
    )

    if status != trip_row["status"]:
        action_desc = f"{user['display_name']} marked trip as {status}"
        log_trip_activity(conn, tid, user["id"], "trip_status_changed", action_desc)

    updated_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    return jsonify(build_trip_ledger(conn, updated_row, user["id"]))


@trips_bp.route("/api/trips/<tid>", methods=["DELETE"])
@require_auth
def delete_trip(conn, user, tid):
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    if not trip_row:
        return error_response("Trip not found.", 404)
    if trip_row["created_by"] != user["id"]:
        return error_response("Only the trip creator can delete this trip.", 403)
    conn.execute("DELETE FROM trips WHERE id = ?", (tid,))
    return jsonify({"ok": True})


@trips_bp.route("/api/trips/<tid>/members", methods=["POST"])
@require_auth
def add_trip_member(conn, user, tid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    data = request.get_json(silent=True) or {}
    display_name = (data.get("display_name") or "").strip()
    email = (data.get("email") or "").strip().lower() or None
    avatar_url = (data.get("avatar_url") or "").strip() or None
    avatar_color = data.get("avatar_color") or AVATAR_COLORS[2]

    if not display_name:
        return error_response("Participant full name is required.")
    if avatar_url and not is_valid_url(avatar_url):
        return error_response("Invalid avatar URL.")

    matched_user = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone() if email else None
    mid = str(uuid.uuid4())
    now = utc_now_iso()

    if matched_user:
        if conn.execute("SELECT 1 FROM trip_members WHERE trip_id = ? AND user_id = ?", (tid, matched_user["id"])).fetchone():
            return error_response("This user is already a participant in this trip.", 409)
        conn.execute(
            """
            INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_url, avatar_color, role, joined_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'member', ?)
            """,
            (mid, tid, matched_user["id"], matched_user["display_name"], matched_user["email"], matched_user["avatar_url"], matched_user["avatar_color"], now),
        )
        added_name = matched_user["display_name"]
    else:
        conn.execute(
            """
            INSERT INTO trip_members (id, trip_id, user_id, display_name, email, avatar_url, avatar_color, role, joined_at)
            VALUES (?, ?, NULL, ?, ?, ?, ?, 'member', ?)
            """,
            (mid, tid, display_name, email, avatar_url, avatar_color, now),
        )
        added_name = display_name

    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    if matched_user:
        send_trip_invite_notification(conn, tid, trip_row["name"], trip_row["destination"], trip_row["start_date"], trip_row["end_date"], trip_row["invite_code"], user, matched_user["email"], matched_user["display_name"], matched_user["id"])
    elif email:
        send_trip_invite_notification(conn, tid, trip_row["name"], trip_row["destination"], trip_row["start_date"], trip_row["end_date"], trip_row["invite_code"], user, email, display_name, None)

    log_trip_activity(conn, tid, user["id"], "member_added", f"{user['display_name']} added {added_name} to the trip")
    return jsonify(build_trip_ledger(conn, trip_row, user["id"])), 201


@trips_bp.route("/api/trips/<tid>/invite-email", methods=["POST"])
@require_auth
def invite_trip_by_email(conn, user, tid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    if not trip_row:
        return error_response("Trip not found.", 404)

    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    name = (data.get("display_name") or "").strip() or email.split("@")[0]
    if not email or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        return error_response("Please enter a valid email address.")

    matched = conn.execute("SELECT id, display_name FROM users WHERE email = ?", (email,)).fetchone()
    base_url = get_app_base_url()
    join_url = f"{base_url}/trip-join/{trip_row['invite_code']}"
    mail_res = send_html_email(
        conn,
        recipient_email=email,
        subject=f"{user['display_name']} invited you to '{trip_row['name']}' on LATER.",
        title=f"Join \"{trip_row['name']}\" on LATER.",
        subtitle=f"{trip_row['destination']} · {trip_row['start_date']} to {trip_row['end_date']}",
        body_paragraphs=[
            f"Hi {matched['display_name'] if matched else name},",
            f"{user['display_name']} invited you to join '{trip_row['name']}' on LATER. to track and split group expenses.",
        ],
        cta_label="Join Trip",
        cta_url=join_url,
        invite_code=trip_row["invite_code"],
        created_by=user["id"],
    )
    if matched and matched["id"] != user["id"]:
        create_notification(
            conn,
            matched["id"],
            "trip_invite",
            f"Trip Invite: {trip_row['name']}",
            f"{user['display_name']} invited you to {trip_row['name']} ({trip_row['destination']})",
            f"/trip-join/{trip_row['invite_code']}",
        )
    return jsonify({"email_result": mail_res}), 201


@trips_bp.route("/api/trips/<tid>/members/<mid>", methods=["DELETE"])
@require_auth
def remove_trip_member(conn, user, tid, mid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    target = conn.execute("SELECT * FROM trip_members WHERE id = ? AND trip_id = ?", (mid, tid)).fetchone()
    if not target:
        return error_response("Participant not found.", 404)
    if target["role"] == "creator":
        return error_response("Cannot remove the trip creator.", 400)

    used_paid = conn.execute("SELECT 1 FROM trip_expenses WHERE paid_by_member_id = ?", (mid,)).fetchone()
    used_split = conn.execute("SELECT 1 FROM expense_splits WHERE member_id = ?", (mid,)).fetchone()
    if used_paid or used_split:
        return error_response("Cannot remove a participant who is part of recorded expenses.", 400)

    conn.execute("DELETE FROM trip_members WHERE id = ?", (mid,))
    log_trip_activity(conn, tid, user["id"], "member_removed", f"{user['display_name']} removed {target['display_name']}")
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    return jsonify(build_trip_ledger(conn, trip_row, user["id"]))


# ---------- EXPENSE ENDPOINTS ----------

@trips_bp.route("/api/trips/<tid>/expenses", methods=["POST"])
@require_auth
def add_expense(conn, user, tid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    category = (data.get("category") or "").strip()
    expense_date = (data.get("expense_date") or "").strip() or datetime.now().strftime("%Y-%m-%d")
    paid_by_member_id = data.get("paid_by_member_id")
    split_method = data.get("split_method") or "equal"
    raw_splits = data.get("splits") or []
    notes = (data.get("notes") or "").strip()
    receipt_url = (data.get("receipt_url") or "").strip()
    merchant_name = (data.get("merchant_name") or "").strip()

    try:
        amount = float(data.get("amount"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid expense amount.")

    if not title:
        return error_response("Expense title is required.")
    if amount <= 0:
        return error_response("Expense amount must be greater than 0.")
    if not category:
        return error_response("Expense category is required.")
    if receipt_url and not is_valid_url(receipt_url):
        return error_response("Invalid receipt image URL.")

    member_rows = conn.execute("SELECT id, display_name FROM trip_members WHERE trip_id = ?", (tid,)).fetchall()
    member_map = {r["id"]: r["display_name"] for r in member_rows}
    if paid_by_member_id not in member_map:
        return error_response("Please select who paid for this expense.")

    amount_cents = to_cents(amount)
    try:
        computed_splits = compute_splits(amount_cents, split_method, raw_splits, set(member_map.keys()))
    except ValueError as ve:
        return error_response(str(ve))

    eid = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO trip_expenses (
            id, trip_id, title, amount, paid_by_member_id, category, expense_date,
            split_method, notes, receipt_url, merchant_name, created_by, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            eid,
            tid,
            title,
            from_cents(amount_cents),
            paid_by_member_id,
            category,
            expense_date,
            split_method,
            notes or None,
            receipt_url or None,
            merchant_name or None,
            user["id"],
            now,
            now,
        ),
    )

    for sp in computed_splits:
        conn.execute(
            """
            INSERT INTO expense_splits (id, expense_id, trip_id, member_id, share_amount, share_percentage)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), eid, tid, sp["member_id"], sp["share_amount"], sp["share_percentage"]),
        )

    payer_name = member_map[paid_by_member_id]
    log_trip_activity(
        conn,
        tid,
        user["id"],
        "expense_added",
        f"{payer_name} added {title} ({from_cents(amount_cents):.2f})",
        {"expense_id": eid, "amount": from_cents(amount_cents), "category": category},
    )

    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    return jsonify(build_trip_ledger(conn, trip_row, user["id"])), 201


@trips_bp.route("/api/trips/<tid>/expenses/<eid>", methods=["PATCH"])
@require_auth
def update_expense(conn, user, tid, eid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    existing = conn.execute("SELECT * FROM trip_expenses WHERE id = ? AND trip_id = ?", (eid, tid)).fetchone()
    if not existing:
        return error_response("Expense not found.", 404)

    data = request.get_json(silent=True) or {}
    title = (data.get("title") if "title" in data else existing["title"]).strip()
    category = (data.get("category") if "category" in data else existing["category"]).strip()
    expense_date = (data.get("expense_date") if "expense_date" in data else existing["expense_date"]).strip()
    paid_by_member_id = data.get("paid_by_member_id", existing["paid_by_member_id"])
    split_method = data.get("split_method", existing["split_method"])
    notes = (data.get("notes") if "notes" in data else (existing["notes"] or "")).strip()
    receipt_url = (data.get("receipt_url") if "receipt_url" in data else (existing["receipt_url"] or "")).strip()
    merchant_name = (data.get("merchant_name") if "merchant_name" in data else (existing["merchant_name"] or "")).strip()

    try:
        amount = float(data.get("amount", existing["amount"]))
    except (TypeError, ValueError):
        return error_response("Invalid expense amount.")

    if not title or not category or amount <= 0:
        return error_response("Title, category, and positive amount are required.")
    if receipt_url and not is_valid_url(receipt_url):
        return error_response("Invalid receipt image URL.")

    member_rows = conn.execute("SELECT id FROM trip_members WHERE trip_id = ?", (tid,)).fetchall()
    valid_ids = {r["id"] for r in member_rows}
    if paid_by_member_id not in valid_ids:
        return error_response("Invalid payer selected.")

    raw_splits = data.get("splits")
    if raw_splits is None:
        old_splits = conn.execute("SELECT member_id, share_amount, share_percentage FROM expense_splits WHERE expense_id = ?", (eid,)).fetchall()
        raw_splits = [dict(s) for s in old_splits]

    amount_cents = to_cents(amount)
    try:
        computed_splits = compute_splits(amount_cents, split_method, raw_splits, valid_ids)
    except ValueError as ve:
        return error_response(str(ve))

    conn.execute(
        """
        UPDATE trip_expenses
        SET title = ?, amount = ?, paid_by_member_id = ?, category = ?, expense_date = ?,
            split_method = ?, notes = ?, receipt_url = ?, merchant_name = ?, updated_at = ?
        WHERE id = ?
        """,
        (title, from_cents(amount_cents), paid_by_member_id, category, expense_date, split_method, notes or None, receipt_url or None, merchant_name or None, utc_now_iso(), eid),
    )

    conn.execute("DELETE FROM expense_splits WHERE expense_id = ?", (eid,))
    for sp in computed_splits:
        conn.execute(
            """
            INSERT INTO expense_splits (id, expense_id, trip_id, member_id, share_amount, share_percentage)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), eid, tid, sp["member_id"], sp["share_amount"], sp["share_percentage"]),
        )

    log_trip_activity(conn, tid, user["id"], "expense_updated", f"{user['display_name']} updated {title}")
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    return jsonify(build_trip_ledger(conn, trip_row, user["id"]))


@trips_bp.route("/api/trips/<tid>/expenses/<eid>", methods=["DELETE"])
@require_auth
def delete_expense(conn, user, tid, eid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    existing = conn.execute("SELECT * FROM trip_expenses WHERE id = ? AND trip_id = ?", (eid, tid)).fetchone()
    if not existing:
        return error_response("Expense not found.", 404)

    conn.execute("DELETE FROM trip_expenses WHERE id = ?", (eid,))
    log_trip_activity(conn, tid, user["id"], "expense_deleted", f"{user['display_name']} deleted expense '{existing['title']}'")
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    return jsonify(build_trip_ledger(conn, trip_row, user["id"]))


# ---------- SETTLEMENT ENDPOINTS ----------

@trips_bp.route("/api/trips/<tid>/settlements", methods=["POST"])
@require_auth
def record_settlement(conn, user, tid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)

    data = request.get_json(silent=True) or {}
    from_member_id = data.get("from_member_id")
    to_member_id = data.get("to_member_id")
    note = (data.get("note") or "").strip()

    try:
        amount = float(data.get("amount"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid settlement amount.")
    if amount <= 0:
        return error_response("Settlement amount must be greater than 0.")
    if not from_member_id or not to_member_id or from_member_id == to_member_id:
        return error_response("Please select distinct payer and receiver.")

    members = {
        r["id"]: r
        for r in conn.execute("SELECT * FROM trip_members WHERE trip_id = ?", (tid,)).fetchall()
    }
    if from_member_id not in members or to_member_id not in members:
        return error_response("Invalid trip participants for settlement.")

    sid = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO settlements (id, trip_id, from_member_id, to_member_id, amount, status, note, marked_paid_by, paid_at, created_at)
        VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?)
        """,
        (sid, tid, from_member_id, to_member_id, from_cents(to_cents(amount)), note or None, user["id"], now, now),
    )

    log_trip_activity(
        conn,
        tid,
        user["id"],
        "settlement_paid",
        f"{members[from_member_id]['display_name']} marked payment of {from_cents(to_cents(amount)):.2f} to {members[to_member_id]['display_name']} as paid",
    )

    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    receiver_m = members[to_member_id]
    payer_m = members[from_member_id]
    if receiver_m["user_id"] and receiver_m["user_id"] != user["id"]:
        create_notification(
            conn,
            receiver_m["user_id"],
            "settlement_paid",
            "Settlement Marked as Paid",
            f"{payer_m['display_name']} marked {from_cents(to_cents(amount)):.2f} as paid on {trip_row['name']}. Please confirm receipt.",
            f"/trips/{tid}",
        )
        if receiver_m["email"]:
            base_url = get_app_base_url()
            send_html_email(
                conn,
                recipient_email=receiver_m["email"],
                subject=f"Confirm {payer_m['display_name']}'s payment on {trip_row['name']} — LATER.",
                title="Payment Awaiting Your Confirmation",
                subtitle=trip_row["name"],
                body_paragraphs=[
                    f"Hi {receiver_m['display_name']},",
                    f"{payer_m['display_name']} marked a settlement payment of {from_cents(to_cents(amount)):.2f} ({trip_row['currency']}) as paid.",
                    "Open the trip in LATER. to confirm receipt and clear their balance.",
                ],
                cta_label="Confirm Receipt",
                cta_url=f"{base_url}/trips/{tid}",
                created_by=user["id"],
            )
    return jsonify(build_trip_ledger(conn, trip_row, user["id"])), 201


@trips_bp.route("/api/trips/<tid>/settlements/<sid>/confirm", methods=["POST"])
@require_auth
def confirm_settlement(conn, user, tid, sid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    s = conn.execute("SELECT * FROM settlements WHERE id = ? AND trip_id = ?", (sid, tid)).fetchone()
    if not s:
        return error_response("Settlement record not found.", 404)
    if s["status"] == "confirmed":
        return error_response("Settlement is already confirmed.", 409)

    receiver = conn.execute("SELECT * FROM trip_members WHERE id = ?", (s["to_member_id"],)).fetchone()
    payer = conn.execute("SELECT * FROM trip_members WHERE id = ?", (s["from_member_id"],)).fetchone()

    # Registered receiver must confirm receipt themselves; manual non-registered receiver can be confirmed by creator
    if receiver["user_id"]:
        if receiver["user_id"] != user["id"]:
            return error_response(f"Only {receiver['display_name']} (the receiver) can confirm receipt.", 403)
    else:
        if trip_row["created_by"] != user["id"]:
            return error_response("Only the trip creator can confirm receipt for a manual participant.", 403)

    conn.execute(
        "UPDATE settlements SET status = 'confirmed', confirmed_by = ?, confirmed_at = ? WHERE id = ?",
        (user["id"], utc_now_iso(), sid),
    )

    log_trip_activity(
        conn,
        tid,
        user["id"],
        "settlement_confirmed",
        f"{receiver['display_name']} confirmed receiving {s['amount']:.2f} from {payer['display_name']}",
    )
    if payer["user_id"] and payer["user_id"] != user["id"]:
        create_notification(
            conn,
            payer["user_id"],
            "settlement_confirmed",
            "Payment Confirmed!",
            f"{receiver['display_name']} confirmed receiving {s['amount']:.2f} on {trip_row['name']}.",
            f"/trips/{tid}",
        )

    return jsonify(build_trip_ledger(conn, trip_row, user["id"]))


@trips_bp.route("/api/trips/<tid>/settlements/<sid>", methods=["DELETE"])
@require_auth
def delete_settlement(conn, user, tid, sid):
    if not is_trip_member(conn, tid, user["id"]):
        return error_response("Access denied.", 403)
    s = conn.execute("SELECT * FROM settlements WHERE id = ? AND trip_id = ?", (sid, tid)).fetchone()
    if not s:
        return error_response("Settlement not found.", 404)
    if s["status"] == "confirmed":
        return error_response("Confirmed settlements cannot be deleted.", 400)

    conn.execute("DELETE FROM settlements WHERE id = ?", (sid,))
    trip_row = conn.execute("SELECT * FROM trips WHERE id = ?", (tid,)).fetchone()
    return jsonify(build_trip_ledger(conn, trip_row, user["id"]))
