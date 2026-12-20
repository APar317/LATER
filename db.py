import os
import re
import sqlite3
import secrets
import ssl
import string
import tempfile
from contextlib import contextmanager
from urllib.parse import unquote, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
IS_VERCEL = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))
DATA_DIR = tempfile.gettempdir() if (IS_VERCEL or not os.access(BASE_DIR, os.W_OK)) else BASE_DIR
DB_PATH = os.environ.get("LATER_DB_PATH", os.path.join(DATA_DIR, "later.db"))
DATABASE_URL = (os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL") or "").strip()

DEFAULT_CATEGORIES = [
    "Electronics",
    "Fashion",
    "Accessories",
    "Home",
    "Education",
    "Other",
]

AVATAR_COLORS = [
    "#8B5CF6",  # Electric Violet
    "#60A5FA",  # Soft Blue
    "#22C55E",  # Emerald
    "#F59E0B",  # Amber
    "#EC4899",  # Rose
    "#06B6D4",  # Cyan
]


def generate_invite_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    part = "".join(secrets.choice(alphabet) for _ in range(6))
    return f"LTR-{part}"


def generate_trip_invite_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    part = "".join(secrets.choice(alphabet) for _ in range(6))
    return f"TRP-{part}"


TRIP_EXPENSE_CATEGORIES = [
    "Hotel / Accommodation",
    "Food & Restaurants",
    "Transportation",
    "Fuel",
    "Shopping",
    "Activities & Entertainment",
    "Tickets & Bookings",
    "Other",
]

PERSONAL_EXPENSE_CATEGORIES = [
    {"name": "Food & Restaurants", "color": "#8B5CF6"},
    {"name": "Groceries", "color": "#22C55E"},
    {"name": "Transportation", "color": "#60A5FA"},
    {"name": "Petrol / Fuel", "color": "#F59E0B"},
    {"name": "Shopping", "color": "#EC4899"},
    {"name": "Electronics & Gadgets", "color": "#06B6D4"},
    {"name": "Education", "color": "#A78BFA"},
    {"name": "Entertainment", "color": "#F43F5E"},
    {"name": "Health & Personal Care", "color": "#10B981"},
    {"name": "Bills & Utilities", "color": "#3B82F6"},
    {"name": "Travel", "color": "#14B8A6"},
    {"name": "Rent & Accommodation", "color": "#6366F1"},
    {"name": "Other", "color": "#A1A1AA"},
]

PAYMENT_METHODS = [
    "UPI",
    "Cash",
    "Debit Card",
    "Credit Card",
    "Bank Transfer",
]

INCOME_SOURCES = [
    "Salary",
    "Internship Stipend",
    "Freelancing Income",
    "Business Income",
    "Allowance",
    "Other Income",
]


def _qmark_to_pct(sql: str) -> str:
    """Convert SQLite ? placeholders to %s outside single-quoted literals."""
    out = []
    in_quote = False
    i = 0
    while i < len(sql):
        ch = sql[i]
        if ch == "'":
            out.append(ch)
            if in_quote and i + 1 < len(sql) and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_quote = not in_quote
        elif ch == "?" and not in_quote:
            out.append("%s")
        elif ch == "%" and not in_quote:
            out.append("%%")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


class _PgCursorWrapper:
    def __init__(self, cur):
        self._cur = cur
        self._cols = [d[0] for d in cur.description] if cur.description else []

    def fetchone(self):
        row = self._cur.fetchone()
        if row is None:
            return None
        return dict(zip(self._cols, row))

    def fetchall(self):
        rows = self._cur.fetchall()
        return [dict(zip(self._cols, r)) for r in rows]


class _PgConnectionWrapper:
    def __init__(self, raw_conn):
        self._conn = raw_conn

    def execute(self, sql: str, params=()):
        cur = self._conn.cursor()
        pg_sql = _qmark_to_pct(sql)
        cur.execute(pg_sql, tuple(params) if params else ())
        return _PgCursorWrapper(cur)

    def executescript(self, ddl: str):
        pg_ddl = ddl.replace(
            "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
            "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",
        )
        cur = self._conn.cursor()
        for stmt in pg_ddl.split(";"):
            clean = "\n".join(
                line for line in stmt.splitlines() if not line.strip().startswith("--")
            ).strip()
            if clean:
                cur.execute(clean)

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        self._conn.close()


def _connect_postgres():
    import pg8000.dbapi

    parsed = urlparse(DATABASE_URL)
    host = parsed.hostname or "localhost"
    port = parsed.port or 5432
    database = (parsed.path or "/postgres").lstrip("/")
    user = unquote(parsed.username or "")
    password = unquote(parsed.password or "")

    use_ssl = host not in {"localhost", "127.0.0.1"} and "sslmode=disable" not in DATABASE_URL
    ssl_ctx = ssl.create_default_context() if use_ssl else None

    raw = pg8000.dbapi.connect(
        user=user,
        password=password,
        host=host,
        port=port,
        database=database,
        ssl_context=ssl_ctx,
        timeout=15,
    )
    return _PgConnectionWrapper(raw)


def get_connection():
    if DATABASE_URL:
        return _connect_postgres()
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    if not IS_VERCEL:
        try:
            conn.execute("PRAGMA journal_mode = WAL;")
        except sqlite3.OperationalError:
            pass
    return conn


@contextmanager
def db_session():
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                display_name TEXT NOT NULL,
                avatar_url TEXT,
                avatar_color TEXT NOT NULL DEFAULT '#8B5CF6',
                currency TEXT NOT NULL DEFAULT 'INR',
                theme TEXT NOT NULL DEFAULT 'obsidian',
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS shared_wishlists (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL DEFAULT 'Our Future Wishlist',
                invite_code TEXT NOT NULL UNIQUE,
                custom_categories_json TEXT NOT NULL DEFAULT '[]',
                created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS wishlist_members (
                id TEXT PRIMARY KEY,
                wishlist_id TEXT NOT NULL REFERENCES shared_wishlists(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
                joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                UNIQUE (wishlist_id, user_id)
            );

            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY,
                wishlist_id TEXT NOT NULL REFERENCES shared_wishlists(id) ON DELETE CASCADE,
                owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                brand TEXT NOT NULL,
                expected_price REAL NOT NULL CHECK (expected_price >= 0),
                category TEXT NOT NULL,
                image_url TEXT,
                purchase_url TEXT,
                priority TEXT NOT NULL DEFAULT 'Important' CHECK (priority IN ('Must Have', 'Important', 'Someday')),
                target_date TEXT,
                notes TEXT,
                quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
                store_name TEXT,
                status TEXT NOT NULL DEFAULT 'Want to Buy' CHECK (status IN ('Want to Buy', 'Saving', 'Purchased')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS purchase_records (
                id TEXT PRIMARY KEY,
                product_id TEXT NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
                wishlist_id TEXT NOT NULL REFERENCES shared_wishlists(id) ON DELETE CASCADE,
                purchased_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expected_price REAL NOT NULL,
                actual_price REAL NOT NULL CHECK (actual_price >= 0),
                purchase_date TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS savings_records (
                id TEXT PRIMARY KEY,
                product_id TEXT NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
                wishlist_id TEXT NOT NULL REFERENCES shared_wishlists(id) ON DELETE CASCADE,
                updated_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                amount_saved REAL NOT NULL DEFAULT 0 CHECK (amount_saved >= 0),
                note TEXT,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS comments (
                id TEXT PRIMARY KEY,
                product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                wishlist_id TEXT NOT NULL REFERENCES shared_wishlists(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                content TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS activity_logs (
                id TEXT PRIMARY KEY,
                wishlist_id TEXT NOT NULL REFERENCES shared_wishlists(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                action_type TEXT NOT NULL,
                target_type TEXT NOT NULL,
                target_id TEXT,
                description TEXT NOT NULL,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE INDEX IF NOT EXISTS idx_products_wishlist ON products(wishlist_id);
            CREATE INDEX IF NOT EXISTS idx_products_owner ON products(owner_id);
            CREATE INDEX IF NOT EXISTS idx_members_user ON wishlist_members(user_id);
            CREATE INDEX IF NOT EXISTS idx_comments_product ON comments(product_id);
            CREATE INDEX IF NOT EXISTS idx_activity_wishlist ON activity_logs(wishlist_id, created_at DESC);

            -- TRIPS & SHARED EXPENSE MANAGER TABLES
            CREATE TABLE IF NOT EXISTS trips (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                destination TEXT NOT NULL,
                start_date TEXT NOT NULL,
                end_date TEXT NOT NULL,
                currency TEXT NOT NULL DEFAULT 'INR',
                description TEXT,
                cover_image_url TEXT,
                invite_code TEXT NOT NULL UNIQUE,
                status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
                created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS trip_members (
                id TEXT PRIMARY KEY,
                trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
                user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
                display_name TEXT NOT NULL,
                email TEXT,
                avatar_url TEXT,
                avatar_color TEXT NOT NULL DEFAULT '#8B5CF6',
                role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('creator', 'member')),
                joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_members_unique_user
                ON trip_members(trip_id, user_id) WHERE user_id IS NOT NULL;

            CREATE TABLE IF NOT EXISTS trip_expenses (
                id TEXT PRIMARY KEY,
                trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                amount REAL NOT NULL CHECK (amount > 0),
                paid_by_member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE RESTRICT,
                category TEXT NOT NULL,
                expense_date TEXT NOT NULL,
                split_method TEXT NOT NULL DEFAULT 'equal' CHECK (split_method IN ('equal', 'custom', 'percentage')),
                notes TEXT,
                receipt_url TEXT,
                merchant_name TEXT,
                created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS expense_splits (
                id TEXT PRIMARY KEY,
                expense_id TEXT NOT NULL REFERENCES trip_expenses(id) ON DELETE CASCADE,
                trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
                member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE CASCADE,
                share_amount REAL NOT NULL CHECK (share_amount >= 0),
                share_percentage REAL
            );

            CREATE TABLE IF NOT EXISTS settlements (
                id TEXT PRIMARY KEY,
                trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
                from_member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE CASCADE,
                to_member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE CASCADE,
                amount REAL NOT NULL CHECK (amount > 0),
                status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('pending', 'paid', 'confirmed')),
                note TEXT,
                marked_paid_by TEXT REFERENCES users(id) ON DELETE SET NULL,
                confirmed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
                paid_at TEXT,
                confirmed_at TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS trip_activity_logs (
                id TEXT PRIMARY KEY,
                trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                action_type TEXT NOT NULL,
                description TEXT NOT NULL,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE INDEX IF NOT EXISTS idx_trip_members_trip ON trip_members(trip_id);
            CREATE INDEX IF NOT EXISTS idx_trip_expenses_trip ON trip_expenses(trip_id, expense_date DESC);
            CREATE INDEX IF NOT EXISTS idx_expense_splits_expense ON expense_splits(expense_id);
            CREATE INDEX IF NOT EXISTS idx_settlements_trip ON settlements(trip_id);
            CREATE INDEX IF NOT EXISTS idx_trip_activity_trip ON trip_activity_logs(trip_id, created_at DESC);

            -- PERSONAL EXPENSE TRACKER & BUDGET MANAGER TABLES
            CREATE TABLE IF NOT EXISTS personal_expense_categories (
                id TEXT PRIMARY KEY,
                user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                color TEXT NOT NULL DEFAULT '#8B5CF6',
                is_default INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS personal_expenses (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                amount REAL NOT NULL CHECK (amount > 0),
                purchase_date TEXT NOT NULL,
                category TEXT NOT NULL,
                payment_method TEXT NOT NULL,
                brand_name TEXT,
                merchant_name TEXT,
                description TEXT,
                quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
                receipt_url TEXT,
                notes TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS monthly_budgets (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                month_key TEXT NOT NULL,
                monthly_limit REAL NOT NULL DEFAULT 0 CHECK (monthly_limit >= 0),
                weekly_limit REAL NOT NULL DEFAULT 0 CHECK (weekly_limit >= 0),
                daily_target REAL NOT NULL DEFAULT 0 CHECK (daily_target >= 0),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                UNIQUE (user_id, month_key)
            );

            CREATE TABLE IF NOT EXISTS category_budgets (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                month_key TEXT NOT NULL,
                category TEXT NOT NULL,
                budget_limit REAL NOT NULL DEFAULT 0 CHECK (budget_limit >= 0),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                UNIQUE (user_id, month_key, category)
            );

            CREATE TABLE IF NOT EXISTS income_records (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                source TEXT NOT NULL,
                amount REAL NOT NULL CHECK (amount > 0),
                date_received TEXT NOT NULL,
                payment_method TEXT NOT NULL DEFAULT 'Bank Transfer',
                notes TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS savings_goals (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                target_amount REAL NOT NULL CHECK (target_amount > 0),
                target_date TEXT,
                notes TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS savings_contributions (
                id TEXT PRIMARY KEY,
                goal_id TEXT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                amount REAL NOT NULL CHECK (amount > 0),
                contribution_date TEXT NOT NULL,
                notes TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE INDEX IF NOT EXISTS idx_personal_exp_user_date ON personal_expenses(user_id, purchase_date DESC);
            CREATE INDEX IF NOT EXISTS idx_personal_exp_user_cat ON personal_expenses(user_id, category);
            CREATE INDEX IF NOT EXISTS idx_income_user_date ON income_records(user_id, date_received DESC);
            CREATE INDEX IF NOT EXISTS idx_savings_contrib_goal ON savings_contributions(goal_id);

            -- NOTIFICATIONS & HTML EMAIL OUTBOX
            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                type TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                link_route TEXT NOT NULL DEFAULT '/dashboard',
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE TABLE IF NOT EXISTS email_outbox (
                id TEXT PRIMARY KEY,
                recipient_email TEXT NOT NULL,
                subject TEXT NOT NULL,
                html_body TEXT NOT NULL,
                text_body TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued_no_smtp',
                error_message TEXT,
                created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            );

            CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_email_outbox_created ON email_outbox(created_at DESC);
            """
        )

        # Seed default personal expense categories idempotently
        for idx, cat in enumerate(PERSONAL_EXPENSE_CATEGORIES):
            cid = f"default-cat-{idx+1}"
            if DATABASE_URL:
                conn.execute(
                    """
                    INSERT INTO personal_expense_categories (id, user_id, name, color, is_default)
                    VALUES (?, NULL, ?, ?, 1)
                    ON CONFLICT (id) DO NOTHING
                    """,
                    (cid, cat["name"], cat["color"]),
                )
            else:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO personal_expense_categories (id, user_id, name, color, is_default)
                    VALUES (?, NULL, ?, ?, 1)
                    """,
                    (cid, cat["name"], cat["color"]),
                )
