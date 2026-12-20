import { api } from "./api.js";
import { icon } from "./icons.js";
import { openConfirmModal } from "./modals.js";
import {
  openAddExpenseModal,
  openCreateTripModal,
  openExpenseDetailModal,
  openRecordSettlementModal,
  openTripInviteModal,
  openTripReportModal,
} from "./trips_modals.js";
import {
  avatarHtml,
  esc,
  formatDate,
  formatMoney,
  formatRelativeTime,
} from "./utils.js";

export const tripState = {
  trips: [],
  summary: null,
  activeTripId: null,
  ledger: null,
  subtab: "overview", // overview | expenses | settle | analytics
  selectedReportMemberId: null,
  expenseFilters: {
    search: "",
    category: "all",
    payer: "all",
  },
};

export async function loadTripsList() {
  const res = await api.listTrips();
  tripState.trips = res.trips || [];
  tripState.summary = res.summary || {
    total_trips: 0,
    total_group_expenses: 0,
    active_trips: 0,
    completed_trips: 0,
    pending_settlements: 0,
  };
}

export async function loadTripDetail(tid) {
  const res = await api.getTrip(tid);
  tripState.activeTripId = tid;
  tripState.ledger = res;
  if (!tripState.selectedReportMemberId || !res.members.some((m) => m.id === tripState.selectedReportMemberId)) {
    tripState.selectedReportMemberId = res.my_member_id || res.members[0]?.id || null;
  }
}

function renderTripCard(t) {
  const cur = t.currency || "INR";
  const settledBadge =
    t.settlement_status === "Settled"
      ? `<span class="badge badge-settled">All Settled</span>`
      : t.settlement_status === "No Expenses"
      ? `<span class="badge badge-someday">No Expenses</span>`
      : `<span class="badge badge-pending-settle">Pending Settlements</span>`;

  return `
    <article class="trip-card" data-open-trip="${t.id}">
      <div class="trip-cover">
        ${t.cover_image_url ? `<img src="${esc(t.cover_image_url)}" alt="${esc(t.name)}" loading="lazy" />` : ""}
        <div class="trip-cover-overlay">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span class="badge ${t.status === "completed" ? "badge-status-purchased" : "badge-important"}">${t.status === "completed" ? "Completed" : "Active"}</span>
            ${settledBadge}
          </div>
          <div>
            <div style="font-size:11.5px;color:rgba(250,250,250,0.8);display:flex;align-items:center;gap:5px;">
              ${icon("mapPin", 12)} ${esc(t.destination)}
            </div>
            <h3 style="margin:3px 0 0;font-family:var(--font-display);font-size:18px;font-weight:700;letter-spacing:-0.02em;">${esc(t.name)}</h3>
          </div>
        </div>
      </div>

      <div class="trip-body">
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--text-secondary);">
          <span>${icon("calendar", 13)} ${esc(formatDate(t.start_date))} – ${esc(formatDate(t.end_date))}</span>
          <span class="qty-tag">${t.duration_days} ${t.duration_days === 1 ? "Day" : "Days"}</span>
        </div>

        <div class="trip-stats-row">
          <div class="trip-stat-cell">
            <small>Participants</small>
            <strong>${t.member_count} Friends</strong>
          </div>
          <div class="trip-stat-cell">
            <small>Total Expenses</small>
            <strong class="tabular">${esc(formatMoney(t.total_expenses, cur))}</strong>
          </div>
          <div class="trip-stat-cell">
            <small>Pending</small>
            <strong class="tabular" style="color:${t.pending_settlement_amount > 0 ? "#FBBF24" : "#4ADE80"};">${esc(formatMoney(t.pending_settlement_amount, cur))}</strong>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--text-muted);padding-top:4px;border-top:1px solid var(--border);margin-top:auto;">
          <span>Created by <strong style="color:var(--text-secondary);">${esc(t.created_by_name)}</strong></span>
          <span style="color:#C4B5FD;font-weight:500;">Open Trip →</span>
        </div>
      </div>
    </article>
  `;
}

export function renderTripsDashboard(user) {
  const s = tripState.summary || {
    total_trips: 0,
    total_group_expenses: 0,
    active_trips: 0,
    completed_trips: 0,
    pending_settlements: 0,
  };
  const cur = user?.currency || "INR";
  const activeTrips = tripState.trips.filter((t) => t.status === "active");
  const completedTrips = tripState.trips.filter((t) => t.status === "completed");

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">Trips & Expenses</h1>
          <p class="page-subtitle">Split group expenses transparently and settle up in the fewest transactions.</p>
        </div>
        <div class="header-actions">
          <div style="display:flex;gap:6px;">
            <input class="input" id="join-trip-code-in" placeholder="Trip invite code (TRP-...)" style="width:190px;padding:8px 12px;" />
            <button type="button" class="btn btn-secondary" id="join-trip-btn">Join Trip</button>
          </div>
          <button type="button" class="btn btn-primary" id="create-trip-btn">${icon("plus", 16)} Create New Trip</button>
        </div>
      </div>

      <div class="stats-grid-5">
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Total Trips</span><span class="stat-icon violet">${icon("compass", 16)}</span></div>
          <div class="stat-value tabular">${s.total_trips}</div>
          <div class="stat-sub">All shared adventures</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Total Group Expenses</span><span class="stat-icon blue">${icon("wallet", 16)}</span></div>
          <div class="stat-value tabular">${esc(formatMoney(s.total_group_expenses, cur))}</div>
          <div class="stat-sub">Across your trips</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Active Trips</span><span class="stat-icon amber">${icon("flame", 16)}</span></div>
          <div class="stat-value tabular">${s.active_trips}</div>
          <div class="stat-sub">Currently ongoing</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Completed Trips</span><span class="stat-icon green">${icon("checkCircle", 16)}</span></div>
          <div class="stat-value tabular">${s.completed_trips}</div>
          <div class="stat-sub">In trip history</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Pending Settlements</span><span class="stat-icon amber">${icon("receipt", 16)}</span></div>
          <div class="stat-value tabular">${s.pending_settlements}</div>
          <div class="stat-sub">${s.pending_settlements === 1 ? "Trip needs settling" : "Trips need settling"}</div>
        </div>
      </div>

      ${
        tripState.trips.length === 0
          ? `
        <div class="empty-state">
          <div class="empty-icon">${icon("compass", 24)}</div>
          <h3>Plan your first shared trip</h3>
          <p>Create a trip with friends, track hotel, food, fuel, and ticket bills in real time, and see exactly who owes whom.</p>
          <button type="button" class="btn btn-primary" id="empty-create-trip-btn">${icon("plus", 16)} Create New Trip</button>
        </div>
      `
          : `
        ${
          activeTrips.length
            ? `
          <div style="margin-bottom:28px;">
            <div class="section-header"><h2 class="section-title">Active Trips (${activeTrips.length})</h2></div>
            <div class="trips-grid">${activeTrips.map(renderTripCard).join("")}</div>
          </div>
        `
            : ""
        }
        ${
          completedTrips.length
            ? `
          <div>
            <div class="section-header"><h2 class="section-title">Trip History (${completedTrips.length})</h2></div>
            <div class="trips-grid">${completedTrips.map(renderTripCard).join("")}</div>
          </div>
        `
            : ""
        }
      `
      }
    </div>
  `;
}

function renderTripOverviewTab(ledger) {
  const { trip, members, participant_reports, activities, pending_transfers } = ledger;
  const cur = trip.currency || "INR";
  const myReport = participant_reports.find((r) => r.is_me) || participant_reports[0];

  return `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Total Group Spending</span><span class="stat-icon violet">${icon("wallet", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(trip.total_expenses, cur))}</div>
        <div class="stat-sub">${ledger.expenses.length} recorded expenses</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Your Total Paid</span><span class="stat-icon blue">${icon("receipt", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(myReport?.total_paid || 0, cur))}</div>
        <div class="stat-sub">Your fair share: ${esc(formatMoney(myReport?.fair_share || 0, cur))}</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Your Net Balance</span><span class="stat-icon ${(myReport?.remaining_net_balance || 0) >= 0 ? "green" : "amber"}">${icon("trendingUp" in {} ? "trendingUp" : "barChart", 16)}</span></div>
        <div class="stat-value tabular" style="color:${(myReport?.remaining_net_balance || 0) > 0 ? "#4ADE80" : (myReport?.remaining_net_balance || 0) < 0 ? "#FBBF24" : "var(--text-main)"};">
          ${(myReport?.remaining_net_balance || 0) > 0 ? `+${formatMoney(myReport.remaining_net_balance, cur)}` : formatMoney(myReport?.remaining_net_balance || 0, cur)}
        </div>
        <div class="stat-sub">${(myReport?.remaining_net_balance || 0) > 0 ? "To receive" : (myReport?.remaining_net_balance || 0) < 0 ? "To pay" : "All settled"}</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Pending to Settle</span><span class="stat-icon amber">${icon("clock", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(trip.pending_settlement_amount, cur))}</div>
        <div class="stat-sub">${pending_transfers.length} ${pending_transfers.length === 1 ? "transfer" : "transfers"} needed</div>
      </div>
    </div>

    <div class="dashboard-layout">
      <div>
        <div class="section-header">
          <h2 class="section-title">Participant Balances (${members.length})</h2>
          <button type="button" class="btn btn-ghost btn-sm" data-trip-tab="settle">Settle Balances →</button>
        </div>

        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Participant</th>
                <th>Total Paid</th>
                <th>Fair Share</th>
                <th>Net Balance</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${participant_reports
                .map((r) => {
                  const bal = r.remaining_net_balance;
                  const statusBadge =
                    bal > 0
                      ? `<span class="badge badge-settled">Receives ${esc(formatMoney(bal, cur))}</span>`
                      : bal < 0
                      ? `<span class="badge badge-pending-settle">Pays ${esc(formatMoney(Math.abs(bal), cur))}</span>`
                      : `<span class="badge badge-status-want">Settled</span>`;
                  return `
                    <tr data-open-member-report="${r.member_id}" style="cursor:pointer;" title="View ${esc(r.display_name)}'s report">
                      <td>
                        <div style="display:flex;align-items:center;gap:10px;">
                          ${avatarHtml(r.display_name, r.avatar_url, r.avatar_color, "avatar-sm")}
                          <div>
                            <strong style="font-size:13px;">${esc(r.display_name)}${r.is_me ? " (You)" : ""}</strong>
                            <div style="font-size:11px;color:var(--text-muted);">${r.user_id ? "Registered" : "Manual"}</div>
                          </div>
                        </div>
                      </td>
                      <td class="tabular">${esc(formatMoney(r.total_paid, cur))}</td>
                      <td class="tabular">${esc(formatMoney(r.fair_share, cur))}</td>
                      <td class="tabular" style="font-weight:600;color:${bal > 0 ? "#4ADE80" : bal < 0 ? "#FBBF24" : "var(--text-secondary)"};">
                        ${bal > 0 ? `+${formatMoney(bal, cur)}` : formatMoney(bal, cur)}
                      </td>
                      <td>${statusBadge}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel-card">
        <div class="section-header" style="margin-bottom:12px;">
          <h3 class="section-title" style="font-size:15px;">Recent Trip Activity</h3>
        </div>
        ${
          activities?.length
            ? `
          <div class="activity-list">
            ${activities
              .slice(0, 10)
              .map(
                (a) => `
              <div class="activity-item">
                ${avatarHtml(a.user_name, null, a.user_avatar_color, "avatar-sm")}
                <div>
                  <div class="activity-text">${esc(a.description)}</div>
                  <div class="activity-time">${esc(formatRelativeTime(a.created_at))}</div>
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        `
            : `<div style="font-size:12.5px;color:var(--text-muted);">No trip activity yet.</div>`
        }
      </div>
    </div>
  `;
}

function renderTripExpensesTab(ledger) {
  const { trip, members, expenses, categories } = ledger;
  const cur = trip.currency || "INR";
  const f = tripState.expenseFilters;
  const q = f.search.trim().toLowerCase();

  const filtered = expenses.filter((e) => {
    if (f.category !== "all" && e.category !== f.category) return false;
    if (f.payer !== "all" && e.paid_by_member_id !== f.payer) return false;
    if (q) {
      const hay = `${e.title} ${e.category} ${e.paid_by_name} ${e.merchant_name || ""} ${e.notes || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return `
    <div class="toolbar">
      <div class="toolbar-top">
        <div class="search-wrap">
          ${icon("search", 15)}
          <input class="input search-input" id="exp-filter-search" placeholder="Search expenses by title, merchant, or payer..." value="${esc(f.search)}" />
        </div>
        <select class="select filter-select" id="exp-filter-category">
          <option value="all" ${f.category === "all" ? "selected" : ""}>All Categories</option>
          ${categories.map((c) => `<option value="${esc(c)}" ${f.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
        </select>
        <select class="select filter-select" id="exp-filter-payer">
          <option value="all" ${f.payer === "all" ? "selected" : ""}>Paid by Anyone</option>
          ${members.map((m) => `<option value="${m.id}" ${f.payer === m.id ? "selected" : ""}>Paid by ${esc(m.display_name)}</option>`).join("")}
        </select>
        <button type="button" class="btn btn-primary" id="tab-add-expense-btn">${icon("plus", 15)} Add Expense</button>
      </div>
    </div>

    ${
      filtered.length
        ? `
      <div class="expense-list">
        ${filtered
          .map(
            (e) => `
          <div class="expense-row-card" data-open-expense="${e.id}" style="cursor:pointer;">
            <div style="display:flex;align-items:center;gap:14px;min-width:0;flex:1;">
              <div class="expense-cat-dot">${icon("receipt", 18)}</div>
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:15px;">${esc(e.title)}</strong>
                  <span class="qty-tag">${esc(e.category)}</span>
                  <span class="qty-tag">${esc(e.split_method)} split</span>
                  ${e.receipt_url ? `<span class="qty-tag" style="color:#93C5FD;">Receipt</span>` : ""}
                </div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;">
                  Paid by <strong style="color:var(--text-main);">${esc(e.paid_by_name)}</strong> · ${esc(formatDate(e.expense_date))} · Split among ${e.splits.map((s) => esc(s.member_name)).join(", ")}
                </div>
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:12px;justify-content:flex-end;">
              <div style="text-align:right;">
                <div class="tabular" style="font-family:var(--font-display);font-size:18px;font-weight:700;">${esc(formatMoney(e.amount, cur))}</div>
                <div style="font-size:11px;color:var(--text-muted);">${e.splits.length} ${e.splits.length === 1 ? "share" : "shares"}</div>
              </div>
              <button type="button" class="icon-btn" data-edit-expense="${e.id}" title="Edit Expense">${icon("edit", 14)}</button>
              <button type="button" class="icon-btn danger" data-del-expense="${e.id}" data-exp-title="${esc(e.title)}" title="Delete Expense">${icon("trash", 14)}</button>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `
        : `
      <div class="empty-state">
        <div class="empty-icon">${icon("receipt", 22)}</div>
        <h3>${expenses.length ? "No expenses match your filters" : "No expenses recorded yet"}</h3>
        <p>${expenses.length ? "Try clearing your search or category filter." : "Record your first hotel, food, fuel, or ticket bill to start tracking splits."}</p>
        <button type="button" class="btn btn-primary" id="empty-add-exp-btn">${icon("plus", 16)} Add Expense</button>
      </div>
    `
    }
  `;
}

function renderSettleBalancesTab(ledger) {
  const { trip, participant_reports, pending_transfers, recorded_settlements } = ledger;
  const cur = trip.currency || "INR";

  return `
    ${
      trip.is_all_settled
        ? `
      <div class="all-settled-banner">
        <div style="display:flex;align-items:center;gap:14px;">
          <div class="stat-icon green" style="width:44px;height:44px;border-radius:12px;">${icon("checkCircle", 22)}</div>
          <div>
            <h3 style="margin:0;font-family:var(--font-display);font-size:18px;color:#86EFAC;">All Settled!</h3>
            <p style="margin:2px 0 0;font-size:13px;color:var(--text-secondary);">Every participant's balance for ${esc(trip.name)} is completely settled.</p>
          </div>
        </div>
        <button type="button" class="btn btn-secondary" id="settled-report-btn">${icon("printer", 15)} Download Final Report</button>
      </div>
    `
        : ""
    }

    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">
      <div>
        <h2 class="section-title">Smart Settlement Calculator</h2>
        <p style="margin:2px 0 0;font-size:12.5px;color:var(--text-muted);">Minimum practical transactions required to settle all outstanding balances.</p>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="record-custom-settle-btn">${icon("plus", 14)} Record Custom / Partial Payment</button>
    </div>

    <!-- Settlement Summary Pills -->
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px;">
      ${participant_reports
        .map((r) => {
          const bal = r.remaining_net_balance;
          const label =
            bal > 0
              ? `${r.display_name} receives ${formatMoney(bal, cur)}`
              : bal < 0
              ? `${r.display_name} pays ${formatMoney(Math.abs(bal), cur)}`
              : `${r.display_name}: Settled`;
          return `<span class="badge ${bal > 0 ? "badge-settled" : bal < 0 ? "badge-pending-settle" : "badge-status-want"}" style="padding:6px 12px;font-size:12px;">${esc(label)}</span>`;
        })
        .join("")}
    </div>

    <!-- Suggested Pending Transfers -->
    ${
      pending_transfers.length
        ? `
      <div class="data-table-wrap" style="margin-bottom:24px;">
        <table class="data-table">
          <thead>
            <tr>
              <th>Who Pays</th>
              <th>Who Receives</th>
              <th>Amount</th>
              <th>Status</th>
              <th style="text-align:right;">Action</th>
            </tr>
          </thead>
          <tbody>
            ${pending_transfers
              .map(
                (t, idx) => `
              <tr>
                <td>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="avatar avatar-sm" style="background:${esc(t.from_avatar_color)};">${esc(t.from_name.slice(0, 2).toUpperCase())}</span>
                    <strong>${esc(t.from_name)}</strong>
                  </div>
                </td>
                <td>
                  <div style="display:flex;align-items:center;gap:8px;">
                    ${icon("arrowRight", 14)}
                    <span class="avatar avatar-sm" style="background:${esc(t.to_avatar_color)};">${esc(t.to_name.slice(0, 2).toUpperCase())}</span>
                    <strong>${esc(t.to_name)}</strong>
                  </div>
                </td>
                <td class="tabular" style="font-weight:700;font-size:14.5px;">${esc(formatMoney(t.amount, cur))}</td>
                <td><span class="badge badge-pending-settle">Pending</span></td>
                <td style="text-align:right;">
                  <button type="button" class="btn btn-primary btn-sm" data-mark-transfer="${idx}">${icon("checkCircle", 14)} Mark as Paid</button>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `
        : `<div class="panel-card" style="margin-bottom:24px;color:var(--text-secondary);font-size:13.5px;">No remaining pending transfers calculated.</div>`
    }

    <!-- Recorded Settlements (Paid awaiting confirmation + Confirmed) -->
    <div class="section-header">
      <h2 class="section-title">Recorded Settlements (${recorded_settlements.length})</h2>
    </div>
    ${
      recorded_settlements.length
        ? `
      <div style="display:flex;flex-direction:column;gap:10px;">
        ${recorded_settlements
          .map(
            (s) => `
          <div class="settlement-card">
            <div class="settlement-flow">
              <strong>${esc(s.from_name)}</strong>
              ${icon("arrowRight", 14)}
              <strong>${esc(s.to_name)}</strong>
              <span class="tabular" style="font-weight:700;font-size:15px;margin-left:6px;">${esc(formatMoney(s.amount, cur))}</span>
              ${
                s.status === "confirmed"
                  ? `<span class="badge badge-settled">Confirmed</span>`
                  : `<span class="badge badge-paid-wait">Paid · Awaiting Confirmation</span>`
              }
              ${s.note ? `<span style="font-size:12px;color:var(--text-muted);">(${esc(s.note)})</span>` : ""}
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              ${
                s.status === "paid" && s.can_confirm
                  ? `<button type="button" class="btn btn-success btn-sm" data-confirm-settle="${s.id}">${icon("check", 14)} Confirm Receipt</button>`
                  : s.status === "paid"
                  ? `<span style="font-size:12px;color:var(--text-muted);">Waiting for ${esc(s.to_name)} to confirm</span>`
                  : `<span style="font-size:12px;color:#4ADE80;">Confirmed ${esc(formatRelativeTime(s.confirmed_at))}</span>`
              }
              ${
                s.can_cancel
                  ? `<button type="button" class="icon-btn danger" data-cancel-settle="${s.id}" title="Remove unconfirmed payment">${icon("trash", 14)}</button>`
                  : ""
              }
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `
        : `<div style="font-size:13px;color:var(--text-muted);">No payments have been recorded yet.</div>`
    }
  `;
}

function renderTripAnalyticsTab(ledger) {
  const { trip, participant_reports, analytics } = ledger;
  const cur = trip.currency || "INR";
  const selectedId = tripState.selectedReportMemberId || participant_reports[0]?.member_id;
  const rep = participant_reports.find((r) => r.member_id === selectedId) || participant_reports[0];

  const maxCat = Math.max(...(analytics.category_breakdown || []).map((c) => c.amount), 1);
  const maxPaid = Math.max(...participant_reports.map((r) => r.total_paid), 1);
  const maxDaily = Math.max(...(analytics.daily_breakdown || []).map((d) => d.amount), 1);

  return `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Total Expenditure</span><span class="stat-icon violet">${icon("wallet", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(analytics.total_expenditure, cur))}</div>
        <div class="stat-sub">${ledger.expenses.length} expenses total</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Average Per Person</span><span class="stat-icon blue">${icon("users", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(analytics.avg_per_person, cur))}</div>
        <div class="stat-sub">Across ${participant_reports.length} participants</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Highest Expense</span><span class="stat-icon amber">${icon("flame", 16)}</span></div>
        <div class="stat-value tabular">${analytics.highest_expense ? esc(formatMoney(analytics.highest_expense.amount, cur)) : "—"}</div>
        <div class="stat-sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${analytics.highest_expense ? esc(analytics.highest_expense.title) : "No expenses yet"}</div>
      </div>
      <div class="stat-card">
        <div class="stat-top"><span class="stat-label">Paid vs Pending Settlements</span><span class="stat-icon green">${icon("checkCircle", 16)}</span></div>
        <div class="stat-value tabular">${esc(formatMoney(analytics.paid_settlements_total, cur))}</div>
        <div class="stat-sub">Pending: ${esc(formatMoney(analytics.pending_settlements_total, cur))}</div>
      </div>
    </div>

    <!-- Individual Expense Report -->
    ${
      rep
        ? `
      <div class="panel-card" style="margin-bottom:20px;">
        <div class="section-header" style="flex-wrap:wrap;">
          <div>
            <h2 class="section-title">${esc(rep.display_name)}'s Trip Report</h2>
            <p style="margin:2px 0 0;font-size:12.5px;color:var(--text-muted);">Detailed contributions, fair share, and settlement breakdown.</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <select class="select" id="report-member-select" style="width:auto;min-width:170px;">
              ${participant_reports.map((r) => `<option value="${r.member_id}" ${r.member_id === rep.member_id ? "selected" : ""}>${esc(r.display_name)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-secondary btn-sm" id="open-full-pdf-btn">${icon("printer", 14)} Full PDF Report</button>
          </div>
        </div>

        <div class="stats-grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr));margin-bottom:16px;">
          <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px;">
            <div style="font-size:11.5px;color:var(--text-muted);">Total Amount Paid</div>
            <div class="tabular" style="font-size:18px;font-weight:700;margin-top:4px;">${esc(formatMoney(rep.total_paid, cur))}</div>
          </div>
          <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px;">
            <div style="font-size:11.5px;color:var(--text-muted);">Fair Share</div>
            <div class="tabular" style="font-size:18px;font-weight:700;margin-top:4px;">${esc(formatMoney(rep.fair_share, cur))}</div>
          </div>
          <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px;">
            <div style="font-size:11.5px;color:var(--text-muted);">${rep.raw_net_balance >= 0 ? "Amount to Receive" : "Amount to Pay"}</div>
            <div class="tabular" style="font-size:18px;font-weight:700;margin-top:4px;color:${rep.raw_net_balance >= 0 ? "#4ADE80" : "#FBBF24"};">
              ${esc(formatMoney(Math.abs(rep.raw_net_balance), cur))}
            </div>
          </div>
          <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px;">
            <div style="font-size:11.5px;color:var(--text-muted);">${rep.raw_net_balance >= 0 ? "Already Received" : "Already Paid"}</div>
            <div class="tabular" style="font-size:18px;font-weight:700;margin-top:4px;">
              ${esc(formatMoney(rep.raw_net_balance >= 0 ? rep.already_received : rep.already_paid, cur))}
            </div>
          </div>
          <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:12px;">
            <div style="font-size:11.5px;color:var(--text-muted);">Remaining Amount</div>
            <div class="tabular" style="font-size:18px;font-weight:700;margin-top:4px;color:${rep.remaining_net_balance > 0 ? "#4ADE80" : rep.remaining_net_balance < 0 ? "#FBBF24" : "var(--text-main)"};">
              ${esc(formatMoney(Math.abs(rep.remaining_net_balance), cur))}
            </div>
          </div>
        </div>

        ${
          rep.category_breakdown.length
            ? `
          <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Category Breakdown for ${esc(rep.display_name)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${rep.category_breakdown
              .map(
                (cb) => `<span class="qty-tag" style="padding:6px 10px;"><strong>${esc(cb.category)}:</strong> Paid ${esc(formatMoney(cb.paid, cur))} · Share ${esc(formatMoney(cb.share, cur))}</span>`
              )
              .join("")}
          </div>
        `
            : ""
        }
      </div>
    `
        : ""
    }

    <div class="analytics-grid">
      <div class="chart-card">
        <div class="chart-header"><h3 class="chart-title">Spending by Category</h3></div>
        ${
          analytics.category_breakdown.length
            ? analytics.category_breakdown
                .map(
                  (c) => `
              <div class="bar-row">
                <div class="bar-row-top"><strong>${esc(c.category)}</strong><span class="tabular">${esc(formatMoney(c.amount, cur))}</span></div>
                <div class="bar-track"><div class="bar-seg-wishlist" style="width:${Math.round((c.amount / maxCat) * 100)}%"></div></div>
              </div>
            `
                )
                .join("")
            : `<div style="color:var(--text-muted);font-size:13px;">No expense data yet.</div>`
        }
      </div>

      <div class="chart-card">
        <div class="chart-header"><h3 class="chart-title">Spending by Participant</h3></div>
        ${participant_reports
          .map(
            (r) => `
          <div class="bar-row">
            <div class="bar-row-top"><strong>${esc(r.display_name)}</strong><span class="tabular">${esc(formatMoney(r.total_paid, cur))}</span></div>
            <div class="bar-track"><div style="height:100%;width:${Math.round((r.total_paid / maxPaid) * 100)}%;background:${esc(r.avatar_color)};border-radius:999px;"></div></div>
          </div>
        `
          )
          .join("")}
      </div>

      <div class="chart-card" style="grid-column:1 / -1;">
        <div class="chart-header"><h3 class="chart-title">Daily Expenditure</h3></div>
        ${
          analytics.daily_breakdown.length
            ? `
          <div style="display:flex;align-items:flex-end;gap:12px;height:140px;padding-top:14px;overflow-x:auto;">
            ${analytics.daily_breakdown
              .map((d) => {
                const h = Math.max(10, Math.round((d.amount / maxDaily) * 100));
                return `
                  <div style="flex:1;min-width:64px;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end;">
                    <span class="tabular" style="font-size:11px;color:var(--text-secondary);">${esc(formatMoney(d.amount, cur))}</span>
                    <div style="width:100%;max-width:44px;height:${h}%;background:linear-gradient(180deg, #8B5CF6, #60A5FA);border-radius:8px 8px 4px 4px;"></div>
                    <span style="font-size:10.5px;color:var(--text-muted);">${esc(d.date.slice(5))}</span>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
            : `<div style="color:var(--text-muted);font-size:13px;">Add dated expenses to see daily spending trends.</div>`
        }
      </div>
    </div>
  `;
}

export function renderTripDetailPage() {
  const ledger = tripState.ledger;
  if (!ledger) {
    return `<div class="empty-state"><div class="boot-spinner"></div><p>Loading trip details...</p></div>`;
  }
  const { trip, members } = ledger;
  const sub = tripState.subtab;

  let tabHtml = "";
  if (sub === "overview") tabHtml = renderTripOverviewTab(ledger);
  else if (sub === "expenses") tabHtml = renderTripExpensesTab(ledger);
  else if (sub === "settle") tabHtml = renderSettleBalancesTab(ledger);
  else if (sub === "analytics") tabHtml = renderTripAnalyticsTab(ledger);

  return `
    <div class="view-animate">
      <div style="margin-bottom:14px;">
        <button type="button" class="btn btn-ghost btn-sm" id="back-to-trips-btn">${icon("arrowLeft", 15)} All Trips</button>
      </div>

      <div class="trip-hero-card">
        ${trip.cover_image_url ? `<div class="trip-hero-bg" style="background-image:url('${esc(trip.cover_image_url)}')"></div>` : ""}
        <div class="trip-hero-content">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              <span class="badge ${trip.status === "completed" ? "badge-status-purchased" : "badge-important"}">${trip.status === "completed" ? "Completed" : "Active Trip"}</span>
              <span class="badge ${trip.is_all_settled ? "badge-settled" : "badge-pending-settle"}">${trip.is_all_settled ? "All Settled!" : esc(trip.settlement_status)}</span>
              <span class="qty-tag">${trip.duration_days} ${trip.duration_days === 1 ? "Day" : "Days"} · ${members.length} Participants</span>
            </div>
            <h1 class="page-title" style="margin-bottom:4px;">${esc(trip.name)}</h1>
            <p class="page-subtitle">
              ${icon("mapPin", 14)} ${esc(trip.destination)} · ${esc(formatDate(trip.start_date))} – ${esc(formatDate(trip.end_date))}
            </p>
            ${trip.description ? `<p style="margin:8px 0 0;font-size:13px;color:var(--text-secondary);max-width:620px;">${esc(trip.description)}</p>` : ""}
          </div>

          <div class="header-actions">
            <button type="button" class="btn btn-primary" id="hero-add-exp-btn">${icon("plus", 16)} Add Expense</button>
            <button type="button" class="btn btn-secondary" data-trip-tab="expenses">${icon("receipt", 15)} View Expenses</button>
            <button type="button" class="btn btn-secondary" data-trip-tab="settle">${icon("checkCircle", 15)} Settle Balances</button>
            <button type="button" class="btn btn-secondary" id="hero-invite-btn">${icon("users", 15)} Participants</button>
            <button type="button" class="btn btn-secondary" id="hero-pdf-btn">${icon("printer", 15)} PDF Report</button>
            <button type="button" class="btn btn-secondary" id="hero-toggle-complete-btn">
              ${trip.status === "active" ? "Mark Completed" : "Reopen Trip"}
            </button>
            ${trip.is_creator ? `<button type="button" class="icon-btn danger" id="hero-delete-trip-btn" title="Delete Trip">${icon("trash", 15)}</button>` : ""}
          </div>
        </div>
      </div>

      <div class="subtabs">
        <button type="button" class="subtab-btn ${sub === "overview" ? "active" : ""}" data-trip-tab="overview">${icon("compass", 15)} Overview</button>
        <button type="button" class="subtab-btn ${sub === "expenses" ? "active" : ""}" data-trip-tab="expenses">${icon("receipt", 15)} Expenses (${ledger.expenses.length})</button>
        <button type="button" class="subtab-btn ${sub === "settle" ? "active" : ""}" data-trip-tab="settle">${icon("checkCircle", 15)} Settle Balances</button>
        <button type="button" class="subtab-btn ${sub === "analytics" ? "active" : ""}" data-trip-tab="analytics">${icon("barChart", 15)} Reports & Analytics</button>
      </div>

      ${tabHtml}
    </div>
  `;
}

// ---------- EVENT BINDERS ----------

export function bindTripsDashboardEvents({ user, navigateToTrip, render, toast }) {
  const openCreator = () =>
    openCreateTripModal({
      user,
      toast,
      onSaved: async (res) => {
        await loadTripsList();
        await navigateToTrip(res.trip.id);
      },
    });

  document.getElementById("create-trip-btn")?.addEventListener("click", openCreator);
  document.getElementById("empty-create-trip-btn")?.addEventListener("click", openCreator);

  document.getElementById("join-trip-btn")?.addEventListener("click", async () => {
    const code = document.getElementById("join-trip-code-in").value.trim();
    if (!code) return toast("Enter a trip invite code or link.", "warning");
    try {
      const res = await api.joinTrip(code);
      toast(`Joined trip "${res.trip.name}"!`, "success");
      await loadTripsList();
      await navigateToTrip(res.trip.id);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.querySelectorAll("[data-open-trip]").forEach((card) => {
    card.addEventListener("click", () => navigateToTrip(card.dataset.openTrip));
  });
}

export function bindTripDetailEvents({ navigateToTripsList, render, toast }) {
  const ledger = tripState.ledger;
  if (!ledger) return;
  const { trip, members, categories, my_member_id, expenses, pending_transfers } = ledger;

  const refreshTrip = async (newLedger = null) => {
    if (newLedger) {
      tripState.ledger = newLedger;
      // Also fetch latest activity
      const full = await api.getTrip(trip.id);
      tripState.ledger = full;
    } else {
      await loadTripDetail(trip.id);
    }
    render();
  };

  document.getElementById("back-to-trips-btn")?.addEventListener("click", navigateToTripsList);

  document.querySelectorAll("[data-trip-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      tripState.subtab = btn.dataset.tripTab;
      render();
    });
  });

  const openAdd = (existing = null) =>
    openAddExpenseModal({
      trip,
      members,
      categories,
      myMemberId: my_member_id,
      expense: existing,
      toast,
      onSaved: async (res) => refreshTrip(res),
    });

  ["hero-add-exp-btn", "tab-add-expense-btn", "empty-add-exp-btn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => openAdd(null));
  });

  document.getElementById("hero-invite-btn")?.addEventListener("click", () => {
    openTripInviteModal({
      trip,
      members,
      toast,
      onUpdated: async (res) => refreshTrip(res),
    });
  });

  const openReport = () => openTripReportModal({ ledger, toast });
  document.getElementById("hero-pdf-btn")?.addEventListener("click", openReport);
  document.getElementById("settled-report-btn")?.addEventListener("click", openReport);
  document.getElementById("open-full-pdf-btn")?.addEventListener("click", openReport);

  document.getElementById("hero-toggle-complete-btn")?.addEventListener("click", async () => {
    const nextStatus = trip.status === "active" ? "completed" : "active";
    try {
      const res = await api.updateTrip(trip.id, { status: nextStatus });
      toast(
        nextStatus === "completed"
          ? trip.is_all_settled
            ? "Trip completed and all settled!"
            : "Trip marked as completed. Pending balances can still be settled."
          : "Trip reopened.",
        "success"
      );
      await refreshTrip(res);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("hero-delete-trip-btn")?.addEventListener("click", () => {
    openConfirmModal({
      title: "Delete Trip",
      message: `Delete "${trip.name}" and all its recorded expenses and settlements? This cannot be undone.`,
      confirmText: "Delete Trip",
      danger: true,
      onConfirm: async () => {
        await api.deleteTrip(trip.id);
        toast("Trip deleted.", "success");
        await navigateToTripsList();
      },
    });
  });

  // Clicking a participant row jumps to their Individual Report
  document.querySelectorAll("[data-open-member-report]").forEach((row) => {
    row.addEventListener("click", () => {
      tripState.selectedReportMemberId = row.dataset.openMemberReport;
      tripState.subtab = "analytics";
      render();
    });
  });

  // Expenses tab filters & actions
  const searchIn = document.getElementById("exp-filter-search");
  if (searchIn) {
    searchIn.addEventListener("input", (e) => {
      tripState.expenseFilters.search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const next = document.getElementById("exp-filter-search");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });
  }
  document.getElementById("exp-filter-category")?.addEventListener("change", (e) => {
    tripState.expenseFilters.category = e.target.value;
    render();
  });
  document.getElementById("exp-filter-payer")?.addEventListener("change", (e) => {
    tripState.expenseFilters.payer = e.target.value;
    render();
  });

  document.querySelectorAll("[data-open-expense]").forEach((row) => {
    row.addEventListener("click", () => {
      const exp = expenses.find((x) => x.id === row.dataset.openExpense);
      if (!exp) return;
      openExpenseDetailModal({
        trip,
        expense: exp,
        toast,
        onEdit: (eObj) => openAdd(eObj),
        onDeleted: async (res) => refreshTrip(res),
      });
    });
  });

  document.querySelectorAll("[data-edit-expense]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const exp = expenses.find((x) => x.id === btn.dataset.editExpense);
      if (exp) openAdd(exp);
    });
  });

  document.querySelectorAll("[data-del-expense]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openConfirmModal({
        title: "Delete Expense",
        message: `Delete "${btn.dataset.expTitle}"? All participant balances will recalculate.`,
        confirmText: "Delete Expense",
        danger: true,
        onConfirm: async () => {
          const res = await api.deleteTripExpense(trip.id, btn.dataset.delExpense);
          toast("Expense deleted.", "success");
          await refreshTrip(res);
        },
      });
    });
  });

  // Settle Balances tab
  document.querySelectorAll("[data-mark-transfer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = pending_transfers[Number(btn.dataset.markTransfer)];
      if (!t) return;
      openRecordSettlementModal({
        trip,
        members,
        defaultFromId: t.from_member_id,
        defaultToId: t.to_member_id,
        defaultAmount: t.amount,
        toast,
        onRecorded: async (res) => refreshTrip(res),
      });
    });
  });

  document.getElementById("record-custom-settle-btn")?.addEventListener("click", () => {
    openRecordSettlementModal({
      trip,
      members,
      toast,
      onRecorded: async (res) => refreshTrip(res),
    });
  });

  document.querySelectorAll("[data-confirm-settle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        const res = await api.confirmSettlement(trip.id, btn.dataset.confirmSettle);
        toast("Receipt confirmed! Balances updated.", "success");
        await refreshTrip(res);
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });

  document.querySelectorAll("[data-cancel-settle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openConfirmModal({
        title: "Remove Unconfirmed Payment",
        message: "Remove this unconfirmed payment record?",
        confirmText: "Remove",
        danger: true,
        onConfirm: async () => {
          const res = await api.deleteSettlement(trip.id, btn.dataset.cancelSettle);
          toast("Payment record removed.", "success");
          await refreshTrip(res);
        },
      });
    });
  });

  // Reports member selector
  document.getElementById("report-member-select")?.addEventListener("change", (e) => {
    tripState.selectedReportMemberId = e.target.value;
    render();
  });
}
