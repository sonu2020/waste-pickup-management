// auth.js — Shared session-based auth for Clean Calicut
// Firebase Authentication removed; all auth goes through the backend API.
//
// Role-scoped sessions: every role keeps its own { token, user } under its
// own localStorage key (auth_superadmin, auth_admin, auth_collector,
// auth_user), so signing in as one role in one tab never replaces another
// role's session in another tab. Each dashboard reads only its own role's
// session. The backend issues an independent token per sign-in and is
// always the authority on who the token belongs to and what it may do.

// Makes text safe to show on a page (no HTML can be injected)
export function escapeHtml(text) {
  if (text == null) return "";
  const div = document.createElement("div");
  div.textContent = String(text);
  return div.innerHTML;
}

// First letter for the circular account avatar: name → email → "U"
function getInitial(user) {
  var name = user && user.name ? String(user.name).trim() : "";
  if (name) return name.charAt(0).toUpperCase();
  var email = user && user.email ? String(user.email).trim() : "";
  if (email) return email.charAt(0).toUpperCase();
  return "U";
}

// Show / hide a loading state on a button (stops double submits)
export function setButtonLoading(button, loading) {
  if (!button) return;
  button.disabled = loading;
  if (loading) {
    button.dataset.origText = button.textContent;
    button.textContent = "Please wait…";
  } else if (button.dataset.origText) {
    button.textContent = button.dataset.origText;
    delete button.dataset.origText;
  }
}

// Show an error message under a form
export function showError(element, message) {
  if (!element) return;
  element.textContent = message;
  element.hidden = false;
}

export function hideError(element) {
  if (!element) return;
  element.hidden = true;
}

// Update the header on every page:
// Logged out → "Sign in" + "Register" buttons
// Logged in  → "My Bookings" (or "Admin Dashboard") + circular account avatar
export async function renderAuthBar() {
  const bar = document.getElementById("authBar");
  if (!bar) return;
  bar.innerHTML = "";

  const { session } = await import("./api.js");
  const user = session.getUser();
  if (user) {
    const accountLink = document.createElement("a");
    accountLink.href = "account.html";
    accountLink.className = "auth-avatar";
    accountLink.setAttribute("aria-label", "My Account");
    accountLink.title = "My Account";
    accountLink.textContent = getInitial(user);
    bar.appendChild(accountLink);
  } else {
    const signinLink = document.createElement("a");
    signinLink.href = "signin.html";
    signinLink.className = "auth-btn auth-btn--signin";
    signinLink.textContent = "Sign In";
    bar.appendChild(signinLink);

    const registerLink = document.createElement("a");
    registerLink.href = "register.html";
    registerLink.className = "auth-btn auth-btn--register";
    registerLink.textContent = "Register";
    bar.appendChild(registerLink);
  }
}

// ---------- Role-based routing ----------
// Roles exactly as stored in the SQLite users.role column.
export const ROLE_DASHBOARDS = {
  superadmin: "superadmin.html",
  admin: "admin.html",
  collector: "worker.html",
  user: "user-dashboard.html",
};
export const ROLES = Object.keys(ROLE_DASHBOARDS);

// Dashboard page for a role; unknown roles get no dashboard (home page).
export function dashboardForRole(role) {
  return ROLE_DASHBOARDS[role] || "index.html";
}

// ---------- Role-scoped session storage ----------
const SESSION_KEY_PREFIX = "auth_"; // localStorage: auth_<role> = { token, user }
const LAST_ROLE_KEY = "auth_last_role"; // localStorage: role signed in most recently
const TAB_ROLE_KEY = "auth_tab_role"; // sessionStorage: role this tab is working as
const LEGACY_TOKEN_KEY = "sessionToken"; // pre role-scoped storage (migrated once)
const LEGACY_USER_KEY = "sessionUser";

// Dashboard page -> the one role whose session it may use.
const PAGE_ROLES = {
  superadmin: "superadmin",
  admin: "admin",
  worker: "collector",
  "user-dashboard": "user",
};

function isRole(role) {
  return ROLES.indexOf(role) !== -1;
}

function sessionKey(role) {
  return SESSION_KEY_PREFIX + role;
}

function readJson(storage, key) {
  try {
    return JSON.parse(storage.getItem(key) || "null");
  } catch (e) {
    return null;
  }
}

// The role a dashboard page is locked to, or null on shared pages.
export function pageRole() {
  if (typeof location === "undefined") return null;
  const name = (location.pathname.split("/").pop() || "").replace(/\.html$/, "");
  return PAGE_ROLES[name] || null;
}

// The role's stored session { token, user }, or null.
export function getSession(role) {
  if (!isRole(role)) return null;
  migrateLegacySession();
  const data = readJson(localStorage, sessionKey(role));
  if (!data || typeof data.token !== "string" || !data.token) return null;
  return { token: data.token, user: data.user || null };
}

// Store a role's session. Only that role's key is written.
export function setSession(role, data) {
  if (!isRole(role) || !data || !data.token) return;
  try {
    localStorage.setItem(
      sessionKey(role),
      JSON.stringify({ token: data.token, user: data.user || null })
    );
    localStorage.setItem(LAST_ROLE_KEY, role);
  } catch (e) {}
}

// Remove one role's session. Other roles' sessions are untouched.
export function clearSession(role) {
  if (!isRole(role)) return;
  try {
    localStorage.removeItem(sessionKey(role));
    if (localStorage.getItem(LAST_ROLE_KEY) === role) localStorage.removeItem(LAST_ROLE_KEY);
    if (sessionStorage.getItem(TAB_ROLE_KEY) === role) sessionStorage.removeItem(TAB_ROLE_KEY);
  } catch (e) {}
}

// Remember which role this tab works as (per tab; inherited by tabs it opens).
export function setTabRole(role) {
  if (!isRole(role)) return;
  try {
    sessionStorage.setItem(TAB_ROLE_KEY, role);
  } catch (e) {}
}

// The role whose session this page uses:
//  - a dashboard page: always its own role (never another role's session);
//  - a shared page: the role this tab is working as, else the role signed
//    in most recently, else any role that has a session.
export function getCurrentRole() {
  const fixed = pageRole();
  if (fixed) return fixed;
  let tabRole = null;
  let lastRole = null;
  try {
    tabRole = sessionStorage.getItem(TAB_ROLE_KEY);
    lastRole = localStorage.getItem(LAST_ROLE_KEY);
  } catch (e) {}
  if (isRole(tabRole) && getSession(tabRole)) return tabRole;
  if (isRole(lastRole) && getSession(lastRole)) return lastRole;
  for (let i = 0; i < ROLES.length; i++) {
    if (getSession(ROLES[i])) return ROLES[i];
  }
  return null;
}

// One-time move of the old shared keys into the matching role's slot.
let legacyChecked = false;
function migrateLegacySession() {
  if (legacyChecked) return;
  legacyChecked = true;
  try {
    const token = localStorage.getItem(LEGACY_TOKEN_KEY);
    const user = readJson(localStorage, LEGACY_USER_KEY);
    if (token && user && isRole(user.role) && !localStorage.getItem(sessionKey(user.role))) {
      localStorage.setItem(sessionKey(user.role), JSON.stringify({ token: token, user: user }));
    }
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem(LEGACY_USER_KEY);
  } catch (e) {}
}

// Asks the backend (GET /api/auth/me) who the role's stored token belongs to.
// The role comes from the database, never from localStorage. Returns the
// verified user, or null when there is no valid session for that role (an
// invalid one is removed; one whose account now has a different role is
// filed under that role instead and not used here).
export async function validateSession(role) {
  const stored = getSession(role);
  if (!stored) return null;
  const { api } = await import("./api.js");
  let user;
  try {
    const res = await api.request("/api/auth/me", { authRole: role });
    user = res && res.user;
  } catch (e) {
    if (e.status === 401) {
      clearSession(role);
      return null;
    }
    throw e;
  }
  if (!user) return null;
  if (user.role !== role) {
    clearSession(role);
    if (isRole(user.role) && !getSession(user.role)) {
      setSession(user.role, { token: stored.token, user: user });
    }
    return null;
  }
  setSession(role, { token: stored.token, user: user }); // keep cached profile current
  return user;
}

// Verified user for the current page's role (shared pages such as Account).
export async function fetchVerifiedUser() {
  const role = getCurrentRole();
  if (!role) return null;
  const user = await validateSession(role);
  if (user) setTabRole(role);
  return user;
}

// Page guard for dashboards. Uses only the session of the page's own role:
// another role's session (e.g. from another tab) is never used or followed.
// No valid session -> sign-in page (coming back here afterwards).
// Resolves to the verified user, or null when a redirect has been started.
export async function requireRole(allowedRoles, page) {
  for (let i = 0; i < allowedRoles.length; i++) {
    const user = await validateSession(allowedRoles[i]);
    if (user) {
      setTabRole(allowedRoles[i]);
      return user;
    }
  }
  window.location.replace("signin.html?next=" + encodeURIComponent(page));
  return null;
}

// Log out of the current role only: revoke its token on the server and clear
// its local session. Sessions of other roles stay signed in.
export async function signOutApp() {
  const role = getCurrentRole();
  if (role && getSession(role)) {
    try {
      const { api } = await import("./api.js");
      await api.request("/api/auth/logout", { method: "POST", authRole: role });
    } catch (e) {
      // Ignore logout errors; clear the local session anyway
    }
    clearSession(role);
  }
  renderAuthBar();
  window.location.href = "index.html";
}

// A dashboard reloads when its own role is signed out, or signed in as a
// different account, in another tab. Changes to other roles are ignored.
if (typeof window !== "undefined") {
  window.addEventListener("storage", function (event) {
    const role = pageRole();
    if (!role || event.storageArea !== localStorage) return;
    if (event.key !== sessionKey(role) && event.key !== null) return;
    if (event.key === null) {
      window.location.reload(); // storage was cleared entirely
      return;
    }
    const before = readJson({ getItem: () => event.oldValue }, "x");
    const after = readJson({ getItem: () => event.newValue }, "x");
    if (!after || !before || after.token !== before.token) window.location.reload();
  });
}

// Auto-render auth bar when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", function () {
    renderAuthBar();
  });
} else {
  renderAuthBar();
}
