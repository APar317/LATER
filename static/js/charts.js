import { esc, formatMoney } from "./utils.js";

export function renderSavingsRing(saved, total, currency) {
  const pct = total > 0 ? Math.min(100, Math.round((saved / total) * 1000) / 10) : 0;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  return `
    <div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap;">
      <svg width="112" height="112" viewBox="0 0 112 112" style="flex-shrink:0;">
        <circle cx="56" cy="56" r="${radius}" fill="none" stroke="#222228" stroke-width="10" />
        <circle
          cx="56" cy="56" r="${radius}" fill="none"
          stroke="url(#laterRingGrad)" stroke-width="10"
          stroke-linecap="round"
          stroke-dasharray="${circumference}"
          stroke-dashoffset="${dashOffset}"
          transform="rotate(-90 56 56)"
        />
        <defs>
          <linearGradient id="laterRingGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#8B5CF6" />
            <stop offset="100%" stop-color="#60A5FA" />
          </linearGradient>
        </defs>
        <text x="56" y="54" text-anchor="middle" fill="#FAFAFA" font-size="16" font-weight="700" font-family="Plus Jakarta Sans, Inter, sans-serif">${pct}%</text>
        <text x="56" y="70" text-anchor="middle" fill="#71717A" font-size="10">funded</text>
      </svg>
      <div style="display:flex;flex-direction:column;gap:8px;min-width:160px;flex:1;">
        <div>
          <div style="font-size:12px;color:var(--text-muted);">Saved toward active goals</div>
          <div class="tabular" style="font-size:18px;font-weight:700;color:#4ADE80;">${esc(formatMoney(saved, currency))}</div>
        </div>
        <div>
          <div style="font-size:12px;color:var(--text-muted);">Remaining to goal</div>
          <div class="tabular" style="font-size:15px;font-weight:600;color:var(--text-main);">${esc(formatMoney(Math.max(0, total - saved), currency))}</div>
        </div>
      </div>
    </div>
  `;
}

export function renderCategorySpendingChart(categories, currency) {
  if (!categories.length) {
    return `<div style="color:var(--text-muted);font-size:13px;padding:12px 0;">Add products to see category spending and popularity.</div>`;
  }
  const maxVal = Math.max(...categories.map((c) => c.wishlist_value + c.purchased_value), 1);
  return `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;gap:16px;font-size:11.5px;color:var(--text-secondary);">
        <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:9px;height:9px;border-radius:3px;background:#8B5CF6;display:inline-block;"></span>Planned Wishlist</span>
        <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:9px;height:9px;border-radius:3px;background:#22C55E;display:inline-block;"></span>Purchased</span>
      </div>
      ${categories
        .map((c) => {
          const total = c.wishlist_value + c.purchased_value;
          const wishPct = Math.round((c.wishlist_value / maxVal) * 100);
          const purPct = Math.round((c.purchased_value / maxVal) * 100);
          return `
            <div class="bar-row">
              <div class="bar-row-top">
                <span><strong>${esc(c.category)}</strong> <span style="color:var(--text-muted);">(${c.count} ${c.count === 1 ? "item" : "items"})</span></span>
                <span class="tabular" style="color:var(--text-secondary);font-weight:500;">${esc(formatMoney(total, currency))}</span>
              </div>
              <div class="bar-track">
                <div class="bar-seg-wishlist" style="width:${wishPct}%" title="Planned: ${esc(formatMoney(c.wishlist_value, currency))}"></div>
                <div class="bar-seg-purchased" style="width:${purPct}%" title="Purchased: ${esc(formatMoney(c.purchased_value, currency))}"></div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

export function renderFriendsComparisonChart(members, currency) {
  if (!members.length) return "";
  const totalItems = members.reduce((s, m) => s + m.total_items, 0);

  // Build SVG donut segments
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const arcs =
    totalItems > 0
      ? members
          .map((m) => {
            const frac = m.total_items / totalItems;
            const len = frac * circumference;
            const arc = `<circle cx="54" cy="54" r="${radius}" fill="none" stroke="${esc(m.avatar_color)}" stroke-width="11" stroke-dasharray="${len} ${circumference - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 54 54)" />`;
            offset += len;
            return arc;
          })
          .join("")
      : `<circle cx="54" cy="54" r="${radius}" fill="none" stroke="#29292F" stroke-width="11" />`;

  return `
    <div style="display:flex;align-items:center;gap:22px;flex-wrap:wrap;">
      <svg width="108" height="108" viewBox="0 0 108 108" style="flex-shrink:0;">
        <circle cx="54" cy="54" r="${radius}" fill="none" stroke="#1E1E24" stroke-width="11" />
        ${arcs}
        <text x="54" y="52" text-anchor="middle" fill="#FAFAFA" font-size="16" font-weight="700" font-family="Plus Jakarta Sans, Inter, sans-serif">${totalItems}</text>
        <text x="54" y="67" text-anchor="middle" fill="#71717A" font-size="10">products</text>
      </svg>
      <div style="flex:1;min-width:190px;display:flex;flex-direction:column;gap:12px;">
        ${members
          .map(
            (m) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:var(--bg-secondary);border:1px solid var(--border);">
              <div style="display:flex;align-items:center;gap:9px;">
                <span style="width:10px;height:10px;border-radius:999px;background:${esc(m.avatar_color)};flex-shrink:0;"></span>
                <div>
                  <div style="font-size:13px;font-weight:600;">${esc(m.display_name)}${m.is_me ? ' <span style="color:var(--text-muted);font-weight:400;">(You)</span>' : ""}</div>
                  <div style="font-size:11.5px;color:var(--text-muted);">${m.active_items} active · ${m.purchased_items} purchased</div>
                </div>
              </div>
              <div style="text-align:right;">
                <div class="tabular" style="font-size:13px;font-weight:600;">${esc(formatMoney(m.wishlist_value, currency))}</div>
                <div style="font-size:11px;color:var(--text-muted);">active value</div>
              </div>
            </div>
          `
          )
          .join("")}
      </div>
    </div>
  `;
}

export function renderPriorityChart(priorities, currency) {
  const colors = {
    "Must Have": "#8B5CF6",
    Important: "#60A5FA",
    Someday: "#71717A",
  };
  const maxVal = Math.max(...priorities.map((p) => p.value), 1);
  return `
    <div style="display:flex;flex-direction:column;gap:13px;">
      ${priorities
        .map((p) => {
          const w = Math.round((p.value / maxVal) * 100);
          return `
            <div class="bar-row">
              <div class="bar-row-top">
                <span style="display:inline-flex;align-items:center;gap:7px;">
                  <span style="width:8px;height:8px;border-radius:999px;background:${colors[p.priority] || "#8B5CF6"};"></span>
                  <strong>${esc(p.priority)}</strong>
                  <span style="color:var(--text-muted);">(${p.count})</span>
                </span>
                <span class="tabular" style="color:var(--text-secondary);font-weight:500;">${esc(formatMoney(p.value, currency))}</span>
              </div>
              <div class="bar-track">
                <div style="height:100%;width:${w}%;background:${colors[p.priority] || "#8B5CF6"};border-radius:999px;"></div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}
