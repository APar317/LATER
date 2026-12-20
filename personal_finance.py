import calendar
import csv
import io
import uuid
from datetime import date, datetime, timedelta
from xml.sax.saxutils import escape as xml_escape

from flask import Blueprint, Response, jsonify, request

from auth_helpers import error_response, is_valid_url, require_auth, utc_now_iso
from db import INCOME_SOURCES, PAYMENT_METHODS, PERSONAL_EXPENSE_CATEGORIES

pf_bp = Blueprint("personal_finance", __name__)


def to_cents(val) -> int:
    return int(round(float(val) * 100))


def from_cents(cents: int) -> float:
    return round(cents / 100.0, 2)


def parse_date_safe(s: str, fallback: date | None = None) -> date | None:
    try:
        return datetime.strptime((s or "").strip(), "%Y-%m-%d").date()
    except Exception:
        return fallback


def resolve_period_dates(period: str, start_str: str = "", end_str: str = "", ref_date: date | None = None):
    today = ref_date or datetime.now().date()
    p = (period or "month").lower()

    if p == "today":
        return today, today, 1
    if p == "week":
        week_start = today - timedelta(days=today.weekday())
        week_end = week_start + timedelta(days=6)
        elapsed = max(1, (today - week_start).days + 1)
        return week_start, week_end, elapsed
    if p == "year":
        y_start = date(today.year, 1, 1)
        y_end = date(today.year, 12, 31)
        elapsed = max(1, (today - y_start).days + 1)
        return y_start, y_end, elapsed
    if p == "custom":
        sd = parse_date_safe(start_str)
        ed = parse_date_safe(end_str)
        if not sd or not ed:
            raise ValueError("Please provide valid start and end dates for custom range.")
        if ed < sd:
            raise ValueError("End date cannot be earlier than start date.")
        elapsed = max(1, (min(today, ed) - sd).days + 1) if sd <= today else max(1, (ed - sd).days + 1)
        return sd, ed, elapsed

    # Default: month
    m_start = date(today.year, today.month, 1)
    last_day = calendar.monthrange(today.year, today.month)[1]
    m_end = date(today.year, today.month, last_day)
    elapsed = max(1, today.day)
    return m_start, m_end, elapsed


def get_user_categories(conn, user_id: str) -> list[dict]:
    rows = conn.execute(
        """
        SELECT id, name, color, is_default
        FROM personal_expense_categories
        WHERE is_default = 1 OR user_id = ?
        ORDER BY is_default DESC, name ASC
        """,
        (user_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def compute_alert_level(spent_cents: int, limit_cents: int) -> tuple[float, str]:
    if limit_cents <= 0:
        return 0.0, "unset"
    pct = round((spent_cents / limit_cents) * 100.0, 1)
    if pct >= 100.0:
        return pct, "exceeded"
    if pct >= 90.0:
        return pct, "critical"
    if pct >= 75.0:
        return pct, "warning"
    return pct, "ok"


def build_budget_summary(conn, user_id: str, month_key: str) -> dict:
    mb_row = conn.execute(
        "SELECT * FROM monthly_budgets WHERE user_id = ? AND month_key = ?",
        (user_id, month_key),
    ).fetchone()
    monthly_limit = float(mb_row["monthly_limit"]) if mb_row else 0.0
    weekly_limit = float(mb_row["weekly_limit"]) if mb_row else 0.0
    daily_target = float(mb_row["daily_target"]) if mb_row else 0.0

    # Strictly sum personal_expenses once for overall expenditure (never sum category allocations!)
    exp_rows = conn.execute(
        """
        SELECT category, amount, purchase_date
        FROM personal_expenses
        WHERE user_id = ? AND substr(purchase_date, 1, 7) = ?
        """,
        (user_id, month_key),
    ).fetchall()

    overall_spent_cents = 0
    cat_spent_cents = {}
    for r in exp_rows:
        c = to_cents(r["amount"])
        overall_spent_cents += c
        cat_spent_cents[r["category"]] = cat_spent_cents.get(r["category"], 0) + c

    cb_rows = conn.execute(
        "SELECT category, budget_limit FROM category_budgets WHERE user_id = ? AND month_key = ?",
        (user_id, month_key),
    ).fetchall()
    cat_limits = {r["category"]: float(r["budget_limit"]) for r in cb_rows}

    categories = get_user_categories(conn, user_id)
    all_cat_names = [c["name"] for c in categories]
    for c_name in list(cat_limits.keys()) + list(cat_spent_cents.keys()):
        if c_name not in all_cat_names:
            all_cat_names.append(c_name)

    cat_color_map = {c["name"]: c["color"] for c in categories}
    category_items = []
    allocated_sum_cents = 0

    for c_name in all_cat_names:
        lim = cat_limits.get(c_name, 0.0)
        lim_c = to_cents(lim)
        sp_c = cat_spent_cents.get(c_name, 0)
        allocated_sum_cents += lim_c
        pct, alert = compute_alert_level(sp_c, lim_c)
        if lim_c > 0 or sp_c > 0:
            category_items.append({
                "category": c_name,
                "color": cat_color_map.get(c_name, "#8B5CF6"),
                "budget_limit": from_cents(lim_c),
                "spent": from_cents(sp_c),
                "remaining": from_cents(lim_c - sp_c),
                "percent_used": pct,
                "alert_level": alert,
            })

    # Include all available categories in editable list too
    editable_categories = [
        {
            "category": c_name,
            "color": cat_color_map.get(c_name, "#8B5CF6"),
            "budget_limit": cat_limits.get(c_name, 0.0),
            "spent": from_cents(cat_spent_cents.get(c_name, 0)),
            "remaining": from_cents(to_cents(cat_limits.get(c_name, 0.0)) - cat_spent_cents.get(c_name, 0)),
            "percent_used": compute_alert_level(cat_spent_cents.get(c_name, 0), to_cents(cat_limits.get(c_name, 0.0)))[0],
            "alert_level": compute_alert_level(cat_spent_cents.get(c_name, 0), to_cents(cat_limits.get(c_name, 0.0)))[1],
        }
        for c_name in all_cat_names
    ]

    m_lim_c = to_cents(monthly_limit)
    m_pct, m_alert = compute_alert_level(overall_spent_cents, m_lim_c)

    alerts = []
    if m_alert in {"warning", "critical", "exceeded"}:
        alerts.append({
            "scope": "Overall Monthly Budget",
            "level": m_alert,
            "percent": m_pct,
            "message": (
                f"You exceeded your monthly budget ({m_pct}% used)."
                if m_alert == "exceeded"
                else f"You have used {m_pct}% of your monthly budget."
            ),
        })
    for ci in category_items:
        if ci["alert_level"] in {"warning", "critical", "exceeded"}:
            alerts.append({
                "scope": ci["category"],
                "level": ci["alert_level"],
                "percent": ci["percent_used"],
                "message": (
                    f"{ci['category']} budget exceeded ({ci['percent_used']}% used)."
                    if ci["alert_level"] == "exceeded"
                    else f"{ci['category']} budget is at {ci['percent_used']}% used."
                ),
            })

    return {
        "month_key": month_key,
        "monthly_limit": from_cents(m_lim_c),
        "weekly_limit": weekly_limit,
        "daily_target": daily_target,
        "overall_spent": from_cents(overall_spent_cents),
        "overall_remaining": from_cents(m_lim_c - overall_spent_cents) if m_lim_c > 0 else 0.0,
        "overall_percent_used": m_pct,
        "overall_alert_level": m_alert,
        "total_allocated_categories": from_cents(allocated_sum_cents),
        "active_category_budgets": category_items,
        "editable_categories": editable_categories,
        "alerts": alerts,
    }


def format_month_offset(dt: date, delta_months: int) -> str:
    y = dt.year
    m = dt.month + delta_months
    while m <= 0:
        m += 12
        y -= 1
    while m > 12:
        m -= 12
        y += 1
    return f"{y:04d}-{m:02d}"


def build_analytics_and_insights(conn, user_id: str, ref_date: date | None = None, currency: str = "INR") -> dict:
    today = ref_date or datetime.now().date()
    cur_month = today.strftime("%Y-%m")
    prev_month = format_month_offset(today, -1)

    this_week_start = today - timedelta(days=today.weekday())
    this_week_end = this_week_start + timedelta(days=6)
    last_week_start = this_week_start - timedelta(days=7)
    last_week_end = this_week_start - timedelta(days=1)

    all_expenses = conn.execute(
        "SELECT * FROM personal_expenses WHERE user_id = ? ORDER BY purchase_date DESC, created_at DESC",
        (user_id,),
    ).fetchall()
    all_income = conn.execute(
        "SELECT * FROM income_records WHERE user_id = ? ORDER BY date_received DESC",
        (user_id,),
    ).fetchall()

    total_income_cents = sum(to_cents(r["amount"]) for r in all_income)
    total_expenses_all_cents = sum(to_cents(r["amount"]) for r in all_expenses)

    this_month_cents = 0
    last_month_cents = 0
    this_week_cents = 0
    last_week_cents = 0

    cat_this_month_cents = {}
    cat_last_month_cents = {}
    daily_this_month_cents = {}
    monthly_trend_cents = {}

    for i in range(5, -1, -1):
        mk = format_month_offset(today, -i)
        monthly_trend_cents[mk] = 0

    cur_month_items = []
    for r in all_expenses:
        amt_c = to_cents(r["amount"])
        pdate = r["purchase_date"]
        mk = pdate[:7]
        if mk in monthly_trend_cents:
            monthly_trend_cents[mk] += amt_c

        if mk == cur_month:
            this_month_cents += amt_c
            cur_month_items.append(dict(r))
            cat_this_month_cents[r["category"]] = cat_this_month_cents.get(r["category"], 0) + amt_c
            daily_this_month_cents[pdate] = daily_this_month_cents.get(pdate, 0) + amt_c
        elif mk == prev_month:
            last_month_cents += amt_c
            cat_last_month_cents[r["category"]] = cat_last_month_cents.get(r["category"], 0) + amt_c

        dt = parse_date_safe(pdate)
        if dt:
            if this_week_start <= dt <= this_week_end:
                this_week_cents += amt_c
            elif last_week_start <= dt <= last_week_end:
                last_week_cents += amt_c

    cats_meta = {c["name"]: c["color"] for c in get_user_categories(conn, user_id)}
    category_breakdown = sorted(
        [
            {
                "category": k,
                "amount": from_cents(v),
                "color": cats_meta.get(k, "#8B5CF6"),
                "percent": round((v / this_month_cents) * 100.0, 1) if this_month_cents > 0 else 0.0,
            }
            for k, v in cat_this_month_cents.items()
        ],
        key=lambda x: x["amount"],
        reverse=True,
    )

    monthly_trend = [{"month": k, "amount": from_cents(v)} for k, v in monthly_trend_cents.items()]
    daily_trend = sorted(
        [{"date": k, "amount": from_cents(v)} for k, v in daily_this_month_cents.items()],
        key=lambda x: x["date"],
    )

    top_5_expenses = sorted(
        [dict(r) for r in all_expenses],
        key=lambda x: float(x["amount"]),
        reverse=True,
    )[:5]

    budget_info = build_budget_summary(conn, user_id, cur_month)
    avg_daily_month = from_cents(this_month_cents // max(1, today.day))

    def pct_delta(curr, prev):
        if prev <= 0:
            return None
        return round(((curr - prev) / prev) * 100.0, 1)

    month_delta_pct = pct_delta(this_month_cents, last_month_cents)
    week_delta_pct = pct_delta(this_week_cents, last_week_cents)

    # Smart Spending Insights (only generated with real data!)
    insights = []
    if len(cur_month_items) > 0:
        top_cat = category_breakdown[0]
        insights.append({
            "type": "info",
            "title": f"Top Category: {top_cat['category']}",
            "message": f"You spent {top_cat['amount']:.2f} ({top_cat['percent']}% of monthly spend) on {top_cat['category']} this month.",
            "amount": top_cat["amount"],
            "category": top_cat["category"],
        })

        # Check category MoM increases/decreases where both months have data
        for cat, curr_c in cat_this_month_cents.items():
            prev_c = cat_last_month_cents.get(cat, 0)
            if prev_c > 0:
                change = round(((curr_c - prev_c) / prev_c) * 100.0, 1)
                if abs(change) >= 5.0:
                    direction = "increased" if change > 0 else "decreased"
                    insights.append({
                        "type": "warning" if change > 15 else "info",
                        "title": f"{cat} {direction}",
                        "message": f"Your {cat} expenses {direction} by {abs(change)}% compared to last month.",
                    })

        insights.append({
            "type": "info",
            "title": "Average Daily Pace",
            "message": f"Your average daily spending this month is {avg_daily_month:.2f}.",
            "amount": avg_daily_month,
        })

        if budget_info["monthly_limit"] > 0:
            rem = budget_info["overall_remaining"]
            if rem >= 0:
                insights.append({
                    "type": "warning" if budget_info["overall_percent_used"] >= 75 else "success",
                    "title": "Monthly Budget Status",
                    "message": f"You have {rem:.2f} remaining in your monthly budget ({budget_info['overall_percent_used']}% used).",
                    "amount": rem,
                })
            else:
                insights.append({
                    "type": "warning",
                    "title": "Monthly Budget Exceeded",
                    "message": f"You exceeded your planned monthly budget by {abs(rem):.2f}. Consider pausing discretionary purchases.",
                    "amount": abs(rem),
                })

        for al in budget_info["alerts"]:
            if al["scope"] != "Overall Monthly Budget":
                insights.append({
                    "type": "warning",
                    "title": f"{al['scope']} Budget Alert",
                    "message": al["message"],
                })

    return {
        "category_breakdown": category_breakdown,
        "monthly_trend": monthly_trend,
        "daily_trend": daily_trend,
        "top_5_expenses": top_5_expenses,
        "comparisons": {
            "this_month": from_cents(this_month_cents),
            "last_month": from_cents(last_month_cents),
            "month_change_percent": month_delta_pct,
            "this_week": from_cents(this_week_cents),
            "last_week": from_cents(last_week_cents),
            "week_change_percent": week_delta_pct,
            "actual_spending": from_cents(this_month_cents),
            "planned_budget": budget_info["monthly_limit"],
        },
        "financial_summary": {
            "total_income": from_cents(total_income_cents),
            "total_expenses": from_cents(total_expenses_all_cents),
            "savings_balance": from_cents(total_income_cents - total_expenses_all_cents),
            "this_month_expenses": from_cents(this_month_cents),
            "highest_category": category_breakdown[0]["category"] if category_breakdown else None,
            "highest_category_amount": category_breakdown[0]["amount"] if category_breakdown else 0.0,
            "average_daily_spending": avg_daily_month,
        },
        "insights": insights,
    }


# ---------- ROUTES ----------

@pf_bp.route("/api/personal/dashboard", methods=["GET"])
@require_auth
def get_personal_dashboard(conn, user):
    period = request.args.get("period", "month")
    start_str = request.args.get("start_date", "")
    end_str = request.args.get("end_date", "")
    ref_str = request.args.get("ref_date", "")
    ref_date = parse_date_safe(ref_str, datetime.now().date())

    try:
        p_start, p_end, elapsed_days = resolve_period_dates(period, start_str, end_str, ref_date)
    except ValueError as ve:
        return error_response(str(ve))

    s_iso = p_start.strftime("%Y-%m-%d")
    e_iso = p_end.strftime("%Y-%m-%d")
    cur_month = ref_date.strftime("%Y-%m")

    period_rows = conn.execute(
        """
        SELECT * FROM personal_expenses
        WHERE user_id = ? AND purchase_date >= ? AND purchase_date <= ?
        ORDER BY purchase_date DESC, created_at DESC
        """,
        (user["id"], s_iso, e_iso),
    ).fetchall()

    period_expenses = [dict(r) for r in period_rows]
    period_total_cents = sum(to_cents(r["amount"]) for r in period_expenses)
    avg_daily = from_cents(period_total_cents // max(1, elapsed_days))

    budget_info = build_budget_summary(conn, user["id"], cur_month)
    analytics = build_analytics_and_insights(conn, user["id"], ref_date, user.get("currency", "INR"))

    return jsonify({
        "period": period,
        "start_date": s_iso,
        "end_date": e_iso,
        "summary": {
            "total_expenses": from_cents(period_total_cents),
            "monthly_budget": budget_info["monthly_limit"],
            "remaining_budget": budget_info["overall_remaining"],
            "monthly_spent": budget_info["overall_spent"],
            "monthly_percent_used": budget_info["overall_percent_used"],
            "monthly_alert_level": budget_info["overall_alert_level"],
            "total_transactions": len(period_expenses),
            "average_daily_spending": avg_daily,
        },
        "recent_expenses": period_expenses[:12],
        "budgets": budget_info,
        "analytics": analytics,
        "categories": get_user_categories(conn, user["id"]),
        "payment_methods": PAYMENT_METHODS,
        "income_sources": INCOME_SOURCES,
    })


@pf_bp.route("/api/personal/expenses", methods=["GET"])
@require_auth
def list_personal_expenses(conn, user):
    category = (request.args.get("category") or "").strip()
    start_date = (request.args.get("start_date") or "").strip()
    end_date = (request.args.get("end_date") or "").strip()
    exact_date = (request.args.get("date") or "").strip()
    search = (request.args.get("search") or "").strip().lower()
    sort = request.args.get("sort", "newest")

    query = "SELECT * FROM personal_expenses WHERE user_id = ?"
    params = [user["id"]]

    if category and category != "all":
        query += " AND category = ?"
        params.append(category)
    if exact_date:
        query += " AND purchase_date = ?"
        params.append(exact_date)
    else:
        if start_date:
            query += " AND purchase_date >= ?"
            params.append(start_date)
        if end_date:
            query += " AND purchase_date <= ?"
            params.append(end_date)

    rows = conn.execute(query, params).fetchall()
    items = [dict(r) for r in rows]

    if search:
        items = [
            x
            for x in items
            if search in f"{x['name']} {x['category']} {x.get('merchant_name') or ''} {x.get('brand_name') or ''} {x.get('notes') or ''} {x.get('description') or ''}".lower()
        ]

    if sort == "oldest":
        items.sort(key=lambda x: (x["purchase_date"], x["created_at"]))
    elif sort == "amount_desc":
        items.sort(key=lambda x: (float(x["amount"]), x["purchase_date"]), reverse=True)
    elif sort == "amount_asc":
        items.sort(key=lambda x: (float(x["amount"]), x["purchase_date"]))
    else:
        items.sort(key=lambda x: (x["purchase_date"], x["created_at"]), reverse=True)

    total_cents = sum(to_cents(x["amount"]) for x in items)
    return jsonify({
        "expenses": items,
        "total_amount": from_cents(total_cents),
        "count": len(items),
        "categories": get_user_categories(conn, user["id"]),
        "payment_methods": PAYMENT_METHODS,
    })


@pf_bp.route("/api/personal/expenses", methods=["POST"])
@require_auth
def create_personal_expense(conn, user):
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    purchase_date = (data.get("purchase_date") or "").strip()
    category = (data.get("category") or "").strip()
    payment_method = (data.get("payment_method") or "").strip()
    brand_name = (data.get("brand_name") or "").strip()
    merchant_name = (data.get("merchant_name") or "").strip()
    description = (data.get("description") or "").strip()
    receipt_url = (data.get("receipt_url") or "").strip()
    notes = (data.get("notes") or "").strip()

    try:
        amount = float(data.get("amount"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid expense amount.")
    try:
        quantity = int(data.get("quantity") or 1)
    except (TypeError, ValueError):
        return error_response("Quantity must be a whole number.")

    if not name:
        return error_response("Expense name is required.")
    if amount <= 0:
        return error_response("Amount must be greater than 0.")
    if not parse_date_safe(purchase_date):
        return error_response("Please select a valid purchase date (YYYY-MM-DD).")
    if not category:
        return error_response("Please select an expense category.")
    if not payment_method:
        return error_response("Please select a payment method.")
    if quantity < 1:
        return error_response("Quantity must be at least 1.")
    if receipt_url and not is_valid_url(receipt_url):
        return error_response("Invalid receipt image URL.")

    # Auto-register custom category if user typed a new one
    existing_cats = {c["name"] for c in get_user_categories(conn, user["id"])}
    if category not in existing_cats:
        conn.execute(
            "INSERT INTO personal_expense_categories (id, user_id, name, color, is_default, created_at) VALUES (?, ?, ?, '#8B5CF6', 0, ?)",
            (str(uuid.uuid4()), user["id"], category, utc_now_iso()),
        )

    eid = str(uuid.uuid4())
    now = utc_now_iso()
    amt_val = from_cents(to_cents(amount))

    conn.execute(
        """
        INSERT INTO personal_expenses (
            id, user_id, name, amount, purchase_date, category, payment_method,
            brand_name, merchant_name, description, quantity, receipt_url, notes,
            created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            eid,
            user["id"],
            name,
            amt_val,
            purchase_date,
            category,
            payment_method,
            brand_name or None,
            merchant_name or None,
            description or None,
            quantity,
            receipt_url or None,
            notes or None,
            now,
            now,
        ),
    )

    created = dict(conn.execute("SELECT * FROM personal_expenses WHERE id = ?", (eid,)).fetchone())
    month_budget = build_budget_summary(conn, user["id"], purchase_date[:7])
    return jsonify({"expense": created, "budget_alerts": month_budget["alerts"]}), 201


@pf_bp.route("/api/personal/expenses/<eid>", methods=["PATCH"])
@require_auth
def update_personal_expense(conn, user, eid):
    existing = conn.execute("SELECT * FROM personal_expenses WHERE id = ?", (eid,)).fetchone()
    if not existing:
        return error_response("Expense not found.", 404)
    if existing["user_id"] != user["id"]:
        return error_response("Access denied.", 403)

    data = request.get_json(silent=True) or {}
    name = (data.get("name") if "name" in data else existing["name"]).strip()
    purchase_date = (data.get("purchase_date") if "purchase_date" in data else existing["purchase_date"]).strip()
    category = (data.get("category") if "category" in data else existing["category"]).strip()
    payment_method = (data.get("payment_method") if "payment_method" in data else existing["payment_method"]).strip()
    brand_name = (data.get("brand_name") if "brand_name" in data else (existing["brand_name"] or "")).strip()
    merchant_name = (data.get("merchant_name") if "merchant_name" in data else (existing["merchant_name"] or "")).strip()
    description = (data.get("description") if "description" in data else (existing["description"] or "")).strip()
    receipt_url = (data.get("receipt_url") if "receipt_url" in data else (existing["receipt_url"] or "")).strip()
    notes = (data.get("notes") if "notes" in data else (existing["notes"] or "")).strip()

    try:
        amount = float(data.get("amount", existing["amount"]))
        quantity = int(data.get("quantity", existing["quantity"]))
    except (TypeError, ValueError):
        return error_response("Invalid amount or quantity.")

    if not name or amount <= 0 or not parse_date_safe(purchase_date) or not category or not payment_method:
        return error_response("Name, positive amount, valid date, category, and payment method are required.")
    if receipt_url and not is_valid_url(receipt_url):
        return error_response("Invalid receipt image URL.")

    conn.execute(
        """
        UPDATE personal_expenses
        SET name = ?, amount = ?, purchase_date = ?, category = ?, payment_method = ?,
            brand_name = ?, merchant_name = ?, description = ?, quantity = ?,
            receipt_url = ?, notes = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            name,
            from_cents(to_cents(amount)),
            purchase_date,
            category,
            payment_method,
            brand_name or None,
            merchant_name or None,
            description or None,
            max(1, quantity),
            receipt_url or None,
            notes or None,
            utc_now_iso(),
            eid,
        ),
    )

    updated = dict(conn.execute("SELECT * FROM personal_expenses WHERE id = ?", (eid,)).fetchone())
    return jsonify({"expense": updated})


@pf_bp.route("/api/personal/expenses/<eid>", methods=["DELETE"])
@require_auth
def delete_personal_expense(conn, user, eid):
    existing = conn.execute("SELECT * FROM personal_expenses WHERE id = ?", (eid,)).fetchone()
    if not existing:
        return error_response("Expense not found.", 404)
    if existing["user_id"] != user["id"]:
        return error_response("Access denied.", 403)
    conn.execute("DELETE FROM personal_expenses WHERE id = ?", (eid,))
    return jsonify({"ok": True})


@pf_bp.route("/api/personal/categories", methods=["POST"])
@require_auth
def add_personal_category(conn, user):
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    color = (data.get("color") or "#8B5CF6").strip()
    if not name or len(name) > 40:
        return error_response("Category name must be 1-40 characters.")
    existing = {c["name"].lower() for c in get_user_categories(conn, user["id"])}
    if name.lower() in existing:
        return error_response("Category already exists.", 409)
    conn.execute(
        "INSERT INTO personal_expense_categories (id, user_id, name, color, is_default, created_at) VALUES (?, ?, ?, ?, 0, ?)",
        (str(uuid.uuid4()), user["id"], name, color, utc_now_iso()),
    )
    return jsonify({"categories": get_user_categories(conn, user["id"])}), 201


# ---------- BUDGET PLANNER ----------

@pf_bp.route("/api/personal/budgets", methods=["GET"])
@require_auth
def get_budgets(conn, user):
    month_key = (request.args.get("month") or datetime.now().strftime("%Y-%m")).strip()
    return jsonify(build_budget_summary(conn, user["id"], month_key))


@pf_bp.route("/api/personal/budgets", methods=["PUT"])
@require_auth
def save_budgets(conn, user):
    data = request.get_json(silent=True) or {}
    month_key = (data.get("month_key") or datetime.now().strftime("%Y-%m")).strip()
    if len(month_key) != 7 or month_key[4] != "-":
        return error_response("Month must be in YYYY-MM format.")

    try:
        monthly_limit = float(data.get("monthly_limit", 0) or 0)
        weekly_limit = float(data.get("weekly_limit", 0) or 0)
        daily_target = float(data.get("daily_target", 0) or 0)
    except (TypeError, ValueError):
        return error_response("Budget values must be valid numbers.")

    if monthly_limit < 0 or weekly_limit < 0 or daily_target < 0:
        return error_response("Budgets cannot be negative.")

    now = utc_now_iso()
    existing_mb = conn.execute(
        "SELECT id FROM monthly_budgets WHERE user_id = ? AND month_key = ?",
        (user["id"], month_key),
    ).fetchone()
    if existing_mb:
        conn.execute(
            """
            UPDATE monthly_budgets
            SET monthly_limit = ?, weekly_limit = ?, daily_target = ?, updated_at = ?
            WHERE id = ?
            """,
            (from_cents(to_cents(monthly_limit)), from_cents(to_cents(weekly_limit)), from_cents(to_cents(daily_target)), now, existing_mb["id"]),
        )
    else:
        conn.execute(
            """
            INSERT INTO monthly_budgets (id, user_id, month_key, monthly_limit, weekly_limit, daily_target, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), user["id"], month_key, from_cents(to_cents(monthly_limit)), from_cents(to_cents(weekly_limit)), from_cents(to_cents(daily_target)), now),
        )

    cat_budgets = data.get("category_budgets") or {}
    for cat_name, lim_val in cat_budgets.items():
        try:
            lim = float(lim_val or 0)
        except (TypeError, ValueError):
            return error_response(f"Invalid budget amount for {cat_name}.")
        if lim < 0:
            return error_response(f"Budget for {cat_name} cannot be negative.")
        ex_cb = conn.execute(
            "SELECT id FROM category_budgets WHERE user_id = ? AND month_key = ? AND category = ?",
            (user["id"], month_key, cat_name),
        ).fetchone()
        if ex_cb:
            conn.execute(
                "UPDATE category_budgets SET budget_limit = ?, updated_at = ? WHERE id = ?",
                (from_cents(to_cents(lim)), now, ex_cb["id"]),
            )
        elif lim > 0:
            conn.execute(
                """
                INSERT INTO category_budgets (id, user_id, month_key, category, budget_limit, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (str(uuid.uuid4()), user["id"], month_key, cat_name, from_cents(to_cents(lim)), now),
            )

    return jsonify(build_budget_summary(conn, user["id"], month_key))


# ---------- MY INCOME ----------

@pf_bp.route("/api/personal/income", methods=["GET"])
@require_auth
def list_income(conn, user):
    rows = conn.execute(
        "SELECT * FROM income_records WHERE user_id = ? ORDER BY date_received DESC, created_at DESC",
        (user["id"],),
    ).fetchall()
    records = [dict(r) for r in rows]
    total_income_cents = sum(to_cents(r["amount"]) for r in records)

    exp_row = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS total_exp FROM personal_expenses WHERE user_id = ?",
        (user["id"],),
    ).fetchone()
    total_expenses_cents = to_cents(exp_row["total_exp"] or 0)

    cur_month = datetime.now().strftime("%Y-%m")
    budget_info = build_budget_summary(conn, user["id"], cur_month)

    return jsonify({
        "income_records": records,
        "summary": {
            "total_income": from_cents(total_income_cents),
            "total_expenses": from_cents(total_expenses_cents),
            "remaining_balance": from_cents(total_income_cents - total_expenses_cents),
            "monthly_budget_remaining": budget_info["overall_remaining"],
            "monthly_budget_limit": budget_info["monthly_limit"],
        },
        "income_sources": INCOME_SOURCES,
        "payment_methods": PAYMENT_METHODS,
    })


@pf_bp.route("/api/personal/income", methods=["POST"])
@require_auth
def add_income(conn, user):
    data = request.get_json(silent=True) or {}
    source = (data.get("source") or "").strip()
    date_received = (data.get("date_received") or "").strip()
    payment_method = (data.get("payment_method") or "Bank Transfer").strip()
    notes = (data.get("notes") or "").strip()
    try:
        amount = float(data.get("amount"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid income amount.")

    if not source:
        return error_response("Income source is required.")
    if amount <= 0:
        return error_response("Income amount must be greater than 0.")
    if not parse_date_safe(date_received):
        return error_response("Please select a valid date received.")

    iid = str(uuid.uuid4())
    conn.execute(
        """
        INSERT INTO income_records (id, user_id, source, amount, date_received, payment_method, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (iid, user["id"], source, from_cents(to_cents(amount)), date_received, payment_method, notes or None, utc_now_iso()),
    )
    created = dict(conn.execute("SELECT * FROM income_records WHERE id = ?", (iid,)).fetchone())
    return jsonify({"income": created}), 201


@pf_bp.route("/api/personal/income/<iid>", methods=["DELETE"])
@require_auth
def delete_income(conn, user, iid):
    rec = conn.execute("SELECT * FROM income_records WHERE id = ?", (iid,)).fetchone()
    if not rec:
        return error_response("Income record not found.", 404)
    if rec["user_id"] != user["id"]:
        return error_response("Access denied.", 403)
    conn.execute("DELETE FROM income_records WHERE id = ?", (iid,))
    return jsonify({"ok": True})


# ---------- SAVINGS GOALS ----------

def fetch_goals(conn, user_id: str) -> list[dict]:
    goals = conn.execute(
        "SELECT * FROM savings_goals WHERE user_id = ? ORDER BY created_at DESC",
        (user_id,),
    ).fetchall()
    contribs = conn.execute(
        "SELECT * FROM savings_contributions WHERE user_id = ? ORDER BY contribution_date DESC, created_at DESC",
        (user_id,),
    ).fetchall()
    by_goal = {}
    for c in contribs:
        by_goal.setdefault(c["goal_id"], []).append(dict(c))

    result = []
    for g in goals:
        gd = dict(g)
        c_list = by_goal.get(gd["id"], [])
        saved_c = sum(to_cents(c["amount"]) for c in c_list)
        target_c = to_cents(gd["target_amount"])
        rem_c = max(0, target_c - saved_c)
        pct = min(100.0, round((saved_c / target_c) * 100.0, 1)) if target_c > 0 else 0.0
        gd["current_savings"] = from_cents(saved_c)
        gd["remaining_amount"] = from_cents(rem_c)
        gd["progress_percent"] = pct
        gd["contributions"] = c_list
        result.append(gd)
    return result


@pf_bp.route("/api/personal/goals", methods=["GET"])
@require_auth
def list_goals(conn, user):
    return jsonify({"goals": fetch_goals(conn, user["id"])})


@pf_bp.route("/api/personal/goals", methods=["POST"])
@require_auth
def create_goal(conn, user):
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    target_date = (data.get("target_date") or "").strip() or None
    notes = (data.get("notes") or "").strip()
    try:
        target_amount = float(data.get("target_amount"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid target amount.")

    if not title:
        return error_response("Goal title is required.")
    if target_amount <= 0:
        return error_response("Target amount must be greater than 0.")

    gid = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO savings_goals (id, user_id, title, target_amount, target_date, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (gid, user["id"], title, from_cents(to_cents(target_amount)), target_date, notes or None, now, now),
    )

    initial_amount = float(data.get("initial_savings") or 0)
    if initial_amount > 0:
        conn.execute(
            """
            INSERT INTO savings_contributions (id, goal_id, user_id, amount, contribution_date, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), gid, user["id"], from_cents(to_cents(initial_amount)), datetime.now().strftime("%Y-%m-%d"), "Initial deposit", now),
        )

    return jsonify({"goals": fetch_goals(conn, user["id"])}), 201


@pf_bp.route("/api/personal/goals/<gid>", methods=["DELETE"])
@require_auth
def delete_goal(conn, user, gid):
    g = conn.execute("SELECT * FROM savings_goals WHERE id = ?", (gid,)).fetchone()
    if not g:
        return error_response("Savings goal not found.", 404)
    if g["user_id"] != user["id"]:
        return error_response("Access denied.", 403)
    conn.execute("DELETE FROM savings_goals WHERE id = ?", (gid,))
    return jsonify({"goals": fetch_goals(conn, user["id"])})


@pf_bp.route("/api/personal/goals/<gid>/contribute", methods=["POST"])
@require_auth
def contribute_goal(conn, user, gid):
    g = conn.execute("SELECT * FROM savings_goals WHERE id = ?", (gid,)).fetchone()
    if not g:
        return error_response("Savings goal not found.", 404)
    if g["user_id"] != user["id"]:
        return error_response("Access denied.", 403)

    data = request.get_json(silent=True) or {}
    try:
        amount = float(data.get("amount"))
    except (TypeError, ValueError):
        return error_response("Please enter a valid contribution amount.")
    if amount <= 0:
        return error_response("Contribution amount must be greater than 0.")
    c_date = (data.get("contribution_date") or datetime.now().strftime("%Y-%m-%d")).strip()
    notes = (data.get("notes") or "").strip()

    conn.execute(
        """
        INSERT INTO savings_contributions (id, goal_id, user_id, amount, contribution_date, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (str(uuid.uuid4()), gid, user["id"], from_cents(to_cents(amount)), c_date, notes or None, utc_now_iso()),
    )
    return jsonify({"goals": fetch_goals(conn, user["id"])}), 201


@pf_bp.route("/api/personal/contributions/<cid>", methods=["DELETE"])
@require_auth
def delete_contribution(conn, user, cid):
    c = conn.execute("SELECT * FROM savings_contributions WHERE id = ?", (cid,)).fetchone()
    if not c:
        return error_response("Contribution not found.", 404)
    if c["user_id"] != user["id"]:
        return error_response("Access denied.", 403)
    conn.execute("DELETE FROM savings_contributions WHERE id = ?", (cid,))
    return jsonify({"goals": fetch_goals(conn, user["id"])})


# ---------- ANALYTICS & EXPORT (CSV / EXCEL / PDF-DATA) ----------

@pf_bp.route("/api/personal/analytics", methods=["GET"])
@require_auth
def get_personal_analytics(conn, user):
    ref_date = parse_date_safe(request.args.get("ref_date", ""), datetime.now().date())
    return jsonify(build_analytics_and_insights(conn, user["id"], ref_date, user.get("currency", "INR")))


@pf_bp.route("/api/personal/export", methods=["GET"])
@require_auth
def export_personal_expenses(conn, user):
    fmt = (request.args.get("format") or "json").lower()
    start_date = (request.args.get("start_date") or "").strip()
    end_date = (request.args.get("end_date") or "").strip()

    query = "SELECT * FROM personal_expenses WHERE user_id = ?"
    params = [user["id"]]
    if start_date:
        query += " AND purchase_date >= ?"
        params.append(start_date)
    if end_date:
        query += " AND purchase_date <= ?"
        params.append(end_date)
    query += " ORDER BY purchase_date DESC, created_at DESC"

    rows = [dict(r) for r in conn.execute(query, params).fetchall()]
    total_cents = sum(to_cents(r["amount"]) for r in rows)

    cat_summary_cents = {}
    monthly_summary_cents = {}
    for r in rows:
        c = to_cents(r["amount"])
        cat_summary_cents[r["category"]] = cat_summary_cents.get(r["category"], 0) + c
        mk = r["purchase_date"][:7]
        monthly_summary_cents[mk] = monthly_summary_cents.get(mk, 0) + c

    target_month = (end_date[:7] if end_date else (start_date[:7] if start_date else datetime.now().strftime("%Y-%m")))
    budget_info = build_budget_summary(conn, user["id"], target_month)

    if fmt == "csv":
        buf = io.StringIO()
        buf.write("\ufeff")  # UTF-8 BOM for Excel compatibility
        w = csv.writer(buf)
        w.writerow(["LATER. Personal Expense Report", f"User: {user['display_name']}", f"Range: {start_date or 'All'} to {end_date or 'All'}", f"Currency: {user['currency']}"])
        w.writerow([])
        w.writerow(["Date", "Expense Name", "Category", "Amount", "Payment Method", "Brand", "Merchant", "Quantity", "Notes"])
        for r in rows:
            w.writerow([
                r["purchase_date"],
                r["name"],
                r["category"],
                f"{float(r['amount']):.2f}",
                r["payment_method"],
                r.get("brand_name") or "",
                r.get("merchant_name") or "",
                r.get("quantity") or 1,
                r.get("notes") or "",
            ])
        w.writerow([])
        w.writerow(["Monthly Summary"])
        w.writerow(["Month", "Total Spent"])
        for mk, mc in sorted(monthly_summary_cents.items()):
            w.writerow([mk, f"{from_cents(mc):.2f}"])
        w.writerow(["Total in Selected Range", f"{from_cents(total_cents):.2f}"])
        w.writerow([])
        w.writerow(["Category-wise Summary"])
        w.writerow(["Category", "Total Spent"])
        for cat, cc in sorted(cat_summary_cents.items(), key=lambda x: x[1], reverse=True):
            w.writerow([cat, f"{from_cents(cc):.2f}"])
        w.writerow([])
        w.writerow([f"Budget Comparison ({target_month})"])
        w.writerow(["Monthly Budget", "Actual Spent", "Remaining"])
        w.writerow([f"{budget_info['monthly_limit']:.2f}", f"{budget_info['overall_spent']:.2f}", f"{budget_info['overall_remaining']:.2f}"])

        return Response(
            buf.getvalue(),
            mimetype="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="later-expenses-{target_month}.csv"'},
        )

    if fmt in {"xls", "excel"}:
        # Clean Excel SpreadsheetML (.xls) with multiple worksheets!
        def cell(val, typ="String"):
            return f'<Cell><Data ss:Type="{typ}">{xml_escape(str(val))}</Data></Cell>'

        exp_rows_xml = "\n".join(
            "<Row>"
            + cell(r["purchase_date"])
            + cell(r["name"])
            + cell(r["category"])
            + cell(f"{float(r['amount']):.2f}", "Number")
            + cell(r["payment_method"])
            + cell(r.get("merchant_name") or "")
            + cell(r.get("notes") or "")
            + "</Row>"
            for r in rows
        )
        cat_rows_xml = "\n".join(
            "<Row>" + cell(cat) + cell(f"{from_cents(cc):.2f}", "Number") + "</Row>"
            for cat, cc in sorted(cat_summary_cents.items(), key=lambda x: x[1], reverse=True)
        )
        month_rows_xml = "\n".join(
            "<Row>" + cell(mk) + cell(f"{from_cents(mc):.2f}", "Number") + "</Row>"
            for mk, mc in sorted(monthly_summary_cents.items())
        )

        xml = f"""<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Expenses">
  <Table>
   <Row>{cell("Date")}{cell("Expense Name")}{cell("Category")}{cell("Amount")}{cell("Payment Method")}{cell("Merchant")}{cell("Notes")}</Row>
   {exp_rows_xml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Category Summary">
  <Table>
   <Row>{cell("Category")}{cell("Total Spent")}</Row>
   {cat_rows_xml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Monthly &amp; Budget">
  <Table>
   <Row>{cell("Month")}{cell("Total Spent")}</Row>
   {month_rows_xml}
   <Row/>
   <Row>{cell("Budget Month")}{cell("Monthly Budget")}{cell("Actual Spent")}{cell("Remaining")}</Row>
   <Row>{cell(target_month)}{cell(f"{budget_info['monthly_limit']:.2f}", "Number")}{cell(f"{budget_info['overall_spent']:.2f}", "Number")}{cell(f"{budget_info['overall_remaining']:.2f}", "Number")}</Row>
  </Table>
 </Worksheet>
</Workbook>"""
        return Response(
            xml,
            mimetype="application/vnd.ms-excel; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="later-expenses-{target_month}.xls"'},
        )

    return jsonify({
        "start_date": start_date,
        "end_date": end_date,
        "currency": user.get("currency", "INR"),
        "total_amount": from_cents(total_cents),
        "expenses": rows,
        "category_summary": [
            {"category": k, "amount": from_cents(v)}
            for k, v in sorted(cat_summary_cents.items(), key=lambda x: x[1], reverse=True)
        ],
        "monthly_summary": [
            {"month": k, "amount": from_cents(v)}
            for k, v in sorted(monthly_summary_cents.items())
        ],
        "budget_comparison": budget_info,
    })
