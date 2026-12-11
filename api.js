// api.js — Small helper for talking to the Clean Calicut backend
// Base URL can be overridden via window.CLEAN_CALICUT_API or localStorage key "apiBase".
const API_BASE =
  (typeof window !== "undefined" && window.CLEAN_CALICUT_API) ||
  (typeof localStorage !== "undefined" && localStorage.getItem("apiBase")) ||
  "http://localhost:3000";

// Check if we're running on localhost for development bypass
const isLocalhost = typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

// Auto-create dev session for worker dashboard on localhost
async function ensureDevSession() {
  if (!isLocalhost) return;
  try {
    const token = localStorage.getItem("sessionToken");
    const user = JSON.parse(localStorage.getItem("sessionUser") || "null");
    if (token && user && user.role === "collector") return; // Already have valid session
    
    // Try to login with the test worker credentials
    const res = await fetch(API_BASE + "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "worker@test.com", password: "worker123" })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.token && data.user) {
        localStorage.setItem("sessionToken", data.token);
        localStorage.setItem("sessionUser", JSON.stringify(data.user));
      }
    }
  } catch (e) {
    console.warn("Dev session auto-login failed:", e.message);
  }
}

// Run immediately on load
if (typeof window !== "undefined") {
  ensureDevSession();
}

async function request(path, options) {
  options = options || {};
  const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
  // Attach session token if a user is logged in
  try {
    const token = localStorage.getItem("sessionToken");
    if (token) headers["Authorization"] = "Bearer " + token;
  } catch (e) {
    // localStorage not available; continue without token
  }
  const res = await fetch(API_BASE + path, Object.assign({}, options, { headers }));
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || ("HTTP " + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  base: API_BASE,
  request: function (path, options) { return request(path, options); },
  health: function () { return request("/api/health"); },
  register: function (data) { return request("/api/auth/register", { method: "POST", body: JSON.stringify(data) }); },
  login: function (data) { return request("/api/auth/login", { method: "POST", body: JSON.stringify(data) }); },
  logout: function () { return request("/api/auth/logout", { method: "POST" }); },
  resetPassword: function (data) { return request("/api/auth/reset-password", { method: "POST", body: JSON.stringify(data) }); },
  confirmResetPassword: function (data) { return request("/api/auth/confirm-reset-password", { method: "POST", body: JSON.stringify(data) }); },
  verifyEmail: function (data) { return request("/api/auth/verify-email", { method: "POST", body: JSON.stringify(data) }); },
  categories: function () { return request("/api/categories"); },
  createPickup: function (booking) { return request("/api/pickups", { method: "POST", body: JSON.stringify(booking) }); },
  listPickups: function () { return request("/api/pickups"); },
  getPickup: function (id) { return request("/api/pickups/" + encodeURIComponent(id)); },
  updateStatus: function (id, status) { return request("/api/pickups/" + encodeURIComponent(id) + "/status", { method: "PATCH", body: JSON.stringify({ status }) }); },
  assignCollector: function (id, workerId, workerName) { return request("/api/pickups/" + encodeURIComponent(id) + "/assign", { method: "PATCH", body: JSON.stringify({ workerId, workerName }) }); },
  stats: function () { return request("/api/stats"); },
  setRole: function (uid, role) { return request("/api/users/" + encodeURIComponent(uid) + "/role", { method: "PATCH", body: JSON.stringify({ role }) }); },

  // Users (SQLite)
  createUser: function (data) { return request("/api/users", { method: "POST", body: JSON.stringify(data) }); },
  getUser: function (id) { return request("/api/users/" + encodeURIComponent(id)); },
  updateUser: function (id, updates) { return request("/api/users/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(updates) }); },
  listUsers: function () { return request("/api/users"); },

  // Pickup requests (SQLite)
  createPickupRequest: function (data) { return request("/api/pickups", { method: "POST", body: JSON.stringify(data) }); },
  getPickupRequest: function (id) { return request("/api/pickups/" + encodeURIComponent(id)); },
  listPickupRequests: function (userId) {
    const url = userId ? "/api/pickups?user_id=" + encodeURIComponent(userId) : "/api/pickups";
    return request(url);
  },
  updatePickupRequest: function (id, updates) { return request("/api/pickups/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(updates) }); },
  cancelPickupRequest: function (id) { return request("/api/pickups/" + encodeURIComponent(id) + "/cancel", { method: "PATCH", body: JSON.stringify({}) }); },
  deletePickupRequest: function (id) { return request("/api/pickups/" + encodeURIComponent(id), { method: "DELETE" }); },
  assignCollectorToPickup: function (id, collectorId) { return request("/api/pickups/" + encodeURIComponent(id) + "/assign_collector", { method: "PATCH", body: JSON.stringify({ collector_id: collectorId }) }); },

  // Collectors (SQLite)
  createCollector: function (collector) { return request("/api/collectors", { method: "POST", body: JSON.stringify(collector) }); },
  listCollectors: function () { return request("/api/collectors"); },

  // Waste categories (SQLite)
  listWasteCategories: function () { return request("/api/categories"); },
  addWasteCategory: function (category) { return request("/api/categories", { method: "POST", body: JSON.stringify(category) }); },
  updateWasteCategory: function (id, updates) { return request("/api/categories/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(updates) }); },

  // Status history (SQLite)
  getStatusHistory: function (requestId) { return request("/api/pickups/" + encodeURIComponent(requestId) + "/status_history"); },

  // Notifications (SQLite)
  createNotification: function (notification) { return request("/api/notifications", { method: "POST", body: JSON.stringify(notification) }); },
  listNotifications: function (userId) {
    const url = userId ? "/api/notifications?user_id=" + encodeURIComponent(userId) : "/api/notifications";
    return request(url);
  },
  markNotificationRead: function (id) { return request("/api/notifications/" + encodeURIComponent(id) + "/read", { method: "PATCH", body: JSON.stringify({}) }); },
};

// Session helpers
export const session = {
  getToken: function () {
    try { return localStorage.getItem("sessionToken"); } catch (e) { return null; }
  },
  setToken: function (token) {
    try { localStorage.setItem("sessionToken", token); } catch (e) {}
  },
  clear: function () {
    try { localStorage.removeItem("sessionToken"); } catch (e) {}
  },
  getUser: function () {
    try { return JSON.parse(localStorage.getItem("sessionUser") || "null"); } catch (e) { return null; }
  },
  setUser: function (user) {
    try { localStorage.setItem("sessionUser", JSON.stringify(user)); } catch (e) {}
  },
  clearUser: function () {
    try { localStorage.removeItem("sessionUser"); } catch (e) {}
  },
  isLoggedIn: function () {
    return !!session.getToken();
  },
};
