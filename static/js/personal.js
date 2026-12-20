import { api } from "./api.js";
import { icon } from "./icons.js";
import { openConfirmModal } from "./modals.js";
import {
  openAddIncomeModal,
  openAddPersonalExpenseModal,
  openContributeGoalModal,
  openCreateGoalModal,
  openExportExpensesModal,
  openPersonalExpenseDetailModal,
} from "./personal_modals.js";
import { esc, formatDate, formatMoney } from "./utils.js";

const now = new Date();
const CURRENT_YM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

export const pfState = {
  period: "month", // today | week | month | year | custom
  customStart: new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10),
  customEnd: now.toISOString().slice(0, 10),
  subtab: "overview", // overview | history | analytics | income | goals
  dashboard: null,
  historyList: [],
  categories: [],
  paymentMethods: ["UPI", "Cash", "Debit Card", "Credit Card", "Bank Transfer"],
  incomeSources: ["Salary", "Internship Stipend", "Freelancing Income", "Business Income", "Allowance", "Other Income"],
  incomeData: null,
  goals: [],
  budgetMonth: CURRENT_YM,
  budgets: null,
  error: null,
  calendarMonth: CURRENT_YM,
  selectedCalendarDate: null,
  historyFilters: {
    search: "",
    category: "all",
    start_date: "",
    end_date: "",
    sort: "newest",
  },
};

export async function loadPersonalAll() {
  const dashParams = { period: pfState.period };
  if (pfState.period === "custom") {
    dashParams.start_date = pfState.customStart;
    dashParams.end_date = pfState.customEnd;
  }

  const histParams = {
    category: pfState.historyFilters.category,
    search: pfState.historyFilters.search,
    sort: pfState.historyFilters.sort,
  };
  if (pfState.selectedCalendarDate) {
    histParams.date = pfState.selectedCalendarDate;
  } else {
    if (pfState.historyFilters.start_date) histParams.start_date = pfState.historyFilters.start_date;
    if (pfState.historyFilters.end_date) histParams.end_date = pfState.historyFilters.end_date;
  }

  try {
    pfState.error = null;
    const [dash, hist, inc, goalsRes] = await Promise.all([
      api.getPersonalDashboard(dashParams),
      api.listPersonalExpenses(histParams),
      api.listIncome(),
      api.listGoals(),
    ]);

    pfState.dashboard = dash;
    pfState.categories = dash.categories || [];
    pfState.paymentMethods = dash.payment_methods || pfState.paymentMethods;
    pfState.incomeSources = dash.income_sources || pfState.incomeSources;
    pfState.historyList = hist.expenses || [];
    pfState.incomeData = inc;
    pfState.goals = goalsRes.goals || [];
  } catch (err) {
    pfState.error = err.message || "Failed to load expenses.";
    throw err;
  }
}

export async function loadBudgetPlannerData() {
  try {
    pfState.error = null;
    pfState.budgets = await api.getBudgets(pfState.budgetMonth);
  } catch (err) {
    pfState.error = err.message || "Failed to load budgets.";
    throw err;
  }
}

function alertBadgeHtml(level, pct) {
  if (level === "exceeded") return `<span class="alert-pill alert-exceeded">Exceeded (${pct}%)</span>`;
  if (level === "critical") return `<span class="alert-pill alert-critical">90%+ Used (${pct}%)</span>`;
  if (level === "warning") return `<span class="alert-pill alert-warning">75%+ Used (${pct}%)</span>`;
  if (level === "ok") return `<span class="alert-pill alert-ok">On Track (${pct}%)</span>`;
  return `<span class="alert-pill alert-unset">No Limit</span>`;
}

function renderExpenseRow(e, cur) {
  return `
    <div class="expense-row-card" data-pf-open="${e.id}" style="cursor:pointer;">
      <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
        <div class="expense-cat-dot">${icon("creditCard", 17)}</div>
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:15px;">${esc(e.name)}</strong>
            <span class="qty-tag">${esc(e.category)}</span>
            <span class="qty-tag">${esc(e.payment_method)}</span>
            ${e.receipt_url ? `<span class="qty-tag" style="color:#93C5FD;">Receipt</span>` : ""}
          </div>
          <div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;">
            ${esc(formatDate(e.purchase_date))}${e.merchant_name ? ` · ${esc(e.merchant_name)}` : ""}${e.brand_name ? ` · ${esc(e.brand_name)}` : ""}
          </div>
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:12px;justify-content:flex-end;">
        <div class="tabular" style="font-family:var(--font-display);font-size:18px;font-weight:700;">${esc(formatMoney(e.amount, cur))}</div>
        <button type="button" class="icon-btn" data-pf-edit="${e.id}" title="Edit Expense">${icon("edit", 14)}</button>
        <button type="button" class="icon-btn danger" data-pf-del="${e.id}" data-pf-name="${esc(e.name)}" title="Delete Expense">${icon("trash", 14)}</button>
      </div>
    </div>
  `;
}

function renderOverviewTab(cur) {
  const d = pfState.dashboard;
  const recent = d?.recent_expenses || [];
  const insights = d?.analytics?.insights || [];
  const cats = d?.analytics?.category_breakdown || [];
  const alerts = d?.budgets?.alerts || [];

  return `
    ${
      alerts.length
        ? `
      <div class="invite-strip" style="border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.09);margin-bottom:20px;">
        <div class="invite-strip-info">
          <div class="invite-icon-box" style="background:rgba(245,158,11,0.18);color:#FBBF24;">${icon("alert", 18)}</div>
          <div>
            <strong style="font-size:14px;color:#FDE68A;">Budget Alerts (${alerts.length})</strong>
            <div style="font-size:12.5px;color:var(--text-secondary);">${alerts.map((a) => esc(a.message)).join(" · ")}</div>
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-nav="budget-planner">Review Budgets</button>
      </div>
    `
        : ""
    }

    <div class="dashboard-layout">
      <div>
        <div class="section-header">
          <h2 class="section-title">Recent Expenses (${recent.length})</h2>
          <button type="button" class="btn btn-ghost btn-sm" data-pf-tab="history">View all history & calendar →</button>
        </div>

        ${
          recent.length
            ? `<div class="expense-list">${recent.map((e) => renderExpenseRow(e, cur)).join("")}</div>`
            : `
            <div class="empty-state">
              <div class="empty-icon">${icon("creditCard", 22)}</div>
              <h3>No expenses recorded for this period</h3>
              <p>Start logging every purchase so you know where your money goes and how much budget remains.</p>
              <button type="button" class="btn btn-primary" id="pf-empty-add-btn">${icon("plus", 16)} Add Expense</button>
            </div>
          `
        }
      </div>

      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel-card">
          <div class="section-header" style="margin-bottom:12px;">
            <h3 class="section-title" style="font-size:15px;display:inline-flex;align-items:center;gap:7px;">${icon("lightbulb", 15)} Spending Insights</h3>
          </div>
          ${
            insights.length
              ? `
            <div style="display:flex;flex-direction:column;gap:9px;">
              ${insights
                .map(
                  (ins) => `
                <div class="insight-card ${esc(ins.type)}">
                  <div style="font-size:12.5px;line-height:1.45;">
                    <strong style="display:block;font-size:12.5px;margin-bottom:2px;">${esc(ins.title)}</strong>
                    <span style="color:var(--text-secondary);">${esc(ins.message)}</span>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
          `
              : `<div style="font-size:12.5px;color:var(--text-muted);">Record a few expenses this month to unlock personalized spending insights and comparisons.</div>`
          }
        </div>

        <div class="panel-card">
          <div class="section-header" style="margin-bottom:12px;">
            <h3 class="section-title" style="font-size:15px;">This Month by Category</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-pf-tab="analytics">Charts</button>
          </div>
          ${
            cats.length
              ? cats
                  .slice(0, 6)
                  .map(
                    (c) => `
                  <div class="bar-row">
                    <div class="bar-row-top">
                      <span><strong>${esc(c.category)}</strong></span>
                      <span class="tabular">${esc(formatMoney(c.amount, cur))} (${c.percent}%)</span>
                    </div>
                    <div class="bar-track"><div style="height:100%;width:${c.percent}%;background:${esc(c.color)};border-radius:999px;"></div></div>
                  </div>
                `
                  )
                  .join("")
              : `<div style="font-size:12.5px;color:var(--text-muted);">No category spending this month yet.</div>`
          }
        </div>
      </div>
    </div>
  `;
}

function renderCalendarWidget(cur) {
  const ym = pfState.calendarMonth;
  const [yStr, mStr] = ym.split("-");
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const firstDay = new Date(year, monthIdx, 1);
  const startDow = (firstDay.getDay() + 6) % 7; // Mon = 0
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();

  // Compute daily totals from analytics daily_trend or fetch via dashboard recent + full month
  const dailyMap = {};
  (pfState.dashboard?.analytics?.daily_trend || []).forEach((d) => {
    dailyMap[d.date] = d.amount;
  });
  // Also include any loaded history items matching calendarMonth
  (pfState.historyList || []).forEach((e) => {
    if (e.purchase_date?.startsWith(ym)) {
      // already covered if current month, else sum carefully if month differs
      if (!pfState.dashboard?.analytics?.daily_trend?.some((x) => x.date === e.purchase_date)) {
        dailyMap[e.purchase_date] = (dailyMap[e.purchase_date] || 0) + Number(e.amount);
      }
    }
  });

  const blanks = Array.from({ length: startDow }, () => `<div class="cal-day empty"></div>`).join("");
  const cells = Array.from({ length: daysInMonth }, (_, i) => {
    const day = i + 1;
    const iso = `${ym}-${String(day).padStart(2, "0")}`;
    const amt = dailyMap[iso] || 0;
    const isActive = pfState.selectedCalendarDate === iso;
    return `
      <button type="button" class="cal-day ${isActive ? "active" : ""} ${amt > 0 ? "has-spend" : ""}" data-cal-date="${iso}">
        <span class="cal-day-num">${day}</span>
        ${amt > 0 ? `<span class="cal-day-amt">${esc(formatMoney(amt, cur))}</span>` : `<span></span>`}
      </button>
    `;
  }).join("");

  return `
    <div class="calendar-card" style="margin-bottom:18px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">
        <div>
          <h3 class="section-title" style="font-size:15.5px;">Calendar View — Pick a Date</h3>
          <span style="font-size:12px;color:var(--text-muted);">Click any day to see everything purchased on that date.</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <input type="month" class="input" id="cal-month-input" value="${esc(ym)}" style="width:auto;padding:6px 10px;" />
          ${
            pfState.selectedCalendarDate
              ? `<button type="button" class="btn btn-secondary btn-sm" id="cal-clear-date">${icon("x", 13)} Clear (${esc(pfState.selectedCalendarDate)})</button>`
              : ""
          }
        </div>
      </div>
      <div class="calendar-weekdays">
        <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
      </div>
      <div class="calendar-grid">${blanks}${cells}</div>
    </div>
  `;
}

function renderHistoryTab(cur) {
  const f = pfState.historyFilters;
  const list = pfState.historyList || [];

  return `
    ${renderCalendarWidget(cur)}

    <div class="toolbar">
      <div class="toolbar-top">
        <div class="search-wrap">
          ${icon("search", 15)}
          <input class="input search-input" id="pf-hist-search" placeholder="Search expense name, merchant, brand, or notes..." value="${esc(f.search)}" />
        </div>
        <select class="select filter-select" id="pf-hist-cat">
          <option value="all" ${f.category === "all" ? "selected" : ""}>All Categories</option>
          ${pfState.categories.map((c) => `<option value="${esc(c.name)}" ${f.category === c.name ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
        </select>
        <input type="date" class="input filter-select" id="pf-hist-start" value="${esc(f.start_date)}" title="From Date" />
        <input type="date" class="input filter-select" id="pf-hist-end" value="${esc(f.end_date)}" title="To Date" />
        <select class="select filter-select" id="pf-hist-sort">
          <option value="newest" ${f.sort === "newest" ? "selected" : ""}>Newest First</option>
          <option value="oldest" ${f.sort === "oldest" ? "selected" : ""}>Oldest First</option>
          <option value="amount_desc" ${f.sort === "amount_desc" ? "selected" : ""}>Amount: High to Low</option>
          <option value="amount_asc" ${f.sort === "amount_asc" ? "selected" : ""}>Amount: Low to High</option>
        </select>
      </div>
    </div>

    ${
      list.length
        ? `<div class="expense-list">${list.map((e) => renderExpenseRow(e, cur)).join("")}</div>`
        : `
        <div class="empty-state">
          <div class="empty-icon">${icon("calendar", 22)}</div>
          <h3>${pfState.selectedCalendarDate ? `No expenses on ${pfState.selectedCalendarDate}` : "No matching expenses found"}</h3>
          <p>Add an expense for this date or clear your active filters.</p>
          <button type="button" class="btn btn-primary" id="pf-hist-add-btn">${icon("plus", 16)} Add Expense</button>
        </div>
      `
    }
  `;
}

function renderAnalyticsTab(cur) {
  const a = pfState.dashboard?.analytics;
  if (!a) return "";
  const fs = a.financial_summary;
  const comp = a.comparisons;

  // Donut for categories
  const cats = a.category_breakdown || [];
  const radius = 44;
  const circ = 2 * Math.PI * radius;
  let offset = 0;
  const totalCat = cats.reduce((s, c) => s + c.amount, 0);
  const arcs =
    totalCat > 0
      ? cats
          .map((c) => {
            const len = (c.amount / totalCat) * circ;
            const seg = `<circle cx="58" cy="58" r="${radius}" fill="none" stroke="${esc(c.color)}" stroke-width="13" stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 58 58)" />`;
            offset += len;
            return seg;
          })
          .join("")
      : `<circle cx="58" cy="58" r="${radius}" fill="none" stroke="#29292F" stroke-width="13" />`;

  const maxMonthly = Math.max(...(a.monthly_trend || []).map((m) => m.amount), 1);
  const maxDaily = Math.max(...(a.daily_trend || []).map((d) => d.amount), 1);

  return `
    <!-- Financial Summary -->
    <div class="stats-grid-5">
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Total Income</span><span class="stat-icon green">${icon("trendingUp", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(fs.total_income, cur))}</div>
        <div class="stat-sub">All recorded income</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Total Expenses</span><span class="stat-icon violet">${icon("creditCard", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(fs.total_expenses, cur))}</div>
        <div class="stat-sub">All-time personal spend</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Net Savings Balance</span><span class="stat-icon blue">${icon("wallet", 16)}</span></div>
        <div class="stat-value tabular" style="color:${fs.savings_balance >= 0 ? "#4ADE80" : "#F87171"};">${esc(formatMoney(fs.savings_balance, cur))}</div>
        <div class="stat-sub">Income − Expenses</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Top Category</span><span class="stat-icon amber">${icon("tag", 16)}</span></div>
        <div class="stat-value" style="font-size:17px;">${fs.highest_category ? esc(fs.highest_category) : "—"}</div>
        <div class="stat-sub tabular">${fs.highest_category ? esc(formatMoney(fs.highest_category_amount, cur)) : "No spend yet"}</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Avg Daily Spend</span><span class="stat-icon blue">${icon("calendar", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(fs.average_daily_spending, cur))}</div>
        <div class="stat-sub">This month pace</div>
      </div>
    </div>

    <!-- Spending Comparisons -->
    <div class="stats-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:20px;">
      <div class="panel-card">
        <div style="font-size:12px;color:var(--text-muted);">This Month vs Last Month</div>
        <div class="tabular" style="font-size:20px;font-weight:700;margin:6px 0;">${esc(formatMoney(comp.this_month, cur))}</div>
        <div style="font-size:12px;color:var(--text-secondary);">
          Last month: ${esc(formatMoney(comp.last_month, cur))}
          ${
            comp.month_change_percent !== null
              ? `<span style="font-weight:600;color:${comp.month_change_percent > 0 ? "#FBBF24" : "#4ADE80"};"> (${comp.month_change_percent > 0 ? "+" : ""}${comp.month_change_percent}%)</span>`
              : ""
          }
        </div>
      </div>
      <div class="panel-card">
        <div style="font-size:12px;color:var(--text-muted);">This Week vs Last Week</div>
        <div class="tabular" style="font-size:20px;font-weight:700;margin:6px 0;">${esc(formatMoney(comp.this_week, cur))}</div>
        <div style="font-size:12px;color:var(--text-secondary);">
          Last week: ${esc(formatMoney(comp.last_week, cur))}
          ${
            comp.week_change_percent !== null
              ? `<span style="font-weight:600;color:${comp.week_change_percent > 0 ? "#FBBF24" : "#4ADE80"};"> (${comp.week_change_percent > 0 ? "+" : ""}${comp.week_change_percent}%)</span>`
              : ""
          }
        </div>
      </div>
      <div class="panel-card">
        <div style="font-size:12px;color:var(--text-muted);">Actual vs Planned Budget</div>
        <div class="tabular" style="font-size:20px;font-weight:700;margin:6px 0;">${esc(formatMoney(comp.actual_spending, cur))}</div>
        <div style="font-size:12px;color:var(--text-secondary);">Planned monthly: ${comp.planned_budget > 0 ? esc(formatMoney(comp.planned_budget, cur)) : "Not set"}</div>
      </div>
    </div>

    <div class="analytics-grid">
      <div class="chart-card">
        <div class="chart-header"><h3 class="chart-title">Category-wise Spending</h3></div>
        <div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap;">
          <svg width="116" height="116" viewBox="0 0 116 116" style="flex-shrink:0;">
            ${arcs}
            <text x="58" y="56" text-anchor="middle" fill="#FAFAFA" font-size="13" font-weight="700">${cats.length}</text>
            <text x="58" y="70" text-anchor="middle" fill="#71717A" font-size="10">categories</text>
          </svg>
          <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:8px;">
            ${
              cats.length
                ? cats
                    .map(
                      (c) => `
                    <div style="display:flex;justify-content:space-between;font-size:12.5px;">
                      <span style="display:inline-flex;align-items:center;gap:7px;"><span style="width:9px;height:9px;border-radius:999px;background:${esc(c.color)};"></span>${esc(c.category)}</span>
                      <span class="tabular" style="font-weight:600;">${esc(formatMoney(c.amount, cur))} (${c.percent}%)</span>
                    </div>
                  `
                    )
                    .join("")
                : `<div style="color:var(--text-muted);font-size:13px;">No spending this month yet.</div>`
            }
          </div>
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-header"><h3 class="chart-title">Monthly Spending Trend (6 Months)</h3></div>
        <div style="display:flex;align-items:flex-end;gap:12px;height:150px;padding-top:16px;">
          ${(a.monthly_trend || [])
            .map((m) => {
              const h = m.amount > 0 ? Math.max(10, Math.round((m.amount / maxMonthly) * 100)) : 4;
              return `
                <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end;">
                  <span class="tabular" style="font-size:10.5px;color:var(--text-secondary);">${m.amount > 0 ? esc(formatMoney(m.amount, cur)) : ""}</span>
                  <div style="width:100%;max-width:42px;height:${h}%;background:${m.amount > 0 ? "linear-gradient(180deg,#8B5CF6,#60A5FA)" : "#24242B"};border-radius:7px 7px 3px 3px;"></div>
                  <span style="font-size:11px;color:var(--text-muted);">${esc(m.month.slice(2))}</span>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>

      <div class="chart-card">
        <div class="chart-header"><h3 class="chart-title">Daily Spending Trend (This Month)</h3></div>
        ${
          a.daily_trend?.length
            ? `
          <div style="display:flex;align-items:flex-end;gap:8px;height:140px;padding-top:14px;overflow-x:auto;">
            ${a.daily_trend
              .map((d) => {
                const h = Math.max(12, Math.round((d.amount / maxDaily) * 100));
                return `
                  <div style="flex:1;min-width:44px;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end;">
                    <span class="tabular" style="font-size:10px;color:var(--text-secondary);">${esc(formatMoney(d.amount, cur))}</span>
                    <div style="width:100%;max-width:34px;height:${h}%;background:#60A5FA;border-radius:6px 6px 3px 3px;"></div>
                    <span style="font-size:10px;color:var(--text-muted);">${esc(d.date.slice(8))}</span>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
            : `<div style="color:var(--text-muted);font-size:13px;">No expenses recorded this month yet.</div>`
        }
      </div>

      <div class="chart-card">
        <div class="chart-header"><h3 class="chart-title">Top 5 Highest Expenses</h3></div>
        ${
          a.top_5_expenses?.length
            ? `
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${a.top_5_expenses
              .map(
                (e, i) => `
              <div class="member-row">
                <div>
                  <strong style="font-size:13px;">${i + 1}. ${esc(e.name)}</strong>
                  <div style="font-size:11.5px;color:var(--text-muted);">${esc(e.category)} · ${esc(formatDate(e.purchase_date))}</div>
                </div>
                <strong class="tabular" style="font-size:14px;">${esc(formatMoney(e.amount, cur))}</strong>
              </div>
            `
              )
              .join("")}
          </div>
        `
            : `<div style="color:var(--text-muted);font-size:13px;">No expenses recorded yet.</div>`
        }
      </div>
    </div>
  `;
}

function renderIncomeTab(cur) {
  const inc = pfState.incomeData || { income_records: [], summary: {} };
  const s = inc.summary || { total_income: 0, total_expenses: 0, remaining_balance: 0, monthly_budget_remaining: 0, monthly_budget_limit: 0 };
  const records = inc.income_records || [];

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px;flex-wrap:wrap;">
      <div>
        <h2 class="section-title">My Income & Cash Balance</h2>
        <p style="margin:2px 0 0;font-size:12.5px;color:var(--text-muted);">Track income separately from your monthly budget target.</p>
      </div>
      <button type="button" class="btn btn-primary" id="pf-add-income-btn">${icon("plus", 15)} Add Income</button>
    </div>

    <div class="stats-grid" style="margin-bottom:20px;">
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Total Income</span><span class="stat-icon green">${icon("trendingUp", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(s.total_income, cur))}</div>
        <div class="stat-sub">${records.length} income entries</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Total Expenses</span><span class="stat-icon violet">${icon("creditCard", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(s.total_expenses, cur))}</div>
        <div class="stat-sub">All personal expenses</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Available Balance</span><span class="stat-icon blue">${icon("wallet", 16)}</span></div>
        <div class="stat-value tabular" style="color:${s.remaining_balance >= 0 ? "#4ADE80" : "#F87171"};">${esc(formatMoney(s.remaining_balance, cur))}</div>
        <div class="stat-sub">Total Income − Total Expenses</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Monthly Budget Remaining</span><span class="stat-icon amber">${icon("target", 16)}</span></div>
        <div class="stat-value tabular">${s.monthly_budget_limit > 0 ? esc(formatMoney(s.monthly_budget_remaining, cur)) : "Not set"}</div>
        <div class="stat-sub">Separate from cash balance</div>
      </div>
    </div>

    ${
      records.length
        ? `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr><th>Date Received</th><th>Source</th><th>Payment Method</th><th>Notes</th><th>Amount</th><th></th></tr></thead>
          <tbody>
            ${records
              .map(
                (r) => `
              <tr>
                <td>${esc(formatDate(r.date_received))}</td>
                <td><strong>${esc(r.source)}</strong></td>
                <td>${esc(r.payment_method)}</td>
                <td style="color:var(--text-secondary);">${esc(r.notes || "—")}</td>
                <td class="tabular" style="color:#4ADE80;font-weight:700;">+${esc(formatMoney(r.amount, cur))}</td>
                <td style="text-align:right;"><button type="button" class="icon-btn danger" data-del-income="${r.id}" title="Delete Income">${icon("trash", 14)}</button></td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `
        : `
      <div class="empty-state">
        <div class="empty-icon">${icon("trendingUp", 22)}</div>
        <h3>No income recorded yet</h3>
        <p>Add salary, internship stipend, freelancing, or allowance entries to track your net balance.</p>
        <button type="button" class="btn btn-primary" id="pf-empty-income-btn">${icon("plus", 15)} Add Income</button>
      </div>
    `
    }
  `;
}

function renderGoalsTab(cur) {
  const goals = pfState.goals || [];
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px;flex-wrap:wrap;">
      <div>
        <h2 class="section-title">My Savings Goals</h2>
        <p style="margin:2px 0 0;font-size:12.5px;color:var(--text-muted);">Goal contributions stay completely separate from personal expenses.</p>
      </div>
      <button type="button" class="btn btn-primary" id="pf-create-goal-btn">${icon("plus", 15)} Create Goal</button>
    </div>

    ${
      goals.length
        ? `
      <div class="goals-grid">
        ${goals
          .map(
            (g) => `
          <div class="goal-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
              <div>
                <h3 style="margin:0;font-family:var(--font-display);font-size:17px;">${esc(g.title)}</h3>
                <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                  ${g.target_date ? `Target: ${esc(formatDate(g.target_date))}` : "Flexible timeline"}
                  ${g.notes ? ` · ${esc(g.notes)}` : ""}
                </div>
              </div>
              <button type="button" class="icon-btn danger" data-del-goal="${g.id}" data-goal-title="${esc(g.title)}" title="Delete Goal">${icon("trash", 14)}</button>
            </div>

            <div class="savings-numbers">
              <div class="savings-num"><small>Target</small><strong>${esc(formatMoney(g.target_amount, cur))}</strong></div>
              <div class="savings-num"><small>Saved</small><strong style="color:#4ADE80;">${esc(formatMoney(g.current_savings, cur))}</strong></div>
              <div class="savings-num"><small>Remaining</small><strong>${esc(formatMoney(g.remaining_amount, cur))}</strong></div>
            </div>

            <div class="progress-block">
              <div class="progress-labels">
                <span>Progress</span>
                <span class="tabular" style="font-weight:700;color:#C4B5FD;">${g.progress_percent}%</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${g.progress_percent >= 100 ? "complete" : ""}" style="width:${g.progress_percent}%"></div>
              </div>
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:8px;border-top:1px solid var(--border);">
              <span style="font-size:11.5px;color:var(--text-muted);">${g.contributions.length} contributions</span>
              <button type="button" class="btn btn-primary btn-sm" data-contrib-goal="${g.id}">${icon("plus", 13)} Record Contribution</button>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `
        : `
      <div class="empty-state">
        <div class="empty-icon">${icon("target", 22)}</div>
        <h3>No savings goals yet</h3>
        <p>Create a goal like "Buy a New Laptop" and track your progress without inflating your monthly spending.</p>
        <button type="button" class="btn btn-primary" id="pf-empty-goal-btn">${icon("plus", 15)} Create Savings Goal</button>
      </div>
    `
    }
  `;
}

export function renderMyExpensesPage(user) {
  const cur = user?.currency || "INR";
  const d = pfState.dashboard;
  if (!d) {
    if (pfState.error) {
      return `
        <div class="empty-state">
          <div class="empty-icon">${icon("alert", 22)}</div>
          <h3>Could not load My Expenses</h3>
          <p>${esc(pfState.error)}</p>
          <button type="button" class="btn btn-primary" id="pf-retry-btn">Retry</button>
        </div>
      `;
    }
    return `<div class="empty-state"><div class="boot-spinner"></div><p>Loading your expenses...</p></div>`;
  }
  const s = d.summary;
  const sub = pfState.subtab;

  let bodyHtml = "";
  if (sub === "overview") bodyHtml = renderOverviewTab(cur);
  else if (sub === "history") bodyHtml = renderHistoryTab(cur);
  else if (sub === "analytics") bodyHtml = renderAnalyticsTab(cur);
  else if (sub === "income") bodyHtml = renderIncomeTab(cur);
  else if (sub === "goals") bodyHtml = renderGoalsTab(cur);

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">My Expenses</h1>
          <p class="page-subtitle">Track daily spending, monitor budgets, record income, and reach savings goals.</p>
        </div>
        <div class="header-actions">
          <button type="button" class="btn btn-secondary" id="pf-export-btn">${icon("download", 15)} Export Report</button>
          <button type="button" class="btn btn-secondary" data-nav="budget-planner">${icon("target", 15)} Budget Planner</button>
          <button type="button" class="btn btn-primary" id="pf-add-expense-btn">${icon("plus", 16)} Add Expense</button>
        </div>
      </div>

      <!-- Period Switcher -->
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;flex-wrap:wrap;">
        <div class="period-pills">
          ${[
            ["today", "Today"],
            ["week", "This Week"],
            ["month", "This Month"],
            ["year", "This Year"],
            ["custom", "Custom Range"],
          ]
            .map(([id, label]) => `<button type="button" class="period-pill ${pfState.period === id ? "active" : ""}" data-pf-period="${id}">${label}</button>`)
            .join("")}
        </div>
        ${
          pfState.period === "custom"
            ? `
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <input type="date" class="input" id="pf-custom-start" value="${esc(pfState.customStart)}" style="width:auto;padding:6px 10px;" />
            <span style="color:var(--text-muted);">to</span>
            <input type="date" class="input" id="pf-custom-end" value="${esc(pfState.customEnd)}" style="width:auto;padding:6px 10px;" />
            <button type="button" class="btn btn-secondary btn-sm" id="pf-apply-custom">Apply</button>
          </div>
        `
            : `<span style="font-size:12px;color:var(--text-muted);">${esc(d.start_date)} to ${esc(d.end_date)}</span>`
        }
      </div>

      <!-- 5 Summary Cards -->
      <div class="stats-grid-5">
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Total Expenses</span><span class="stat-icon violet">${icon("creditCard", 16)}</span></div>
          <div class="stat-value tabular">${esc(formatMoney(s.total_expenses, cur))}</div>
          <div class="stat-sub">Selected period</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Monthly Budget</span><span class="stat-icon blue">${icon("target", 16)}</span></div>
          <div class="stat-value tabular">${s.monthly_budget > 0 ? esc(formatMoney(s.monthly_budget, cur)) : "Not set"}</div>
          <div class="stat-sub">${alertBadgeHtml(s.monthly_alert_level, s.monthly_percent_used)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Remaining Budget</span><span class="stat-icon ${s.remaining_budget >= 0 ? "green" : "amber"}">${icon("wallet", 16)}</span></div>
          <div class="stat-value tabular" style="color:${s.monthly_budget > 0 ? (s.remaining_budget >= 0 ? "#4ADE80" : "#F87171") : "var(--text-main)"};">
            ${s.monthly_budget > 0 ? esc(formatMoney(s.remaining_budget, cur)) : "—"}
          </div>
          <div class="stat-sub">${s.monthly_budget > 0 ? `Spent ${esc(formatMoney(s.monthly_spent, cur))} this month` : "Set in Budget Planner"}</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Total Transactions</span><span class="stat-icon green">${icon("receipt", 16)}</span></div>
          <div class="stat-value tabular">${s.total_transactions}</div>
          <div class="stat-sub">Recorded purchases</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Average Daily Spending</span><span class="stat-icon amber">${icon("clock", 16)}</span></div>
          <div class="stat-value tabular">${esc(formatMoney(s.average_daily_spending, cur))}</div>
          <div class="stat-sub">Per day average</div>
        </div>
      </div>

      <!-- Subtabs -->
      <div class="subtabs">
        <button type="button" class="subtab-btn ${sub === "overview" ? "active" : ""}" data-pf-tab="overview">${icon("home", 15)} Overview</button>
        <button type="button" class="subtab-btn ${sub === "history" ? "active" : ""}" data-pf-tab="history">${icon("calendar", 15)} History & Calendar</button>
        <button type="button" class="subtab-btn ${sub === "analytics" ? "active" : ""}" data-pf-tab="analytics">${icon("barChart", 15)} Analytics</button>
        <button type="button" class="subtab-btn ${sub === "income" ? "active" : ""}" data-pf-tab="income">${icon("trendingUp", 15)} My Income</button>
        <button type="button" class="subtab-btn ${sub === "goals" ? "active" : ""}" data-pf-tab="goals">${icon("target", 15)} Savings Goals</button>
      </div>

      ${bodyHtml}
    </div>
  `;
}

export function renderBudgetPlannerPage(user) {
  const cur = user?.currency || "INR";
  const b = pfState.budgets;
  if (!b) {
    if (pfState.error) {
      return `
        <div class="empty-state">
          <div class="empty-icon">${icon("alert", 22)}</div>
          <h3>Could not load Budget Planner</h3>
          <p>${esc(pfState.error)}</p>
          <button type="button" class="btn btn-primary" id="bp-retry-btn">Retry</button>
        </div>
      `;
    }
    return `<div class="empty-state"><div class="boot-spinner"></div><p>Loading Budget Planner...</p></div>`;
  }

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">Budget Planner</h1>
          <p class="page-subtitle">Set monthly, weekly, daily, and category limits with automatic 75% / 90% / 100% alerts.</p>
        </div>
        <div class="header-actions">
          <input type="month" class="input" id="bp-month-select" value="${esc(pfState.budgetMonth)}" style="width:auto;" />
          <button type="button" class="btn btn-secondary" data-nav="expenses">${icon("arrowLeft", 15)} Back to My Expenses</button>
        </div>
      </div>

      ${
        b.alerts?.length
          ? `
        <div class="invite-strip" style="border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.09);margin-bottom:20px;">
          <div class="invite-strip-info">
            <div class="invite-icon-box" style="background:rgba(245,158,11,0.18);color:#FBBF24;">${icon("alert", 18)}</div>
            <div>
              <strong style="font-size:14px;color:#FDE68A;">Active Budget Warnings (${b.alerts.length})</strong>
              <div style="font-size:12.5px;color:var(--text-secondary);">${b.alerts.map((a) => esc(a.message)).join(" · ")}</div>
            </div>
          </div>
        </div>
      `
          : ""
      }

      <form id="budget-planner-form">
        <div class="settings-grid" style="margin-bottom:22px;">
          <div class="settings-card">
            <h3>Overall Spending Limits (${esc(b.month_key)})</h3>
            <div class="field">
              <label>Overall Monthly Budget (${esc(cur)})</label>
              <input class="input tabular" id="bp-monthly" type="number" step="0.01" min="0" value="${b.monthly_limit}" placeholder="20000" />
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label>Weekly Budget (${esc(cur)})</label>
                <input class="input tabular" id="bp-weekly" type="number" step="0.01" min="0" value="${b.weekly_limit}" placeholder="5000" />
              </div>
              <div class="field">
                <label>Daily Spending Target (${esc(cur)})</label>
                <input class="input tabular" id="bp-daily" type="number" step="0.01" min="0" value="${b.daily_target}" placeholder="650" />
              </div>
            </div>
            <div style="font-size:12px;color:var(--text-muted);">
              Category budgets help organize your monthly budget — overall expenditure strictly reflects your actual transactions and is never double-counted.
            </div>
          </div>

          <div class="settings-card">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <h3>Monthly Budget Health</h3>
              ${alertBadgeHtml(b.overall_alert_level, b.overall_percent_used)}
            </div>
            <div class="savings-numbers">
              <div class="savings-num"><small>Planned Budget</small><strong>${esc(formatMoney(b.monthly_limit, cur))}</strong></div>
              <div class="savings-num"><small>Actual Spent</small><strong style="color:#C4B5FD;">${esc(formatMoney(b.overall_spent, cur))}</strong></div>
              <div class="savings-num"><small>Remaining</small><strong style="color:${b.overall_remaining >= 0 ? "#4ADE80" : "#F87171"};">${esc(formatMoney(b.overall_remaining, cur))}</strong></div>
            </div>
            <div class="progress-track" style="height:10px;">
              <div class="progress-fill ${b.overall_alert_level === "exceeded" ? "" : ""}" style="width:${Math.min(100, b.overall_percent_used)}%;${b.overall_alert_level === "exceeded" ? "background:#EF4444;" : b.overall_alert_level === "critical" ? "background:#F97316;" : b.overall_alert_level === "warning" ? "background:#F59E0B;" : ""}"></div>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);">
              Allocated across categories: <strong class="tabular">${esc(formatMoney(b.total_allocated_categories, cur))}</strong>
            </div>
          </div>
        </div>

        <div class="panel-card">
          <div class="section-header" style="flex-wrap:wrap;">
            <div>
              <h3 class="section-title">Category-wise Monthly Budgets</h3>
              <p style="margin:2px 0 0;font-size:12px;color:var(--text-muted);">Enter monthly limits per category and track remaining balance automatically.</p>
            </div>
            <button type="submit" class="btn btn-primary" id="bp-save-btn">${icon("check", 16)} Save Budgets</button>
          </div>

          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Monthly Limit (${esc(cur)})</th>
                  <th>Spent</th>
                  <th>Remaining</th>
                  <th style="min-width:170px;">Progress & Alert</th>
                </tr>
              </thead>
              <tbody>
                ${b.editable_categories
                  .map(
                    (c) => `
                  <tr>
                    <td>
                      <span style="display:inline-flex;align-items:center;gap:8px;font-weight:600;">
                        <span style="width:9px;height:9px;border-radius:999px;background:${esc(c.color)};"></span>
                        ${esc(c.category)}
                      </span>
                    </td>
                    <td>
                      <input type="number" step="0.01" min="0" class="input tabular bp-cat-input" data-bp-cat="${esc(c.category)}" value="${c.budget_limit || ""}" placeholder="0" style="width:130px;padding:6px 10px;" />
                    </td>
                    <td class="tabular">${esc(formatMoney(c.spent, cur))}</td>
                    <td class="tabular" style="color:${c.budget_limit > 0 ? (c.remaining >= 0 ? "#4ADE80" : "#F87171") : "var(--text-muted)"};">
                      ${c.budget_limit > 0 ? esc(formatMoney(c.remaining, cur)) : "—"}
                    </td>
                    <td>
                      <div style="display:flex;flex-direction:column;gap:5px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                          ${alertBadgeHtml(c.alert_level, c.percent_used)}
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${Math.min(100, c.percent_used)}%;${c.alert_level === "exceeded" ? "background:#EF4444;" : c.alert_level === "critical" ? "background:#F97316;" : c.alert_level === "warning" ? "background:#F59E0B;" : ""}"></div>
                        </div>
                      </div>
                    </td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </form>
    </div>
  `;
}

// ---------- EVENT BINDERS ----------

export function bindMyExpensesEvents({ user, render, toast }) {
  const cur = user?.currency || "INR";

  const reloadAndRender = async () => {
    try {
      await loadPersonalAll();
    } catch (err) {
      toast(err.message, "error");
    }
    render();
  };

  document.getElementById("pf-retry-btn")?.addEventListener("click", reloadAndRender);

  const openAdd = (existing = null) =>
    openAddPersonalExpenseModal({
      user,
      categories: pfState.categories,
      paymentMethods: pfState.paymentMethods,
      expense: existing,
      defaultDate: pfState.selectedCalendarDate,
      toast,
      onSaved: reloadAndRender,
    });

  ["pf-add-expense-btn", "pf-empty-add-btn", "pf-hist-add-btn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => openAdd(null));
  });

  document.getElementById("pf-export-btn")?.addEventListener("click", () => {
    openExportExpensesModal({ user, toast });
  });

  // Period Switcher
  document.querySelectorAll("[data-pf-period]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      pfState.period = btn.dataset.pfPeriod;
      if (pfState.period !== "custom") {
        await reloadAndRender();
      } else {
        render();
      }
    });
  });

  document.getElementById("pf-apply-custom")?.addEventListener("click", async () => {
    pfState.customStart = document.getElementById("pf-custom-start").value;
    pfState.customEnd = document.getElementById("pf-custom-end").value;
    try {
      await reloadAndRender();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  // Subtabs
  document.querySelectorAll("[data-pf-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      pfState.subtab = btn.dataset.pfTab;
      render();
    });
  });

  // Expense row open / edit / delete
  const allKnown = [...(pfState.dashboard?.recent_expenses || []), ...(pfState.historyList || [])];
  const findExp = (id) => allKnown.find((x) => x.id === id);

  document.querySelectorAll("[data-pf-open]").forEach((el) => {
    el.addEventListener("click", () => {
      const exp = findExp(el.dataset.pfOpen);
      if (!exp) return;
      openPersonalExpenseDetailModal({
        expense: exp,
        currency: cur,
        toast,
        onEdit: (obj) => openAdd(obj),
        onDeleted: reloadAndRender,
      });
    });
  });

  document.querySelectorAll("[data-pf-edit]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const exp = findExp(btn.dataset.pfEdit);
      if (exp) openAdd(exp);
    });
  });

  document.querySelectorAll("[data-pf-del]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openConfirmModal({
        title: "Delete Expense",
        message: `Delete "${btn.dataset.pfName}"?`,
        confirmText: "Delete",
        danger: true,
        onConfirm: async () => {
          await api.deletePersonalExpense(btn.dataset.pfDel);
          toast("Expense deleted.", "success");
          await reloadAndRender();
        },
      });
    });
  });

  // History & Calendar controls
  const histSearch = document.getElementById("pf-hist-search");
  if (histSearch) {
    let t = null;
    histSearch.addEventListener("input", (e) => {
      pfState.historyFilters.search = e.target.value;
      clearTimeout(t);
      t = setTimeout(async () => {
        const pos = histSearch.selectionStart;
        await reloadAndRender();
        const next = document.getElementById("pf-hist-search");
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      }, 220);
    });
  }

  document.getElementById("pf-hist-cat")?.addEventListener("change", async (e) => {
    pfState.historyFilters.category = e.target.value;
    await reloadAndRender();
  });
  document.getElementById("pf-hist-start")?.addEventListener("change", async (e) => {
    pfState.selectedCalendarDate = null;
    pfState.historyFilters.start_date = e.target.value;
    await reloadAndRender();
  });
  document.getElementById("pf-hist-end")?.addEventListener("change", async (e) => {
    pfState.selectedCalendarDate = null;
    pfState.historyFilters.end_date = e.target.value;
    await reloadAndRender();
  });
  document.getElementById("pf-hist-sort")?.addEventListener("change", async (e) => {
    pfState.historyFilters.sort = e.target.value;
    await reloadAndRender();
  });

  document.getElementById("cal-month-input")?.addEventListener("change", (e) => {
    if (e.target.value) {
      pfState.calendarMonth = e.target.value;
      render();
    }
  });
  document.getElementById("cal-clear-date")?.addEventListener("click", async () => {
    pfState.selectedCalendarDate = null;
    await reloadAndRender();
  });
  document.querySelectorAll("[data-cal-date]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      pfState.selectedCalendarDate =
        pfState.selectedCalendarDate === btn.dataset.calDate ? null : btn.dataset.calDate;
      await reloadAndRender();
    });
  });

  // Income actions
  ["pf-add-income-btn", "pf-empty-income-btn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => {
      openAddIncomeModal({
        user,
        incomeSources: pfState.incomeSources,
        paymentMethods: pfState.paymentMethods,
        toast,
        onSaved: reloadAndRender,
      });
    });
  });

  document.querySelectorAll("[data-del-income]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openConfirmModal({
        title: "Delete Income Record",
        message: "Remove this income entry?",
        confirmText: "Delete",
        danger: true,
        onConfirm: async () => {
          await api.deleteIncome(btn.dataset.delIncome);
          toast("Income entry removed.", "success");
          await reloadAndRender();
        },
      });
    });
  });

  // Savings Goals actions
  ["pf-create-goal-btn", "pf-empty-goal-btn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => {
      openCreateGoalModal({ user, toast, onSaved: reloadAndRender });
    });
  });

  document.querySelectorAll("[data-contrib-goal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const g = (pfState.goals || []).find((x) => x.id === btn.dataset.contribGoal);
      if (!g) return;
      openContributeGoalModal({ goal: g, user, toast, onSaved: reloadAndRender });
    });
  });

  document.querySelectorAll("[data-del-goal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openConfirmModal({
        title: "Delete Savings Goal",
        message: `Delete goal "${btn.dataset.goalTitle}" and its contribution history?`,
        confirmText: "Delete Goal",
        danger: true,
        onConfirm: async () => {
          await api.deleteGoal(btn.dataset.delGoal);
          toast("Goal deleted.", "success");
          await reloadAndRender();
        },
      });
    });
  });
}

export function bindBudgetPlannerEvents({ render, toast }) {
  document.getElementById("bp-retry-btn")?.addEventListener("click", async () => {
    try {
      await loadBudgetPlannerData();
    } catch (err) {
      toast(err.message, "error");
    }
    render();
  });

  document.getElementById("bp-month-select")?.addEventListener("change", async (e) => {
    if (!e.target.value) return;
    pfState.budgetMonth = e.target.value;
    await loadBudgetPlannerData();
    render();
  });

  document.getElementById("budget-planner-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("bp-save-btn");
    btn.disabled = true;

    const category_budgets = {};
    document.querySelectorAll("[data-bp-cat]").forEach((inp) => {
      category_budgets[inp.dataset.bpCat] = Number(inp.value || 0);
    });

    try {
      pfState.budgets = await api.saveBudgets({
        month_key: pfState.budgetMonth,
        monthly_limit: Number(document.getElementById("bp-monthly").value || 0),
        weekly_limit: Number(document.getElementById("bp-weekly").value || 0),
        daily_target: Number(document.getElementById("bp-daily").value || 0),
        category_budgets,
      });
      toast("Budgets saved & alerts updated.", "success");
      render();
    } catch (err) {
      toast(err.message, "error");
      btn.disabled = false;
    }
  });
}
