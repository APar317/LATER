import { api } from "./api.js";
import { icon } from "./icons.js";
import { closeModal, openConfirmModal } from "./modals.js";
import {
  AVATAR_COLORS,
  CURRENCY_MAP,
  avatarHtml,
  copyToClipboard,
  esc,
  formatDate,
  formatMoney,
} from "./utils.js";

const modalRoot = () => document.getElementById("modal-root");

function mountTripModal(html, onReady) {
  const root = modalRoot();
  root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">${html}</div>`;
  const backdrop = document.getElementById("modal-backdrop");
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal();
  });
  root.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", closeModal));
  if (onReady) onReady(root);
}

export function openCreateTripModal({ user, trip = null, onSaved, toast }) {
  const isEdit = Boolean(trip);
  const today = new Date().toISOString().slice(0, 10);
  const defaultEnd = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  let coverUrl = trip?.cover_image_url || "";
  let draftParticipants = [];

  mountTripModal(
    `
    <div class="modal-panel modal-lg">
      <div class="modal-header">
        <h2>${isEdit ? "Edit Trip Details" : "Create a New Trip"}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="trip-form">
        <div class="modal-body">
          <div class="form-grid-2">
            <div class="field">
              <label>Trip Name <span class="req-star">*</span></label>
              <input class="input" id="trip-name" required placeholder="e.g. Manali Trip 2026" value="${esc(trip?.name || "")}" />
            </div>
            <div class="field">
              <label>Destination <span class="req-star">*</span></label>
              <input class="input" id="trip-dest" required placeholder="e.g. Manali, Himachal Pradesh" value="${esc(trip?.destination || "")}" />
            </div>
          </div>

          <div class="form-grid-2" style="grid-template-columns:1fr 1fr 1fr;">
            <div class="field">
              <label>Starting Date <span class="req-star">*</span></label>
              <input class="input" id="trip-start" type="date" required value="${esc(trip?.start_date || today)}" />
            </div>
            <div class="field">
              <label>Ending Date <span class="req-star">*</span></label>
              <input class="input" id="trip-end" type="date" required value="${esc(trip?.end_date || defaultEnd)}" />
            </div>
            <div class="field">
              <label>Currency <span class="req-star">*</span></label>
              <select class="select" id="trip-currency">
                ${Object.entries(CURRENCY_MAP)
                  .map(([c, info]) => `<option value="${c}" ${(trip?.currency || user?.currency || "INR") === c ? "selected" : ""}>${esc(info.label)}</option>`)
                  .join("")}
              </select>
            </div>
          </div>

          <div class="field">
            <label>Trip Cover Image (Optional)</label>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <input class="input" id="trip-cover-url" placeholder="https://... or upload cover photo" value="${esc(coverUrl)}" style="flex:1;min-width:200px;" />
              <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                ${icon("upload", 14)} Upload
                <input type="file" id="trip-cover-file" accept="image/*" style="display:none;" />
              </label>
              <img id="trip-cover-preview" class="img-preview-thumb" src="${esc(coverUrl)}" style="display:${coverUrl ? "block" : "none"};" alt="" onerror="this.style.display='none'" />
            </div>
          </div>

          <div class="field">
            <label>Trip Description (Optional)</label>
            <textarea class="textarea" id="trip-desc" style="min-height:66px;" placeholder="Itinerary notes, shared rules, or trip highlights...">${esc(trip?.description || "")}</textarea>
          </div>

          ${
            !isEdit
              ? `
            <div style="border-top:1px solid var(--border);padding-top:14px;">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
                <div>
                  <strong style="font-size:13.5px;">Add Participants</strong>
                  <div style="font-size:12px;color:var(--text-muted);">You're included automatically. Add friends manually now or share the invite link after creating.</div>
                </div>
              </div>

              <div class="member-row" style="margin-bottom:10px;">
                <div style="display:flex;align-items:center;gap:10px;">
                  ${avatarHtml(user.display_name, user.avatar_url, user.avatar_color, "avatar-sm")}
                  <div>
                    <strong style="font-size:13px;">${esc(user.display_name)} (You)</strong>
                    <div style="font-size:11.5px;color:var(--text-muted);">Trip Creator</div>
                  </div>
                </div>
                <span class="badge badge-must">Creator</span>
              </div>

              <div id="draft-participants-list" style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;"></div>

              <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;">
                <div class="form-grid-2" style="grid-template-columns:1fr 1fr 1fr auto;align-items:end;gap:8px;">
                  <div class="field">
                    <label>Friend's Full Name</label>
                    <input class="input" id="add-p-name" placeholder="e.g. Rahul" />
                  </div>
                  <div class="field">
                    <label>Email (Optional)</label>
                    <input class="input" id="add-p-email" type="email" placeholder="rahul@email.com" />
                  </div>
                  <div class="field">
                    <label>Avatar URL (Optional)</label>
                    <input class="input" id="add-p-avatar" placeholder="https://..." />
                  </div>
                  <button type="button" class="btn btn-secondary" id="add-p-btn">${icon("userPlus", 15)} Add</button>
                </div>
              </div>
            </div>
          `
              : ""
          }
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="save-trip-btn">
            ${icon("check", 16)} ${isEdit ? "Save Changes" : "Create Trip"}
          </button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      const coverInput = root.querySelector("#trip-cover-url");
      const coverPrev = root.querySelector("#trip-cover-preview");

      coverInput.addEventListener("input", () => {
        coverUrl = coverInput.value.trim();
        if (coverUrl) {
          coverPrev.src = coverUrl;
          coverPrev.style.display = "block";
        } else {
          coverPrev.style.display = "none";
        }
      });

      root.querySelector("#trip-cover-file").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const up = await api.uploadImage(file);
          coverUrl = up.url;
          coverInput.value = up.url;
          coverPrev.src = up.url;
          coverPrev.style.display = "block";
          toast("Cover photo uploaded.", "success");
        } catch (err) {
          toast(err.message, "error");
        }
      });

      if (!isEdit) {
        const listEl = root.querySelector("#draft-participants-list");
        const renderDrafts = () => {
          listEl.innerHTML = draftParticipants
            .map(
              (p, i) => `
              <div class="member-row">
                <div style="display:flex;align-items:center;gap:10px;">
                  ${avatarHtml(p.display_name, p.avatar_url, p.avatar_color, "avatar-sm")}
                  <div>
                    <strong style="font-size:13px;">${esc(p.display_name)}</strong>
                    <div style="font-size:11.5px;color:var(--text-muted);">${p.email ? esc(p.email) : "Manual participant (non-registered)"}</div>
                  </div>
                </div>
                <button type="button" class="icon-btn danger" data-rem-draft="${i}" style="width:28px;height:28px;">${icon("x", 13)}</button>
              </div>
            `
            )
            .join("");
          listEl.querySelectorAll("[data-rem-draft]").forEach((b) => {
            b.addEventListener("click", () => {
              draftParticipants.splice(Number(b.dataset.remDraft), 1);
              renderDrafts();
            });
          });
        };

        root.querySelector("#add-p-btn").addEventListener("click", () => {
          const nameEl = root.querySelector("#add-p-name");
          const emailEl = root.querySelector("#add-p-email");
          const avatarEl = root.querySelector("#add-p-avatar");
          const name = nameEl.value.trim();
          if (!name) return toast("Enter participant's full name.", "warning");
          draftParticipants.push({
            display_name: name,
            email: emailEl.value.trim(),
            avatar_url: avatarEl.value.trim(),
            avatar_color: AVATAR_COLORS[(draftParticipants.length + 1) % AVATAR_COLORS.length],
          });
          nameEl.value = "";
          emailEl.value = "";
          avatarEl.value = "";
          renderDrafts();
        });
      }

      root.querySelector("#trip-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#save-trip-btn");
        btn.disabled = true;
        const payload = {
          name: root.querySelector("#trip-name").value.trim(),
          destination: root.querySelector("#trip-dest").value.trim(),
          start_date: root.querySelector("#trip-start").value,
          end_date: root.querySelector("#trip-end").value,
          currency: root.querySelector("#trip-currency").value,
          description: root.querySelector("#trip-desc").value.trim(),
          cover_image_url: coverInput.value.trim(),
        };
        if (!isEdit) payload.participants = draftParticipants;

        try {
          const res = isEdit
            ? await api.updateTrip(trip.id, payload)
            : await api.createTrip(payload);
          toast(isEdit ? "Trip updated." : "Trip created!", "success");
          closeModal();
          await onSaved(res);
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openAddExpenseModal({ trip, members, categories, myMemberId, expense = null, onSaved, toast }) {
  const isEdit = Boolean(expense);
  const cur = trip.currency || "INR";
  const today = new Date().toISOString().slice(0, 10);
  const defaultDate = expense?.expense_date || today;
  let splitMethod = expense?.split_method || "equal";
  let receiptUrl = expense?.receipt_url || "";

  // Map existing splits
  const existingMap = {};
  if (expense?.splits) {
    expense.splits.forEach((s) => {
      existingMap[s.member_id] = s;
    });
  }

  const selectedIds = new Set(
    isEdit ? expense.splits.map((s) => s.member_id) : members.map((m) => m.id)
  );
  const customAmounts = {};
  const customPercents = {};
  members.forEach((m) => {
    customAmounts[m.id] = existingMap[m.id]?.share_amount ?? "";
    customPercents[m.id] = existingMap[m.id]?.share_percentage ?? "";
  });

  mountTripModal(
    `
    <div class="modal-panel modal-lg">
      <div class="modal-header">
        <h2>${isEdit ? "Edit Trip Expense" : "Add Trip Expense"}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="expense-form">
        <div class="modal-body">
          <div class="form-grid-2">
            <div class="field">
              <label>Expense Title <span class="req-star">*</span></label>
              <input class="input" id="exp-title" required placeholder="e.g. Hotel Booking, Dinner, Fuel" value="${esc(expense?.title || "")}" />
            </div>
            <div class="field">
              <label>Amount (${esc(cur)}) <span class="req-star">*</span></label>
              <input class="input tabular" id="exp-amount" type="number" step="0.01" min="0.01" required placeholder="8000" value="${expense ? esc(expense.amount) : ""}" />
            </div>
          </div>

          <div class="form-grid-2" style="grid-template-columns:1fr 1fr 1fr;">
            <div class="field">
              <label>Paid By <span class="req-star">*</span></label>
              <select class="select" id="exp-paid-by">
                ${members
                  .map(
                    (m) =>
                      `<option value="${m.id}" ${(expense?.paid_by_member_id || myMemberId || members[0]?.id) === m.id ? "selected" : ""}>${esc(m.display_name)}${m.is_me ? " (You)" : ""}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label>Expense Category <span class="req-star">*</span></label>
              <select class="select" id="exp-category">
                ${categories
                  .map((c) => `<option value="${esc(c)}" ${(expense?.category || categories[0]) === c ? "selected" : ""}>${esc(c)}</option>`)
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label>Expense Date <span class="req-star">*</span></label>
              <input class="input" id="exp-date" type="date" required value="${esc(defaultDate)}" />
            </div>
          </div>

          <!-- Split Method & Participants -->
          <div style="background:var(--bg-secondary);border:1px solid var(--border);border-radius:14px;padding:14px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
              <label style="font-size:13px;font-weight:600;">Split Between & Method</label>
              <div style="display:flex;gap:6px;">
                <button type="button" class="chip ${splitMethod === "equal" ? "active" : ""}" data-split-tab="equal">Equal Split</button>
                <button type="button" class="chip ${splitMethod === "custom" ? "active" : ""}" data-split-tab="custom">Custom / Unequal</button>
                <button type="button" class="chip ${splitMethod === "percentage" ? "active" : ""}" data-split-tab="percentage">Percentage %</button>
              </div>
            </div>

            <div id="split-rows-container" style="display:flex;flex-direction:column;gap:8px;"></div>

            <div id="split-validation-bar" style="margin-top:10px;font-size:12.5px;display:flex;justify-content:space-between;align-items:center;"></div>
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label>Merchant / Hotel Name (Optional)</label>
              <input class="input" id="exp-merchant" placeholder="e.g. Zostel Manali, IndianOil" value="${esc(expense?.merchant_name || "")}" />
            </div>
            <div class="field">
              <label>Receipt / Bill Image (Optional)</label>
              <div style="display:flex;gap:8px;align-items:center;">
                <input class="input" id="exp-receipt-url" placeholder="URL or upload bill" value="${esc(receiptUrl)}" />
                <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                  ${icon("upload", 14)}
                  <input type="file" id="exp-receipt-file" accept="image/*" style="display:none;" />
                </label>
              </div>
            </div>
          </div>

          <div class="field">
            <label>Description / Notes (Optional)</label>
            <textarea class="textarea" id="exp-notes" style="min-height:60px;" placeholder="Room charges, extra details...">${esc(expense?.notes || "")}</textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="save-exp-btn">
            ${icon("check", 16)} ${isEdit ? "Update Expense" : "Save Expense"}
          </button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      const amountInput = root.querySelector("#exp-amount");
      const rowsContainer = root.querySelector("#split-rows-container");
      const valBar = root.querySelector("#split-validation-bar");

      const updateSplitSummaryBar = () => {
        const total = Number(amountInput.value || 0);
        const selList = members.filter((m) => selectedIds.has(m.id));
        if (!selList.length) {
          valBar.innerHTML = `<span style="color:#FBBF24;">Select at least 1 participant to split this expense.</span>`;
          return;
        }
        if (splitMethod === "equal") {
          const per = total > 0 ? total / selList.length : 0;
          valBar.innerHTML = `<span style="color:var(--text-secondary);">Split equally among ${selList.length} ${selList.length === 1 ? "person" : "people"}</span><strong class="tabular" style="color:#4ADE80;">${esc(formatMoney(per, cur))} / person</strong>`;
        } else if (splitMethod === "custom") {
          const sum = selList.reduce((s, m) => s + Number(customAmounts[m.id] || 0), 0);
          const diff = total - sum;
          const ok = Math.abs(diff) < 0.01 && total > 0;
          valBar.innerHTML = `<span style="color:${ok ? "#4ADE80" : "#FBBF24"};">Assigned: <strong class="tabular">${esc(formatMoney(sum, cur))}</strong> / ${esc(formatMoney(total, cur))}</span><span class="tabular" style="color:${ok ? "#4ADE80" : "#FBBF24"};">${ok ? "Balanced ✓" : `Remaining: ${esc(formatMoney(diff, cur))}`}</span>`;
        } else {
          const sumPct = selList.reduce((s, m) => s + Number(customPercents[m.id] || 0), 0);
          const ok = Math.abs(sumPct - 100) <= 0.05;
          valBar.innerHTML = `<span style="color:${ok ? "#4ADE80" : "#FBBF24"};">Total percentage: <strong class="tabular">${sumPct.toFixed(1)}%</strong> / 100%</span><span style="color:${ok ? "#4ADE80" : "#FBBF24"};">${ok ? "100% matched ✓" : `Remaining: ${(100 - sumPct).toFixed(1)}%`}</span>`;
        }
      };

      const renderSplitRows = () => {
        const total = Number(amountInput.value || 0);
        const selCount = selectedIds.size || 1;
        rowsContainer.innerHTML = members
          .map((m) => {
            const checked = selectedIds.has(m.id);
            let rightControl = "";
            if (!checked) {
              rightControl = `<span style="font-size:12px;color:var(--text-muted);">Excluded</span>`;
            } else if (splitMethod === "equal") {
              const share = total > 0 ? total / selCount : 0;
              rightControl = `<span class="tabular" style="font-size:13px;font-weight:600;color:#C4B5FD;">${esc(formatMoney(share, cur))}</span>`;
            } else if (splitMethod === "custom") {
              rightControl = `<input type="number" step="0.01" min="0" class="input tabular split-custom-in" data-mid="${m.id}" value="${esc(customAmounts[m.id])}" placeholder="0.00" style="width:120px;padding:6px 10px;text-align:right;" />`;
            } else {
              const pctVal = Number(customPercents[m.id] || 0);
              const previewAmt = total > 0 ? (total * pctVal) / 100 : 0;
              rightControl = `
                <div style="display:flex;align-items:center;gap:8px;">
                  <span class="tabular" style="font-size:12px;color:var(--text-muted);">${esc(formatMoney(previewAmt, cur))}</span>
                  <div style="position:relative;width:88px;">
                    <input type="number" step="0.1" min="0" max="100" class="input tabular split-pct-in" data-mid="${m.id}" value="${esc(customPercents[m.id])}" placeholder="0" style="padding:6px 24px 6px 8px;text-align:right;" />
                    <span style="position:absolute;right:8px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--text-muted);">%</span>
                  </div>
                </div>
              `;
            }

            return `
              <div class="split-participant-row ${checked ? "selected" : ""}">
                <label class="split-check-label">
                  <input type="checkbox" class="split-member-cb" data-mid="${m.id}" ${checked ? "checked" : ""} />
                  ${avatarHtml(m.display_name, m.avatar_url, m.avatar_color, "avatar-sm")}
                  <span style="font-size:13px;font-weight:500;">${esc(m.display_name)}${m.is_me ? " (You)" : ""}</span>
                </label>
                <div>${rightControl}</div>
              </div>
            `;
          })
          .join("");

        rowsContainer.querySelectorAll(".split-member-cb").forEach((cb) => {
          cb.addEventListener("change", () => {
            if (cb.checked) selectedIds.add(cb.dataset.mid);
            else selectedIds.delete(cb.dataset.mid);
            renderSplitRows();
          });
        });

        rowsContainer.querySelectorAll(".split-custom-in").forEach((inp) => {
          inp.addEventListener("input", () => {
            customAmounts[inp.dataset.mid] = inp.value;
            updateSplitSummaryBar();
          });
        });

        rowsContainer.querySelectorAll(".split-pct-in").forEach((inp) => {
          inp.addEventListener("input", () => {
            customPercents[inp.dataset.mid] = inp.value;
            const totalNow = Number(amountInput.value || 0);
            const previewSpan = inp.parentElement.previousElementSibling;
            if (previewSpan) {
              previewSpan.textContent = formatMoney((totalNow * Number(inp.value || 0)) / 100, cur);
            }
            updateSplitSummaryBar();
          });
        });

        updateSplitSummaryBar();
      };

      root.querySelectorAll("[data-split-tab]").forEach((tab) => {
        tab.addEventListener("click", () => {
          splitMethod = tab.dataset.splitTab;
          root.querySelectorAll("[data-split-tab]").forEach((t) => t.classList.toggle("active", t === tab));

          // Pre-fill sensible defaults when switching to custom or percentage if empty
          const selList = members.filter((m) => selectedIds.has(m.id));
          const total = Number(amountInput.value || 0);
          if (splitMethod === "custom" && selList.length && total > 0) {
            const anySet = selList.some((m) => Number(customAmounts[m.id] || 0) > 0);
            if (!anySet) {
              const each = Math.floor((total / selList.length) * 100) / 100;
              let rem = Math.round((total - each * selList.length) * 100) / 100;
              selList.forEach((m, idx) => {
                customAmounts[m.id] = idx === 0 ? (each + rem).toFixed(2) : each.toFixed(2);
              });
            }
          } else if (splitMethod === "percentage" && selList.length) {
            const anySet = selList.some((m) => Number(customPercents[m.id] || 0) > 0);
            if (!anySet) {
              const eachPct = Math.floor((100 / selList.length) * 10) / 10;
              const remPct = Math.round((100 - eachPct * selList.length) * 10) / 10;
              selList.forEach((m, idx) => {
                customPercents[m.id] = idx === 0 ? (eachPct + remPct).toFixed(1) : eachPct.toFixed(1);
              });
            }
          }
          renderSplitRows();
        });
      });

      amountInput.addEventListener("input", () => {
        if (splitMethod === "equal") renderSplitRows();
        else updateSplitSummaryBar();
      });

      root.querySelector("#exp-receipt-file").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const up = await api.uploadImage(file);
          receiptUrl = up.url;
          root.querySelector("#exp-receipt-url").value = up.url;
          toast("Receipt uploaded.", "success");
        } catch (err) {
          toast(err.message, "error");
        }
      });

      renderSplitRows();

      root.querySelector("#expense-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const selList = members.filter((m) => selectedIds.has(m.id));
        if (!selList.length) {
          return toast("Select at least one participant to split this expense.", "warning");
        }

        const splitsPayload = selList.map((m) => {
          if (splitMethod === "custom") {
            return { member_id: m.id, share_amount: Number(customAmounts[m.id] || 0) };
          }
          if (splitMethod === "percentage") {
            return { member_id: m.id, share_percentage: Number(customPercents[m.id] || 0) };
          }
          return { member_id: m.id };
        });

        const payload = {
          title: root.querySelector("#exp-title").value.trim(),
          amount: Number(amountInput.value),
          paid_by_member_id: root.querySelector("#exp-paid-by").value,
          category: root.querySelector("#exp-category").value,
          expense_date: root.querySelector("#exp-date").value,
          split_method: splitMethod,
          splits: splitsPayload,
          merchant_name: root.querySelector("#exp-merchant").value.trim(),
          receipt_url: root.querySelector("#exp-receipt-url").value.trim(),
          notes: root.querySelector("#exp-notes").value.trim(),
        };

        const btn = root.querySelector("#save-exp-btn");
        btn.disabled = true;
        try {
          const res = isEdit
            ? await api.updateTripExpense(trip.id, expense.id, payload)
            : await api.addTripExpense(trip.id, payload);
          toast(isEdit ? "Expense updated & balances recalculated." : "Expense added & balances updated.", "success");
          closeModal();
          await onSaved(res);
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openExpenseDetailModal({ trip, expense, onEdit, onDeleted, toast }) {
  const cur = trip.currency || "INR";
  mountTripModal(
    `
    <div class="modal-panel">
      <div class="modal-header">
        <h2>${esc(expense.title)}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;">
          <div>
            <div style="font-size:12px;color:var(--text-muted);">${esc(expense.category)}${expense.merchant_name ? ` · ${esc(expense.merchant_name)}` : ""}</div>
            <div class="tabular" style="font-family:var(--font-display);font-size:26px;font-weight:700;margin-top:2px;">${esc(formatMoney(expense.amount, cur))}</div>
          </div>
          <div style="text-align:right;">
            <span class="qty-tag">${esc(expense.split_method)} split</span>
            <div style="font-size:12px;color:var(--text-muted);margin-top:6px;">${esc(formatDate(expense.expense_date))}</div>
          </div>
        </div>

        <div style="font-size:13px;color:var(--text-secondary);">
          Paid by <strong style="color:var(--text-main);">${esc(expense.paid_by_name)}</strong> · Recorded by ${esc(expense.created_by_name)}
        </div>

        ${
          expense.notes
            ? `<div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:10px 12px;font-size:13px;color:var(--text-secondary);">${esc(expense.notes)}</div>`
            : ""
        }

        <div>
          <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Split Breakdown (${expense.splits.length} participants)</div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${expense.splits
              .map(
                (s) => `
                <div class="member-row">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span style="width:8px;height:8px;border-radius:999px;background:${esc(s.member_color)};"></span>
                    <span style="font-size:13px;">${esc(s.member_name)}</span>
                  </div>
                  <div class="tabular" style="font-size:13px;font-weight:600;">
                    ${esc(formatMoney(s.share_amount, cur))}
                    ${s.share_percentage != null ? `<span style="color:var(--text-muted);font-weight:400;"> (${s.share_percentage}%)</span>` : ""}
                  </div>
                </div>
              `
              )
              .join("")}
          </div>
        </div>

        ${
          expense.receipt_url
            ? `
            <div>
              <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Receipt / Bill</div>
              <a href="${esc(expense.receipt_url)}" target="_blank" rel="noopener noreferrer">
                <img src="${esc(expense.receipt_url)}" alt="Receipt" style="max-width:100%;max-height:240px;border-radius:10px;border:1px solid var(--border);" />
              </a>
            </div>
          `
            : ""
        }
      </div>
      <div class="modal-footer" style="justify-content:space-between;">
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="exp-det-edit">${icon("edit", 14)} Edit</button>
          <button type="button" class="btn btn-danger btn-sm" id="exp-det-del">${icon("trash", 14)} Delete</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-close-modal>Close</button>
      </div>
    </div>
    `,
    (root) => {
      root.querySelector("#exp-det-edit").addEventListener("click", () => {
        closeModal();
        onEdit(expense);
      });
      root.querySelector("#exp-det-del").addEventListener("click", () => {
        openConfirmModal({
          title: "Delete Expense",
          message: `Delete "${expense.title}" (${formatMoney(expense.amount, cur)})? All participant balances will recalculate immediately.`,
          confirmText: "Delete Expense",
          danger: true,
          onConfirm: async () => {
            const res = await api.deleteTripExpense(trip.id, expense.id);
            toast("Expense deleted & balances updated.", "success");
            await onDeleted(res);
          },
        });
      });
    }
  );
}

export function openRecordSettlementModal({ trip, members, defaultFromId = "", defaultToId = "", defaultAmount = "", onRecorded, toast }) {
  const cur = trip.currency || "INR";
  mountTripModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Record Settlement Payment</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="settlement-form">
        <div class="modal-body">
          <div class="field">
            <label>Who Paid <span class="req-star">*</span></label>
            <select class="select" id="settle-from">
              ${members.map((m) => `<option value="${m.id}" ${defaultFromId === m.id ? "selected" : ""}>${esc(m.display_name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Who Received <span class="req-star">*</span></label>
            <select class="select" id="settle-to">
              ${members.map((m) => `<option value="${m.id}" ${defaultToId === m.id ? "selected" : ""}>${esc(m.display_name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Amount (${esc(cur)}) <span class="req-star">*</span></label>
            <input class="input tabular" id="settle-amount" type="number" step="0.01" min="0.01" required value="${esc(defaultAmount)}" />
          </div>
          <div class="field">
            <label>Payment Note (Optional)</label>
            <input class="input" id="settle-note" placeholder="e.g. UPI transfer, cash" />
          </div>
          <div style="font-size:12px;color:var(--text-muted);">
            This marks the payment as <strong>Paid</strong>. The receiver must confirm receipt before outstanding balances clear.
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="submit-settle-btn">${icon("checkCircle", 15)} Mark as Paid</button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      root.querySelector("#settlement-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#submit-settle-btn");
        btn.disabled = true;
        try {
          const res = await api.recordSettlement(trip.id, {
            from_member_id: root.querySelector("#settle-from").value,
            to_member_id: root.querySelector("#settle-to").value,
            amount: Number(root.querySelector("#settle-amount").value),
            note: root.querySelector("#settle-note").value.trim(),
          });
          toast("Payment marked as Paid. Awaiting receiver confirmation.", "success");
          closeModal();
          await onRecorded(res);
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openTripInviteModal({ trip, members, onUpdated, toast }) {
  const joinUrl = `${window.location.origin}/trip-join/${trip.invite_code}`;

  const renderModal = (curTrip, curMembers) => {
    mountTripModal(
      `
      <div class="modal-panel">
        <div class="modal-header">
          <h2>Participants & Invite — ${esc(curTrip.name)}</h2>
          <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
        </div>
        <div class="modal-body">
          <div class="field">
            <label>Invite Link for Registered Friends</label>
            <div style="display:flex;gap:8px;">
              <input class="input" readonly value="${esc(joinUrl)}" />
              <button type="button" class="btn btn-primary btn-sm" id="t-copy-link">${icon("copy", 14)} Copy</button>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <div class="code-chip" style="flex:1;text-align:center;">${esc(curTrip.invite_code)}</div>
            <button type="button" class="btn btn-secondary btn-sm" id="t-copy-code">Copy Code</button>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:14px;">
            <label style="font-size:12.5px;font-weight:600;color:var(--text-secondary);display:block;margin-bottom:8px;">Send HTML Invite Email</label>
            <form id="trip-email-invite-form" style="display:flex;gap:8px;flex-wrap:wrap;">
              <input class="input" id="t-invite-email" type="email" required placeholder="friend@example.com" style="flex:1;min-width:170px;" />
              <button type="submit" class="btn btn-primary btn-sm" id="t-send-email-btn">${icon("mail", 14)} Send Email Invite</button>
            </form>
          </div>

          <div style="border-top:1px solid var(--border);padding-top:14px;">
            <label style="font-size:12.5px;font-weight:600;color:var(--text-secondary);display:block;margin-bottom:8px;">Add Participant Manually (Registered or Non-Registered)</label>
            <form id="add-trip-member-form" style="display:flex;gap:8px;flex-wrap:wrap;">
              <input class="input" id="tm-name" required placeholder="Full Name" style="flex:1;min-width:140px;" />
              <input class="input" id="tm-email" type="email" placeholder="Email (optional)" style="flex:1;min-width:150px;" />
              <button type="submit" class="btn btn-secondary">${icon("userPlus", 14)} Add</button>
            </form>
          </div>

          <div>
            <label style="font-size:12.5px;font-weight:600;color:var(--text-secondary);display:block;margin-bottom:8px;">Current Participants (${curMembers.length})</label>
            <div style="display:flex;flex-direction:column;gap:8px;max-height:220px;overflow-y:auto;">
              ${curMembers
                .map(
                  (m) => `
                  <div class="member-row">
                    <div style="display:flex;align-items:center;gap:10px;">
                      ${avatarHtml(m.display_name, m.avatar_url, m.avatar_color, "avatar-sm")}
                      <div>
                        <strong style="font-size:13px;">${esc(m.display_name)}${m.is_me ? " (You)" : ""}</strong>
                        <div style="font-size:11.5px;color:var(--text-muted);">${m.is_registered ? "Registered account" : "Manual participant"}${m.email ? ` · ${esc(m.email)}` : ""}</div>
                      </div>
                    </div>
                    ${
                      m.role !== "creator"
                        ? `<button type="button" class="btn btn-danger btn-sm" data-rem-tm="${m.id}">Remove</button>`
                        : `<span class="badge badge-must">Creator</span>`
                    }
                  </div>
                `
                )
                .join("")}
            </div>
          </div>
        </div>
      </div>
      `,
      (root) => {
        root.querySelector("#t-copy-link").addEventListener("click", async () => {
          await copyToClipboard(joinUrl);
          toast("Trip invite link copied.", "success");
        });
        root.querySelector("#t-copy-code").addEventListener("click", async () => {
          await copyToClipboard(curTrip.invite_code);
          toast("Trip invite code copied.", "success");
        });
        root.querySelector("#trip-email-invite-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          const email = root.querySelector("#t-invite-email").value.trim();
          const btn = root.querySelector("#t-send-email-btn");
          btn.disabled = true;
          try {
            const res = await api.inviteTripByEmail(curTrip.id, email);
            const st = res.email_result?.status;
            if (st === "sent") {
              toast(`HTML trip invite sent to ${email}!`, "success");
            } else if (st === "failed") {
              toast(`SMTP failed: ${res.email_result.error || "Check Settings"}`, "error");
            } else {
              toast(`HTML trip invite generated for ${email}! Preview in Email Outbox or configure SMTP in Settings.`, "warning");
            }
            root.querySelector("#t-invite-email").value = "";
          } catch (err) {
            toast(err.message, "error");
          } finally {
            btn.disabled = false;
          }
        });
        root.querySelector("#add-trip-member-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            const res = await api.addTripMember(curTrip.id, {
              display_name: root.querySelector("#tm-name").value.trim(),
              email: root.querySelector("#tm-email").value.trim(),
            });
            toast("Participant added.", "success");
            await onUpdated(res);
            renderModal(res.trip, res.members);
          } catch (err) {
            toast(err.message, "error");
          }
        });
        root.querySelectorAll("[data-rem-tm]").forEach((b) => {
          b.addEventListener("click", async () => {
            try {
              const res = await api.removeTripMember(curTrip.id, b.dataset.remTm);
              toast("Participant removed.", "success");
              await onUpdated(res);
              renderModal(res.trip, res.members);
            } catch (err) {
              toast(err.message, "error");
            }
          });
        });
      }
    );
  };

  renderModal(trip, members);
}

export function openTripReportModal({ ledger, toast }) {
  const { trip, members, expenses, participant_reports, pending_transfers, recorded_settlements } = ledger;
  const cur = trip.currency || "INR";

  mountTripModal(
    `
    <div class="modal-panel modal-lg">
      <div class="modal-header no-print">
        <h2>Final Trip Report — ${esc(trip.name)}</h2>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="btn btn-primary btn-sm" id="print-pdf-btn">${icon("printer", 14)} Download / Print PDF</button>
          <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
        </div>
      </div>
      <div class="modal-body print-report-surface">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid var(--border);padding-bottom:14px;flex-wrap:wrap;gap:12px;">
          <div>
            <div style="font-size:11.5px;letter-spacing:0.08em;text-transform:uppercase;color:var(--text-muted);font-weight:700;">LATER. — Trip Expense Report</div>
            <h1 style="font-family:var(--font-display);font-size:22px;margin:4px 0;">${esc(trip.name)}</h1>
            <div style="font-size:13px;color:var(--text-secondary);">${esc(trip.destination)} · ${esc(formatDate(trip.start_date))} to ${esc(formatDate(trip.end_date))} (${trip.duration_days} days)</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:12px;color:var(--text-muted);">Total Group Spending</div>
            <div class="tabular" style="font-size:22px;font-weight:700;">${esc(formatMoney(trip.total_expenses, cur))}</div>
            <div style="font-size:12px;font-weight:600;color:${trip.is_all_settled ? "#4ADE80" : "#FBBF24"};">${trip.is_all_settled ? "All Settled!" : esc(trip.settlement_status)}</div>
          </div>
        </div>

        <div>
          <h3 style="margin:0 0 8px;font-size:14.5px;">Participant Contributions & Shares (${members.length})</h3>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Participant</th><th>Paid</th><th>Fair Share</th><th>Net Balance</th><th>Confirmed Settled</th></tr>
              </thead>
              <tbody>
                ${participant_reports
                  .map(
                    (r) => `
                  <tr>
                    <td><strong>${esc(r.display_name)}</strong></td>
                    <td class="tabular">${esc(formatMoney(r.total_paid, cur))}</td>
                    <td class="tabular">${esc(formatMoney(r.fair_share, cur))}</td>
                    <td class="tabular" style="color:${r.remaining_net_balance > 0 ? "#4ADE80" : r.remaining_net_balance < 0 ? "#FBBF24" : "var(--text-secondary)"};">
                      ${r.remaining_net_balance > 0 ? `+${formatMoney(r.remaining_net_balance, cur)}` : formatMoney(r.remaining_net_balance, cur)}
                    </td>
                    <td class="tabular">${r.already_received > 0 ? `Rec ${formatMoney(r.already_received, cur)}` : r.already_paid > 0 ? `Paid ${formatMoney(r.already_paid, cur)}` : "—"}</td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h3 style="margin:0 0 8px;font-size:14.5px;">Final Settlement Transactions</h3>
          ${
            pending_transfers.length || recorded_settlements.length
              ? `
            <div class="data-table-wrap">
              <table class="data-table">
                <thead><tr><th>Who Pays</th><th>Who Receives</th><th>Amount</th><th>Status</th></tr></thead>
                <tbody>
                  ${recorded_settlements
                    .map(
                      (s) => `
                    <tr>
                      <td>${esc(s.from_name)}</td>
                      <td>${esc(s.to_name)}</td>
                      <td class="tabular">${esc(formatMoney(s.amount, cur))}</td>
                      <td>${s.status === "confirmed" ? "Confirmed" : "Paid (Awaiting Confirmation)"}</td>
                    </tr>
                  `
                    )
                    .join("")}
                  ${pending_transfers
                    .map(
                      (t) => `
                    <tr>
                      <td>${esc(t.from_name)}</td>
                      <td>${esc(t.to_name)}</td>
                      <td class="tabular">${esc(formatMoney(t.amount, cur))}</td>
                      <td>Pending</td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          `
              : `<div style="font-size:13px;color:var(--text-muted);">No settlement transactions needed.</div>`
          }
        </div>

        <div>
          <h3 style="margin:0 0 8px;font-size:14.5px;">All Expenses (${expenses.length})</h3>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead><tr><th>Date</th><th>Expense</th><th>Category</th><th>Paid By</th><th>Split</th><th>Amount</th></tr></thead>
              <tbody>
                ${expenses
                  .map(
                    (e) => `
                  <tr>
                    <td>${esc(formatDate(e.expense_date))}</td>
                    <td><strong>${esc(e.title)}</strong></td>
                    <td>${esc(e.category)}</td>
                    <td>${esc(e.paid_by_name)}</td>
                    <td>${esc(e.split_method)} (${e.splits.length})</td>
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
      <div class="modal-footer no-print">
        <button type="button" class="btn btn-secondary" id="copy-report-md">${icon("copy", 14)} Copy Summary</button>
        <button type="button" class="btn btn-primary" id="print-pdf-btn-2">${icon("printer", 14)} Save as PDF</button>
      </div>
    </div>
    `,
    (root) => {
      const doPrint = () => window.print();
      root.querySelector("#print-pdf-btn").addEventListener("click", doPrint);
      root.querySelector("#print-pdf-btn-2").addEventListener("click", doPrint);
      root.querySelector("#copy-report-md").addEventListener("click", async () => {
        const lines = [
          `# ${trip.name} (${trip.destination}) — LATER. Trip Report`,
          `Dates: ${trip.start_date} to ${trip.end_date} | Total: ${formatMoney(trip.total_expenses, cur)} | Status: ${trip.settlement_status}`,
          "",
          "## Participant Balances",
          ...participant_reports.map(
            (r) => `- ${r.display_name}: Paid ${formatMoney(r.total_paid, cur)}, Share ${formatMoney(r.fair_share, cur)}, Remaining ${formatMoney(r.remaining_net_balance, cur)}`
          ),
          "",
          "## Pending Settlements",
          ...(pending_transfers.length
            ? pending_transfers.map((t) => `- ${t.from_name} → ${t.to_name}: ${formatMoney(t.amount, cur)}`)
            : ["- All settled!"]),
        ];
        await copyToClipboard(lines.join("\n"));
        toast("Trip report copied to clipboard.", "success");
      });
    }
  );
}
