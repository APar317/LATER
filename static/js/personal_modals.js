import { api } from "./api.js";
import { icon } from "./icons.js";
import { closeModal, openConfirmModal } from "./modals.js";
import { esc, formatDate, formatMoney } from "./utils.js";

const modalRoot = () => document.getElementById("modal-root");

function mountPFModal(html, onReady) {
  const root = modalRoot();
  root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">${html}</div>`;
  const backdrop = document.getElementById("modal-backdrop");
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal();
  });
  root.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", closeModal));
  if (onReady) onReady(root);
}

export function openAddPersonalExpenseModal({ user, categories, paymentMethods, expense = null, defaultDate = null, onSaved, toast }) {
  const isEdit = Boolean(expense);
  const cur = user?.currency || "INR";
  const today = new Date().toISOString().slice(0, 10);
  const initialDate = expense?.purchase_date || defaultDate || today;
  let receiptUrl = expense?.receipt_url || "";

  mountPFModal(
    `
    <div class="modal-panel modal-lg">
      <div class="modal-header">
        <h2>${isEdit ? "Edit Personal Expense" : "Add Personal Expense"}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="pf-expense-form">
        <div class="modal-body">
          <div class="form-grid-2">
            <div class="field">
              <label>Expense Name (What did you purchase?) <span class="req-star">*</span></label>
              <input class="input" id="pf-name" required placeholder="e.g. Lunch at Cafe, Metro Pass, Headphones" value="${esc(expense?.name || "")}" />
            </div>
            <div class="field">
              <label>Amount (${esc(cur)}) <span class="req-star">*</span></label>
              <input class="input tabular" id="pf-amount" type="number" step="0.01" min="0.01" required placeholder="450" value="${expense ? esc(expense.amount) : ""}" />
            </div>
          </div>

          <div class="form-grid-2" style="grid-template-columns:1fr 1fr 1fr;">
            <div class="field">
              <label>Purchase Date <span class="req-star">*</span></label>
              <input class="input" id="pf-date" type="date" required value="${esc(initialDate)}" />
            </div>
            <div class="field">
              <label>Category <span class="req-star">*</span></label>
              <select class="select" id="pf-category">
                ${categories
                  .map((c) => `<option value="${esc(c.name)}" ${(expense?.category || categories[0]?.name) === c.name ? "selected" : ""}>${esc(c.name)}</option>`)
                  .join("")}
                <option value="__custom__">+ Custom category...</option>
              </select>
            </div>
            <div class="field">
              <label>Payment Method <span class="req-star">*</span></label>
              <select class="select" id="pf-payment">
                ${paymentMethods
                  .map((pm) => `<option value="${esc(pm)}" ${(expense?.payment_method || paymentMethods[0]) === pm ? "selected" : ""}>${esc(pm)}</option>`)
                  .join("")}
              </select>
            </div>
          </div>

          <div class="field" id="pf-custom-cat-wrap" style="display:none;">
            <label>Custom Category Name <span class="req-star">*</span></label>
            <input class="input" id="pf-custom-cat" placeholder="e.g. Subscriptions, Gifts" maxlength="40" />
          </div>

          <div class="form-grid-2" style="grid-template-columns:1fr 1fr 110px;">
            <div class="field">
              <label>Store / Merchant Name (Optional)</label>
              <input class="input" id="pf-merchant" placeholder="e.g. Swiggy, Amazon, Starbucks" value="${esc(expense?.merchant_name || "")}" />
            </div>
            <div class="field">
              <label>Brand / Company (Optional)</label>
              <input class="input" id="pf-brand" placeholder="e.g. Apple, Nike" value="${esc(expense?.brand_name || "")}" />
            </div>
            <div class="field">
              <label>Quantity</label>
              <input class="input tabular" id="pf-qty" type="number" min="1" max="999" value="${esc(expense?.quantity || 1)}" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label>Product Description (Optional)</label>
              <input class="input" id="pf-desc" placeholder="Size, model, or short summary" value="${esc(expense?.description || "")}" />
            </div>
            <div class="field">
              <label>Receipt / Bill Image (Optional)</label>
              <div style="display:flex;gap:8px;align-items:center;">
                <input class="input" id="pf-receipt-url" placeholder="URL or upload receipt" value="${esc(receiptUrl)}" />
                <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                  ${icon("upload", 14)}
                  <input type="file" id="pf-receipt-file" accept="image/*" style="display:none;" />
                </label>
              </div>
            </div>
          </div>

          <div class="field">
            <label>Additional Notes (Optional)</label>
            <textarea class="textarea" id="pf-notes" style="min-height:60px;" placeholder="Any extra notes about this expense...">${esc(expense?.notes || "")}</textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="pf-save-btn">${icon("check", 16)} ${isEdit ? "Update Expense" : "Save Expense"}</button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      const catSel = root.querySelector("#pf-category");
      const customWrap = root.querySelector("#pf-custom-cat-wrap");
      catSel.addEventListener("change", () => {
        customWrap.style.display = catSel.value === "__custom__" ? "flex" : "none";
      });

      root.querySelector("#pf-receipt-file").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const up = await api.uploadImage(file);
          receiptUrl = up.url;
          root.querySelector("#pf-receipt-url").value = up.url;
          toast("Receipt uploaded.", "success");
        } catch (err) {
          toast(err.message, "error");
        }
      });

      root.querySelector("#pf-expense-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const catVal =
          catSel.value === "__custom__"
            ? root.querySelector("#pf-custom-cat").value.trim()
            : catSel.value;
        if (!catVal) return toast("Please enter a category name.", "warning");

        const payload = {
          name: root.querySelector("#pf-name").value.trim(),
          amount: Number(root.querySelector("#pf-amount").value),
          purchase_date: root.querySelector("#pf-date").value,
          category: catVal,
          payment_method: root.querySelector("#pf-payment").value,
          merchant_name: root.querySelector("#pf-merchant").value.trim(),
          brand_name: root.querySelector("#pf-brand").value.trim(),
          quantity: Number(root.querySelector("#pf-qty").value || 1),
          description: root.querySelector("#pf-desc").value.trim(),
          receipt_url: root.querySelector("#pf-receipt-url").value.trim(),
          notes: root.querySelector("#pf-notes").value.trim(),
        };

        const btn = root.querySelector("#pf-save-btn");
        btn.disabled = true;
        try {
          const res = isEdit
            ? await api.updatePersonalExpense(expense.id, payload)
            : await api.createPersonalExpense(payload);
          toast(isEdit ? "Expense updated." : "Expense recorded.", "success");
          if (res.budget_alerts?.length) {
            const firstAlert = res.budget_alerts[0];
            toast(firstAlert.message, "warning");
          }
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openPersonalExpenseDetailModal({ expense, currency, onEdit, onDeleted, toast }) {
  mountPFModal(
    `
    <div class="modal-panel">
      <div class="modal-header">
        <h2>${esc(expense.name)}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body">
        <div style="display:flex;justify-content:space-between;align-items:baseline;background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;">
          <div>
            <div style="font-size:12px;color:var(--text-muted);">${esc(expense.category)}${expense.merchant_name ? ` · ${esc(expense.merchant_name)}` : ""}</div>
            <div class="tabular" style="font-family:var(--font-display);font-size:26px;font-weight:700;margin-top:2px;">${esc(formatMoney(expense.amount, currency))}</div>
          </div>
          <div style="text-align:right;">
            <span class="qty-tag">${esc(expense.payment_method)}</span>
            <div style="font-size:12px;color:var(--text-muted);margin-top:6px;">${esc(formatDate(expense.purchase_date))}</div>
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:12px;">
          ${expense.brand_name ? `<span class="qty-tag">Brand: ${esc(expense.brand_name)}</span>` : ""}
          ${expense.quantity > 1 ? `<span class="qty-tag">Qty: ${expense.quantity}</span>` : ""}
          ${expense.description ? `<span class="qty-tag">${esc(expense.description)}</span>` : ""}
        </div>

        ${
          expense.notes
            ? `<div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:10px 12px;font-size:13px;color:var(--text-secondary);">${esc(expense.notes)}</div>`
            : ""
        }

        ${
          expense.receipt_url
            ? `<div><div style="font-size:12px;color:var(--text-muted);margin-bottom:6px;">Receipt / Bill</div><a href="${esc(expense.receipt_url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(expense.receipt_url)}" alt="Receipt" style="max-width:100%;max-height:240px;border-radius:10px;border:1px solid var(--border);" /></a></div>`
            : ""
        }
      </div>
      <div class="modal-footer" style="justify-content:space-between;">
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="pf-det-edit">${icon("edit", 14)} Edit</button>
          <button type="button" class="btn btn-danger btn-sm" id="pf-det-del">${icon("trash", 14)} Delete</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
    </div>
    `,
    (root) => {
      root.querySelector("#pf-det-edit").addEventListener("click", () => {
        closeModal();
        onEdit(expense);
      });
      root.querySelector("#pf-det-del").addEventListener("click", () => {
        openConfirmModal({
          title: "Delete Expense",
          message: `Delete "${expense.name}" (${formatMoney(expense.amount, currency)})?`,
          confirmText: "Delete",
          danger: true,
          onConfirm: async () => {
            await api.deletePersonalExpense(expense.id);
            toast("Expense deleted.", "success");
            await onDeleted();
          },
        });
      });
    }
  );
}

export function openAddIncomeModal({ user, incomeSources, paymentMethods, onSaved, toast }) {
  const cur = user?.currency || "INR";
  const today = new Date().toISOString().slice(0, 10);
  mountPFModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Record Income</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="pf-income-form">
        <div class="modal-body">
          <div class="field">
            <label>Income Source <span class="req-star">*</span></label>
            <select class="select" id="inc-source">
              ${incomeSources.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Amount (${esc(cur)}) <span class="req-star">*</span></label>
            <input class="input tabular" id="inc-amount" type="number" step="0.01" min="0.01" required placeholder="25000" />
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label>Date Received <span class="req-star">*</span></label>
              <input class="input" id="inc-date" type="date" required value="${today}" />
            </div>
            <div class="field">
              <label>Payment Method</label>
              <select class="select" id="inc-method">
                ${paymentMethods.map((pm) => `<option value="${esc(pm)}" ${pm === "Bank Transfer" ? "selected" : ""}>${esc(pm)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="field">
            <label>Notes (Optional)</label>
            <input class="input" id="inc-notes" placeholder="e.g. December stipend, freelance client" />
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="inc-save-btn">${icon("check", 15)} Save Income</button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      root.querySelector("#pf-income-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#inc-save-btn");
        btn.disabled = true;
        try {
          await api.addIncome({
            source: root.querySelector("#inc-source").value,
            amount: Number(root.querySelector("#inc-amount").value),
            date_received: root.querySelector("#inc-date").value,
            payment_method: root.querySelector("#inc-method").value,
            notes: root.querySelector("#inc-notes").value.trim(),
          });
          toast("Income recorded.", "success");
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openCreateGoalModal({ user, onSaved, toast }) {
  const cur = user?.currency || "INR";
  mountPFModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Create Savings Goal</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="pf-goal-form">
        <div class="modal-body">
          <div class="field">
            <label>Goal Title <span class="req-star">*</span></label>
            <input class="input" id="goal-title" required placeholder="e.g. Buy a New Laptop" />
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label>Target Amount (${esc(cur)}) <span class="req-star">*</span></label>
              <input class="input tabular" id="goal-target" type="number" step="0.01" min="1" required placeholder="60000" />
            </div>
            <div class="field">
              <label>Initial Savings (${esc(cur)})</label>
              <input class="input tabular" id="goal-initial" type="number" step="0.01" min="0" placeholder="0" />
            </div>
          </div>
          <div class="field">
            <label>Target Date (Optional)</label>
            <input class="input" id="goal-date" type="date" />
          </div>
          <div class="field">
            <label>Notes (Optional)</label>
            <input class="input" id="goal-notes" placeholder="Saving separately without inflating expenses" />
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="goal-save-btn">${icon("target", 15)} Create Goal</button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      root.querySelector("#pf-goal-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#goal-save-btn");
        btn.disabled = true;
        try {
          await api.createGoal({
            title: root.querySelector("#goal-title").value.trim(),
            target_amount: Number(root.querySelector("#goal-target").value),
            initial_savings: Number(root.querySelector("#goal-initial").value || 0),
            target_date: root.querySelector("#goal-date").value,
            notes: root.querySelector("#goal-notes").value.trim(),
          });
          toast("Savings goal created!", "success");
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openContributeGoalModal({ goal, user, onSaved, toast }) {
  const cur = user?.currency || "INR";
  const today = new Date().toISOString().slice(0, 10);
  mountPFModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Add Savings Contribution</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="pf-contrib-form">
        <div class="modal-body">
          <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:10px 12px;">
            <strong style="font-size:14px;">${esc(goal.title)}</strong>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Remaining to goal: <strong class="tabular">${esc(formatMoney(goal.remaining_amount, cur))}</strong></div>
          </div>
          <div class="field">
            <label>Contribution Amount (${esc(cur)}) <span class="req-star">*</span></label>
            <input class="input tabular" id="contrib-amt" type="number" step="0.01" min="0.01" required placeholder="5000" />
          </div>
          <div class="field">
            <label>Date</label>
            <input class="input" id="contrib-date" type="date" value="${today}" />
          </div>
          <div class="field">
            <label>Notes (Optional)</label>
            <input class="input" id="contrib-notes" placeholder="Monthly transfer" />
          </div>
          <div style="font-size:11.5px;color:var(--text-muted);">Note: Savings contributions are tracked separately and will NOT increase your personal expenses.</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="contrib-save-btn">${icon("check", 15)} Record Contribution</button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      root.querySelector("#pf-contrib-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#contrib-save-btn");
        btn.disabled = true;
        try {
          await api.contributeGoal(goal.id, {
            amount: Number(root.querySelector("#contrib-amt").value),
            contribution_date: root.querySelector("#contrib-date").value,
            notes: root.querySelector("#contrib-notes").value.trim(),
          });
          toast("Savings contribution recorded.", "success");
          closeModal();
          await onSaved();
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openExportExpensesModal({ user, toast }) {
  const cur = user?.currency || "INR";
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);

  mountPFModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Export Expense Report</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;font-size:13px;color:var(--text-secondary);">Choose a custom date range and download your expenses with monthly, category, and budget summaries.</p>
        <div class="form-grid-2">
          <div class="field">
            <label>Start Date</label>
            <input class="input" id="exp-dl-start" type="date" value="${monthStart}" />
          </div>
          <div class="field">
            <label>End Date</label>
            <input class="input" id="exp-dl-end" type="date" value="${today}" />
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
          <button type="button" class="btn btn-primary" id="dl-pdf-btn">${icon("printer", 15)} Download / Print PDF Report</button>
          <button type="button" class="btn btn-secondary" id="dl-csv-btn">${icon("download", 15)} Download CSV (.csv)</button>
          <button type="button" class="btn btn-secondary" id="dl-excel-btn">${icon("download", 15)} Download Excel (.xls)</button>
        </div>
      </div>
    </div>
    `,
    (root) => {
      const getRange = () => ({
        sd: root.querySelector("#exp-dl-start").value,
        ed: root.querySelector("#exp-dl-end").value,
      });

      root.querySelector("#dl-csv-btn").addEventListener("click", () => {
        const { sd, ed } = getRange();
        const qs = new URLSearchParams({ format: "csv" });
        if (sd) qs.set("start_date", sd);
        if (ed) qs.set("end_date", ed);
        window.location.href = `/api/personal/export?${qs.toString()}`;
        toast("Downloading CSV report...", "success");
      });

      root.querySelector("#dl-excel-btn").addEventListener("click", () => {
        const { sd, ed } = getRange();
        const qs = new URLSearchParams({ format: "xls" });
        if (sd) qs.set("start_date", sd);
        if (ed) qs.set("end_date", ed);
        window.location.href = `/api/personal/export?${qs.toString()}`;
        toast("Downloading Excel report...", "success");
      });

      root.querySelector("#dl-pdf-btn").addEventListener("click", async () => {
        const { sd, ed } = getRange();
        try {
          const data = await api.exportPersonalJson(sd, ed);
          const b = data.budget_comparison;
          mountPFModal(
            `
            <div class="modal-panel modal-lg">
              <div class="modal-header no-print">
                <h2>Personal Expense Report (PDF Preview)</h2>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="btn btn-primary btn-sm" id="pf-print-now">${icon("printer", 14)} Print / Save as PDF</button>
                  <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
                </div>
              </div>
              <div class="modal-body print-report-surface">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid var(--border);padding-bottom:12px;">
                  <div>
                    <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:var(--text-muted);font-weight:700;">LATER. — Personal Expense Report</div>
                    <h1 style="font-family:var(--font-display);font-size:22px;margin:4px 0;">${esc(user.display_name)}'s Expenses</h1>
                    <div style="font-size:12.5px;color:var(--text-secondary);">Period: ${esc(sd || "All")} to ${esc(ed || "All")}</div>
                  </div>
                  <div style="text-align:right;">
                    <div style="font-size:12px;color:var(--text-muted);">Total Spent</div>
                    <div class="tabular" style="font-size:22px;font-weight:700;">${esc(formatMoney(data.total_amount, cur))}</div>
                  </div>
                </div>

                <div class="form-grid-2">
                  <div>
                    <h3 style="margin:0 0 8px;font-size:14px;">Category-wise Summary</h3>
                    <div class="data-table-wrap">
                      <table class="data-table">
                        <thead><tr><th>Category</th><th>Amount</th></tr></thead>
                        <tbody>
                          ${(data.category_summary || [])
                            .map((c) => `<tr><td>${esc(c.category)}</td><td class="tabular">${esc(formatMoney(c.amount, cur))}</td></tr>`)
                            .join("")}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div>
                    <h3 style="margin:0 0 8px;font-size:14px;">Budget Comparison (${esc(b.month_key)})</h3>
                    <div class="data-table-wrap">
                      <table class="data-table">
                        <tbody>
                          <tr><td>Monthly Planned Budget</td><td class="tabular"><strong>${esc(formatMoney(b.monthly_limit, cur))}</strong></td></tr>
                          <tr><td>Actual Spent</td><td class="tabular">${esc(formatMoney(b.overall_spent, cur))}</td></tr>
                          <tr><td>Remaining</td><td class="tabular">${esc(formatMoney(b.overall_remaining, cur))}</td></tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                <div>
                  <h3 style="margin:0 0 8px;font-size:14px;">Expense Transactions (${data.expenses.length})</h3>
                  <div class="data-table-wrap">
                    <table class="data-table">
                      <thead><tr><th>Date</th><th>Expense</th><th>Category</th><th>Payment</th><th>Amount</th></tr></thead>
                      <tbody>
                        ${data.expenses
                          .map(
                            (e) => `
                          <tr>
                            <td>${esc(e.purchase_date)}</td>
                            <td><strong>${esc(e.name)}</strong>${e.merchant_name ? ` <span style="color:var(--text-muted);">(${esc(e.merchant_name)})</span>` : ""}</td>
                            <td>${esc(e.category)}</td>
                            <td>${esc(e.payment_method)}</td>
                            <td class="tabular"><strong>${esc(formatMoney(e.amount, cur))}</strong></td>
                          </tr>
                        `
                          )
                          .join("")}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
            `,
            (pRoot) => {
              pRoot.querySelector("#pf-print-now").addEventListener("click", () => window.print());
            }
          );
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  );
}
