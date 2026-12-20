import html
import json
import os
import smtplib
import uuid
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from flask import Blueprint, jsonify, request

from auth_helpers import error_response, require_auth, utc_now_iso
from db import BASE_DIR

SMTP_CONFIG_FILE = os.path.join(BASE_DIR, ".smtp_config.json")

notifications_bp = Blueprint("notifications", __name__)


def get_smtp_config() -> dict:
    env_host = os.environ.get("LATER_SMTP_HOST", "").strip()
    if env_host:
        return {
            "host": env_host,
            "port": int(os.environ.get("LATER_SMTP_PORT", "587")),
            "user": os.environ.get("LATER_SMTP_USER", "").strip(),
            "password": os.environ.get("LATER_SMTP_PASS", ""),
            "from_email": os.environ.get("LATER_SMTP_FROM", "").strip() or os.environ.get("LATER_SMTP_USER", "").strip(),
            "use_tls": os.environ.get("LATER_SMTP_TLS", "true").lower() != "false",
        }
    if os.path.exists(SMTP_CONFIG_FILE):
        try:
            with open(SMTP_CONFIG_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                if data.get("host"):
                    return data
        except Exception:
            pass
    return {}


def get_app_base_url() -> str:
    env_url = os.environ.get("LATER_APP_URL", "").strip().rstrip("/")
    if env_url:
        return env_url
    try:
        if request and request.host_url:
            return request.host_url.rstrip("/")
    except RuntimeError:
        pass
    return "http://127.0.0.1:5050"


def render_later_html_email(
    title: str,
    subtitle: str,
    body_paragraphs: list[str],
    cta_label: str,
    cta_url: str,
    invite_code: str | None = None,
) -> tuple[str, str]:
    safe_title = html.escape(title)
    safe_sub = html.escape(subtitle)
    safe_cta_label = html.escape(cta_label)
    safe_cta_url = html.escape(cta_url)

    body_html = "".join(
        f'<p style="margin:0 0 14px;color:#D4D4D8;font-size:15px;line-height:1.6;">{html.escape(p)}</p>'
        for p in body_paragraphs
    )

    code_block = ""
    if invite_code:
        safe_code = html.escape(invite_code)
        code_block = f"""
        <div style="margin:18px 0;padding:14px 16px;background:#09090B;border:1px solid #29292F;border-radius:10px;text-align:center;">
          <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#A1A1AA;margin-bottom:4px;">Joining Code</div>
          <div style="font-family:monospace;font-size:18px;font-weight:700;letter-spacing:0.1em;color:#C4B5FD;">{safe_code}</div>
        </div>
        """

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#09090B;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#FAFAFA;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#09090B;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background-color:#18181B;border:1px solid #29292F;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:26px 28px 18px;border-bottom:1px solid #29292F;background:#111114;">
              <div style="font-size:22px;font-weight:800;letter-spacing:-0.04em;color:#FAFAFA;">LATER<span style="color:#8B5CF6;">.</span></div>
              <div style="font-size:12px;color:#71717A;margin-top:2px;">Want it now. Buy it later.</div>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 28px;">
              <h1 style="margin:0 0 6px;font-size:20px;font-weight:700;color:#FAFAFA;letter-spacing:-0.02em;">{safe_title}</h1>
              <div style="margin:0 0 18px;font-size:13.5px;color:#A1A1AA;">{safe_sub}</div>
              {body_html}
              {code_block}
              <div style="margin-top:22px;text-align:center;">
                <a href="{safe_cta_url}" style="display:inline-block;padding:12px 26px;background-color:#8B5CF6;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;border-radius:10px;">
                  {safe_cta_label}
                </a>
              </div>
              <p style="margin:20px 0 0;font-size:12px;color:#71717A;word-break:break-all;">
                Direct link: <a href="{safe_cta_url}" style="color:#60A5FA;text-decoration:underline;">{safe_cta_url}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px;border-top:1px solid #29292F;background:#111114;font-size:11.5px;color:#71717A;text-align:center;">
              Sent from LATER. — Private Shared Wishlist, Trip &amp; Expense Manager
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    plain_lines = [
        "LATER. — Want it now. Buy it later.",
        "",
        title,
        subtitle,
        "",
        *body_paragraphs,
        "",
        f"Joining Code: {invite_code}" if invite_code else "",
        f"{cta_label}: {cta_url}",
    ]
    text_doc = "\n".join(line for line in plain_lines if line is not None)
    return html_doc, text_doc


def create_notification(conn, user_id: str, ntype: str, title: str, message: str, link_route: str = "/dashboard") -> None:
    if not user_id:
        return
    conn.execute(
        """
        INSERT INTO notifications (id, user_id, type, title, message, link_route, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
        """,
        (str(uuid.uuid4()), user_id, ntype, title, message, link_route, utc_now_iso()),
    )


def send_html_email(
    conn,
    recipient_email: str,
    subject: str,
    title: str,
    subtitle: str,
    body_paragraphs: list[str],
    cta_label: str,
    cta_url: str,
    invite_code: str | None = None,
    created_by: str | None = None,
) -> dict:
    recipient = (recipient_email or "").strip().lower()
    if not recipient or "@" not in recipient:
        return {"status": "skipped", "error": "Invalid recipient email."}

    html_body, text_body = render_later_html_email(
        title=title,
        subtitle=subtitle,
        body_paragraphs=body_paragraphs,
        cta_label=cta_label,
        cta_url=cta_url,
        invite_code=invite_code,
    )

    cfg = {} if os.environ.get("LATER_DISABLE_SMTP") == "1" else get_smtp_config()
    status = "queued_no_smtp"
    error_msg = None

    if cfg.get("host") and cfg.get("user") and cfg.get("password"):
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = cfg.get("from_email") or cfg["user"]
        msg["To"] = recipient
        msg.attach(MIMEText(text_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))

        try:
            port = int(cfg.get("port") or 587)
            if port == 465:
                with smtplib.SMTP_SSL(cfg["host"], port, timeout=8) as server:
                    server.login(cfg["user"], cfg["password"])
                    server.sendmail(msg["From"], [recipient], msg.as_string())
            else:
                with smtplib.SMTP(cfg["host"], port, timeout=8) as server:
                    if cfg.get("use_tls", True):
                        server.starttls()
                    server.login(cfg["user"], cfg["password"])
                    server.sendmail(msg["From"], [recipient], msg.as_string())
            status = "sent"
        except Exception as exc:
            status = "failed"
            error_msg = str(exc)

    eid = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO email_outbox (id, recipient_email, subject, html_body, text_body, status, error_message, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (eid, recipient, subject, html_body, text_body, status, error_msg, created_by, now),
    )

    return {
        "id": eid,
        "recipient_email": recipient,
        "subject": subject,
        "status": status,
        "error": error_msg,
        "created_at": now,
    }


# ---------- API ROUTES ----------

@notifications_bp.route("/api/notifications", methods=["GET"])
@require_auth
def list_notifications(conn, user):
    rows = conn.execute(
        """
        SELECT * FROM notifications
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 30
        """,
        (user["id"],),
    ).fetchall()
    items = [dict(r) for r in rows]
    unread_count = sum(1 for i in items if not i["is_read"])
    return jsonify({"notifications": items, "unread_count": unread_count})


@notifications_bp.route("/api/notifications/<nid>/read", methods=["POST"])
@require_auth
def mark_notification_read(conn, user, nid):
    row = conn.execute("SELECT user_id FROM notifications WHERE id = ?", (nid,)).fetchone()
    if not row:
        return error_response("Notification not found.", 404)
    if row["user_id"] != user["id"]:
        return error_response("Access denied.", 403)
    conn.execute("UPDATE notifications SET is_read = 1 WHERE id = ?", (nid,))
    return jsonify({"ok": True})


@notifications_bp.route("/api/notifications/read-all", methods=["POST"])
@require_auth
def mark_all_notifications_read(conn, user):
    conn.execute("UPDATE notifications SET is_read = 1 WHERE user_id = ?", (user["id"],))
    return jsonify({"ok": True})


@notifications_bp.route("/api/emails/outbox", methods=["GET"])
@require_auth
def list_email_outbox(conn, user):
    rows = conn.execute(
        """
        SELECT id, recipient_email, subject, html_body, text_body, status, error_message, created_at
        FROM email_outbox
        WHERE created_by = ? OR LOWER(recipient_email) = ?
        ORDER BY created_at DESC
        LIMIT 30
        """,
        (user["id"], user["email"].lower()),
    ).fetchall()
    return jsonify({"emails": [dict(r) for r in rows]})


@notifications_bp.route("/api/emails/smtp-status", methods=["GET"])
@require_auth
def smtp_status(conn, user):
    cfg = get_smtp_config()
    configured = bool(cfg.get("host") and cfg.get("user") and cfg.get("password"))
    return jsonify({
        "configured": configured,
        "host": cfg.get("host", ""),
        "port": cfg.get("port", 587),
        "user": cfg.get("user", ""),
        "from_email": cfg.get("from_email", ""),
    })


@notifications_bp.route("/api/emails/smtp-config", methods=["PUT"])
@require_auth
def update_smtp_config(conn, user):
    data = request.get_json(silent=True) or {}
    if data.get("clear"):
        if os.path.exists(SMTP_CONFIG_FILE):
            os.remove(SMTP_CONFIG_FILE)
        return jsonify({"configured": False})

    host = (data.get("host") or "").strip()
    user_email = (data.get("user") or "").strip()
    password = data.get("password") or ""
    from_email = (data.get("from_email") or user_email).strip()
    try:
        port = int(data.get("port") or 587)
    except (TypeError, ValueError):
        return error_response("Invalid SMTP port.")

    if not host or not user_email:
        return error_response("SMTP host and username/email are required.")

    existing = get_smtp_config()
    final_password = password if password else existing.get("password", "")
    if not final_password:
        return error_response("SMTP password or App Password is required.")

    cfg = {
        "host": host,
        "port": port,
        "user": user_email,
        "password": final_password,
        "from_email": from_email,
        "use_tls": port != 465,
    }
    with open(SMTP_CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)

    return jsonify({
        "configured": True,
        "host": host,
        "port": port,
        "user": user_email,
        "from_email": from_email,
    })


@notifications_bp.route("/api/emails/test", methods=["POST"])
@require_auth
def send_test_email(conn, user):
    base_url = get_app_base_url()
    res = send_html_email(
        conn,
        recipient_email=user["email"],
        subject="LATER. — Test HTML Email",
        title="Your LATER. HTML Email is Ready",
        subtitle="Email delivery check",
        body_paragraphs=[
            f"Hi {user['display_name']},",
            "This is a test HTML email from LATER. Your trip and shared wishlist invitations will look just like this card.",
        ],
        cta_label="Open LATER.",
        cta_url=f"{base_url}/dashboard",
        created_by=user["id"],
    )
    return jsonify(res)
