export const CURRENCY_MAP = {
  INR: { symbol: "₹", locale: "en-IN", label: "INR (₹) — Indian Rupee" },
  USD: { symbol: "$", locale: "en-US", label: "USD ($) — US Dollar" },
  EUR: { symbol: "€", locale: "de-DE", label: "EUR (€) — Euro" },
  GBP: { symbol: "£", locale: "en-GB", label: "GBP (£) — British Pound" },
  JPY: { symbol: "¥", locale: "ja-JP", label: "JPY (¥) — Japanese Yen" },
  AED: { symbol: "د.إ", locale: "en-AE", label: "AED (د.إ) — UAE Dirham" },
};

export const AVATAR_COLORS = [
  "#8B5CF6",
  "#60A5FA",
  "#22C55E",
  "#F59E0B",
  "#EC4899",
  "#06B6D4",
];

export function esc(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatMoney(amount, currency = "INR") {
  const num = Number(amount || 0);
  const cfg = CURRENCY_MAP[currency] || CURRENCY_MAP.INR;
  const maxFrac = currency === "JPY" || Number.isInteger(num) ? 0 : 2;
  try {
    return new Intl.NumberFormat(cfg.locale, {
      style: "currency",
      currency,
      maximumFractionDigits: maxFrac,
      minimumFractionDigits: 0,
    }).format(num);
  } catch {
    return `${cfg.symbol}${num.toLocaleString()}`;
  }
}

export function formatDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatRelativeTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 45) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return formatDate(iso);
}

export function getInitials(name) {
  const parts = (name || "?").trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function avatarHtml(name, avatarUrl, color = "#8B5CF6", sizeClass = "") {
  if (avatarUrl) {
    return `<span class="avatar ${sizeClass}" style="background:${esc(color)}"><img src="${esc(avatarUrl)}" alt="${esc(name)}" onerror="this.remove()" /></span>`;
  }
  return `<span class="avatar ${sizeClass}" style="background:${esc(color)}">${esc(getInitials(name))}</span>`;
}

export function firstName(name) {
  return (name || "Friend").trim().split(/\s+/)[0];
}

export function priorityBadgeClass(priority) {
  if (priority === "Must Have") return "badge-must";
  if (priority === "Important") return "badge-important";
  return "badge-someday";
}

export function statusBadgeClass(status) {
  if (status === "Purchased") return "badge-status-purchased";
  if (status === "Saving") return "badge-status-saving";
  return "badge-status-want";
}

export function priorityWeight(priority) {
  if (priority === "Must Have") return 3;
  if (priority === "Important") return 2;
  return 1;
}

export async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}
