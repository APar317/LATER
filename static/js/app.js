import { api } from "./api.js";
import {
  renderCategorySpendingChart,
  renderFriendsComparisonChart,
  renderPriorityChart,
  renderSavingsRing,
} from "./charts.js";
import { icon } from "./icons.js";
import {
  closeModal,
  openConfirmModal,
  openDetailModal,
  openEmailOutboxModal,
  openInviteModal,
  openProductModal,
  openPurchaseModal,
} from "./modals.js";
import {
  bindTripDetailEvents,
  bindTripsDashboardEvents,
  loadTripDetail,
  loadTripsList,
  renderTripDetailPage,
  renderTripsDashboard,
  tripState,
} from "./trips.js";
import { openAddExpenseModal } from "./trips_modals.js";
import {
  bindBudgetPlannerEvents,
  bindMyExpensesEvents,
  loadBudgetPlannerData,
  loadPersonalAll,
  pfState,
  renderBudgetPlannerPage,
  renderMyExpensesPage,
} from "./personal.js";
import { openAddPersonalExpenseModal } from "./personal_modals.js";
import {
  AVATAR_COLORS,
  CURRENCY_MAP,
  avatarHtml,
  copyToClipboard,
  esc,
  firstName,
  formatDate,
  formatMoney,
  formatRelativeTime,
  priorityBadgeClass,
  priorityWeight,
  statusBadgeClass,
} from "./utils.js";

const ROUTES = [
  "dashboard",
  "my-wishlist",
  "shared",
  "purchased",
  "analytics",
  "expenses",
  "budget-planner",
  "trips",
  "trip-detail",
  "settings",
];

const state = {
  loading: true,
  user: null,
  wishlists: [],
  activeWishlistId: localStorage.getItem("later_active_wishlist") || null,
  products: [],
  activities: [],
  analytics: null,
  route: "dashboard",
  pendingJoinCode: null,
  pendingTripJoinCode: null,
  invitePreview: null,
  tripInvitePreview: null,
  authTab: "register",
  authMode: "create", // 'create' | 'join'
  authError: "",
  notifications: [],
  unreadCount: 0,
  notifOpen: false,
  smtpStatus: null,
  filters: {
    search: "",
    owner: "all", // all | me | friend
    category: "all",
    priority: "all",
    status: "all",
    sort: "recent",
  },
};

function toast(message, type = "success") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  const iconName = type === "success" ? "checkCircle" : type === "warning" ? "alert" : "x";
  const color = type === "success" ? "#4ADE80" : type === "warning" ? "#FBBF24" : "#F87171";
  el.innerHTML = `<span style="color:${color};display:inline-flex;">${icon(iconName, 17)}</span><span style="flex:1;">${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-4px)";
    el.style.transition = "all 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 3400);
}

function activeWishlist() {
  if (!state.wishlists.length) return null;
  const found = state.wishlists.find((w) => w.id === state.activeWishlistId);
  return found || state.wishlists[0];
}

function currencyCode() {
  return state.user?.currency || "INR";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme || "obsidian");
}

function parseInitialPath() {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, "");
  if (path.startsWith("join/")) {
    const code = path.slice(5).trim().toUpperCase();
    if (code) {
      state.pendingJoinCode = code;
      state.authMode = "join";
    }
    return "dashboard";
  }
  if (path.startsWith("trip-join/")) {
    const code = path.slice(10).trim().toUpperCase();
    if (code) {
      state.pendingTripJoinCode = code;
    }
    return "trips";
  }
  if (path.startsWith("trips/")) {
    const tid = path.slice(6).trim();
    if (tid) {
      tripState.activeTripId = tid;
      return "trip-detail";
    }
  }
  if (ROUTES.includes(path)) return path;
  return "dashboard";
}

async function navigate(route, push = true) {
  if (!ROUTES.includes(route)) route = "dashboard";
  state.route = route;
  if (push) {
    if (route === "trip-detail" && tripState.activeTripId) {
      window.history.pushState({}, "", `/trips/${tripState.activeTripId}`);
    } else {
      window.history.pushState({}, "", `/${route === "dashboard" ? "dashboard" : route}`);
    }
  }
  if (route === "analytics" && activeWishlist()) {
    refreshAnalyticsOnly();
  }
  if (route === "trips") {
    try {
      await loadTripsList();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (route === "trip-detail" && tripState.activeTripId) {
    try {
      await loadTripDetail(tripState.activeTripId);
    } catch (err) {
      toast(err.message, "error");
      state.route = "trips";
      await loadTripsList();
    }
  } else if (route === "expenses") {
    try {
      await loadPersonalAll();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (route === "budget-planner") {
    try {
      if (!pfState.categories.length) await loadPersonalAll();
      await loadBudgetPlannerData();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (route === "settings") {
    try {
      state.smtpStatus = await api.getSmtpStatus();
    } catch {
      state.smtpStatus = null;
    }
  }
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

window.addEventListener("popstate", () => {
  navigate(parseInitialPath(), false);
});

window.addEventListener("later:unauthorized", () => {
  if (!state.user) return;
  state.user = null;
  state.wishlists = [];
  state.products = [];
  state.activities = [];
  state.analytics = null;
  state.notifOpen = false;
  state.authTab = "login";
  state.authError = "Your session expired or the server restarted. Please sign in again.";
  closeModal();
  render();
});

document.addEventListener("click", (e) => {
  if (state.notifOpen && !e.target.closest(".notif-wrap")) {
    state.notifOpen = false;
    render();
  }
});

async function loadWishlistData() {
  const wl = activeWishlist();
  if (!wl) {
    state.products = [];
    state.activities = [];
    state.analytics = null;
    return;
  }
  state.activeWishlistId = wl.id;
  localStorage.setItem("later_active_wishlist", wl.id);
  const [prodRes, actRes, anaRes] = await Promise.all([
    api.getProducts(wl.id),
    api.getActivity(wl.id),
    api.getAnalytics(wl.id),
  ]);
  state.products = prodRes.products || [];
  state.activities = actRes.activities || [];
  state.analytics = anaRes;
}

async function refreshAnalyticsOnly() {
  const wl = activeWishlist();
  if (!wl) return;
  try {
    state.analytics = await api.getAnalytics(wl.id);
    if (state.route === "analytics") render();
  } catch {
    // ignore
  }
}

async function refreshAll() {
  const me = await api.me();
  if (!me.authenticated) {
    state.user = null;
    state.wishlists = [];
    state.products = [];
    state.activities = [];
    state.analytics = null;
    applyTheme("obsidian");
    return;
  }
  state.user = me.user;
  state.wishlists = me.wishlists || [];
  applyTheme(state.user.theme);

  // If user arrived at /join/<code> while already signed in, auto-join if not already member
  if (state.pendingJoinCode) {
    const code = state.pendingJoinCode;
    state.pendingJoinCode = null;
    try {
      const joined = await api.joinWishlist(code);
      state.wishlists = joined.wishlists;
      state.activeWishlistId = joined.wishlist.id;
      toast(`Joined "${joined.wishlist.name}"!`, "success");
      window.history.replaceState({}, "", "/shared");
      state.route = "shared";
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // If user arrived at /trip-join/<code> while already signed in, auto-join trip
  if (state.pendingTripJoinCode) {
    const tcode = state.pendingTripJoinCode;
    state.pendingTripJoinCode = null;
    try {
      const joined = await api.joinTrip(tcode);
      tripState.activeTripId = joined.trip.id;
      tripState.ledger = joined;
      toast(`Joined trip "${joined.trip.name}"!`, "success");
      window.history.replaceState({}, "", `/trips/${joined.trip.id}`);
      state.route = "trip-detail";
    } catch (err) {
      toast(err.message, "error");
    }
  }

  await loadWishlistData();
  try {
    const nRes = await api.listNotifications();
    state.notifications = nRes.notifications || [];
    state.unreadCount = nRes.unread_count || 0;
  } catch {
    state.notifications = [];
    state.unreadCount = 0;
  }
  if (state.route === "trips") {
    await loadTripsList();
  } else if (state.route === "trip-detail" && tripState.activeTripId) {
    try {
      await loadTripDetail(tripState.activeTripId);
    } catch {
      state.route = "trips";
      await loadTripsList();
    }
  } else if (state.route === "expenses") {
    await loadPersonalAll();
  } else if (state.route === "budget-planner") {
    await loadPersonalAll();
    await loadBudgetPlannerData();
  }
}

async function boot() {
  state.route = parseInitialPath();
  if (state.pendingJoinCode) {
    try {
      state.invitePreview = await api.previewInvite(state.pendingJoinCode);
    } catch {
      state.invitePreview = null;
    }
  }
  if (state.pendingTripJoinCode) {
    try {
      state.tripInvitePreview = await api.previewTripInvite(state.pendingTripJoinCode);
    } catch {
      state.tripInvitePreview = null;
    }
  }
  try {
    await refreshAll();
  } catch (err) {
    toast(err.message || "Failed to connect to server.", "error");
  } finally {
    state.loading = false;
    render();
  }
}

// ---------- FILTERING & SORTING ----------

function getFilteredProducts(baseList, { ignoreOwnerFilter = false } = {}) {
  const f = state.filters;
  const q = f.search.trim().toLowerCase();

  let list = baseList.filter((p) => {
    if (!ignoreOwnerFilter) {
      if (f.owner === "me" && !p.is_mine) return false;
      if (f.owner === "friend" && p.is_mine) return false;
    }
    if (f.category !== "all" && p.category !== f.category) return false;
    if (f.priority !== "all" && p.priority !== f.priority) return false;
    if (f.status !== "all" && p.status !== f.status) return false;
    if (q) {
      const hay = `${p.name} ${p.brand} ${p.store_name || ""} ${p.category} ${p.notes || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list = [...list].sort((a, b) => {
    if (f.sort === "price_asc") return a.total_expected_price - b.total_expected_price;
    if (f.sort === "price_desc") return b.total_expected_price - a.total_expected_price;
    if (f.sort === "priority") {
      const diff = priorityWeight(b.priority) - priorityWeight(a.priority);
      return diff !== 0 ? diff : new Date(b.created_at) - new Date(a.created_at);
    }
    if (f.sort === "oldest") return new Date(a.created_at) - new Date(b.created_at);
    return new Date(b.created_at) - new Date(a.created_at);
  });

  return list;
}

// ---------- SHARED UI COMPONENTS ----------

function renderProductCard(p) {
  const cur = currencyCode();
  const hasSavings = p.status !== "Purchased" && p.amount_saved > 0;
  return `
    <article class="product-card" data-product-card="${p.id}">
      <div class="product-media" data-action="detail" data-id="${p.id}">
        ${
          p.image_url
            ? `<img src="${esc(p.image_url)}" alt="${esc(p.name)}" loading="lazy" onerror="this.parentElement.innerHTML='<div class=product-placeholder>${icon("image", 30)}</div>'" />`
            : `<div class="product-placeholder">${icon("image", 30)}<span style="font-size:11px;">${esc(p.category)}</span></div>`
        }
        <div class="product-badges-top">
          <span class="badge ${priorityBadgeClass(p.priority)}">${esc(p.priority)}</span>
          <span class="badge ${statusBadgeClass(p.status)}">${esc(p.status)}</span>
        </div>
      </div>

      <div class="product-body">
        <div class="product-meta-row">
          <span class="product-brand">${esc(p.brand)}</span>
          <span>${esc(p.category)}</span>
        </div>

        <h3 class="product-title" data-action="detail" data-id="${p.id}">${esc(p.name)}</h3>

        <div class="product-price-row">
          <div class="product-price tabular">${esc(formatMoney(p.total_expected_price, cur))}</div>
          ${p.quantity > 1 ? `<span class="qty-tag">×${p.quantity}</span>` : ""}
        </div>

        ${
          hasSavings
            ? `
            <div class="progress-block">
              <div class="progress-labels">
                <span>Saved ${esc(formatMoney(p.amount_saved, cur))}</span>
                <span class="tabular">${p.progress_percent}%</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${p.progress_percent >= 100 ? "complete" : ""}" style="width:${p.progress_percent}%"></div>
              </div>
            </div>
          `
            : ""
        }

        <div class="product-owner-row">
          <div class="owner-chip">
            ${avatarHtml(p.owner_name, p.owner_avatar_url, p.owner_avatar_color, "avatar-sm")}
            <span class="owner-name">${esc(p.owner_name)}${p.is_mine ? " (You)" : ""}</span>
          </div>
          <span style="font-size:11px;color:var(--text-muted);display:inline-flex;align-items:center;gap:6px;">
            ${p.comment_count > 0 ? `<span style="display:inline-flex;align-items:center;gap:3px;">${icon("message", 11)} ${p.comment_count}</span>` : ""}
            ${esc(formatDate(p.created_at))}
          </span>
        </div>

        <div class="product-actions">
          <button type="button" class="btn btn-secondary btn-sm btn-details" data-action="detail" data-id="${p.id}">
            ${icon("eye", 14)} View Details
          </button>
          ${
            p.purchase_url
              ? `<a class="icon-btn" href="${esc(p.purchase_url)}" target="_blank" rel="noopener noreferrer" title="Open Product Link">${icon("externalLink", 14)}</a>`
              : ""
          }
          ${
            p.status !== "Purchased"
              ? `<button type="button" class="icon-btn" data-action="purchase" data-id="${p.id}" title="Mark as Purchased">${icon("checkCircle", 14)}</button>`
              : ""
          }
          ${
            p.is_mine
              ? `<button type="button" class="icon-btn" data-action="edit" data-id="${p.id}" title="Edit Item">${icon("edit", 14)}</button>
                 <button type="button" class="icon-btn danger" data-action="delete" data-id="${p.id}" title="Delete Item">${icon("trash", 14)}</button>`
              : ""
          }
        </div>
      </div>
    </article>
  `;
}

function renderFilterToolbar(wl, { showOwnerFilter = true } = {}) {
  const f = state.filters;
  const categories = wl?.categories || ["Electronics", "Fashion", "Accessories", "Home", "Education", "Other"];
  const hasFilters = f.search || f.owner !== "all" || f.category !== "all" || f.priority !== "all" || f.status !== "all" || f.sort !== "recent";

  return `
    <div class="toolbar">
      <div class="toolbar-top">
        <div class="search-wrap">
          ${icon("search", 15)}
          <input class="input search-input" id="filter-search" placeholder="Search by product name, brand, or store..." value="${esc(f.search)}" />
        </div>

        <select class="select filter-select" id="filter-category" aria-label="Filter by category">
          <option value="all" ${f.category === "all" ? "selected" : ""}>All Categories</option>
          ${categories.map((c) => `<option value="${esc(c)}" ${f.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
        </select>

        <select class="select filter-select" id="filter-priority" aria-label="Filter by priority">
          <option value="all" ${f.priority === "all" ? "selected" : ""}>All Priorities</option>
          <option value="Must Have" ${f.priority === "Must Have" ? "selected" : ""}>Must Have</option>
          <option value="Important" ${f.priority === "Important" ? "selected" : ""}>Important</option>
          <option value="Someday" ${f.priority === "Someday" ? "selected" : ""}>Someday</option>
        </select>

        <select class="select filter-select" id="filter-status" aria-label="Filter by status">
          <option value="all" ${f.status === "all" ? "selected" : ""}>All Statuses</option>
          <option value="Want to Buy" ${f.status === "Want to Buy" ? "selected" : ""}>Want to Buy</option>
          <option value="Saving" ${f.status === "Saving" ? "selected" : ""}>Saving</option>
          <option value="Purchased" ${f.status === "Purchased" ? "selected" : ""}>Purchased</option>
        </select>

        <select class="select filter-select" id="filter-sort" aria-label="Sort products">
          <option value="recent" ${f.sort === "recent" ? "selected" : ""}>Recently Added</option>
          <option value="price_asc" ${f.sort === "price_asc" ? "selected" : ""}>Price: Low to High</option>
          <option value="price_desc" ${f.sort === "price_desc" ? "selected" : ""}>Price: High to Low</option>
          <option value="priority" ${f.sort === "priority" ? "selected" : ""}>Highest Priority</option>
          <option value="oldest" ${f.sort === "oldest" ? "selected" : ""}>Oldest First</option>
        </select>
      </div>

      ${
        showOwnerFilter || hasFilters
          ? `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          ${
            showOwnerFilter
              ? `
            <div class="filter-chips">
              <button type="button" class="chip ${f.owner === "all" ? "active" : ""}" data-owner-chip="all">All products</button>
              <button type="button" class="chip ${f.owner === "me" ? "active" : ""}" data-owner-chip="me">Added by me</button>
              <button type="button" class="chip ${f.owner === "friend" ? "active" : ""}" data-owner-chip="friend">Added by friend</button>
            </div>
          `
              : `<div></div>`
          }
          ${
            hasFilters
              ? `<button type="button" class="btn btn-ghost btn-sm" id="clear-filters-btn">${icon("x", 13)} Reset filters</button>`
              : ""
          }
        </div>
      `
          : ""
      }
    </div>
  `;
}

// ---------- ONBOARDING / AUTH VIEW ----------

function renderAuthScreen() {
  const preview = state.invitePreview;
  const tripPreview = state.tripInvitePreview;
  const code = state.pendingJoinCode || "";

  return `
    <div class="auth-shell">
      <div class="auth-container">
        <div class="auth-brand">
          <div class="brand-mark">LATER<span class="dot">.</span></div>
          <div class="auth-tagline">Want it now. Buy it later.</div>
        </div>

        <div class="auth-card">
          ${
            preview
              ? `
            <div class="invite-banner">
              <div class="invite-icon-box">${icon("users", 18)}</div>
              <div class="invite-banner-text">
                <strong>Invited to "${esc(preview.name)}"</strong>
                <span>Created by ${esc(preview.creator_name)} · Create your account or sign in to join.</span>
              </div>
            </div>
          `
              : ""
          }
          ${
            tripPreview
              ? `
            <div class="invite-banner">
              <div class="invite-icon-box">${icon("compass", 18)}</div>
              <div class="invite-banner-text">
                <strong>Invited to Trip "${esc(tripPreview.name)}"</strong>
                <span>${esc(tripPreview.destination)} · Created by ${esc(tripPreview.creator_name)}</span>
              </div>
            </div>
          `
              : ""
          }

          <div class="auth-hero">
            <h1>Things you want. For another day.</h1>
            <p>Keep track of everything you and your friend plan to buy.</p>
          </div>

          <div class="segmented">
            <button type="button" class="segmented-btn ${state.authTab === "register" ? "active" : ""}" id="tab-register">Get Started</button>
            <button type="button" class="segmented-btn ${state.authTab === "login" ? "active" : ""}" id="tab-login">Sign In</button>
          </div>

          ${
            state.authError
              ? `<div class="auth-error-banner" role="alert">${icon("alert", 16)}<span>${esc(state.authError)}</span></div>`
              : ""
          }

          ${
            state.authTab === "register"
              ? `
            <form class="auth-form" id="register-form">
              <div class="field">
                <label>1. What is your name? <span class="req-star">*</span></label>
                <input class="input" id="reg-name" required placeholder="e.g. Apar" />
              </div>

              <div class="form-grid-2">
                <div class="field">
                  <label>Email <span class="req-star">*</span></label>
                  <input class="input" id="reg-email" type="email" required placeholder="you@example.com" />
                </div>
                <div class="field">
                  <label>Password <span class="req-star">*</span></label>
                  <input class="input" id="reg-password" type="password" minlength="6" required placeholder="Min 6 chars" />
                </div>
              </div>

              <div class="mode-pills">
                <button type="button" class="mode-pill ${state.authMode === "create" ? "active" : ""}" id="mode-create">Start a Wishlist</button>
                <button type="button" class="mode-pill ${state.authMode === "join" ? "active" : ""}" id="mode-join">Join Friend's List</button>
              </div>

              ${
                state.authMode === "create"
                  ? `
                <div class="field">
                  <label>2. What should your shared wishlist be called? (Optional)</label>
                  <input class="input" id="reg-wishlist-name" placeholder="e.g. Dream Setup & Gear" />
                </div>
              `
                  : `
                <div class="field">
                  <label>Friend's invite code or link <span class="req-star">*</span></label>
                  <input class="input" id="reg-invite-code" required placeholder="LTR-XXXXXX or invite URL" value="${esc(code)}" />
                </div>
              `
              }

              <button type="submit" class="btn btn-primary btn-lg" id="reg-submit-btn" style="margin-top:4px;">
                Get Started ${icon("arrowUpRight", 16)}
              </button>
            </form>
          `
              : `
            <form class="auth-form" id="login-form">
              <div class="field">
                <label>Email</label>
                <input class="input" id="login-email" type="email" required placeholder="you@example.com" />
              </div>
              <div class="field">
                <label>Password</label>
                <input class="input" id="login-password" type="password" required placeholder="Your password" />
              </div>
              ${
                code
                  ? `
                <div class="field">
                  <label>Joining wishlist code</label>
                  <input class="input" id="login-invite-code" value="${esc(code)}" placeholder="Optional invite code" />
                </div>
              `
                  : ""
              }
              <button type="submit" class="btn btn-primary btn-lg" id="login-submit-btn" style="margin-top:4px;">
                Sign In to LATER.
              </button>
            </form>
          `
          }
        </div>
      </div>
    </div>
  `;
}

// ---------- PAGE VIEWS ----------

function renderDashboard(wl) {
  const cur = currencyCode();
  const active = state.products.filter((p) => p.status !== "Purchased");
  const purchased = state.products.filter((p) => p.status === "Purchased");
  const mustHave = active.filter((p) => p.priority === "Must Have");

  const totalEstimated = active.reduce((s, p) => s + p.total_expected_price, 0);
  const totalSaved = active.reduce((s, p) => s + p.amount_saved, 0);
  const totalPurchasedSpend = purchased.reduce((s, p) => s + (p.actual_price ?? p.total_expected_price), 0);
  const mustHaveVal = mustHave.reduce((s, p) => s + p.total_expected_price, 0);

  const recentProducts = state.products.slice(0, 6);
  const needsFriend = (wl?.members?.length || 0) < 2;

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">Hey, ${esc(firstName(state.user.display_name))} 👋</h1>
          <p class="page-subtitle">Here's everything we're planning to get.</p>
        </div>
        <div class="header-actions">
          <button type="button" class="btn btn-secondary" id="dash-invite-btn">${icon("users", 15)} Invite Friend</button>
          <button type="button" class="btn btn-primary" id="dash-add-btn">${icon("plus", 16)} Add to Wishlist</button>
        </div>
      </div>

      ${
        needsFriend && wl
          ? `
        <div class="invite-strip">
          <div class="invite-strip-info">
            <div class="invite-icon-box">${icon("sparkles", 18)}</div>
            <div>
              <strong style="font-size:14px;">Invite your friend to "${esc(wl.name)}"</strong>
              <div style="font-size:12.5px;color:var(--text-secondary);">Share your joining code or link so you can both save products, track savings, and comment together.</div>
            </div>
          </div>
          <div class="invite-strip-actions">
            <span class="code-chip">${esc(wl.invite_code)}</span>
            <button type="button" class="btn btn-secondary btn-sm" id="copy-dash-code">${icon("copy", 14)} Copy Code</button>
            <button type="button" class="btn btn-primary btn-sm" id="copy-dash-link">${icon("link", 14)} Copy Link</button>
          </div>
        </div>
      `
          : ""
      }

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-top">
            <span class="stat-label">Total Wishlist Items</span>
            <span class="stat-icon violet">${icon("shoppingBag", 16)}</span>
          </div>
          <div class="stat-value tabular">${active.length}</div>
          <div class="stat-sub">${active.filter((p) => p.is_mine).length} yours · ${active.filter((p) => !p.is_mine).length} friend's</div>
        </div>

        <div class="stat-card">
          <div class="stat-top">
            <span class="stat-label">Total Estimated Value</span>
            <span class="stat-icon blue">${icon("wallet", 16)}</span>
          </div>
          <div class="stat-value tabular">${esc(formatMoney(totalEstimated, cur))}</div>
          <div class="stat-sub">${esc(formatMoney(totalSaved, cur))} saved so far</div>
        </div>

        <div class="stat-card">
          <div class="stat-top">
            <span class="stat-label">Purchased Items</span>
            <span class="stat-icon green">${icon("checkCircle", 16)}</span>
          </div>
          <div class="stat-value tabular">${purchased.length}</div>
          <div class="stat-sub">${esc(formatMoney(totalPurchasedSpend, cur))} spent total</div>
        </div>

        <div class="stat-card">
          <div class="stat-top">
            <span class="stat-label">Highest Priority Items</span>
            <span class="stat-icon amber">${icon("flame", 16)}</span>
          </div>
          <div class="stat-value tabular">${mustHave.length}</div>
          <div class="stat-sub">${esc(formatMoney(mustHaveVal, cur))} in Must Have</div>
        </div>
      </div>

      <div class="dashboard-layout">
        <div>
          <div class="section-header">
            <h2 class="section-title">Recently Added</h2>
            <button type="button" class="btn btn-ghost btn-sm" data-nav="shared">View all shared →</button>
          </div>
          ${
            recentProducts.length
              ? `<div class="products-grid compact">${recentProducts.map(renderProductCard).join("")}</div>`
              : `
              <div class="empty-state">
                <div class="empty-icon">${icon("sparkles", 22)}</div>
                <h3>Your shared wishlist is waiting</h3>
                <p>Save the first product you want to buy later — add a price, photo, and link instead of losing it in chat.</p>
                <button type="button" class="btn btn-primary" id="empty-add-btn">${icon("plus", 16)} Add to Wishlist</button>
              </div>
            `
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:16px;">
          <div class="panel-card">
            <div class="section-header" style="margin-bottom:12px;">
              <h3 class="section-title" style="font-size:15px;">Savings Readiness</h3>
              <button type="button" class="btn btn-ghost btn-sm" data-nav="analytics">Analytics</button>
            </div>
            ${renderSavingsRing(totalSaved, totalEstimated, cur)}
          </div>

          <div class="panel-card">
            <div class="section-header" style="margin-bottom:12px;">
              <h3 class="section-title" style="font-size:15px;">Wishlist Activity</h3>
            </div>
            ${
              state.activities.length
                ? `
                <div class="activity-list">
                  ${state.activities
                    .slice(0, 8)
                    .map(
                      (a) => `
                    <div class="activity-item">
                      ${avatarHtml(a.user_name, a.user_avatar_url, a.user_avatar_color, "avatar-sm")}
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
                : `<div style="font-size:12.5px;color:var(--text-muted);">Recent updates from you and your friend will appear here.</div>`
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderMyWishlist(wl) {
  const mine = state.products.filter((p) => p.is_mine);
  const filtered = getFilteredProducts(mine, { ignoreOwnerFilter: true });

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">My Wishlist</h1>
          <p class="page-subtitle">Items you've personally saved to ${esc(wl?.name || "your wishlist")}.</p>
        </div>
        <div class="header-actions">
          <button type="button" class="btn btn-primary" id="page-add-btn">${icon("plus", 16)} Add to Wishlist</button>
        </div>
      </div>

      ${renderFilterToolbar(wl, { showOwnerFilter: false })}

      ${
        filtered.length
          ? `<div class="products-grid">${filtered.map(renderProductCard).join("")}</div>`
          : `
          <div class="empty-state">
            <div class="empty-icon">${icon("user", 22)}</div>
            <h3>${mine.length ? "No matching items" : "You haven't added any items yet"}</h3>
            <p>${mine.length ? "Try adjusting your search or filter selections." : "Add something you're eyeing right now so you can plan for it later."}</p>
            <button type="button" class="btn btn-primary" id="empty-add-btn">${icon("plus", 16)} Add to Wishlist</button>
          </div>
        `
      }
    </div>
  `;
}

function renderSharedWishlist(wl) {
  const cur = currencyCode();
  const members = wl?.members || [];
  const filtered = getFilteredProducts(state.products, { ignoreOwnerFilter: false });

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">${esc(wl?.name || "Shared Wishlist")}</h1>
          <p class="page-subtitle">Everything you and your friend are saving for together.</p>
        </div>
        <div class="header-actions">
          <button type="button" class="btn btn-secondary" id="export-wishlist-btn">${icon("download", 15)} Export / Share</button>
          <button type="button" class="btn btn-secondary" id="shared-invite-btn">${icon("users", 15)} Invite</button>
          <button type="button" class="btn btn-primary" id="page-add-btn">${icon("plus", 16)} Add to Wishlist</button>
        </div>
      </div>

      <div class="friends-strip">
        ${members
          .map((m) => {
            const items = state.products.filter((p) => p.owner_id === m.user_id && p.status !== "Purchased");
            const val = items.reduce((s, p) => s + p.total_expected_price, 0);
            return `
            <div class="friend-pill-card">
              <div class="friend-left">
                ${avatarHtml(m.display_name, m.avatar_url, m.avatar_color, "avatar-md")}
                <div class="friend-meta">
                  <strong>${esc(m.display_name)}${m.is_me ? " (You)" : ""}</strong>
                  <span>${items.length} active ${items.length === 1 ? "item" : "items"}</span>
                </div>
              </div>
              <div class="tabular" style="font-weight:700;font-size:15px;">${esc(formatMoney(val, cur))}</div>
            </div>
          `;
          })
          .join("")}
      </div>

      ${renderFilterToolbar(wl, { showOwnerFilter: true })}

      ${
        filtered.length
          ? `<div class="products-grid">${filtered.map(renderProductCard).join("")}</div>`
          : `
          <div class="empty-state">
            <div class="empty-icon">${icon("users", 22)}</div>
            <h3>${state.products.length ? "No products match these filters" : "No shared products yet"}</h3>
            <p>${state.products.length ? "Clear a filter or change your search query." : "Start building your shared wishlist by adding your first product."}</p>
            <button type="button" class="btn btn-primary" id="empty-add-btn">${icon("plus", 16)} Add to Wishlist</button>
          </div>
        `
      }
    </div>
  `;
}

function renderPurchasedPage() {
  const cur = currencyCode();
  const purchased = state.products.filter((p) => p.status === "Purchased");
  const totalExpected = purchased.reduce((s, p) => s + p.total_expected_price, 0);
  const totalActual = purchased.reduce((s, p) => s + (p.actual_price ?? p.total_expected_price), 0);
  const netDiff = totalActual - totalExpected;

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">Purchased History</h1>
          <p class="page-subtitle">Everything you and your friend have checked off the list.</p>
        </div>
      </div>

      <div class="stats-grid" style="grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));">
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Purchased Items</span><span class="stat-icon green">${icon("checkCircle", 16)}</span></div>
          <div class="stat-value tabular">${purchased.length}</div>
          <div class="stat-sub">Permanent purchase history</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Actual Total Spent</span><span class="stat-icon blue">${icon("wallet", 16)}</span></div>
          <div class="stat-value tabular">${esc(formatMoney(totalActual, cur))}</div>
          <div class="stat-sub">Expected: ${esc(formatMoney(totalExpected, cur))}</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Price Difference</span><span class="stat-icon violet">${icon("tag", 16)}</span></div>
          <div class="stat-value tabular" style="color:${netDiff <= 0 ? "#4ADE80" : "#FBBF24"};">
            ${netDiff === 0 ? formatMoney(0, cur) : netDiff < 0 ? `-${formatMoney(Math.abs(netDiff), cur)}` : `+${formatMoney(netDiff, cur)}`}
          </div>
          <div class="stat-sub">${netDiff < 0 ? "Saved under expected budget" : netDiff > 0 ? "Above expected budget" : "Right on target"}</div>
        </div>
      </div>

      ${
        purchased.length
          ? `
        <div class="products-grid">
          ${purchased
            .map((p) => {
              const diff = p.price_difference ?? 0;
              const diffBadge =
                Math.abs(diff) < 0.01
                  ? `<span class="diff-badge diff-exact">Exact match</span>`
                  : diff < 0
                  ? `<span class="diff-badge diff-saved">Saved ${esc(formatMoney(Math.abs(diff), cur))}</span>`
                  : `<span class="diff-badge diff-over">+${esc(formatMoney(diff, cur))} over</span>`;

              return `
                <article class="product-card">
                  <div class="product-media" data-action="detail" data-id="${p.id}">
                    ${
                      p.image_url
                        ? `<img src="${esc(p.image_url)}" alt="${esc(p.name)}" loading="lazy" />`
                        : `<div class="product-placeholder">${icon("checkCircle", 30)}</div>`
                    }
                    <div class="product-badges-top">
                      <span class="badge badge-status-purchased">Purchased</span>
                      ${diffBadge}
                    </div>
                  </div>
                  <div class="product-body">
                    <div class="product-meta-row">
                      <span class="product-brand">${esc(p.brand)}</span>
                      <span>${esc(formatDate(p.purchase_date))}</span>
                    </div>
                    <h3 class="product-title" data-action="detail" data-id="${p.id}">${esc(p.name)}</h3>
                    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;background:var(--bg-secondary);padding:10px 12px;border-radius:10px;border:1px solid var(--border);">
                      <div>
                        <div style="font-size:11px;color:var(--text-muted);">Actual Paid</div>
                        <div class="tabular" style="font-size:18px;font-weight:700;color:#4ADE80;">${esc(formatMoney(p.actual_price ?? p.total_expected_price, cur))}</div>
                      </div>
                      <div style="text-align:right;">
                        <div style="font-size:11px;color:var(--text-muted);">Expected</div>
                        <div class="tabular" style="font-size:13.5px;color:var(--text-secondary);text-decoration:line-through;">${esc(formatMoney(p.total_expected_price, cur))}</div>
                      </div>
                    </div>
                    <div class="product-owner-row">
                      <div class="owner-chip">
                        ${avatarHtml(p.purchased_by_name || p.owner_name, null, p.purchased_by_avatar_color || p.owner_avatar_color, "avatar-sm")}
                        <span class="owner-name">Purchased by ${esc(p.purchased_by_name || p.owner_name)}</span>
                      </div>
                    </div>
                    <div class="product-actions">
                      <button type="button" class="btn btn-secondary btn-sm btn-details" data-action="detail" data-id="${p.id}">${icon("eye", 14)} Details</button>
                      ${
                        p.purchase_record_id
                          ? `<button type="button" class="icon-btn danger" data-action="delete-purchase" data-prid="${p.purchase_record_id}" data-name="${esc(p.name)}" title="Remove purchase record">${icon("trash", 14)}</button>`
                          : ""
                      }
                    </div>
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      `
          : `
        <div class="empty-state">
          <div class="empty-icon">${icon("checkCircle", 22)}</div>
          <h3>No purchases recorded yet</h3>
          <p>When you or your friend buy something from the wishlist, mark it as purchased to track actual prices and history here.</p>
          <button type="button" class="btn btn-secondary" data-nav="shared">Browse Shared Wishlist</button>
        </div>
      `
      }
    </div>
  `;
}

function renderAnalyticsPage() {
  const cur = currencyCode();
  const a = state.analytics;
  if (!a) {
    return `<div class="empty-state"><div class="boot-spinner"></div><p>Loading analytics...</p></div>`;
  }
  const s = a.summary;
  const topCat = a.popular_categories?.[0];

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">Analytics</h1>
          <p class="page-subtitle">Real-time insights calculated from your shared database records.</p>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Total Wishlist Value</span><span class="stat-icon violet">${icon("wallet", 16)}</span></div>
          <div class="stat-value tabular">${esc(formatMoney(s.total_wishlist_value, cur))}</div>
          <div class="stat-sub">${s.active_items} active items</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Total Purchased Value</span><span class="stat-icon green">${icon("checkCircle", 16)}</span></div>
          <div class="stat-value tabular">${esc(formatMoney(s.total_purchased_value, cur))}</div>
          <div class="stat-sub">${s.purchased_items} completed purchases</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Added This Month</span><span class="stat-icon blue">${icon("calendar", 16)}</span></div>
          <div class="stat-value tabular">${s.added_this_month}</div>
          <div class="stat-sub">${topCat ? `Top category: ${esc(topCat.category)}` : "No categories yet"}</div>
        </div>
        <div class="stat-card">
          <div class="stat-top"><span class="stat-label">Highest-Priced Item</span><span class="stat-icon amber">${icon("flame", 16)}</span></div>
          <div class="stat-value tabular">${s.highest_priced_item ? esc(formatMoney(s.highest_priced_item.total_expected_price, cur)) : "—"}</div>
          <div class="stat-sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${s.highest_priced_item ? esc(s.highest_priced_item.name) : "No active items"}</div>
        </div>
      </div>

      <div class="analytics-grid">
        <div class="chart-card">
          <div class="chart-header">
            <h3 class="chart-title">Spending & Value by Category</h3>
          </div>
          ${renderCategorySpendingChart(a.categories || [], cur)}
        </div>

        <div class="chart-card">
          <div class="chart-header">
            <h3 class="chart-title">Products Added by Each Friend</h3>
          </div>
          ${renderFriendsComparisonChart(a.members || [], cur)}
        </div>

        <div class="chart-card">
          <div class="chart-header">
            <h3 class="chart-title">Priority Breakdown</h3>
          </div>
          ${renderPriorityChart(a.priorities || [], cur)}
        </div>

        <div class="chart-card">
          <div class="chart-header">
            <h3 class="chart-title">Savings Progress Overview</h3>
          </div>
          ${renderSavingsRing(s.total_saved, s.total_wishlist_value, cur)}
        </div>
      </div>
    </div>
  `;
}

function renderSettingsPage(wl) {
  const u = state.user;
  const joinUrl = wl ? `${window.location.origin}/join/${wl.invite_code}` : "";
  const isOwner = wl?.my_role === "owner";

  return `
    <div class="view-animate">
      <div class="page-header">
        <div>
          <h1 class="page-title">Profile & Settings</h1>
          <p class="page-subtitle">Manage your identity, shared wishlist members, categories, and currency.</p>
        </div>
        <button type="button" class="btn btn-danger" id="logout-btn">${icon("logOut", 15)} Sign Out</button>
      </div>

      <div class="settings-grid">
        <!-- Profile Card -->
        <div class="settings-card">
          <h3>Your Profile</h3>
          <div style="display:flex;align-items:center;gap:14px;">
            ${avatarHtml(u.display_name, u.avatar_url, u.avatar_color, "avatar-lg")}
            <div style="flex:1;">
              <div style="font-weight:600;font-size:15px;">${esc(u.display_name)}</div>
              <div style="font-size:12.5px;color:var(--text-muted);">${esc(u.email)}</div>
              <div style="margin-top:8px;">
                <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                  ${icon("upload", 13)} Upload Photo
                  <input type="file" id="avatar-upload-input" accept="image/*" style="display:none;" />
                </label>
              </div>
            </div>
          </div>

          <form id="profile-form" style="display:flex;flex-direction:column;gap:14px;">
            <div class="field">
              <label>Display Name</label>
              <input class="input" id="set-name" required value="${esc(u.display_name)}" />
            </div>
            <div class="field">
              <label>Profile Picture URL (optional)</label>
              <input class="input" id="set-avatar-url" placeholder="https://..." value="${esc(u.avatar_url || "")}" />
            </div>
            <div class="field">
              <label>Avatar Badge Color</label>
              <div class="color-swatches">
                ${AVATAR_COLORS.map(
                  (c) => `<button type="button" class="swatch ${u.avatar_color === c ? "active" : ""}" data-color-swatch="${c}" style="background:${c};"></button>`
                ).join("")}
              </div>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label>Currency Preference</label>
                <select class="select" id="set-currency">
                  ${Object.entries(CURRENCY_MAP)
                    .map(([code, info]) => `<option value="${code}" ${u.currency === code ? "selected" : ""}>${esc(info.label)}</option>`)
                    .join("")}
                </select>
              </div>
              <div class="field">
                <label>Theme Preset</label>
                <select class="select" id="set-theme">
                  <option value="obsidian" ${u.theme === "obsidian" ? "selected" : ""}>Obsidian Dark (#09090B)</option>
                  <option value="graphite" ${u.theme === "graphite" ? "selected" : ""}>Deep Graphite</option>
                  <option value="pure" ${u.theme === "pure" ? "selected" : ""}>OLED Pure Black</option>
                </select>
              </div>
            </div>
            <button type="submit" class="btn btn-primary" id="save-profile-btn">Save Profile & Preferences</button>
          </form>
        </div>

        <!-- Shared Wishlist & Members Card -->
        <div style="display:flex;flex-direction:column;gap:18px;">
          ${
            wl
              ? `
            <div class="settings-card">
              <h3>Shared Wishlist</h3>
              <form id="wishlist-name-form" style="display:flex;gap:8px;align-items:flex-end;">
                <div class="field" style="flex:1;">
                  <label>Shared Wishlist Name</label>
                  <input class="input" id="set-wishlist-name" value="${esc(wl.name)}" required />
                </div>
                <button type="submit" class="btn btn-secondary">Rename</button>
              </form>

              <div class="field">
                <label>Invite Friend Link & Code</label>
                <div style="display:flex;gap:8px;margin-bottom:8px;">
                  <input class="input" readonly value="${esc(joinUrl)}" />
                  <button type="button" class="btn btn-secondary" id="set-copy-link">${icon("copy", 14)}</button>
                </div>
                <div style="display:flex;gap:8px;align-items:center;">
                  <div class="code-chip" style="flex:1;text-align:center;">${esc(wl.invite_code)}</div>
                  <button type="button" class="btn btn-secondary btn-sm" id="set-copy-code">Copy Code</button>
                  <button type="button" class="icon-btn" id="set-regen-code" title="Regenerate code">${icon("refresh", 14)}</button>
                </div>
              </div>

              <div class="field">
                <label>Shared Members (${wl.members.length})</label>
                <div style="display:flex;flex-direction:column;gap:8px;">
                  ${wl.members
                    .map(
                      (m) => `
                    <div class="member-row">
                      <div style="display:flex;align-items:center;gap:10px;">
                        ${avatarHtml(m.display_name, m.avatar_url, m.avatar_color, "avatar-sm")}
                        <div>
                          <div style="font-size:13px;font-weight:600;">${esc(m.display_name)}${m.is_me ? " (You)" : ""}</div>
                          <div style="font-size:11.5px;color:var(--text-muted);">${esc(m.email)} · ${esc(m.role)}</div>
                        </div>
                      </div>
                      ${
                        wl.members.length > 1 && (m.is_me || isOwner)
                          ? `<button type="button" class="btn btn-danger btn-sm" data-remove-member="${m.user_id}" data-member-name="${esc(m.display_name)}">${m.is_me ? "Leave" : "Remove"}</button>`
                          : ""
                      }
                    </div>
                  `
                    )
                    .join("")}
                </div>
              </div>
            </div>

            <div class="settings-card">
              <h3>Custom Categories</h3>
              <form id="custom-cat-form" style="display:flex;gap:8px;">
                <input class="input" id="new-custom-cat" placeholder="Add category (e.g. Travel, Audio)" maxlength="30" />
                <button type="submit" class="btn btn-secondary">Add</button>
              </form>
              <div class="cat-tags">
                ${
                  wl.custom_categories?.length
                    ? wl.custom_categories
                        .map(
                          (c) => `<span class="cat-tag">${esc(c)} <button type="button" data-del-cat="${esc(c)}" title="Remove category">${icon("x", 12)}</button></span>`
                        )
                        .join("")
                    : `<span style="font-size:12.5px;color:var(--text-muted);">No custom categories yet. Default categories are always available.</span>`
                }
              </div>
            </div>
          `
              : ""
          }

          <div class="settings-card">
            <h3>Switch or Join Wishlist</h3>
            <div style="display:flex;gap:8px;">
              <input class="input" id="settings-join-code" placeholder="Enter friend's invite code" />
              <button type="button" class="btn btn-secondary" id="settings-join-btn">Join</button>
            </div>
            <div style="display:flex;gap:8px;">
              <input class="input" id="settings-new-wl" placeholder="New wishlist name" />
              <button type="button" class="btn btn-primary" id="settings-create-wl-btn">Create</button>
            </div>
          </div>

          <div class="settings-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <h3>HTML Email Invites (SMTP)</h3>
              <span class="badge ${state.smtpStatus?.configured ? "badge-settled" : "badge-pending-settle"}">
                ${state.smtpStatus?.configured ? "SMTP Connected" : "Preview Outbox Only"}
              </span>
            </div>
            <p style="margin:0;font-size:12.5px;color:var(--text-secondary);">
              Connect Gmail (with an App Password) or any SMTP server to deliver real HTML emails when inviting friends to Trips or Wishlists.
            </p>
            <form id="smtp-config-form" style="display:flex;flex-direction:column;gap:10px;">
              <div class="form-grid-2">
                <div class="field">
                  <label>SMTP Host</label>
                  <input class="input" id="smtp-host" placeholder="smtp.gmail.com" value="${esc(state.smtpStatus?.host || "")}" />
                </div>
                <div class="field">
                  <label>Port</label>
                  <input class="input tabular" id="smtp-port" type="number" value="${esc(state.smtpStatus?.port || 587)}" />
                </div>
              </div>
              <div class="form-grid-2">
                <div class="field">
                  <label>SMTP Email / Username</label>
                  <input class="input" id="smtp-user" type="email" placeholder="you@gmail.com" value="${esc(state.smtpStatus?.user || "")}" />
                </div>
                <div class="field">
                  <label>App Password</label>
                  <input class="input" id="smtp-pass" type="password" placeholder="${state.smtpStatus?.configured ? "•••••••• (saved)" : "16-char App Password"}" />
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="submit" class="btn btn-primary btn-sm">Save SMTP</button>
                <button type="button" class="btn btn-secondary btn-sm" id="smtp-test-btn">${icon("mail", 14)} Send Test Email</button>
                <button type="button" class="btn btn-secondary btn-sm" id="open-outbox-btn">${icon("eye", 14)} Email Outbox</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ---------- MAIN RENDERER & EVENT BINDING ----------

function renderAppShell() {
  const wl = activeWishlist();
  const u = state.user;
  const wishlistRoutes = ["dashboard", "my-wishlist", "shared", "purchased", "analytics"];
  const isWishlistActive = wishlistRoutes.includes(state.route);
  const isTripsActive = state.route === "trips" || state.route === "trip-detail";

  const moduleItems = [
    { id: "dashboard", label: "Wishlist", icon: "sparkles", active: isWishlistActive },
    { id: "expenses", label: "My Expenses", icon: "creditCard", active: state.route === "expenses" },
    { id: "budget-planner", label: "Budget Planner", icon: "target", active: state.route === "budget-planner" },
    { id: "trips", label: "Trips & Expenses", icon: "compass", active: isTripsActive },
  ];

  const wishlistSubItems = [
    { id: "dashboard", label: "Dashboard", icon: "home" },
    { id: "my-wishlist", label: "My Wishlist", icon: "user" },
    { id: "shared", label: "Shared Wishlist", icon: "users" },
    { id: "purchased", label: "Purchased", icon: "checkCircle" },
    { id: "analytics", label: "Analytics", icon: "barChart" },
  ];

  let pageHtml = "";
  if (state.route === "dashboard") pageHtml = renderDashboard(wl);
  else if (state.route === "my-wishlist") pageHtml = renderMyWishlist(wl);
  else if (state.route === "shared") pageHtml = renderSharedWishlist(wl);
  else if (state.route === "purchased") pageHtml = renderPurchasedPage();
  else if (state.route === "analytics") pageHtml = renderAnalyticsPage();
  else if (state.route === "expenses") pageHtml = renderMyExpensesPage(u);
  else if (state.route === "budget-planner") pageHtml = renderBudgetPlannerPage(u);
  else if (state.route === "trips") pageHtml = renderTripsDashboard(u);
  else if (state.route === "trip-detail") pageHtml = renderTripDetailPage();
  else if (state.route === "settings") pageHtml = renderSettingsPage(wl);

  return `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="topbar-left">
            <div class="nav-logo" data-nav="dashboard">LATER<span class="dot">.</span></div>
            <nav class="nav-links" aria-label="Main Modules">
              ${moduleItems
                .map(
                  (item) => `
                <button type="button" class="nav-link ${item.active ? "active" : ""}" data-nav="${item.id}">
                  ${icon(item.icon, 15)} <span>${item.label}</span>
                </button>
              `
                )
                .join("")}
            </nav>
          </div>

          <div class="topbar-right">
            ${
              isWishlistActive
                ? state.wishlists.length > 1
                  ? `
                <select class="select" id="wishlist-switcher" style="width:auto;max-width:170px;padding:6px 10px;font-size:12.5px;border-radius:999px;">
                  ${state.wishlists.map((w) => `<option value="${w.id}" ${w.id === wl?.id ? "selected" : ""}>${esc(w.name)}</option>`).join("")}
                </select>
              `
                  : wl
                  ? `
                <button type="button" class="wishlist-pill" id="top-invite-pill" title="Wishlist settings & invite">
                  ${icon("users", 13)}
                  <span class="wishlist-pill-name">${esc(wl.name)}</span>
                </button>
              `
                  : ""
                : ""
            }

            <button type="button" class="btn btn-primary btn-sm desktop-add-btn" id="top-add-btn">
              ${icon("plus", 15)} Add
            </button>

            <div class="notif-wrap">
              <button type="button" class="icon-btn" id="notif-bell-btn" title="Notifications & Email Outbox" aria-label="Notifications">
                ${icon("bell", 16)}
                ${state.unreadCount > 0 ? `<span class="notif-badge">${state.unreadCount > 9 ? "9+" : state.unreadCount}</span>` : ""}
              </button>
              ${
                state.notifOpen
                  ? `
                <div class="notif-popover" id="notif-popover">
                  <div class="notif-popover-header">
                    <strong style="font-size:13.5px;">Notifications</strong>
                    ${
                      state.unreadCount > 0
                        ? `<button type="button" class="btn btn-ghost btn-sm" id="notif-read-all-btn">Mark all read</button>`
                        : `<span style="font-size:11.5px;color:var(--text-muted);">All caught up</span>`
                    }
                  </div>
                  <div class="notif-popover-list">
                    ${
                      state.notifications.length
                        ? state.notifications
                            .map(
                              (n) => `
                          <button type="button" class="notif-item ${n.is_read ? "" : "unread"}" data-notif-id="${n.id}" data-notif-link="${esc(n.link_route)}">
                            <div style="display:flex;justify-content:space-between;gap:8px;">
                              <strong style="font-size:12.5px;color:var(--text-main);">${esc(n.title)}</strong>
                              <span style="font-size:10.5px;color:var(--text-muted);white-space:nowrap;">${esc(formatRelativeTime(n.created_at))}</span>
                            </div>
                            <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">${esc(n.message)}</div>
                          </button>
                        `
                            )
                            .join("")
                        : `<div style="padding:20px 14px;text-align:center;font-size:12.5px;color:var(--text-muted);">No notifications yet.</div>`
                    }
                  </div>
                  <div class="notif-popover-footer">
                    <button type="button" class="btn btn-ghost btn-sm" id="notif-outbox-btn">${icon("mail", 13)} HTML Email Outbox</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-nav="settings">SMTP Settings</button>
                  </div>
                </div>
              `
                  : ""
              }
            </div>

            <button type="button" class="icon-btn ${state.route === "settings" ? "active-setting" : ""}" data-nav="settings" title="Profile & Settings" aria-label="Settings">
              ${icon("settings", 16)}
            </button>

            <button type="button" class="user-pill" data-nav="settings" title="Profile & Settings">
              ${avatarHtml(u.display_name, u.avatar_url, u.avatar_color)}
              <span class="user-pill-name">${esc(u.display_name)}</span>
            </button>
          </div>
        </div>
        ${
          isWishlistActive
            ? `
          <div class="subnav-bar">
            <div class="subnav-inner">
              ${wishlistSubItems
                .map(
                  (sub) => `
                <button type="button" class="subnav-link ${state.route === sub.id ? "active" : ""}" data-nav="${sub.id}">
                  ${icon(sub.icon, 14)} ${sub.label}
                </button>
              `
                )
                .join("")}
            </div>
          </div>
        `
            : ""
        }
      </header>

      <main class="main-content">${pageHtml}</main>

      <nav class="mobile-bottom-nav" aria-label="Mobile Navigation">
        <button type="button" class="mob-nav-btn ${state.route === "dashboard" ? "active" : ""}" data-nav="dashboard">${icon("home", 18)}<span>Wishlist</span></button>
        <button type="button" class="mob-nav-btn ${state.route === "expenses" ? "active" : ""}" data-nav="expenses">${icon("creditCard", 18)}<span>Expenses</span></button>
        <button type="button" class="mob-add-btn" id="mob-add-btn" aria-label="Add">${icon("plus", 20)}</button>
        <button type="button" class="mob-nav-btn ${state.route === "budget-planner" ? "active" : ""}" data-nav="budget-planner">${icon("target", 18)}<span>Budgets</span></button>
        <button type="button" class="mob-nav-btn ${isTripsActive ? "active" : ""}" data-nav="trips">${icon("compass", 18)}<span>Trips</span></button>
        <button type="button" class="mob-nav-btn ${state.route === "shared" ? "active" : ""}" data-nav="shared">${icon("users", 18)}<span>Shared</span></button>
      </nav>
    </div>
  `;
}

function render() {
  const app = document.getElementById("app");
  if (state.loading) {
    app.innerHTML = `<div class="boot-screen"><div class="boot-logo">LATER<span class="dot">.</span></div><div class="boot-spinner"></div></div>`;
    return;
  }

  if (!state.user) {
    app.innerHTML = renderAuthScreen();
    bindAuthEvents();
    return;
  }

  app.innerHTML = renderAppShell();
  bindAppEvents();
}

// ---------- EVENT BINDERS ----------

function bindAuthEvents() {
  const tabReg = document.getElementById("tab-register");
  const tabLog = document.getElementById("tab-login");
  tabReg?.addEventListener("click", () => {
    state.authTab = "register";
    state.authError = "";
    render();
  });
  tabLog?.addEventListener("click", () => {
    state.authTab = "login";
    state.authError = "";
    render();
  });

  document.getElementById("mode-create")?.addEventListener("click", () => {
    state.authMode = "create";
    state.authError = "";
    render();
  });
  document.getElementById("mode-join")?.addEventListener("click", () => {
    state.authMode = "join";
    state.authError = "";
    render();
  });

  document.getElementById("register-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("reg-submit-btn");
    btn.disabled = true;
    state.authError = "";
    try {
      const res = await api.register({
        display_name: document.getElementById("reg-name").value.trim(),
        email: document.getElementById("reg-email").value.trim(),
        password: document.getElementById("reg-password").value,
        wishlist_name: document.getElementById("reg-wishlist-name")?.value.trim() || "",
        invite_code: document.getElementById("reg-invite-code")?.value.trim() || "",
        trip_invite_code: state.pendingTripJoinCode || "",
      });
      state.user = res.user;
      state.wishlists = res.wishlists;
      state.activeWishlistId = res.active_wishlist_id;
      state.pendingJoinCode = null;
      state.pendingTripJoinCode = null;
      applyTheme(state.user.theme);
      await loadWishlistData();
      if (res.joined_trip_id) {
        await loadTripDetail(res.joined_trip_id);
        window.history.replaceState({}, "", `/trips/${res.joined_trip_id}`);
        state.route = "trip-detail";
      } else {
        window.history.replaceState({}, "", "/dashboard");
        state.route = "dashboard";
      }
      toast(`Welcome to LATER., ${firstName(state.user.display_name)}!`, "success");
      render();
    } catch (err) {
      state.authError = err.message;
      toast(err.message, "error");
      render();
    }
  });

  document.getElementById("login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("login-submit-btn");
    btn.disabled = true;
    state.authError = "";
    try {
      const res = await api.login({
        email: document.getElementById("login-email").value.trim(),
        password: document.getElementById("login-password").value,
        invite_code: document.getElementById("login-invite-code")?.value.trim() || "",
        trip_invite_code: state.pendingTripJoinCode || "",
      });
      state.user = res.user;
      state.wishlists = res.wishlists;
      state.activeWishlistId = res.active_wishlist_id;
      state.pendingJoinCode = null;
      state.pendingTripJoinCode = null;
      applyTheme(state.user.theme);
      await loadWishlistData();
      if (res.joined_trip_id) {
        await loadTripDetail(res.joined_trip_id);
        window.history.replaceState({}, "", `/trips/${res.joined_trip_id}`);
        state.route = "trip-detail";
      } else {
        window.history.replaceState({}, "", "/dashboard");
        state.route = "dashboard";
      }
      toast(`Welcome back, ${firstName(state.user.display_name)}!`, "success");
      render();
    } catch (err) {
      state.authError = err.message;
      toast(err.message, "error");
      render();
    }
  });
}

function openAddModal(existingProduct = null) {
  const wl = activeWishlist();
  if (!wl) {
    toast("Create or join a wishlist first in Settings.", "warning");
    return;
  }
  openProductModal({
    user: state.user,
    wishlist: wl,
    product: existingProduct,
    toast,
    onSaved: async () => {
      await refreshAll();
      render();
    },
  });
}

function bindAppEvents() {
  const wl = activeWishlist();

  // Navigation
  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", () => navigate(el.dataset.nav));
  });

  // Switcher
  document.getElementById("wishlist-switcher")?.addEventListener("change", async (e) => {
    state.activeWishlistId = e.target.value;
    await loadWishlistData();
    render();
  });

  // Add buttons
  ["dash-add-btn", "page-add-btn", "empty-add-btn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => openAddModal(null));
  });
  const handleContextAdd = () => {
    if (state.route === "trip-detail" && tripState.ledger) {
      const l = tripState.ledger;
      openAddExpenseModal({
        trip: l.trip,
        members: l.members,
        categories: l.categories,
        myMemberId: l.my_member_id,
        toast,
        onSaved: async () => {
          await loadTripDetail(l.trip.id);
          render();
        },
      });
    } else if (state.route === "expenses" || state.route === "budget-planner") {
      openAddPersonalExpenseModal({
        user: state.user,
        categories: pfState.categories,
        paymentMethods: pfState.paymentMethods,
        defaultDate: pfState.selectedCalendarDate,
        toast,
        onSaved: async () => {
          await loadPersonalAll();
          if (state.route === "budget-planner") await loadBudgetPlannerData();
          render();
        },
      });
    } else {
      openAddModal(null);
    }
  };
  document.getElementById("top-add-btn")?.addEventListener("click", handleContextAdd);
  document.getElementById("mob-add-btn")?.addEventListener("click", handleContextAdd);

  if (state.route === "expenses") {
    bindMyExpensesEvents({ user: state.user, render, toast });
  } else if (state.route === "budget-planner") {
    bindBudgetPlannerEvents({ render, toast });
  } else if (state.route === "trips") {
    bindTripsDashboardEvents({
      user: state.user,
      render,
      toast,
      navigateToTrip: async (tid) => {
        tripState.activeTripId = tid;
        tripState.subtab = "overview";
        await navigate("trip-detail");
      },
    });
  } else if (state.route === "trip-detail") {
    bindTripDetailEvents({
      render,
      toast,
      navigateToTripsList: async () => {
        await navigate("trips");
      },
    });
  }

  // Invite triggers
  ["top-invite-pill", "dash-invite-btn", "shared-invite-btn"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => {
      if (!wl) return;
      openInviteModal(wl, {
        toast,
        onUpdated: async (res) => {
          state.wishlists = res.wishlists;
          render();
        },
        onJoined: async (res) => {
          state.wishlists = res.wishlists;
          state.activeWishlistId = res.wishlist.id;
          await loadWishlistData();
          render();
        },
      });
    });
  });

  // Dashboard invite quick copy
  document.getElementById("copy-dash-code")?.addEventListener("click", async () => {
    await copyToClipboard(wl.invite_code);
    toast("Joining code copied.", "success");
  });
  document.getElementById("copy-dash-link")?.addEventListener("click", async () => {
    await copyToClipboard(`${window.location.origin}/join/${wl.invite_code}`);
    toast("Invitation link copied.", "success");
  });

  // Export Shared Wishlist
  document.getElementById("export-wishlist-btn")?.addEventListener("click", async () => {
    try {
      const data = await api.exportWishlist(wl.id);
      const lines = [
        `# ${data.wishlist_name} — LATER. Wishlist`,
        `Exported: ${formatDate(data.exported_at)}`,
        "",
        ...data.items.map(
          (i) =>
            `- **${i.name}** (${i.brand}) — ${formatMoney(i.total_expected_price, data.currency)} [${i.priority} | ${i.status}] — added by ${i.owner_name}${i.purchase_url ? ` (${i.purchase_url})` : ""}`
        ),
      ];
      await copyToClipboard(lines.join("\n"));
      toast("Shared wishlist summary copied to clipboard!", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  });

  // Product card actions
  document.querySelectorAll("[data-action]").forEach((el) => {
    el.addEventListener("click", (e) => {
      const action = el.dataset.action;
      const pid = el.dataset.id;
      const product = state.products.find((p) => p.id === pid);

      if (action === "detail" && product) {
        openDetailModal({
          productId: pid,
          user: state.user,
          wishlist: wl,
          currency: currencyCode(),
          toast,
          onRefresh: async () => {
            await loadWishlistData();
            render();
          },
          onEdit: (prod) => openAddModal(prod),
        });
      } else if (action === "edit" && product) {
        e.stopPropagation();
        openAddModal(product);
      } else if (action === "delete" && product) {
        e.stopPropagation();
        openConfirmModal({
          title: "Delete Wishlist Item",
          message: `Remove "${product.name}" from the wishlist? This cannot be undone.`,
          confirmText: "Delete Item",
          danger: true,
          onConfirm: async () => {
            await api.deleteProduct(product.id);
            toast("Item deleted.", "success");
            await loadWishlistData();
            render();
          },
        });
      } else if (action === "purchase" && product) {
        e.stopPropagation();
        openPurchaseModal({
          product,
          currency: currencyCode(),
          toast,
          onPurchased: async () => {
            await loadWishlistData();
            render();
          },
        });
      } else if (action === "delete-purchase") {
        e.stopPropagation();
        const prid = el.dataset.prid;
        const pname = el.dataset.name;
        openConfirmModal({
          title: "Remove Purchase Record",
          message: `Remove "${pname}" from purchase history? The product will move back to active wishlist.`,
          confirmText: "Remove Record",
          danger: true,
          onConfirm: async () => {
            await api.deletePurchaseRecord(prid);
            toast("Purchase record removed.", "success");
            await loadWishlistData();
            render();
          },
        });
      }
    });
  });

  // Filters
  const searchEl = document.getElementById("filter-search");
  if (searchEl) {
    searchEl.addEventListener("input", (e) => {
      state.filters.search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const next = document.getElementById("filter-search");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });
  }
  document.getElementById("filter-category")?.addEventListener("change", (e) => {
    state.filters.category = e.target.value;
    render();
  });
  document.getElementById("filter-priority")?.addEventListener("change", (e) => {
    state.filters.priority = e.target.value;
    render();
  });
  document.getElementById("filter-status")?.addEventListener("change", (e) => {
    state.filters.status = e.target.value;
    render();
  });
  document.getElementById("filter-sort")?.addEventListener("change", (e) => {
    state.filters.sort = e.target.value;
    render();
  });
  document.querySelectorAll("[data-owner-chip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.owner = btn.dataset.ownerChip;
      render();
    });
  });
  document.getElementById("clear-filters-btn")?.addEventListener("click", () => {
    state.filters = { search: "", owner: "all", category: "all", priority: "all", status: "all", sort: "recent" };
    render();
  });

  // Settings events
  if (state.route === "settings") {
    let chosenColor = state.user.avatar_color;
    document.querySelectorAll("[data-color-swatch]").forEach((sw) => {
      sw.addEventListener("click", () => {
        chosenColor = sw.dataset.colorSwatch;
        document.querySelectorAll("[data-color-swatch]").forEach((x) => x.classList.toggle("active", x === sw));
      });
    });

    document.getElementById("avatar-upload-input")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const up = await api.uploadImage(file);
        const res = await api.updateProfile({ avatar_url: up.url });
        state.user = res.user;
        state.wishlists = res.wishlists;
        toast("Profile picture updated!", "success");
        await loadWishlistData();
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("profile-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api.updateProfile({
          display_name: document.getElementById("set-name").value.trim(),
          avatar_url: document.getElementById("set-avatar-url").value.trim(),
          avatar_color: chosenColor,
          currency: document.getElementById("set-currency").value,
          theme: document.getElementById("set-theme").value,
        });
        state.user = res.user;
        state.wishlists = res.wishlists;
        applyTheme(state.user.theme);
        await loadWishlistData();
        toast("Profile & preferences saved.", "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("wishlist-name-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await api.updateWishlist(wl.id, {
          name: document.getElementById("set-wishlist-name").value.trim(),
        });
        state.wishlists = res.wishlists;
        toast("Wishlist renamed.", "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("set-copy-link")?.addEventListener("click", async () => {
      await copyToClipboard(`${window.location.origin}/join/${wl.invite_code}`);
      toast("Invitation link copied.", "success");
    });
    document.getElementById("set-copy-code")?.addEventListener("click", async () => {
      await copyToClipboard(wl.invite_code);
      toast("Joining code copied.", "success");
    });
    document.getElementById("set-regen-code")?.addEventListener("click", async () => {
      try {
        const res = await api.updateWishlist(wl.id, { regenerate_invite: true });
        state.wishlists = res.wishlists;
        toast("Invite code regenerated.", "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.querySelectorAll("[data-remove-member]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.removeMember;
        const name = btn.dataset.memberName;
        openConfirmModal({
          title: uid === state.user.id ? "Leave Wishlist" : "Remove Member",
          message:
            uid === state.user.id
              ? `Leave "${wl.name}"? You can rejoin later with an invite code.`
              : `Remove ${name} from "${wl.name}"?`,
          confirmText: uid === state.user.id ? "Leave" : "Remove",
          danger: true,
          onConfirm: async () => {
            const res = await api.removeMember(wl.id, uid);
            state.wishlists = res.wishlists;
            if (!state.wishlists.find((w) => w.id === state.activeWishlistId)) {
              state.activeWishlistId = state.wishlists[0]?.id || null;
            }
            await loadWishlistData();
            toast("Membership updated.", "success");
            render();
          },
        });
      });
    });

    document.getElementById("custom-cat-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = document.getElementById("new-custom-cat");
      const val = input.value.trim();
      if (!val) return;
      try {
        const res = await api.updateWishlist(wl.id, { add_category: val });
        state.wishlists = res.wishlists;
        toast(`Added category "${val}".`, "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.querySelectorAll("[data-del-cat]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cat = btn.dataset.delCat;
        try {
          const res = await api.updateWishlist(wl.id, { remove_category: cat });
          state.wishlists = res.wishlists;
          toast(`Removed category "${cat}".`, "success");
          render();
        } catch (err) {
          toast(err.message, "error");
        }
      });
    });

    document.getElementById("settings-join-btn")?.addEventListener("click", async () => {
      const code = document.getElementById("settings-join-code").value.trim();
      if (!code) return toast("Enter an invite code.", "warning");
      try {
        const res = await api.joinWishlist(code);
        state.wishlists = res.wishlists;
        state.activeWishlistId = res.wishlist.id;
        await loadWishlistData();
        toast(`Joined "${res.wishlist.name}"!`, "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("settings-create-wl-btn")?.addEventListener("click", async () => {
      const name = document.getElementById("settings-new-wl").value.trim();
      try {
        const res = await api.createWishlist(name);
        state.wishlists = res.wishlists;
        state.activeWishlistId = res.wishlist.id;
        await loadWishlistData();
        toast(`Created "${res.wishlist.name}"!`, "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("logout-btn")?.addEventListener("click", async () => {
      await api.logout();
      state.user = null;
      state.wishlists = [];
      state.products = [];
      state.activities = [];
      state.analytics = null;
      state.notifications = [];
      state.unreadCount = 0;
      state.notifOpen = false;
      window.history.replaceState({}, "", "/");
      toast("Signed out.", "success");
      render();
    });

    document.getElementById("smtp-config-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        state.smtpStatus = await api.saveSmtpConfig({
          host: document.getElementById("smtp-host").value.trim(),
          port: Number(document.getElementById("smtp-port").value || 587),
          user: document.getElementById("smtp-user").value.trim(),
          password: document.getElementById("smtp-pass").value,
        });
        toast("SMTP configuration saved!", "success");
        render();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("smtp-test-btn")?.addEventListener("click", async () => {
      try {
        const res = await api.sendTestEmail();
        if (res.status === "sent") toast(`Test HTML email sent to ${res.recipient_email}!`, "success");
        else if (res.status === "failed") toast(`SMTP Error: ${res.error}`, "error");
        else toast("Test HTML email generated in Outbox (configure SMTP above to deliver externally).", "warning");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("open-outbox-btn")?.addEventListener("click", () => {
      openEmailOutboxModal(toast);
    });
  }

  // Notification Bell Events
  document.getElementById("notif-bell-btn")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    state.notifOpen = !state.notifOpen;
    if (state.notifOpen) {
      try {
        const nRes = await api.listNotifications();
        state.notifications = nRes.notifications || [];
        state.unreadCount = nRes.unread_count || 0;
      } catch {
        // keep current
      }
    }
    render();
  });

  document.getElementById("notif-read-all-btn")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    await api.markAllNotificationsRead();
    state.notifications = state.notifications.map((n) => ({ ...n, is_read: 1 }));
    state.unreadCount = 0;
    render();
  });

  document.getElementById("notif-outbox-btn")?.addEventListener("click", () => {
    state.notifOpen = false;
    render();
    openEmailOutboxModal(toast);
  });

  document.querySelectorAll("[data-notif-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nid = btn.dataset.notifId;
      const link = btn.dataset.notifLink || "/dashboard";
      state.notifOpen = false;
      try {
        await api.markNotificationRead(nid);
        state.notifications = state.notifications.map((n) => (n.id === nid ? { ...n, is_read: 1 } : n));
        state.unreadCount = state.notifications.filter((n) => !n.is_read).length;
      } catch {
        // ignore
      }
      if (link.startsWith("/trips/")) {
        tripState.activeTripId = link.slice(7);
        await navigate("trip-detail");
      } else if (link.startsWith("/trip-join/")) {
        const code = link.slice(11);
        try {
          const joined = await api.joinTrip(code);
          tripState.activeTripId = joined.trip.id;
          await navigate("trip-detail");
        } catch (err) {
          toast(err.message, "error");
        }
      } else if (link.startsWith("/join/")) {
        const code = link.slice(6);
        try {
          const joined = await api.joinWishlist(code);
          state.wishlists = joined.wishlists;
          state.activeWishlistId = joined.wishlist.id;
          await loadWishlistData();
          await navigate("shared");
        } catch (err) {
          toast(err.message, "error");
        }
      } else {
        await navigate(link.replace(/^\//, "") || "dashboard");
      }
    });
  });
}

boot();
