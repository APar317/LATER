from datetime import datetime, timezone
from functools import wraps
from urllib.parse import urlparse

from flask import jsonify, session

from db import db_session


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def error_response(message: str, status_code: int = 400):
    return jsonify({"error": message}), status_code


def is_valid_url(url: str) -> bool:
    if not url:
        return True
    if url.startswith("/uploads/"):
        return True
    try:
        parsed = urlparse(url)
        return parsed.scheme in {"http", "https"} and bool(parsed.netloc)
    except Exception:
        return False


def get_current_user(conn):
    user_id = session.get("user_id")
    if not user_id:
        return None
    row = conn.execute(
        "SELECT id, email, display_name, avatar_url, avatar_color, currency, theme, created_at FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()
    return dict(row) if row else None


def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        with db_session() as conn:
            user = get_current_user(conn)
            if not user:
                return error_response("Authentication required. Please sign in.", 401)
            return fn(conn, user, *args, **kwargs)

    return wrapper
