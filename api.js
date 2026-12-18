// api.js — Small helper for talking to the Clean Calicut backend
// Base URL can be overridden via window.CLEAN_CALICUT_API or localStorage key "apiBase".
// Requests carry the token of the current page's role (see auth.js), or of
// the role named in options.authRole — never a token shared by all roles.
import { getSession, setSession, clearSession, getCurrentRole } from "./auth.js";

const API_BASE =
  (typeof window !== "undefined" && window.CLEAN_CALICUT_API) ||
  (typeof localStorage !== "undefined" && localStorage.getItem("apiBase")) ||
  "http://localhost:3000";

async function request(path, options) {
  options = Object.assign({}, options || {});
  const authRole = options.authRole || getCurrentRole();
  delete options.authRole;
  const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
  // Attach the token of this page's role only
  const stored = authRole ? getSession(authRole) : null;
  if (stored && !headers["Authorization"]) headers["Authorization"] = "Bearer " + stored.token;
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

// Session helpers for the current page's role (kept for existing callers).
// They only ever read or change that one role's session.
export const session = {
  role: function () {
    return getCurrentRole();
  },
  getToken: function () {
    const role = getCurrentRole();
    const stored = role ? getSession(role) : null;
    return stored ? stored.token : null;
  },
  getUser: function () {
    const role = getCurrentRole();
    const stored = role ? getSession(role) : null;
    return stored ? stored.user : null;
  },
  // Updates the cached profile of the current role's session (same token).
  setUser: function (user) {
    const role = getCurrentRole();
    const stored = role ? getSession(role) : null;
    if (stored && user && (!user.role || user.role === role)) {
      setSession(role, { token: stored.token, user: user });
    }
  },
  clear: function () {
    const role = getCurrentRole();
    if (role) clearSession(role);
  },
  clearUser: function () {
    const role = getCurrentRole();
    if (role) clearSession(role);
  },
  isLoggedIn: function () {
    return !!session.getToken();
  },
};
