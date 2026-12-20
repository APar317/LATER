import { api } from "./api.js";
import { icon } from "./icons.js";
import {
  avatarHtml,
  copyToClipboard,
  esc,
  formatDate,
  formatMoney,
  formatRelativeTime,
  priorityBadgeClass,
  statusBadgeClass,
} from "./utils.js";

const modalRoot = () => document.getElementById("modal-root");

export function closeModal() {
  const root = modalRoot();
  if (root) root.innerHTML = "";
}

function mountModal(html, onReady) {
  const root = modalRoot();
  root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop" role="dialog" aria-modal="true">${html}</div>`;
  const backdrop = document.getElementById("modal-backdrop");
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal();
  });
  const onEsc = (e) => {
    if (e.key === "Escape") {
      closeModal();
      document.removeEventListener("keydown", onEsc);
    }
  };
  document.addEventListener("keydown", onEsc);
  const closeBtns = root.querySelectorAll("[data-close-modal]");
  closeBtns.forEach((b) => b.addEventListener("click", closeModal));
  if (onReady) onReady(root);
}

export async function openEmailOutboxModal(toast) {
  mountModal(
    `
    <div class="modal-panel modal-lg">
      <div class="modal-header">
        <h2>HTML Email Outbox & Previews</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body" style="align-items:center;padding:42px;"><div class="boot-spinner"></div></div>
    </div>
    `
  );
  try {
    const res = await api.listEmailOutbox();
    const emails = res.emails || [];
    let selectedIdx = 0;

    const renderOutbox = () => {
      const sel = emails[selectedIdx];
      mountModal(
        `
        <div class="modal-panel modal-lg">
          <div class="modal-header">
            <h2>HTML Email Outbox (${emails.length})</h2>
            <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
          </div>
          <div class="modal-body">
            ${
              emails.length
                ? `
              <div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;">
                ${emails
                  .map(
                    (em, idx) => `
                  <button type="button" class="chip ${idx === selectedIdx ? "active" : ""}" data-em-idx="${idx}" style="white-space:nowrap;">
                    ${esc(em.recipient_email)} · ${em.status === "sent" ? "Sent ✓" : em.status === "failed" ? "Failed" : "Preview Ready"}
                  </button>
                `
                  )
                  .join("")}
              </div>
              <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:10px 13px;font-size:12.5px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div><strong>To:</strong> ${esc(sel.recipient_email)}<br/><strong>Subject:</strong> ${esc(sel.subject)}</div>
                <div style="text-align:right;">
                  <span class="badge ${sel.status === "sent" ? "badge-settled" : sel.status === "failed" ? "badge-pending-settle" : "badge-important"}">
                    ${sel.status === "sent" ? "Delivered via SMTP" : sel.status === "failed" ? "SMTP Error" : "Queued (Configure SMTP in Settings to deliver)"}
                  </span>
                  ${sel.error_message ? `<div style="font-size:11px;color:#F87171;margin-top:4px;">${esc(sel.error_message)}</div>` : ""}
                </div>
              </div>
              <iframe class="email-preview-frame" sandbox="" srcdoc="${esc(sel.html_body)}"></iframe>
            `
                : `<div style="text-align:center;padding:28px;color:var(--text-secondary);">No HTML emails have been generated yet. Invite a friend by email to preview or send one!</div>`
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close-modal>Close</button>
          </div>
        </div>
        `,
        (root) => {
          root.querySelectorAll("[data-em-idx]").forEach((btn) => {
            btn.addEventListener("click", () => {
              selectedIdx = Number(btn.dataset.emIdx);
              renderOutbox();
            });
          });
        }
      );
    };
    renderOutbox();
  } catch (err) {
    closeModal();
    toast(err.message, "error");
  }
}

export function openConfirmModal({ title, message, confirmText = "Confirm", danger = true, onConfirm }) {
  mountModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>${esc(title)}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;color:var(--text-secondary);font-size:13.5px;line-height:1.55;">${esc(message)}</p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
        <button type="button" id="confirm-action-btn" class="btn ${danger ? "btn-danger" : "btn-primary"}">${esc(confirmText)}</button>
      </div>
    </div>
    `,
    (root) => {
      const btn = root.querySelector("#confirm-action-btn");
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await onConfirm();
          closeModal();
        } catch {
          btn.disabled = false;
        }
      });
    }
  );
}

export function openInviteModal(wishlist, { onUpdated, onJoined, toast }) {
  const joinUrl = `${window.location.origin}/join/${wishlist.invite_code}`;
  mountModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Invite Friend to ${esc(wishlist.name)}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;color:var(--text-secondary);font-size:13px;">Share this link or joining code so your friend can create their own account and collaborate on this wishlist.</p>
        <div class="field">
          <label>Shareable Invitation Link</label>
          <div style="display:flex;gap:8px;">
            <input class="input" id="invite-link-input" readonly value="${esc(joinUrl)}" />
            <button class="btn btn-primary" id="copy-link-btn">${icon("copy", 15)} Copy</button>
          </div>
        </div>
        <div class="field">
          <label>Unique Joining Code</label>
          <div style="display:flex;gap:8px;align-items:center;">
            <div class="code-chip" id="invite-code-val" style="flex:1;text-align:center;">${esc(wishlist.invite_code)}</div>
            <button class="btn btn-secondary" id="copy-code-btn">${icon("copy", 15)} Code</button>
            <button class="icon-btn" id="regen-code-btn" title="Generate new code">${icon("refresh", 15)}</button>
          </div>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:14px;margin-top:4px;">
          <form id="wl-email-invite-form" class="field">
            <label>Send HTML Invite by Email</label>
            <div style="display:flex;gap:8px;">
              <input class="input" id="wl-invite-email" type="email" required placeholder="friend@example.com" />
              <button type="submit" class="btn btn-primary btn-sm" id="wl-send-email-btn">${icon("mail", 14)} Send</button>
            </div>
          </form>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:14px;margin-top:4px;">
          <div class="field">
            <label>Or join a friend's wishlist</label>
            <div style="display:flex;gap:8px;">
              <input class="input" id="join-other-input" placeholder="Paste code or invite link" />
              <button class="btn btn-secondary" id="join-other-btn">Join</button>
            </div>
          </div>
        </div>
      </div>
    </div>
    `,
    (root) => {
      root.querySelector("#copy-link-btn").addEventListener("click", async () => {
        await copyToClipboard(joinUrl);
        toast("Invitation link copied to clipboard.", "success");
      });
      root.querySelector("#copy-code-btn").addEventListener("click", async () => {
        await copyToClipboard(root.querySelector("#invite-code-val").textContent.trim());
        toast("Joining code copied.", "success");
      });
      root.querySelector("#regen-code-btn").addEventListener("click", async () => {
        try {
          const res = await api.updateWishlist(wishlist.id, { regenerate_invite: true });
          toast("Generated a fresh invite code.", "success");
          await onUpdated(res);
          closeModal();
          openInviteModal(res.wishlist, { onUpdated, onJoined, toast });
        } catch (err) {
          toast(err.message, "error");
        }
      });
      root.querySelector("#wl-email-invite-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = root.querySelector("#wl-invite-email").value.trim();
        const btn = root.querySelector("#wl-send-email-btn");
        btn.disabled = true;
        try {
          const res = await api.inviteWishlistByEmail(wishlist.id, email);
          const st = res.email_result?.status;
          if (st === "sent") {
            toast(`HTML invite email sent to ${email}!`, "success");
          } else if (st === "failed") {
            toast(`SMTP failed: ${res.email_result.error || "Check Settings"}`, "error");
          } else {
            toast(`HTML invite generated for ${email}! Preview it in Outbox or configure SMTP in Settings.`, "warning");
          }
          root.querySelector("#wl-invite-email").value = "";
        } catch (err) {
          toast(err.message, "error");
        } finally {
          btn.disabled = false;
        }
      });
      root.querySelector("#join-other-btn").addEventListener("click", async () => {
        const val = root.querySelector("#join-other-input").value.trim();
        if (!val) return toast("Enter an invite code or link.", "warning");
        try {
          const res = await api.joinWishlist(val);
          toast(`Joined "${res.wishlist.name}"!`, "success");
          closeModal();
          await onJoined(res);
        } catch (err) {
          toast(err.message, "error");
        }
      });
    }
  );
}

export function openProductModal({ user, wishlist, product = null, onSaved, toast }) {
  const isEdit = Boolean(product);
  const categories = wishlist.categories || ["Electronics", "Fashion", "Accessories", "Home", "Education", "Other"];
  const initialPriority = product?.priority || "Important";
  let imageMode = "url";
  let currentImageUrl = product?.image_url || "";
  let selectedPriority = initialPriority;

  mountModal(
    `
    <div class="modal-panel">
      <div class="modal-header">
        <h2>${isEdit ? "Edit Wishlist Item" : "What are we saving for?"}</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="product-form">
        <div class="modal-body">
          <div class="field">
            <label>Your name</label>
            <div style="display:flex;align-items:center;gap:10px;background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:8px 12px;">
              ${avatarHtml(user.display_name, user.avatar_url, user.avatar_color, "avatar-sm")}
              <span style="font-weight:500;font-size:13.5px;">${esc(user.display_name)}</span>
              <span style="margin-left:auto;font-size:11.5px;color:var(--text-muted);">Auto-filled from profile</span>
            </div>
          </div>

          <div id="duplicate-warning" class="duplicate-alert" style="display:none;"></div>

          <div class="form-grid-2">
            <div class="field">
              <label>Product name <span class="req-star">*</span></label>
              <input class="input" id="prod-name" required placeholder="e.g. Sony WH-1000XM5" value="${esc(product?.name || "")}" />
            </div>
            <div class="field">
              <label>Brand / Company <span class="req-star">*</span></label>
              <input class="input" id="prod-brand" required placeholder="e.g. Sony, Apple, Nike" value="${esc(product?.brand || "")}" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label>Expected price (${esc(user.currency)}) <span class="req-star">*</span></label>
              <input class="input tabular" id="prod-price" type="number" step="0.01" min="1" required placeholder="15000" value="${product ? esc(product.expected_price) : ""}" />
            </div>
            <div class="field">
              <label>Category <span class="req-star">*</span></label>
              <select class="select" id="prod-category">
                ${categories
                  .map((c) => `<option value="${esc(c)}" ${(product?.category || categories[0]) === c ? "selected" : ""}>${esc(c)}</option>`)
                  .join("")}
                <option value="__custom__">+ Create custom category...</option>
              </select>
            </div>
          </div>

          <div class="field" id="custom-cat-wrap" style="display:none;">
            <label>Custom category name <span class="req-star">*</span></label>
            <input class="input" id="prod-custom-category" placeholder="e.g. Gaming, Travel Gear, Books" maxlength="30" />
          </div>

          <div class="field">
            <label>Priority</label>
            <div class="priority-group" id="priority-group">
              ${["Must Have", "Important", "Someday"]
                .map(
                  (p) => `<button type="button" class="priority-pill ${selectedPriority === p ? "active" : ""}" data-val="${p}">${p}</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="field">
            <label>
              <span>Product Image</span>
              <span style="display:inline-flex;gap:8px;">
                <button type="button" class="chip active" id="img-tab-url">Image URL</button>
                <button type="button" class="chip" id="img-tab-upload">Upload File</button>
              </span>
            </label>
            <div id="img-url-wrap" style="display:flex;gap:10px;align-items:center;">
              <input class="input" id="prod-img-url" placeholder="https://example.com/product.jpg" value="${esc(currentImageUrl)}" />
              <img id="prod-img-preview" class="img-preview-thumb" src="${esc(currentImageUrl)}" style="display:${currentImageUrl ? "block" : "none"};" alt="" onerror="this.style.display='none'" />
            </div>
            <div id="img-upload-wrap" class="upload-box" style="display:none;">
              <input type="file" id="prod-img-file" accept="image/*" style="font-size:12.5px;flex:1;" />
              <span id="upload-status" style="font-size:12px;color:var(--text-secondary);"></span>
            </div>
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label>Product purchase URL</label>
              <input class="input" id="prod-url" placeholder="https://store.com/item" value="${esc(product?.purchase_url || "")}" />
            </div>
            <div class="field">
              <label>Store name (optional)</label>
              <input class="input" id="prod-store" placeholder="e.g. Amazon, Apple Store" value="${esc(product?.store_name || "")}" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="field">
              <label>Target purchase date</label>
              <input class="input" id="prod-target-date" type="date" value="${esc(product?.target_date || "")}" />
            </div>
            <div class="field">
              <label>Quantity (optional)</label>
              <input class="input tabular" id="prod-qty" type="number" min="1" max="999" value="${esc(product?.quantity || 1)}" />
            </div>
          </div>

          <div class="field">
            <label>Notes / Why I want this</label>
            <textarea class="textarea" id="prod-notes" placeholder="Why we want this, preferred color/size, or notes for your friend...">${esc(product?.notes || "")}</textarea>
          </div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="save-product-btn">
            ${icon("check", 16)} ${isEdit ? "Save Changes" : "Save to Wishlist"}
          </button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      const nameInput = root.querySelector("#prod-name");
      const urlInput = root.querySelector("#prod-url");
      const dupBox = root.querySelector("#duplicate-warning");
      const catSelect = root.querySelector("#prod-category");
      const customWrap = root.querySelector("#custom-cat-wrap");
      const imgUrlInput = root.querySelector("#prod-img-url");
      const imgPreview = root.querySelector("#prod-img-preview");

      // Priority pills
      root.querySelectorAll(".priority-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
          selectedPriority = pill.dataset.val;
          root.querySelectorAll(".priority-pill").forEach((p) => p.classList.toggle("active", p === pill));
        });
      });

      // Custom category toggle
      catSelect.addEventListener("change", () => {
        customWrap.style.display = catSelect.value === "__custom__" ? "flex" : "none";
      });

      // Image URL / Upload toggle
      const tabUrl = root.querySelector("#img-tab-url");
      const tabUpload = root.querySelector("#img-tab-upload");
      const urlWrap = root.querySelector("#img-url-wrap");
      const uploadWrap = root.querySelector("#img-upload-wrap");

      tabUrl.addEventListener("click", () => {
        imageMode = "url";
        tabUrl.classList.add("active");
        tabUpload.classList.remove("active");
        urlWrap.style.display = "flex";
        uploadWrap.style.display = "none";
      });

      tabUpload.addEventListener("click", () => {
        imageMode = "upload";
        tabUpload.classList.add("active");
        tabUrl.classList.remove("active");
        urlWrap.style.display = "none";
        uploadWrap.style.display = "flex";
      });

      imgUrlInput.addEventListener("input", () => {
        currentImageUrl = imgUrlInput.value.trim();
        if (currentImageUrl) {
          imgPreview.src = currentImageUrl;
          imgPreview.style.display = "block";
        } else {
          imgPreview.style.display = "none";
        }
      });

      root.querySelector("#prod-img-file").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const statusEl = root.querySelector("#upload-status");
        statusEl.textContent = "Uploading...";
        try {
          const res = await api.uploadImage(file);
          currentImageUrl = res.url;
          imgUrlInput.value = res.url;
          imgPreview.src = res.url;
          imgPreview.style.display = "block";
          statusEl.textContent = "Uploaded";
          statusEl.style.color = "#4ADE80";
        } catch (err) {
          statusEl.textContent = err.message;
          statusEl.style.color = "#F87171";
        }
      });

      // Duplicate detection
      let dupTimer = null;
      const runDupCheck = () => {
        clearTimeout(dupTimer);
        dupTimer = setTimeout(async () => {
          const name = nameInput.value.trim();
          const url = urlInput.value.trim();
          if (name.length < 3 && !url) {
            dupBox.style.display = "none";
            return;
          }
          try {
            const res = await api.checkDuplicate(wishlist.id, {
              name,
              url,
              exclude_id: product?.id || "",
            });
            if (res.duplicates && res.duplicates.length > 0) {
              const first = res.duplicates[0];
              dupBox.innerHTML = `${icon("alert", 16)}<div><strong>Possible duplicate in shared wishlist:</strong> "${esc(first.name)}" (${esc(first.brand)}) was already added by ${esc(first.owner_name)} (${esc(first.status)}).</div>`;
              dupBox.style.display = "flex";
            } else {
              dupBox.style.display = "none";
            }
          } catch {
            // silent
          }
        }, 320);
      };
      nameInput.addEventListener("input", runDupCheck);
      urlInput.addEventListener("input", runDupCheck);

      // Submit
      root.querySelector("#product-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#save-product-btn");
        const categoryVal =
          catSelect.value === "__custom__"
            ? root.querySelector("#prod-custom-category").value.trim()
            : catSelect.value;

        if (!categoryVal) {
          toast("Please enter a category name.", "warning");
          return;
        }

        const payload = {
          name: nameInput.value.trim(),
          brand: root.querySelector("#prod-brand").value.trim(),
          expected_price: Number(root.querySelector("#prod-price").value),
          category: categoryVal,
          priority: selectedPriority,
          image_url: imageMode === "url" ? imgUrlInput.value.trim() : currentImageUrl,
          purchase_url: urlInput.value.trim(),
          store_name: root.querySelector("#prod-store").value.trim(),
          target_date: root.querySelector("#prod-target-date").value,
          quantity: Number(root.querySelector("#prod-qty").value || 1),
          notes: root.querySelector("#prod-notes").value.trim(),
        };

        btn.disabled = true;
        try {
          if (isEdit) {
            const res = await api.updateProduct(product.id, payload);
            toast("Product updated.", "success");
            closeModal();
            await onSaved(res.product, true);
          } else {
            const res = await api.createProduct(wishlist.id, payload);
            toast("Added to your future wishlist.", "success");
            closeModal();
            await onSaved(res.product, false);
          }
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export function openPurchaseModal({ product, currency, onPurchased, toast }) {
  const today = new Date().toISOString().slice(0, 10);
  const expected = Number(product.total_expected_price || product.expected_price);

  mountModal(
    `
    <div class="modal-panel modal-sm">
      <div class="modal-header">
        <h2>Mark as Purchased</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <form id="purchase-form">
        <div class="modal-body">
          <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:11px;padding:12px 14px;">
            <div style="font-size:11.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;">${esc(product.brand)}</div>
            <div style="font-weight:600;font-size:15px;margin:2px 0 4px;">${esc(product.name)}</div>
            <div style="font-size:12.5px;color:var(--text-secondary);">Expected price: <strong class="tabular">${esc(formatMoney(expected, currency))}</strong></div>
          </div>

          <div class="field">
            <label>Actual purchase price (${esc(currency)}) <span class="req-star">*</span></label>
            <input class="input tabular" id="actual-price-input" type="number" step="0.01" min="0" required value="${expected}" />
          </div>

          <div class="field">
            <label>Purchase date <span class="req-star">*</span></label>
            <input class="input" id="purchase-date-input" type="date" required value="${today}" />
          </div>

          <div id="price-diff-preview" style="font-size:12.5px;padding:9px 12px;border-radius:9px;background:var(--bg-card);border:1px solid var(--border);">
            Matching expected price.
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
          <button type="submit" class="btn btn-primary" id="confirm-purchase-btn">${icon("checkCircle", 16)} Confirm Purchase</button>
        </div>
      </form>
    </div>
    `,
    (root) => {
      const priceInput = root.querySelector("#actual-price-input");
      const diffBox = root.querySelector("#price-diff-preview");

      const updateDiffPreview = () => {
        const val = Number(priceInput.value || 0);
        const diff = val - expected;
        if (Math.abs(diff) < 0.01) {
          diffBox.innerHTML = `<span style="color:var(--text-secondary);">Exact match with expected price.</span>`;
        } else if (diff < 0) {
          diffBox.innerHTML = `<span style="color:#4ADE80;font-weight:600;">You saved ${esc(formatMoney(Math.abs(diff), currency))} under your expected price!</span>`;
        } else {
          diffBox.innerHTML = `<span style="color:#FBBF24;font-weight:600;">${esc(formatMoney(diff, currency))} above expected price.</span>`;
        }
      };
      priceInput.addEventListener("input", updateDiffPreview);
      updateDiffPreview();

      root.querySelector("#purchase-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = root.querySelector("#confirm-purchase-btn");
        btn.disabled = true;
        try {
          const res = await api.markPurchased(product.id, {
            actual_price: Number(priceInput.value),
            purchase_date: root.querySelector("#purchase-date-input").value,
          });
          toast(`Marked "${product.name}" as purchased!`, "success");
          closeModal();
          await onPurchased(res.product);
        } catch (err) {
          toast(err.message, "error");
          btn.disabled = false;
        }
      });
    }
  );
}

export async function openDetailModal({ productId, user, wishlist, currency, onRefresh, onEdit, toast }) {
  mountModal(
    `
    <div class="modal-panel modal-lg">
      <div class="modal-header">
        <h2>Loading details...</h2>
        <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
      </div>
      <div class="modal-body" style="align-items:center;padding:48px;">
        <div class="boot-spinner"></div>
      </div>
    </div>
    `
  );

  try {
    const data = await api.getProductDetail(productId);
    let p = data.product;
    let comments = data.comments || [];

    const renderBody = () => {
      const root = modalRoot();
      const diff = p.price_difference;
      const diffHtml =
        diff === null
          ? ""
          : Math.abs(diff) < 0.01
          ? `<span class="diff-badge diff-exact">Exact expected price</span>`
          : diff < 0
          ? `<span class="diff-badge diff-saved">Saved ${esc(formatMoney(Math.abs(diff), currency))}</span>`
          : `<span class="diff-badge diff-over">+${esc(formatMoney(diff, currency))} over expected</span>`;

      root.innerHTML = `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-panel modal-lg">
          <div class="modal-header">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="badge ${priorityBadgeClass(p.priority)}">${esc(p.priority)}</span>
              <span class="badge ${statusBadgeClass(p.status)}">${esc(p.status)}</span>
              <h2 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.name)}</h2>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <button class="btn btn-secondary btn-sm" id="share-product-btn" title="Copy formatted details">${icon("share", 14)} Share</button>
              <button class="icon-btn" data-close-modal aria-label="Close">${icon("x", 16)}</button>
            </div>
          </div>

          <div class="modal-body">
            <div class="detail-grid">
              <div style="display:flex;flex-direction:column;gap:12px;">
                <div class="detail-image">
                  ${
                    p.image_url
                      ? `<img src="${esc(p.image_url)}" alt="${esc(p.name)}" onerror="this.parentElement.innerHTML='<div class=product-placeholder>${icon("image", 34)}</div>'" />`
                      : `<div class="product-placeholder">${icon("image", 36)}<span style="font-size:12px;">No image added</span></div>`
                  }
                </div>
                <div style="display:flex;align-items:center;justify-content:space-between;background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:10px 13px;">
                  <div style="display:flex;align-items:center;gap:9px;">
                    ${avatarHtml(p.owner_name, p.owner_avatar_url, p.owner_avatar_color, "avatar-sm")}
                    <div>
                      <div style="font-size:12.5px;font-weight:600;">Added by ${esc(p.owner_name)} ${p.is_mine ? "(You)" : ""}</div>
                      <div style="font-size:11px;color:var(--text-muted);">${esc(formatDate(p.created_at))}</div>
                    </div>
                  </div>
                  ${
                    p.purchase_url
                      ? `<a class="btn btn-secondary btn-sm" href="${esc(p.purchase_url)}" target="_blank" rel="noopener noreferrer">${icon("externalLink", 14)} Open Link</a>`
                      : ""
                  }
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:14px;">
                <div>
                  <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-secondary);font-weight:600;">${esc(p.brand)}${p.store_name ? ` · ${esc(p.store_name)}` : ""}</div>
                  <div class="tabular" style="font-family:var(--font-display);font-size:28px;font-weight:700;letter-spacing:-0.03em;margin:4px 0;">
                    ${esc(formatMoney(p.total_expected_price, currency))}
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--text-secondary);">
                    <span class="qty-tag">${esc(p.category)}</span>
                    ${p.quantity > 1 ? `<span class="qty-tag">Qty: ${p.quantity} × ${esc(formatMoney(p.expected_price, currency))}</span>` : ""}
                    ${p.target_date ? `<span class="qty-tag">${icon("calendar", 12)} Target: ${esc(formatDate(p.target_date))}</span>` : ""}
                  </div>
                </div>

                ${
                  p.notes
                    ? `<div style="background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:11px 13px;font-size:13px;color:var(--text-secondary);line-height:1.5;">${esc(p.notes)}</div>`
                    : ""
                }

                ${
                  p.status === "Purchased"
                    ? `
                    <div class="savings-box" style="border-color:rgba(34,197,94,0.35);">
                      <div style="display:flex;align-items:center;justify-content:space-between;">
                        <strong style="font-size:13.5px;color:#4ADE80;">Purchased Record</strong>
                        ${diffHtml}
                      </div>
                      <div class="savings-numbers">
                        <div class="savings-num"><small>Expected</small><strong>${esc(formatMoney(p.total_expected_price, currency))}</strong></div>
                        <div class="savings-num"><small>Actual Paid</small><strong>${esc(formatMoney(p.actual_price, currency))}</strong></div>
                        <div class="savings-num"><small>Date</small><strong>${esc(formatDate(p.purchase_date))}</strong></div>
                      </div>
                      <div style="font-size:12px;color:var(--text-muted);">Purchased by ${esc(p.purchased_by_name || "Friend")}</div>
                    </div>
                  `
                    : `
                    <div class="savings-box">
                      <div style="display:flex;align-items:center;justify-content:space-between;">
                        <span style="font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:6px;">${icon("piggyBank", 15)} Saving Progress</span>
                        <span class="tabular" style="font-size:13px;font-weight:700;color:#C4B5FD;">${p.progress_percent}%</span>
                      </div>
                      <div class="savings-numbers">
                        <div class="savings-num"><small>Expected</small><strong>${esc(formatMoney(p.total_expected_price, currency))}</strong></div>
                        <div class="savings-num"><small>Saved</small><strong style="color:#4ADE80;">${esc(formatMoney(p.amount_saved, currency))}</strong></div>
                        <div class="savings-num"><small>Remaining</small><strong>${esc(formatMoney(p.remaining_amount, currency))}</strong></div>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill ${p.progress_percent >= 100 ? "complete" : ""}" style="width:${p.progress_percent}%"></div>
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
                        <input class="input tabular" id="savings-amount-input" type="number" min="0" step="0.01" value="${p.amount_saved}" style="flex:1;min-width:110px;padding:7px 10px;" />
                        <button type="button" class="btn btn-secondary btn-sm" id="quick-add-500">+500</button>
                        <button type="button" class="btn btn-secondary btn-sm" id="quick-add-1000">+1,000</button>
                        <button type="button" class="btn btn-primary btn-sm" id="save-savings-btn">Update</button>
                      </div>
                      <div style="font-size:11px;color:var(--text-muted);">Manual progress tracker only — not connected to a bank account.</div>
                    </div>
                  `
                }
              </div>
            </div>

            <div class="comments-box">
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <span style="font-size:13.5px;font-weight:600;display:inline-flex;align-items:center;gap:7px;">${icon("message", 15)} Notes & Discussion (${comments.length})</span>
              </div>
              <div style="display:flex;flex-direction:column;gap:8px;max-height:190px;overflow-y:auto;" id="comments-list">
                ${
                  comments.length
                    ? comments
                        .map(
                          (c) => `
                        <div class="comment-item">
                          ${avatarHtml(c.user_name, c.user_avatar_url, c.user_avatar_color, "avatar-sm")}
                          <div style="flex:1;min-width:0;">
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                              <strong style="font-size:12.5px;">${esc(c.user_name)}</strong>
                              <span style="font-size:11px;color:var(--text-muted);">${esc(formatRelativeTime(c.created_at))}</span>
                            </div>
                            <div style="font-size:13px;color:var(--text-secondary);margin-top:2px;word-break:break-word;">${esc(c.content)}</div>
                          </div>
                          ${
                            c.is_mine
                              ? `<button type="button" class="icon-btn danger" data-del-comment="${c.id}" style="width:26px;height:26px;" title="Delete comment">${icon("trash", 12)}</button>`
                              : ""
                          }
                        </div>
                      `
                        )
                        .join("")
                    : `<div style="font-size:12.5px;color:var(--text-muted);padding:4px 0;">No comments yet. Discuss this item with your friend below.</div>`
                }
              </div>
              <form id="comment-form" style="display:flex;gap:8px;">
                <input class="input" id="comment-input" placeholder="Write a note or thought for your friend..." />
                <button type="submit" class="btn btn-secondary">Post</button>
              </form>
            </div>
          </div>

          <div class="modal-footer" style="justify-content:space-between;flex-wrap:wrap;">
            <div style="display:flex;gap:8px;">
              ${
                p.is_mine
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="detail-edit-btn">${icon("edit", 14)} Edit</button>
                     <button type="button" class="btn btn-danger btn-sm" id="detail-delete-btn">${icon("trash", 14)} Delete</button>`
                  : `<span style="font-size:12px;color:var(--text-muted);">Added by ${esc(p.owner_name)}</span>`
              }
            </div>
            <div style="display:flex;gap:8px;">
              ${
                p.status !== "Purchased"
                  ? `<button type="button" class="btn btn-success btn-sm" id="detail-purchase-btn">${icon("checkCircle", 14)} Mark as Purchased</button>`
                  : ""
              }
              <button type="button" class="btn btn-secondary btn-sm" data-close-modal>Close</button>
            </div>
          </div>
        </div>
      </div>
      `;

      const backdrop = root.querySelector("#modal-backdrop");
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal();
      });
      root.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", closeModal));

      // Share product details
      root.querySelector("#share-product-btn").addEventListener("click", async () => {
        const text = `${p.name} by ${p.brand}\nPrice: ${formatMoney(p.total_expected_price, currency)}\nPriority: ${p.priority} | Status: ${p.status}${p.purchase_url ? `\nLink: ${p.purchase_url}` : ""}\n— Shared on LATER.`;
        await copyToClipboard(text);
        toast("Product details copied to clipboard.", "success");
      });

      // Savings updates
      if (p.status !== "Purchased") {
        const amtInput = root.querySelector("#savings-amount-input");
        root.querySelector("#quick-add-500").addEventListener("click", () => {
          amtInput.value = Number(amtInput.value || 0) + 500;
        });
        root.querySelector("#quick-add-1000").addEventListener("click", () => {
          amtInput.value = Number(amtInput.value || 0) + 1000;
        });
        root.querySelector("#save-savings-btn").addEventListener("click", async () => {
          const val = Number(amtInput.value || 0);
          if (val < 0) return toast("Saved amount cannot be negative.", "error");
          try {
            const res = await api.updateSavings(p.id, { amount_saved: val });
            p = res.product;
            toast("Savings progress updated.", "success");
            renderBody();
            await onRefresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      }

      // Comments
      root.querySelector("#comment-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = root.querySelector("#comment-input");
        const content = input.value.trim();
        if (!content) return;
        try {
          const res = await api.addComment(p.id, content);
          comments.push(res.comment);
          renderBody();
          await onRefresh();
        } catch (err) {
          toast(err.message, "error");
        }
      });

      root.querySelectorAll("[data-del-comment]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cid = btn.dataset.delComment;
          try {
            await api.deleteComment(cid);
            comments = comments.filter((c) => c.id !== cid);
            renderBody();
            await onRefresh();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });

      // Owner Edit / Delete / Purchase
      const editBtn = root.querySelector("#detail-edit-btn");
      if (editBtn) {
        editBtn.addEventListener("click", () => {
          closeModal();
          onEdit(p);
        });
      }
      const delBtn = root.querySelector("#detail-delete-btn");
      if (delBtn) {
        delBtn.addEventListener("click", () => {
          openConfirmModal({
            title: "Delete Wishlist Item",
            message: `Are you sure you want to remove "${p.name}" from your wishlist? This action cannot be undone.`,
            confirmText: "Delete Item",
            danger: true,
            onConfirm: async () => {
              await api.deleteProduct(p.id);
              toast("Removed from wishlist.", "success");
              await onRefresh();
            },
          });
        });
      }
      const purBtn = root.querySelector("#detail-purchase-btn");
      if (purBtn) {
        purBtn.addEventListener("click", () => {
          openPurchaseModal({
            product: p,
            currency,
            toast,
            onPurchased: async () => {
              await onRefresh();
            },
          });
        });
      }
    };

    renderBody();
  } catch (err) {
    closeModal();
    toast(err.message, "error");
  }
}
