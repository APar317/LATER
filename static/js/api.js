async function request(url, options = {}) {
  const opts = {
    credentials: "same-origin",
    ...options,
  };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body !== "string") {
    opts.headers = {
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    if (res.status === 401 && !url.startsWith("/api/auth/")) {
      window.dispatchEvent(new CustomEvent("later:unauthorized", { detail: { message: err.message } }));
    }
    throw err;
  }
  return data;
}

export const api = {
  me: () => request("/api/auth/me"),
  register: (payload) => request("/api/auth/register", { method: "POST", body: payload }),
  login: (payload) => request("/api/auth/login", { method: "POST", body: payload }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  updateProfile: (payload) => request("/api/auth/profile", { method: "PATCH", body: payload }),

  previewInvite: (code) => request(`/api/wishlists/preview/${encodeURIComponent(code)}`),
  createWishlist: (name) => request("/api/wishlists", { method: "POST", body: { name } }),
  joinWishlist: (invite_code) => request("/api/wishlists/join", { method: "POST", body: { invite_code } }),
  updateWishlist: (wid, payload) => request(`/api/wishlists/${wid}`, { method: "PATCH", body: payload }),
  removeMember: (wid, uid) => request(`/api/wishlists/${wid}/members/${uid}`, { method: "DELETE" }),

  getProducts: (wid) => request(`/api/wishlists/${wid}/products`),
  createProduct: (wid, payload) => request(`/api/wishlists/${wid}/products`, { method: "POST", body: payload }),
  checkDuplicate: (wid, { name, url, exclude_id }) => {
    const params = new URLSearchParams();
    if (name) params.set("name", name);
    if (url) params.set("url", url);
    if (exclude_id) params.set("exclude_id", exclude_id);
    return request(`/api/wishlists/${wid}/products/check-duplicate?${params.toString()}`);
  },
  getProductDetail: (pid) => request(`/api/products/${pid}`),
  updateProduct: (pid, payload) => request(`/api/products/${pid}`, { method: "PATCH", body: payload }),
  deleteProduct: (pid) => request(`/api/products/${pid}`, { method: "DELETE" }),

  updateSavings: (pid, payload) => request(`/api/products/${pid}/savings`, { method: "PUT", body: payload }),
  markPurchased: (pid, payload) => request(`/api/products/${pid}/purchase`, { method: "POST", body: payload }),
  deletePurchaseRecord: (prid) => request(`/api/purchase-records/${prid}`, { method: "DELETE" }),

  addComment: (pid, content) => request(`/api/products/${pid}/comments`, { method: "POST", body: { content } }),
  deleteComment: (cid) => request(`/api/comments/${cid}`, { method: "DELETE" }),

  getActivity: (wid) => request(`/api/wishlists/${wid}/activity`),
  getAnalytics: (wid) => request(`/api/wishlists/${wid}/analytics`),
  exportWishlist: (wid) => request(`/api/wishlists/${wid}/export`),

  uploadImage: async (file) => {
    const fd = new FormData();
    fd.append("file", file);
    return request("/api/upload", { method: "POST", body: fd });
  },

  // Trips & Shared Expense Manager
  listTrips: () => request("/api/trips"),
  previewTripInvite: (code) => request(`/api/trips/preview/${encodeURIComponent(code)}`),
  createTrip: (payload) => request("/api/trips", { method: "POST", body: payload }),
  joinTrip: (invite_code) => request("/api/trips/join", { method: "POST", body: { invite_code } }),
  getTrip: (tid) => request(`/api/trips/${tid}`),
  updateTrip: (tid, payload) => request(`/api/trips/${tid}`, { method: "PATCH", body: payload }),
  deleteTrip: (tid) => request(`/api/trips/${tid}`, { method: "DELETE" }),
  addTripMember: (tid, payload) => request(`/api/trips/${tid}/members`, { method: "POST", body: payload }),
  removeTripMember: (tid, mid) => request(`/api/trips/${tid}/members/${mid}`, { method: "DELETE" }),
  addTripExpense: (tid, payload) => request(`/api/trips/${tid}/expenses`, { method: "POST", body: payload }),
  updateTripExpense: (tid, eid, payload) => request(`/api/trips/${tid}/expenses/${eid}`, { method: "PATCH", body: payload }),
  deleteTripExpense: (tid, eid) => request(`/api/trips/${tid}/expenses/${eid}`, { method: "DELETE" }),
  recordSettlement: (tid, payload) => request(`/api/trips/${tid}/settlements`, { method: "POST", body: payload }),
  confirmSettlement: (tid, sid) => request(`/api/trips/${tid}/settlements/${sid}/confirm`, { method: "POST" }),
  deleteSettlement: (tid, sid) => request(`/api/trips/${tid}/settlements/${sid}`, { method: "DELETE" }),

  // Personal Expense Tracker & Budget Manager
  getPersonalDashboard: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v) qs.set(k, v); });
    return request(`/api/personal/dashboard?${qs.toString()}`);
  },
  listPersonalExpenses: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v && v !== "all") qs.set(k, v); });
    return request(`/api/personal/expenses?${qs.toString()}`);
  },
  createPersonalExpense: (payload) => request("/api/personal/expenses", { method: "POST", body: payload }),
  updatePersonalExpense: (eid, payload) => request(`/api/personal/expenses/${eid}`, { method: "PATCH", body: payload }),
  deletePersonalExpense: (eid) => request(`/api/personal/expenses/${eid}`, { method: "DELETE" }),
  addPersonalCategory: (payload) => request("/api/personal/categories", { method: "POST", body: payload }),

  getBudgets: (month) => request(`/api/personal/budgets?month=${encodeURIComponent(month)}`),
  saveBudgets: (payload) => request("/api/personal/budgets", { method: "PUT", body: payload }),

  listIncome: () => request("/api/personal/income"),
  addIncome: (payload) => request("/api/personal/income", { method: "POST", body: payload }),
  deleteIncome: (iid) => request(`/api/personal/income/${iid}`, { method: "DELETE" }),

  listGoals: () => request("/api/personal/goals"),
  createGoal: (payload) => request("/api/personal/goals", { method: "POST", body: payload }),
  deleteGoal: (gid) => request(`/api/personal/goals/${gid}`, { method: "DELETE" }),
  contributeGoal: (gid, payload) => request(`/api/personal/goals/${gid}/contribute`, { method: "POST", body: payload }),
  deleteContribution: (cid) => request(`/api/personal/contributions/${cid}`, { method: "DELETE" }),

  getPersonalAnalytics: () => request("/api/personal/analytics"),
  exportPersonalJson: (start_date, end_date) => {
    const qs = new URLSearchParams({ format: "json" });
    if (start_date) qs.set("start_date", start_date);
    if (end_date) qs.set("end_date", end_date);
    return request(`/api/personal/export?${qs.toString()}`);
  },

  // Notifications & HTML Email Invites
  listNotifications: () => request("/api/notifications"),
  markNotificationRead: (nid) => request(`/api/notifications/${nid}/read`, { method: "POST" }),
  markAllNotificationsRead: () => request("/api/notifications/read-all", { method: "POST" }),
  inviteWishlistByEmail: (wid, email) => request(`/api/wishlists/${wid}/invite-email`, { method: "POST", body: { email } }),
  inviteTripByEmail: (tid, email, display_name = "") => request(`/api/trips/${tid}/invite-email`, { method: "POST", body: { email, display_name } }),
  listEmailOutbox: () => request("/api/emails/outbox"),
  getSmtpStatus: () => request("/api/emails/smtp-status"),
  saveSmtpConfig: (payload) => request("/api/emails/smtp-config", { method: "PUT", body: payload }),
  sendTestEmail: () => request("/api/emails/test", { method: "POST" }),
};
