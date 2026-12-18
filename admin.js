// admin.js — Clean Calicut Admin Dashboard
// All figures come from the backend (SQLite) through the admin API:
//   /api/admin/overview, /api/admin/users, /api/admin/workers,
//   /api/admin/reports, /api/admin/pickups/:id/status
// plus the existing /api/pickups, /api/pickups/:id/assign_collector,
// /api/pickups/:id/status_history, /api/auth/me and /api/users/:id.
// Access is decided by the backend: this page only uses the admin's own
// session (auth_admin) and every API call is checked server-side.
import { api, session } from "./api.js";
import { requireRole } from "./auth.js";

// Escapes text for HTML content *and* attribute values (quotes included),
// since customer-entered text also ends up in attributes such as labels.
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function esc(value) {
  if (value == null) return "";
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}
const $ = (sel, root) => (root || document).querySelector(sel);

const els = {
  sidebar: $("#adSidebar"),
  nav: $("#adNav"),
  menuToggle: $("#adMenuToggle"),
  pageTitle: $("#adPageTitle"),
  content: $("#adContent"),
  refresh: $("#adRefreshBtn"),
  logout: $("#adLogout"),
  userTrigger: $("#adUserMenuTrigger"),
  userDropdown: $("#adUserDropdown"),
  userAvatar: $("#adUserAvatar"),
  userName: $("#adUserName"),
  dropdownName: $("#adDropdownName"),
  dropdownEmail: $("#adDropdownEmail"),
  dropdownProfile: $("#adDropdownProfile"),
  dropdownLogout: $("#adDropdownLogout"),
  toast: $("#adToast"),
  modalOverlay: $("#adModalOverlay"),
  modalBody: $("#adModalBody"),
  modalClose: $("#adModalClose"),
};

const SECTIONS = {
  dashboard: "Dashboard",
  users: "User Management",
  pickups: "Pickup Requests",
  workers: "Worker Management",
  schedule: "Collection Schedule",
  reports: "Reports",
  profile: "My Profile",
};

const PAGE_SIZE = 10;

// ---------- Pickup status model (mirrors the backend; the server enforces it) ----------
const STATUS_LABELS = {
  pending: "Pending",
  approved: "Approved",
  scheduled: "Scheduled",
  accepted: "Accepted",
  in_progress: "In Progress",
  en_route: "En Route",
  arrived: "Arrived",
  collecting: "Collecting",
  collected: "Collected",
  completed: "Completed",
  cancelled: "Cancelled",
  rejected: "Rejected",
  unable_to_collect: "Unable to Collect",
};
const ACTIVE_STATUSES = ["approved", "scheduled", "accepted", "in_progress", "en_route", "arrived", "collecting"];
const DONE_STATUSES = ["completed", "collected"];
const ASSIGNABLE_STATUSES = ["pending", "approved", "scheduled", "accepted", "unable_to_collect"];
const ADMIN_TRANSITIONS = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["rejected", "cancelled"],
  scheduled: ["completed", "cancelled"],
  accepted: ["completed", "cancelled"],
  in_progress: ["completed", "cancelled"],
  en_route: ["completed", "cancelled"],
  arrived: ["completed", "cancelled"],
  collecting: ["completed", "cancelled"],
  collected: ["completed"],
  unable_to_collect: ["approved", "cancelled"],
};
const TRANSITION_LABELS = {
  approved: "Approve",
  rejected: "Reject",
  cancelled: "Cancel request",
  completed: "Mark as completed",
};
const SLOT_ORDER = ["morning", "afternoon", "evening"];

const state = {
  section: "dashboard",
  user: null,
  overview: null,
  pickups: null,
  workers: null,
  users: null,
  reports: {},
  reportRange: "30",
  filters: {
    users: { search: "", status: "", page: 1 },
    pickups: { search: "", status: "", worker: "", date: "", page: 1 },
    workers: { search: "", availability: "", status: "" },
  },
  schedule: { view: "daily", date: todayStr(), worker: "" },
};

// ---------- Small helpers ----------
function todayStr(d) {
  d = d || new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}
function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
function addDays(s, n) {
  const d = parseDay(s) || new Date();
  d.setDate(d.getDate() + n);
  return todayStr(d);
}
function fmtDay(s, opts) {
  const d = parseDay(s);
  if (!d) return "—";
  return d.toLocaleDateString("en-IN", opts || { day: "numeric", month: "short", year: "numeric" });
}
function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-IN");
}
function statusLabel(s) {
  return STATUS_LABELS[s] || String(s || "Unknown").replace(/_/g, " ");
}
function statusBadge(s) {
  let cls = "ad-badge-muted";
  if (["pending", "approved", "scheduled", "collected", "completed", "cancelled", "rejected"].includes(s)) cls = "sa-badge-" + s;
  else if (["accepted", "in_progress", "en_route", "arrived", "collecting"].includes(s)) cls = "ad-badge-progress";
  else if (s === "unable_to_collect") cls = "ad-badge-unable";
  return '<span class="sa-badge ' + cls + '">' + esc(statusLabel(s)) + "</span>";
}
function availabilityBadge(a) {
  const v = a || "offline";
  const cls = v === "available" ? "sa-badge-active" : v === "busy" ? "ad-badge-busy" : "sa-badge-inactive";
  return '<span class="sa-badge ' + cls + '">' + esc(v.charAt(0).toUpperCase() + v.slice(1)) + "</span>";
}
function activeBadge(on) {
  return '<span class="sa-badge ' + (on ? "sa-badge-active" : "sa-badge-inactive") + '">' + (on ? "Active" : "Inactive") + "</span>";
}
function pickupDate(p) {
  return p.pickup_date || p.date || "";
}
function pickupAddress(p) {
  return p.pickup_address || p.address || "";
}
function pickupArea(p) {
  return p.district || p.area || "";
}
function wasteOf(p) {
  return p.waste_type || p.service || "";
}
function workerById(id) {
  if (id == null || id === "") return null;
  return (state.workers || []).find((w) => String(w.id) === String(id)) || null;
}
function workerName(p) {
  if (!p.assigned_collector_id) return "";
  const w = workerById(p.assigned_collector_id);
  return w ? w.name : "Worker #" + p.assigned_collector_id;
}
function slotRank(slot) {
  const s = String(slot || "").toLowerCase();
  const i = SLOT_ORDER.findIndex((k) => s.includes(k));
  return i === -1 ? 9 : i;
}
function initials(name, email) {
  const src = String(name || email || "A").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  return ((parts[0] || "A")[0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
}
function loadingHtml() {
  return '<div class="sa-loading"><div class="sa-spinner"></div><span>Loading…</span></div>';
}
function emptyHtml(msg) {
  return '<div class="sa-empty"><p>' + esc(msg) + "</p></div>";
}
function pagination(key, total, page) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return "";
  return (
    '<div class="sa-pagination">' +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="page" data-key="' + key + '" data-dir="-1"' + (page <= 1 ? " disabled" : "") + ">Prev</button>" +
    "<span>Page " + page + " of " + pages + " (" + total + " total)</span>" +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="page" data-key="' + key + '" data-dir="1"' + (page >= pages ? " disabled" : "") + ">Next</button>" +
    "</div>"
  );
}

function toast(message, type) {
  els.toast.textContent = message;
  els.toast.className = "sa-toast sa-toast--" + (type || "success");
  els.toast.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    els.toast.hidden = true;
  }, 4000);
}

function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.textContent;
    btn.textContent = label || "Please wait…";
    btn.disabled = true;
  } else {
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
    btn.disabled = false;
  }
}

// Session problems: the admin session is gone or no longer valid.
function handleAuthError(e) {
  if (e && e.status === 401) {
    session.clear();
    window.location.replace("signin.html?next=admin.html");
    return true;
  }
  return false;
}
function errorHtml(e, what) {
  const msg =
    e && e.status === 403
      ? "Your account does not have administrator access."
      : (e && e.message) || "Something went wrong.";
  return (
    '<div class="sa-empty sa-empty--error"><p>Could not load ' + esc(what) + ". " + esc(msg) + "</p>" +
    '<button type="button" class="sa-btn sa-btn-dark" data-action="retry">Try again</button></div>'
  );
}

// ---------- Data ----------
async function loadOverview(force) {
  if (!state.overview || force) state.overview = await api.request("/api/admin/overview");
  return state.overview;
}
async function loadPickups(force) {
  if (!state.pickups || force) {
    const rows = await api.request("/api/pickups");
    state.pickups = Array.isArray(rows) ? rows : [];
  }
  return state.pickups;
}
async function loadWorkers(force) {
  if (!state.workers || force) {
    const rows = await api.request("/api/admin/workers");
    state.workers = Array.isArray(rows) ? rows : [];
  }
  return state.workers;
}
async function loadUsers(force) {
  if (!state.users || force) {
    const rows = await api.request("/api/admin/users");
    state.users = Array.isArray(rows) ? rows : [];
  }
  return state.users;
}
async function loadReports(range, force) {
  if (!state.reports[range] || force) {
    state.reports[range] = await api.request("/api/admin/reports?range=" + encodeURIComponent(range));
  }
  return state.reports[range];
}
// After any change, figures derived from pickups must be fetched again.
function invalidatePickupData() {
  state.overview = null;
  state.pickups = null;
  state.workers = null;
  state.reports = {};
}

// ---------- Navigation ----------
function setSection(name, opts) {
  if (!SECTIONS[name]) name = "dashboard";
  closeModal(); // e.g. browser Back while a dialog is open
  state.section = name;
  els.pageTitle.textContent = SECTIONS[name];
  document.title = SECTIONS[name] + " - Admin - Clean Calicut";
  els.nav.querySelectorAll(".sa-nav-item[data-section]").forEach((a) => {
    const on = a.dataset.section === name;
    a.classList.toggle("sa-active", on);
    if (on) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  if (!(opts && opts.keepHash) && location.hash !== "#" + name) {
    history.replaceState(null, "", "#" + name);
  }
  els.sidebar.classList.remove("sa-open");
  els.menuToggle.setAttribute("aria-expanded", "false");
  render();
}

async function render() {
  const name = state.section;
  els.content.innerHTML = loadingHtml();
  try {
    if (name === "dashboard") await renderDashboard();
    else if (name === "users") await renderUsers();
    else if (name === "pickups") await renderPickups();
    else if (name === "workers") await renderWorkers();
    else if (name === "schedule") await renderSchedule();
    else if (name === "reports") await renderReports();
    else if (name === "profile") await renderProfile();
  } catch (e) {
    if (handleAuthError(e)) return;
    console.error("Admin section failed:", e);
    if (state.section === name) els.content.innerHTML = errorHtml(e, SECTIONS[name].toLowerCase());
  }
}

// ---------- Section: Dashboard ----------
function kpiCard(c) {
  return (
    '<article class="sa-kpi-card" style="--accent: ' + c.accent + "; --accent-text: " + c.text + ';">' +
    '<header class="sa-kpi-header"><h3 class="sa-kpi-title">' + esc(c.title) + "</h3>" +
    '<div class="sa-kpi-icon" style="background: ' + c.accent + "; color: " + c.text + ';">' + c.icon + "</div></header>" +
    '<div class="sa-kpi-value">' + esc(c.display != null ? c.display : fmtNum(c.value)) + "</div>" +
    (c.sub ? '<div class="sa-kpi-subtitle">' + esc(c.sub) + "</div>" : "") +
    "</article>"
  );
}
const KPI_ICONS = {
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><rect x="1" y="3" width="22" height="5" rx="1"/><path d="M10 12h4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  thumbs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="9 12 11 14 15 10"/></svg>',
  truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="6" width="14" height="11" rx="1"/><path d="M15 9h4l3 3v5h-7"/><circle cx="5.5" cy="18.5" r="2"/><circle cx="17.5" cy="18.5" r="2"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>',
};

function pickupListItem(p) {
  const who = workerName(p);
  return (
    '<div class="ad-list-item"><div class="ad-list-main">' +
    '<div class="ad-list-title">' + esc(p.id) + " · " + esc(p.name || "Customer") + "</div>" +
    '<div class="ad-list-sub">' + esc(fmtDay(pickupDate(p))) + (p.slot ? " · " + esc(p.slot) : "") +
    (pickupArea(p) ? " · Area " + esc(pickupArea(p)) : "") +
    " · " + (who ? esc(who) : '<span class="ad-unassigned">Unassigned</span>') + "</div></div>" +
    '<div class="ad-list-side">' + statusBadge(p.status) +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="pickup" data-id="' + esc(p.id) + '">Manage</button></div></div>'
  );
}

async function renderDashboard() {
  const [o, pickups] = await Promise.all([loadOverview(), loadPickups(), loadWorkers()]);
  if (state.section !== "dashboard") return;
  const cards = [
    { title: "Total Pickup Requests", value: o.totalPickups, sub: o.todaysCollections + " collection(s) scheduled today", icon: KPI_ICONS.box, accent: "rgba(115, 128, 113, 0.14)", text: "var(--color-secondary)" },
    { title: "Pending Requests", value: o.pendingPickups, sub: "Awaiting approval", icon: KPI_ICONS.clock, accent: "rgba(239, 108, 0, 0.13)", text: "#ef6c00" },
    { title: "Approved Requests", value: o.approvedPickups, sub: "Approved and in collection", icon: KPI_ICONS.thumbs, accent: "rgba(2, 136, 209, 0.12)", text: "#0288d1" },
    { title: "Completed Pickups", value: o.completedPickups, sub: "Successfully collected", icon: KPI_ICONS.check, accent: "rgba(46, 125, 50, 0.13)", text: "#2e7d32" },
    { title: "Total Workers", value: o.totalWorkers, sub: "Registered field workers", icon: KPI_ICONS.truck, accent: "rgba(31, 58, 42, 0.10)", text: "var(--color-primary-dark)" },
    { title: "Active Workers", value: o.activeWorkers, sub: o.availableWorkers + " available right now", icon: KPI_ICONS.user, accent: "rgba(46, 125, 50, 0.13)", text: "#2e7d32" },
  ];
  const today = todayStr();
  const recent = pickups.slice(0, 6);
  const upcoming = pickups
    .filter((p) => ACTIVE_STATUSES.includes(p.status) && pickupDate(p) >= today)
    .sort((a, b) => (pickupDate(a) + slotRank(a.slot)).localeCompare(pickupDate(b) + slotRank(b.slot)))
    .slice(0, 6);
  const attention = [
    { value: o.pendingPickups, label: "Requests awaiting approval", filter: { status: "pending" } },
    { value: o.unassignedPickups, label: "Approved or pending without a worker", filter: { worker: "unassigned" } },
    { value: o.unableToCollect, label: "Marked unable to collect", filter: { status: "unable_to_collect" } },
  ];

  els.content.innerHTML =
    '<div class="sa-kpi-grid">' + cards.map(kpiCard).join("") + "</div>" +
    '<div class="sa-card" style="margin-bottom: var(--card-gap);"><div class="sa-card-head"><h2>Needs Attention</h2></div>' +
    '<div class="ad-attention">' +
    attention
      .map(
        (a) =>
          '<button type="button" class="ad-attention-item" data-action="goto-pickups" data-filter="' + esc(JSON.stringify(a.filter)) + '">' +
          '<span class="ad-attention-value">' + esc(fmtNum(a.value)) + '</span><span class="ad-attention-label">' + esc(a.label) + "</span></button>"
      )
      .join("") +
    "</div></div>" +
    '<div class="ad-two-col">' +
    '<div class="sa-card"><div class="sa-card-head"><h2>Recent Pickup Requests</h2>' +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="nav" data-section="pickups">View all</button></div>' +
    '<div class="ad-list">' + (recent.length ? recent.map(pickupListItem).join("") : emptyHtml("No pickup requests yet.")) + "</div></div>" +
    '<div class="sa-card"><div class="sa-card-head"><h2>Upcoming Collections</h2>' +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="nav" data-section="schedule">Schedule</button></div>' +
    '<div class="ad-list">' + (upcoming.length ? upcoming.map(pickupListItem).join("") : emptyHtml("No upcoming collections are scheduled.")) + "</div></div>" +
    "</div>";
}

// ---------- Section: User Management ----------
function filteredUsers() {
  const f = state.filters.users;
  const q = f.search.trim().toLowerCase();
  return state.users.filter((u) => {
    if (f.status === "active" && !u.is_active) return false;
    if (f.status === "inactive" && u.is_active) return false;
    if (!q) return true;
    return [u.name, u.email, u.phone, String(u.id)].some((v) => String(v || "").toLowerCase().includes(q));
  });
}

async function renderUsers() {
  await loadUsers();
  if (state.section !== "users") return;
  const f = state.filters.users;
  els.content.innerHTML =
    '<div class="sa-section-head"><div><h2>User Management</h2><p class="ad-section-sub">Registered customer accounts. Staff accounts are managed by the Super Admin.</p></div></div>' +
    '<div class="sa-filter-bar">' +
    '<input type="search" id="adUserSearch" placeholder="Search name, email, phone or ID" value="' + esc(f.search) + '" aria-label="Search users" />' +
    '<select id="adUserStatus" aria-label="Account status"><option value="">All statuses</option>' +
    '<option value="active"' + (f.status === "active" ? " selected" : "") + ">Active</option>" +
    '<option value="inactive"' + (f.status === "inactive" ? " selected" : "") + ">Inactive</option></select>" +
    '<button type="button" class="sa-btn sa-btn-outline" data-action="reset-users">Reset</button>' +
    "</div>" +
    '<div id="adUserResults"></div>';
  paintUsers();
}

function paintUsers() {
  const host = $("#adUserResults");
  if (!host) return;
  const f = state.filters.users;
  const rows = filteredUsers();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  if (f.page > pages) f.page = pages;
  const slice = rows.slice((f.page - 1) * PAGE_SIZE, f.page * PAGE_SIZE);
  host.innerHTML =
    '<p class="ad-result-meta">' + rows.length + " of " + state.users.length + " customer account(s)</p>" +
    (slice.length
      ? '<div class="sa-table-wrap"><table class="sa-table"><thead><tr>' +
        "<th>ID</th><th>Customer</th><th>Phone</th><th>Registered</th><th>Pickups</th><th>Status</th><th>Actions</th>" +
        "</tr></thead><tbody>" +
        slice
          .map(
            (u) =>
              "<tr><td>#" + esc(u.id) + "</td>" +
              '<td><div class="ad-cell-main">' + esc(u.name || "—") + '</div><div class="ad-cell-sub">' + esc(u.email) + "</div></td>" +
              "<td>" + (esc(u.phone) || "—") + "</td>" +
              "<td>" + esc(fmtDay(u.created_at)) + "</td>" +
              '<td class="ad-num">' + esc(u.pickups) + "</td>" +
              "<td>" + activeBadge(u.is_active) + "</td>" +
              '<td><div class="sa-action-group">' +
              '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="user" data-id="' + esc(u.id) + '">View</button>' +
              '<button type="button" class="sa-btn sa-btn-sm ' + (u.is_active ? "sa-btn-danger" : "sa-btn-success") + '" data-action="toggle-user" data-id="' + esc(u.id) + '">' +
              (u.is_active ? "Deactivate" : "Activate") + "</button></div></td></tr>"
          )
          .join("") +
        "</tbody></table></div>"
      : '<div class="sa-card">' + emptyHtml(state.users.length ? "No customers match these filters." : "No customers have registered yet.") + "</div>") +
    pagination("users", rows.length, f.page);
}

async function openUser(id) {
  openModal('<div class="sa-loading"><div class="sa-spinner"></div><span>Loading…</span></div>');
  try {
    const d = await api.request("/api/admin/users/" + encodeURIComponent(id));
    const u = d.user;
    renderModal(
      '<h3 class="ad-modal-title" id="adModalTitle">' + esc(u.name || u.email) + "</h3>" +
      '<p class="ad-modal-sub">Customer #' + esc(u.id) + " · registered " + esc(fmtDay(u.created_at)) + "</p>" +
      '<dl class="ad-detail-grid">' +
      "<div><dt>Email</dt><dd>" + esc(u.email) + "</dd></div>" +
      "<div><dt>Phone</dt><dd>" + (esc(u.phone) || "—") + "</dd></div>" +
      "<div><dt>Account status</dt><dd>" + activeBadge(u.is_active) + "</dd></div>" +
      "<div><dt>Pickup requests</dt><dd>" + esc(fmtNum(d.totalPickups)) + "</dd></div>" +
      "</dl>" +
      '<div class="ad-panel"><h4>Recent pickup requests</h4>' +
      (d.pickups.length
        ? '<div class="ad-list">' +
          d.pickups
            .map(
              (p) =>
                '<div class="ad-list-item"><div class="ad-list-main"><div class="ad-list-title">' + esc(p.id) + "</div>" +
                '<div class="ad-list-sub">' + esc(fmtDay(p.pickup_date)) + (p.slot ? " · " + esc(p.slot) : "") + (p.waste_type ? " · " + esc(p.waste_type) : "") + "</div></div>" +
                '<div class="ad-list-side">' + statusBadge(p.status) + "</div></div>"
            )
            .join("") +
          "</div>"
        : '<p class="ad-note">This customer has not made any pickup requests.</p>') +
      "</div>" +
      '<div class="ad-modal-actions">' +
      '<button type="button" class="sa-btn ' + (u.is_active ? "sa-btn-danger" : "sa-btn-success") + '" data-action="toggle-user" data-id="' + esc(u.id) + '">' +
      (u.is_active ? "Deactivate account" : "Activate account") + "</button>" +
      '<button type="button" class="sa-btn sa-btn-outline" data-action="close-modal">Close</button></div>'
    );
  } catch (e) {
    if (handleAuthError(e)) return;
    renderModal('<p class="ad-error">' + esc(e.message || "Could not load this customer.") + "</p>");
  }
}

async function toggleUser(id, btn) {
  const u = (state.users || []).find((x) => String(x.id) === String(id));
  if (!u) return;
  const activate = !u.is_active;
  const ok = await confirmDialog({
    title: activate ? "Activate account?" : "Deactivate account?",
    message: activate
      ? (u.name || u.email) + " will be able to sign in and request pickups again."
      : (u.name || u.email) + " will be signed out and will not be able to sign in until the account is activated again. Their pickup history is kept.",
    confirmText: activate ? "Activate" : "Deactivate",
    danger: !activate,
  });
  if (!ok) return;
  setBusy(btn, true);
  try {
    await api.request("/api/admin/users/" + encodeURIComponent(id) + "/status", {
      method: "PATCH",
      body: JSON.stringify({ is_active: activate ? 1 : 0 }),
    });
    u.is_active = activate ? 1 : 0;
    toast((u.name || u.email) + (activate ? " activated." : " deactivated."));
    closeModal();
    if (state.section === "users") paintUsers();
  } catch (e) {
    if (handleAuthError(e)) return;
    toast(e.message || "Could not update the account.", "error");
    setBusy(btn, false);
  }
}

// ---------- Section: Pickup Requests ----------
function filteredPickups() {
  const f = state.filters.pickups;
  const q = f.search.trim().toLowerCase();
  return state.pickups.filter((p) => {
    if (f.status === "in_progress_group") {
      if (!["accepted", "in_progress", "en_route", "arrived", "collecting"].includes(p.status)) return false;
    } else if (f.status === "completed_group") {
      if (!DONE_STATUSES.includes(p.status)) return false;
    } else if (f.status && p.status !== f.status) return false;
    if (f.worker === "unassigned") {
      if (p.assigned_collector_id) return false;
      if (!["pending", "approved"].includes(p.status)) return false;
    } else if (f.worker && String(p.assigned_collector_id || "") !== f.worker) return false;
    if (f.date && pickupDate(p) !== f.date) return false;
    if (!q) return true;
    return [p.id, p.name, p.phone, p.email, pickupAddress(p), pickupArea(p), wasteOf(p)].some((v) =>
      String(v || "").toLowerCase().includes(q)
    );
  });
}

async function renderPickups() {
  await Promise.all([loadPickups(), loadWorkers()]);
  if (state.section !== "pickups") return;
  const f = state.filters.pickups;
  const statusOpts = [
    ["", "All statuses"],
    ["pending", "Pending"],
    ["approved", "Approved"],
    ["scheduled", "Scheduled"],
    ["in_progress_group", "In progress"],
    ["completed_group", "Completed"],
    ["unable_to_collect", "Unable to collect"],
    ["cancelled", "Cancelled"],
    ["rejected", "Rejected"],
  ];
  els.content.innerHTML =
    '<div class="sa-section-head"><div><h2>Pickup Requests</h2><p class="ad-section-sub">Approve or reject requests, assign workers and update progress.</p></div></div>' +
    '<div class="sa-filter-bar">' +
    '<input type="search" id="adPickupSearch" placeholder="Search ID, customer, phone or address" value="' + esc(f.search) + '" aria-label="Search pickup requests" />' +
    '<select id="adPickupStatus" aria-label="Status">' +
    statusOpts.map((o) => '<option value="' + o[0] + '"' + (f.status === o[0] ? " selected" : "") + ">" + o[1] + "</option>").join("") +
    "</select>" +
    '<select id="adPickupWorker" aria-label="Worker"><option value="">All workers</option>' +
    '<option value="unassigned"' + (f.worker === "unassigned" ? " selected" : "") + ">Unassigned</option>" +
    state.workers.map((w) => '<option value="' + esc(w.id) + '"' + (f.worker === String(w.id) ? " selected" : "") + ">" + esc(w.name) + "</option>").join("") +
    "</select>" +
    '<input type="date" id="adPickupDate" value="' + esc(f.date) + '" aria-label="Pickup date" />' +
    '<button type="button" class="sa-btn sa-btn-outline" data-action="reset-pickups">Reset</button>' +
    "</div>" +
    '<div id="adPickupResults"></div>';
  paintPickups();
}

function paintPickups() {
  const host = $("#adPickupResults");
  if (!host) return;
  const f = state.filters.pickups;
  const rows = filteredPickups();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  if (f.page > pages) f.page = pages;
  const slice = rows.slice((f.page - 1) * PAGE_SIZE, f.page * PAGE_SIZE);
  host.innerHTML =
    '<p class="ad-result-meta">' + rows.length + " of " + state.pickups.length + " request(s)</p>" +
    (slice.length
      ? '<div class="sa-table-wrap"><table class="sa-table"><thead><tr>' +
        "<th>Request</th><th>Customer</th><th>Pickup date</th><th>Waste &amp; area</th><th>Worker</th><th>Status</th><th>Actions</th>" +
        "</tr></thead><tbody>" +
        slice
          .map((p) => {
            const who = workerName(p);
            return (
              '<tr><td class="ad-nowrap"><div class="ad-cell-main">' + esc(p.id) + '</div><div class="ad-cell-sub">' + esc(fmtDay(p.created_at)) + "</div></td>" +
              '<td><div class="ad-cell-main">' + esc(p.name || "—") + '</div><div class="ad-cell-sub ad-nowrap">' + (esc(p.phone) || "—") + "</div></td>" +
              '<td><span class="ad-nowrap">' + esc(fmtDay(pickupDate(p))) + '</span><div class="ad-cell-sub">' + (esc(p.slot) || "") + "</div></td>" +
              "<td>" + (esc(wasteOf(p)) || "—") + (p.quantity ? " · " + esc(p.quantity) + " bag(s)" : "") +
              '<div class="ad-cell-sub">' + (pickupArea(p) ? "Area " + esc(pickupArea(p)) : "No area") + "</div></td>" +
              "<td>" + (who ? esc(who) : '<span class="ad-unassigned">Unassigned</span>') + "</td>" +
              "<td>" + statusBadge(p.status) + "</td>" +
              '<td><button type="button" class="sa-btn sa-btn-sm sa-btn-dark" data-action="pickup" data-id="' + esc(p.id) + '">Manage</button></td></tr>'
            );
          })
          .join("") +
        "</tbody></table></div>"
      : '<div class="sa-card">' + emptyHtml(state.pickups.length ? "No pickup requests match these filters." : "There are no pickup requests yet.") + "</div>") +
    pagination("pickups", rows.length, f.page);
}

async function openPickup(id) {
  openModal(loadingHtml());
  try {
    await Promise.all([loadPickups(), loadWorkers()]);
    const p = state.pickups.find((x) => String(x.id) === String(id));
    if (!p) {
      renderModal('<p class="ad-error">This pickup request no longer exists.</p>');
      return;
    }
    let history = [];
    try {
      history = await api.request("/api/pickups/" + encodeURIComponent(p.id) + "/status_history");
    } catch (e) {
      if (handleAuthError(e)) return;
    }
    renderModal(pickupModalHtml(p, Array.isArray(history) ? history : []));
  } catch (e) {
    if (handleAuthError(e)) return;
    renderModal('<p class="ad-error">' + esc(e.message || "Could not load this request.") + "</p>");
  }
}

function pickupModalHtml(p, history) {
  const who = workerName(p);
  const transitions = ADMIN_TRANSITIONS[p.status] || [];
  const canAssign = ASSIGNABLE_STATUSES.includes(p.status);
  const activeWorkers = state.workers.filter((w) => w.is_active);
  let html =
    '<h3 class="ad-modal-title" id="adModalTitle">Pickup ' + esc(p.id) + " " + statusBadge(p.status) + "</h3>" +
    '<p class="ad-modal-sub">Requested ' + esc(fmtDateTime(p.created_at)) + "</p>" +
    '<dl class="ad-detail-grid">' +
    "<div><dt>Customer</dt><dd>" + esc(p.name || "—") + "</dd></div>" +
    "<div><dt>Contact</dt><dd>" + (esc(p.phone) || "—") + (p.email ? "<br>" + esc(p.email) : "") + "</dd></div>" +
    "<div><dt>Pickup date</dt><dd>" + esc(fmtDay(pickupDate(p))) + (p.slot ? " · " + esc(p.slot) : "") + "</dd></div>" +
    "<div><dt>Waste</dt><dd>" + (esc(wasteOf(p)) || "—") + (p.quantity ? " · " + esc(p.quantity) + " bag(s)" : "") + "</dd></div>" +
    '<div class="ad-detail-wide"><dt>Address</dt><dd>' + (esc(pickupAddress(p)) || "—") + (pickupArea(p) ? " · Area " + esc(pickupArea(p)) : "") + "</dd></div>" +
    "<div><dt>Assigned worker</dt><dd>" + (who ? esc(who) : '<span class="ad-unassigned">Unassigned</span>') + "</dd></div>" +
    "<div><dt>Price</dt><dd>" + (p.price != null && p.price !== "" ? "₹" + esc(fmtNum(p.price)) : "—") + "</dd></div>" +
    (p.notes ? '<div class="ad-detail-wide"><dt>Customer notes</dt><dd>' + esc(p.notes) + "</dd></div>" : "") +
    "</dl>";

  if (p.status === "pending") {
    html +=
      '<div class="ad-panel"><h4>Review request</h4>' +
      '<div class="ad-form-actions"><button type="button" class="sa-btn sa-btn-success" data-action="set-status" data-id="' + esc(p.id) + '" data-status="approved">Approve request</button>' +
      '<button type="button" class="sa-btn sa-btn-danger" data-action="reject-form" data-id="' + esc(p.id) + '">Reject…</button></div>' +
      '<div id="adRejectBox"></div></div>';
  }

  if (canAssign) {
    html +=
      '<div class="ad-panel"><h4>' + (p.assigned_collector_id ? "Reassign worker" : "Assign worker") + "</h4>" +
      (activeWorkers.length
        ? '<form class="ad-inline-form" data-form="assign" data-id="' + esc(p.id) + '">' +
          '<label>Worker<select name="collector_id" required><option value="">Choose a worker…</option>' +
          activeWorkers
            .map(
              (w) =>
                '<option value="' + esc(w.id) + '"' + (String(w.id) === String(p.assigned_collector_id || "") ? " selected" : "") + ">" +
                esc(w.name) + " — " + esc(w.availability || "offline") + ", " + esc(w.active) + " active" + (w.district ? " · " + esc(w.district) : "") + "</option>"
            )
            .join("") +
          "</select></label>" +
          '<button type="submit" class="sa-btn sa-btn-dark">' + (p.assigned_collector_id ? "Reassign" : "Assign") + "</button></form>" +
          '<p class="ad-note">Assigning sets the request to Scheduled. The worker sees it on their dashboard and accepts it.</p>'
        : '<p class="ad-note">There are no active workers to assign. Workers are added by the Super Admin.</p>') +
      "</div>";
  }

  const others = transitions.filter((t) => !(p.status === "pending" && (t === "approved" || t === "rejected")));
  if (others.length) {
    html +=
      '<div class="ad-panel"><h4>Update status</h4>' +
      '<form class="ad-inline-form" data-form="status" data-id="' + esc(p.id) + '">' +
      '<label>New status<select name="status" required><option value="">Choose…</option>' +
      others.map((t) => '<option value="' + t + '">' + esc(TRANSITION_LABELS[t] || statusLabel(t)) + " (" + esc(statusLabel(t)) + ")</option>").join("") +
      "</select></label>" +
      '<label>Remarks (optional)<input type="text" name="remarks" maxlength="500" placeholder="Reason or note for the record" /></label>' +
      '<button type="submit" class="sa-btn sa-btn-dark">Update</button></form>' +
      (p.status === "unable_to_collect" ? '<p class="ad-note">Approving again releases the request so it can be reassigned.</p>' : "") +
      "</div>";
  } else if (!transitions.length) {
    html += '<div class="ad-panel"><p class="ad-note">This request is ' + esc(statusLabel(p.status).toLowerCase()) + ". No further changes can be made.</p></div>";
  }

  html +=
    '<div class="ad-panel"><h4>Status history</h4>' +
    (history.length
      ? '<ol class="ad-timeline">' +
        history
          .map(
            (h) =>
              '<li><span class="ad-timeline-dot"></span><div><b>' + esc(statusLabel(h.new_status || h.status)) + "</b>" +
              (h.previous_status ? " <span class=\"ad-cell-sub\">from " + esc(statusLabel(h.previous_status)) + "</span>" : "") +
              (h.remarks ? "<br>" + esc(h.remarks) : "") +
              "<time>" + esc(fmtDateTime(h.changed_at || h.updated_at)) + "</time></div></li>"
          )
          .join("") +
        "</ol>"
      : '<p class="ad-note">No status changes recorded yet.</p>') +
    "</div>" +
    '<div class="ad-modal-actions"><button type="button" class="sa-btn sa-btn-outline" data-action="close-modal">Close</button></div>';
  return html;
}

async function changePickupStatus(id, status, remarks, btn) {
  setBusy(btn, true);
  try {
    await api.request("/api/admin/pickups/" + encodeURIComponent(id) + "/status", {
      method: "PATCH",
      body: JSON.stringify({ status: status, remarks: remarks || "" }),
    });
    toast("Pickup " + id + " is now " + statusLabel(status).toLowerCase() + ".");
    invalidatePickupData();
    await openPickup(id);
    refreshSectionQuietly();
  } catch (e) {
    if (handleAuthError(e)) return;
    showModalError(e.message || "Could not update the status.");
    setBusy(btn, false);
  }
}

async function assignWorker(id, collectorId, btn) {
  setBusy(btn, true);
  try {
    await api.request("/api/pickups/" + encodeURIComponent(id) + "/assign_collector", {
      method: "PATCH",
      body: JSON.stringify({ collector_id: collectorId }),
    });
    const w = workerById(collectorId);
    toast("Pickup " + id + " assigned to " + (w ? w.name : "the worker") + ".");
    invalidatePickupData();
    await openPickup(id);
    refreshSectionQuietly();
  } catch (e) {
    if (handleAuthError(e)) return;
    showModalError(e.message || "Could not assign the worker.");
    setBusy(btn, false);
  }
}

// Re-render the current section behind the modal with fresh data.
function refreshSectionQuietly() {
  const name = state.section;
  if (name === "profile") return;
  (async () => {
    try {
      if (name === "pickups") {
        await Promise.all([loadPickups(), loadWorkers()]);
        if (state.section === "pickups") paintPickups();
      } else {
        await render();
      }
    } catch (e) {
      handleAuthError(e);
    }
  })();
}

// ---------- Section: Worker Management ----------
function filteredWorkers() {
  const f = state.filters.workers;
  const q = f.search.trim().toLowerCase();
  return state.workers.filter((w) => {
    if (f.availability && (w.availability || "offline") !== f.availability) return false;
    if (f.status === "active" && !w.is_active) return false;
    if (f.status === "inactive" && w.is_active) return false;
    if (!q) return true;
    return [w.name, w.email, w.phone, w.district, w.vehicle_number].some((v) => String(v || "").toLowerCase().includes(q));
  });
}

async function renderWorkers() {
  await Promise.all([loadWorkers(), loadPickups()]);
  if (state.section !== "workers") return;
  const f = state.filters.workers;
  const ws = state.workers;
  const summary = [
    ["Total workers", ws.length],
    ["Active", ws.filter((w) => w.is_active).length],
    ["Available now", ws.filter((w) => w.is_active && w.availability === "available").length],
    ["Active assignments", ws.reduce((n, w) => n + Number(w.active || 0), 0)],
  ];
  els.content.innerHTML =
    '<div class="sa-section-head"><div><h2>Worker Management</h2><p class="ad-section-sub">Availability and workload of field workers. New workers are created by the Super Admin.</p></div></div>' +
    '<div class="sa-stats-grid sa-compact" style="margin-bottom: var(--card-gap);">' +
    summary
      .map((s) => '<div class="sa-stat-card"><div class="sa-stat-body"><div class="sa-stat-value">' + esc(fmtNum(s[1])) + '</div><div class="sa-stat-label">' + esc(s[0]) + "</div></div></div>")
      .join("") +
    "</div>" +
    '<div class="sa-filter-bar">' +
    '<input type="search" id="adWorkerSearch" placeholder="Search name, email, phone or area" value="' + esc(f.search) + '" aria-label="Search workers" />' +
    '<select id="adWorkerAvailability" aria-label="Availability"><option value="">Any availability</option>' +
    ["available", "busy", "offline"].map((a) => '<option value="' + a + '"' + (f.availability === a ? " selected" : "") + ">" + a.charAt(0).toUpperCase() + a.slice(1) + "</option>").join("") +
    "</select>" +
    '<select id="adWorkerStatus" aria-label="Account status"><option value="">All accounts</option>' +
    '<option value="active"' + (f.status === "active" ? " selected" : "") + ">Active</option>" +
    '<option value="inactive"' + (f.status === "inactive" ? " selected" : "") + ">Inactive</option></select>" +
    '<button type="button" class="sa-btn sa-btn-outline" data-action="reset-workers">Reset</button>' +
    "</div>" +
    '<div id="adWorkerResults"></div>';
  paintWorkers();
}

function paintWorkers() {
  const host = $("#adWorkerResults");
  if (!host) return;
  const rows = filteredWorkers();
  host.innerHTML = rows.length
    ? '<div class="sa-table-wrap"><table class="sa-table"><thead><tr>' +
      "<th>Worker</th><th>Phone</th><th>Area</th><th>Availability</th><th>Account</th><th>Assigned</th><th>Active</th><th>Completed</th><th>Actions</th>" +
      "</tr></thead><tbody>" +
      rows
        .map(
          (w) =>
            '<tr><td><div class="ad-cell-main">' + esc(w.name) + '</div><div class="ad-cell-sub">' + esc(w.email || "") + "</div></td>" +
            "<td>" + (esc(w.phone) || "—") + "</td>" +
            "<td>" + (esc(w.district) || "—") + "</td>" +
            "<td>" + availabilityBadge(w.availability) + "</td>" +
            "<td>" + activeBadge(w.is_active) + (w.has_login ? "" : '<div class="ad-cell-sub">No sign-in account</div>') + "</td>" +
            '<td class="ad-num">' + esc(w.assigned_total) + "</td>" +
            '<td class="ad-num">' + esc(w.active) + "</td>" +
            '<td class="ad-num">' + esc(w.completed) + "</td>" +
            '<td><button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="worker" data-id="' + esc(w.id) + '">View pickups</button></td></tr>'
        )
        .join("") +
      "</tbody></table></div>"
    : '<div class="sa-card">' + emptyHtml(state.workers.length ? "No workers match these filters." : "No workers have been added yet.") + "</div>";
}

function openWorker(id) {
  const w = workerById(id);
  if (!w) return;
  const mine = state.pickups
    .filter((p) => String(p.assigned_collector_id || "") === String(w.id))
    .sort((a, b) => {
      const act = (p) => (ACTIVE_STATUSES.includes(p.status) ? 0 : 1);
      return act(a) - act(b) || pickupDate(a).localeCompare(pickupDate(b));
    });
  openModal(
    '<h3 class="ad-modal-title" id="adModalTitle">' + esc(w.name) + "</h3>" +
    '<p class="ad-modal-sub">Worker #' + esc(w.id) + (w.district ? " · Area " + esc(w.district) : "") + "</p>" +
    '<dl class="ad-detail-grid">' +
    "<div><dt>Email</dt><dd>" + (esc(w.email) || "—") + "</dd></div>" +
    "<div><dt>Phone</dt><dd>" + (esc(w.phone) || "—") + "</dd></div>" +
    "<div><dt>Availability</dt><dd>" + availabilityBadge(w.availability) + "</dd></div>" +
    "<div><dt>Account</dt><dd>" + activeBadge(w.is_active) + "</dd></div>" +
    "<div><dt>Vehicle</dt><dd>" + (esc(w.vehicle_number) || "—") + "</dd></div>" +
    "<div><dt>Workload</dt><dd>" + esc(w.active) + " active · " + esc(w.completed) + " completed · " + esc(w.unable) + " unable</dd></div>" +
    "</dl>" +
    '<div class="ad-panel"><h4>Assigned pickups (' + mine.length + ")</h4>" +
    (mine.length ? '<div class="ad-list">' + mine.map(pickupListItem).join("") + "</div>" : '<p class="ad-note">No pickups are assigned to this worker.</p>') +
    "</div>" +
    '<div class="ad-modal-actions"><button type="button" class="sa-btn sa-btn-outline" data-action="close-modal">Close</button></div>'
  );
}

// ---------- Section: Collection Schedule ----------
function scheduledPickups() {
  const s = state.schedule;
  return state.pickups.filter((p) => {
    if (!pickupDate(p)) return false;
    if (!(ACTIVE_STATUSES.includes(p.status) || DONE_STATUSES.includes(p.status) || p.status === "unable_to_collect")) return false;
    if (s.worker === "unassigned") return !p.assigned_collector_id;
    if (s.worker) return String(p.assigned_collector_id || "") === s.worker;
    return true;
  });
}
function weekStart(day) {
  const d = parseDay(day) || new Date();
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return todayStr(d);
}

async function renderSchedule() {
  await Promise.all([loadPickups(), loadWorkers()]);
  if (state.section !== "schedule") return;
  const s = state.schedule;
  const weekly = s.view === "weekly";
  const label = weekly
    ? fmtDay(weekStart(s.date), { day: "numeric", month: "short" }) + " – " + fmtDay(addDays(weekStart(s.date), 6))
    : fmtDay(s.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  els.content.innerHTML =
    '<div class="sa-section-head"><div><h2>Collection Schedule</h2><p class="ad-section-sub">Approved and assigned collections by pickup date.</p></div></div>' +
    '<div class="ad-toolbar">' +
    '<div class="ad-seg" role="group" aria-label="Schedule view">' +
    '<button type="button" data-action="sched-view" data-view="daily" aria-pressed="' + !weekly + '">Daily</button>' +
    '<button type="button" data-action="sched-view" data-view="weekly" aria-pressed="' + weekly + '">Weekly</button></div>' +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="sched-move" data-dir="-1" aria-label="Previous">‹</button>' +
    '<span class="ad-toolbar-label">' + esc(label) + "</span>" +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="sched-move" data-dir="1" aria-label="Next">›</button>' +
    '<button type="button" class="sa-btn sa-btn-sm sa-btn-outline" data-action="sched-today">Today</button>' +
    '<input type="date" id="adSchedDate" value="' + esc(s.date) + '" aria-label="Go to date" />' +
    '<select id="adSchedWorker" aria-label="Worker"><option value="">All workers</option>' +
    '<option value="unassigned"' + (s.worker === "unassigned" ? " selected" : "") + ">Unassigned</option>" +
    state.workers.map((w) => '<option value="' + esc(w.id) + '"' + (s.worker === String(w.id) ? " selected" : "") + ">" + esc(w.name) + "</option>").join("") +
    "</select></div>" +
    '<div id="adSchedBody"></div>';
  paintSchedule();
}

function paintSchedule() {
  const host = $("#adSchedBody");
  if (!host) return;
  const s = state.schedule;
  const rows = scheduledPickups();
  const pendingCount = state.pickups.filter((p) => p.status === "pending").length;
  const pendingNote = pendingCount
    ? '<p class="ad-note" style="margin-top: 12px;">' + pendingCount + ' request(s) are still pending approval and are not on the schedule yet. <a href="#pickups" data-action="goto-pickups" data-filter="' + esc(JSON.stringify({ status: "pending" })) + '">Review them</a>.</p>'
    : "";

  if (s.view === "weekly") {
    const start = weekStart(s.date);
    const today = todayStr();
    let html = '<div class="ad-week">';
    for (let i = 0; i < 7; i++) {
      const day = addDays(start, i);
      const items = rows
        .filter((p) => pickupDate(p) === day)
        .sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
      html +=
        '<div class="ad-day' + (day === today ? " ad-day--today" : "") + '">' +
        '<div class="ad-day-head"><b>' + esc(fmtDay(day, { weekday: "short" })) + "</b><span>" + esc(fmtDay(day, { day: "numeric", month: "short" })) + "</span></div>" +
        (items.length
          ? items
              .map((p) => {
                const who = workerName(p);
                return (
                  '<button type="button" class="ad-chip' + (who ? "" : " ad-chip--unassigned") + '" data-action="pickup" data-id="' + esc(p.id) + '">' +
                  "<b>" + esc(p.id) + "</b>" + esc(String(p.slot || "").replace(/\s*\(.*\)/, "")) + " · " + esc(statusLabel(p.status)) +
                  "<br>" + (who ? esc(who) : "Unassigned") + "</button>"
                );
              })
              .join("")
          : '<span class="ad-day-empty">No collections</span>') +
        "</div>";
    }
    host.innerHTML = html + "</div>" + pendingNote;
    return;
  }

  const items = rows.filter((p) => pickupDate(p) === s.date);
  if (!items.length) {
    host.innerHTML = '<div class="sa-card">' + emptyHtml("No collections are scheduled for this day.") + "</div>" + pendingNote;
    return;
  }
  const assigned = items.filter((p) => p.assigned_collector_id).length;
  const done = items.filter((p) => DONE_STATUSES.includes(p.status)).length;
  const groups = {};
  items.forEach((p) => {
    const key = p.slot || "No time slot";
    (groups[key] = groups[key] || []).push(p);
  });
  const keys = Object.keys(groups).sort((a, b) => slotRank(a) - slotRank(b) || a.localeCompare(b));
  host.innerHTML =
    '<p class="ad-result-meta" style="margin-top: 0;">' + items.length + " collection(s) · " + assigned + " assigned · " + (items.length - assigned) + " unassigned · " + done + " completed</p>" +
    '<div class="sa-card">' +
    keys
      .map(
        (k) =>
          '<div class="ad-slot-group"><h3 class="ad-slot-title">' + esc(k) + " (" + groups[k].length + ")</h3>" +
          '<div class="ad-list">' + groups[k].map(pickupListItem).join("") + "</div></div>"
      )
      .join("") +
    "</div>" +
    pendingNote;
}

// ---------- Section: Reports ----------
function bars(rows, labelKey, valueKey, labelFn) {
  const max = Math.max(1, ...rows.map((r) => Number(r[valueKey]) || 0));
  return (
    '<div class="ad-bars">' +
    rows
      .map((r) => {
        const v = Number(r[valueKey]) || 0;
        const label = labelFn ? labelFn(r[labelKey]) : r[labelKey];
        return (
          '<div class="ad-bar-row"><span class="ad-bar-label" title="' + esc(label) + '">' + esc(label) + "</span>" +
          '<span class="ad-bar-track" role="img" aria-label="' + esc(label + ": " + v) + '"><span class="ad-bar-fill" style="width:' + Math.round((v / max) * 100) + '%"></span></span>' +
          '<span class="ad-bar-value">' + esc(fmtNum(v)) + "</span></div>"
        );
      })
      .join("") +
    "</div>"
  );
}
function fmtMonth(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(ym || "");
  if (!m) return ym || "—";
  return new Date(+m[1], +m[2] - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}
function fmtDuration(hours) {
  if (hours == null) return "—";
  if (hours < 48) return hours.toFixed(1) + " h";
  return (hours / 24).toFixed(1) + " days";
}

async function renderReports() {
  const range = state.reportRange;
  const r = await loadReports(range);
  if (state.section !== "reports" || state.reportRange !== range) return;
  const t = r.totals;
  const ranges = [["30", "30 days"], ["90", "90 days"], ["365", "12 months"], ["all", "All time"]];
  const cards = [
    { title: "Pickup Requests", value: t.total, sub: t.pending + " pending · " + t.active + " in progress", icon: KPI_ICONS.box, accent: "rgba(115, 128, 113, 0.14)", text: "var(--color-secondary)" },
    { title: "Completed Pickups", value: t.completed, sub: t.unable + " unable to collect · " + t.cancelled + " cancelled", icon: KPI_ICONS.check, accent: "rgba(46, 125, 50, 0.13)", text: "#2e7d32" },
    { title: "Collection Rate", value: null, display: r.collection.completionRate == null ? "—" : r.collection.completionRate + "%", sub: "Completed out of collection attempts", icon: KPI_ICONS.thumbs, accent: "rgba(2, 136, 209, 0.12)", text: "#0288d1" },
  ];
  const monthMax = Math.max(1, ...r.monthly.map((m) => m.requests));

  els.content.innerHTML =
    '<div class="sa-section-head"><div><h2>Reports</h2><p class="ad-section-sub">Based on pickup requests created in the selected period.</p></div>' +
    '<div class="ad-seg" role="group" aria-label="Report period">' +
    ranges.map((x) => '<button type="button" data-action="report-range" data-range="' + x[0] + '" aria-pressed="' + (range === x[0]) + '">' + x[1] + "</button>").join("") +
    "</div></div>" +
    '<div class="sa-kpi-grid">' + cards.map(kpiCard).join("") + "</div>" +
    '<div class="ad-two-col" style="margin-bottom: var(--card-gap);">' +
    '<div class="sa-card"><div class="sa-card-head"><h2>Pickup Statistics by Status</h2></div>' +
    (r.statusBreakdown.length ? bars(r.statusBreakdown, "status", "c", statusLabel) : emptyHtml("No requests in this period.")) + "</div>" +
    '<div class="sa-card"><div class="sa-card-head"><h2>Monthly Requests</h2></div>' +
    (r.monthly.length
      ? '<div class="ad-legend"><span>Requests</span><span class="ad-legend-done">Completed</span></div>' +
        r.monthly
          .map(
            (m) =>
              '<div class="ad-month"><span class="ad-month-label">' + esc(fmtMonth(m.month)) + "</span>" +
              '<div class="ad-month-bars" role="img" aria-label="' + esc(fmtMonth(m.month) + ": " + m.requests + " requests, " + m.completed + " completed") + '">' +
              '<span class="ad-bar-track"><span class="ad-bar-fill ad-bar-fill--alt" style="width:' + Math.round((m.requests / monthMax) * 100) + '%"></span></span>' +
              '<span class="ad-bar-track"><span class="ad-bar-fill" style="width:' + Math.round((m.completed / monthMax) * 100) + '%"></span></span>' +
              "</div></div>"
          )
          .join("")
      : emptyHtml("No requests in this period.")) +
    "</div>" +
    '<div class="sa-card"><div class="sa-card-head"><h2>Collection Performance</h2></div>' +
    '<dl class="ad-detail-grid">' +
    "<div><dt>Completed</dt><dd>" + esc(fmtNum(r.collection.completed)) + "</dd></div>" +
    "<div><dt>Unable to collect</dt><dd>" + esc(fmtNum(r.collection.unable)) + "</dd></div>" +
    "<div><dt>Collection rate</dt><dd>" + (r.collection.completionRate == null ? "—" : esc(r.collection.completionRate) + "%") + "</dd></div>" +
    "<div><dt>Average time to complete</dt><dd>" + esc(fmtDuration(r.collection.avgHoursToComplete)) + "</dd></div>" +
    "<div><dt>Rejected</dt><dd>" + esc(fmtNum(t.rejected)) + "</dd></div>" +
    "<div><dt>Cancelled</dt><dd>" + esc(fmtNum(t.cancelled)) + "</dd></div>" +
    "</dl>" +
    '<div class="ad-panel"><h4>Requests by waste category</h4>' +
    (r.wasteTypes.length ? bars(r.wasteTypes, "category", "c") : '<p class="ad-note">No data.</p>') + "</div></div>" +
    '<div class="sa-card"><div class="sa-card-head"><h2>Top Areas</h2></div>' +
    (r.areas.length ? bars(r.areas, "area", "c") : emptyHtml("No requests in this period.")) + "</div>" +
    "</div>" +
    '<div class="sa-card"><div class="sa-card-head"><h2>Worker Performance</h2></div>' +
    (r.workers.length
      ? '<div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>Worker</th><th>Availability</th><th>Assigned</th><th>Active</th><th>Completed</th><th>Unable</th><th>Collection rate</th></tr></thead><tbody>' +
        r.workers
          .map(
            (w) =>
              '<tr><td><div class="ad-cell-main">' + esc(w.name) + "</div>" + (w.is_active ? "" : '<div class="ad-cell-sub">Inactive account</div>') + "</td>" +
              "<td>" + availabilityBadge(w.availability) + "</td>" +
              '<td class="ad-num">' + esc(w.assigned) + '</td><td class="ad-num">' + esc(w.active) + '</td><td class="ad-num">' + esc(w.completed) + '</td><td class="ad-num">' + esc(w.unable) + "</td>" +
              "<td>" +
              (w.completionRate == null
                ? '<span class="ad-cell-sub">No outcomes yet</span>'
                : '<span class="ad-rate"><span class="ad-bar-track"><span class="ad-bar-fill" style="width:' + w.completionRate + '%"></span></span><b>' + esc(w.completionRate) + "%</b></span>") +
              "</td></tr>"
          )
          .join("") +
        "</tbody></table></div>"
      : emptyHtml("No workers yet.")) +
    "</div>";
}

// ---------- Section: My Profile ----------
async function renderProfile() {
  const res = await api.request("/api/auth/me");
  const u = res.user;
  state.user = u;
  session.setUser(u);
  hydrateHeader();
  if (state.section !== "profile") return;
  els.content.innerHTML =
    '<div class="sa-card sa-profile-card" style="margin-bottom: var(--card-gap);">' +
    '<div class="sa-profile-avatar">' + esc(initials(u.name, u.email)) + "</div>" +
    '<div class="sa-profile-grid">' +
    "<div><b>Full Name</b><span>" + esc(u.name || "—") + "</span></div>" +
    "<div><b>Email Address</b><span>" + esc(u.email) + "</span></div>" +
    "<div><b>Phone Number</b><span>" + (esc(u.phone) || "—") + "</span></div>" +
    '<div><b>Account Role</b><span class="sa-badge sa-badge-active">Administrator</span></div>' +
    "<div><b>Account Status</b>" + activeBadge(u.is_active) + "</div>" +
    "<div><b>Member Since</b><span>" + esc(fmtDay(u.created_at)) + "</span></div>" +
    "</div></div>" +
    '<div class="ad-two-col">' +
    '<div class="sa-card"><div class="sa-card-head"><h2>Edit Profile</h2></div>' +
    '<form id="adProfileForm" novalidate><div class="sa-form-grid">' +
    '<label><span>Full Name</span><input type="text" name="name" value="' + esc(u.name || "") + '" required minlength="2" maxlength="100" autocomplete="name" /></label>' +
    '<label><span>Phone Number</span><input type="tel" name="phone" value="' + esc(u.phone || "") + '" maxlength="20" autocomplete="tel" /></label>' +
    '<label><span>Email Address</span><input type="email" value="' + esc(u.email) + '" readonly aria-describedby="adEmailHint" /></label>' +
    "</div>" +
    '<p class="ad-note" id="adEmailHint" style="margin-top: -16px; margin-bottom: 16px;">Your sign-in email can only be changed by the Super Admin.</p>' +
    '<div class="ad-form-actions"><button type="submit" class="sa-btn sa-btn-dark">Save Changes</button><span class="ad-form-msg" id="adProfileMsg" role="status"></span></div></form></div>' +
    '<div class="sa-card"><div class="sa-card-head"><h2>Change Password</h2></div>' +
    '<form id="adPasswordForm" novalidate><div class="sa-form-grid">' +
    '<label><span>Current Password</span><input type="password" name="current" required autocomplete="current-password" /></label>' +
    '<label><span>New Password</span><input type="password" name="next" required minlength="8" autocomplete="new-password" /></label>' +
    '<label><span>Confirm New Password</span><input type="password" name="confirm" required minlength="8" autocomplete="new-password" /></label>' +
    "</div>" +
    '<div class="ad-form-actions"><button type="submit" class="sa-btn sa-btn-dark">Update Password</button><span class="ad-form-msg" id="adPasswordMsg" role="status"></span></div></form></div>' +
    "</div>";
}

function formMsg(id, text, ok) {
  const el = $("#" + id);
  if (!el) return;
  el.textContent = text;
  el.className = "ad-form-msg " + (ok ? "ad-form-msg--ok" : "ad-form-msg--err");
}

async function saveProfile(form) {
  const btn = form.querySelector("button[type=submit]");
  const name = form.name.value.trim();
  const phone = form.phone.value.trim();
  if (name.length < 2) return formMsg("adProfileMsg", "Please enter your full name (at least 2 characters).");
  if (phone && !/^\+?[0-9][0-9 -]{6,18}$/.test(phone)) return formMsg("adProfileMsg", "Please enter a valid phone number.");
  const changes = {};
  if (name !== (state.user.name || "")) changes.name = name;
  if (phone !== (state.user.phone || "")) changes.phone = phone;
  if (!Object.keys(changes).length) return formMsg("adProfileMsg", "No changes to save.", true);
  setBusy(btn, true, "Saving…");
  try {
    const res = await api.request("/api/users/" + encodeURIComponent(state.user.id), { method: "PATCH", body: JSON.stringify(changes) });
    state.user = Object.assign({}, state.user, res.user || changes);
    session.setUser(state.user);
    hydrateHeader();
    toast("Your profile has been updated.");
    await renderProfile();
  } catch (e) {
    if (handleAuthError(e)) return;
    formMsg("adProfileMsg", e.message || "Could not save your profile.");
    setBusy(btn, false);
  }
}

async function changePassword(form) {
  const btn = form.querySelector("button[type=submit]");
  const current = form.current.value;
  const next = form.next.value;
  const confirm = form.confirm.value;
  if (!current) return formMsg("adPasswordMsg", "Please enter your current password.");
  if (next.length < 8) return formMsg("adPasswordMsg", "The new password must be at least 8 characters.");
  if (next !== confirm) return formMsg("adPasswordMsg", "The new passwords do not match.");
  setBusy(btn, true, "Updating…");
  try {
    const res = await api.request("/api/users/" + encodeURIComponent(state.user.id), {
      method: "PATCH",
      body: JSON.stringify({ current_password: current, password: next }),
    });
    form.reset();
    setBusy(btn, false);
    formMsg(
      "adPasswordMsg",
      "Password updated." + (res && res.otherSessionsEnded ? " You were signed out on " + res.otherSessionsEnded + " other device(s)." : ""),
      true
    );
  } catch (e) {
    if (handleAuthError(e)) return;
    formMsg("adPasswordMsg", e.message || "Could not update your password.");
    setBusy(btn, false);
  }
}

// ---------- Modal ----------
let lastFocus = null;
function openModal(html) {
  if (els.modalOverlay.hidden) lastFocus = document.activeElement;
  els.modalOverlay.hidden = false;
  renderModal(html);
}
function renderModal(html) {
  els.modalBody.innerHTML = html;
  const focusable = els.modalBody.querySelector("button, select, input, textarea, [href]");
  (focusable || els.modalClose).focus();
}
function closeModal() {
  if (els.modalOverlay.hidden) return;
  els.modalOverlay.hidden = true;
  els.modalBody.innerHTML = "";
  if (confirmDialog.resolve) {
    confirmDialog.resolve(false);
    confirmDialog.resolve = null;
  }
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}
function showModalError(msg) {
  const old = els.modalBody.querySelector(".ad-error");
  if (old) old.remove();
  const p = document.createElement("p");
  p.className = "ad-error";
  p.setAttribute("role", "alert");
  p.textContent = msg;
  const actions = els.modalBody.querySelector(".ad-modal-actions");
  els.modalBody.insertBefore(p, actions || null);
}
function confirmDialog(opts) {
  return new Promise((resolve) => {
    if (confirmDialog.resolve) confirmDialog.resolve(false);
    openModal(
      '<h3 class="ad-modal-title" id="adModalTitle">' + esc(opts.title) + "</h3>" +
      '<p class="ad-modal-sub" style="margin-top: 8px;">' + esc(opts.message) + "</p>" +
      '<div class="ad-modal-actions">' +
      '<button type="button" class="sa-btn sa-btn-outline" data-action="confirm-no">Cancel</button>' +
      '<button type="button" class="sa-btn ' + (opts.danger ? "sa-btn-danger" : "sa-btn-success") + '" data-action="confirm-yes">' + esc(opts.confirmText) + "</button></div>"
    );
    confirmDialog.resolve = resolve;
  });
}
function settleConfirm(value) {
  const r = confirmDialog.resolve;
  confirmDialog.resolve = null;
  els.modalOverlay.hidden = true;
  els.modalBody.innerHTML = "";
  if (r) r(value);
}

// ---------- Events ----------
function onAction(e) {
  const t = e.target.closest("[data-action]");
  if (!t) return;
  const a = t.dataset.action;
  if (t.tagName === "A") e.preventDefault();
  if (a === "nav") setSection(t.dataset.section);
  else if (a === "retry") render();
  else if (a === "pickup") openPickup(t.dataset.id);
  else if (a === "user") openUser(t.dataset.id);
  else if (a === "toggle-user") toggleUser(t.dataset.id, t);
  else if (a === "worker") openWorker(t.dataset.id);
  else if (a === "close-modal") closeModal();
  else if (a === "confirm-yes") settleConfirm(true);
  else if (a === "confirm-no") settleConfirm(false);
  else if (a === "goto-pickups") {
    let f = {};
    try {
      f = JSON.parse(t.dataset.filter || "{}");
    } catch (err) {}
    state.filters.pickups = Object.assign({ search: "", status: "", worker: "", date: "", page: 1 }, f);
    closeModal();
    setSection("pickups");
  } else if (a === "page") {
    const f = state.filters[t.dataset.key];
    f.page = Math.max(1, f.page + Number(t.dataset.dir));
    if (t.dataset.key === "users") paintUsers();
    else paintPickups();
    els.content.scrollIntoView({ block: "start" });
  } else if (a === "reset-users") {
    state.filters.users = { search: "", status: "", page: 1 };
    renderUsers();
  } else if (a === "reset-pickups") {
    state.filters.pickups = { search: "", status: "", worker: "", date: "", page: 1 };
    renderPickups();
  } else if (a === "reset-workers") {
    state.filters.workers = { search: "", availability: "", status: "" };
    renderWorkers();
  } else if (a === "set-status") changePickupStatus(t.dataset.id, t.dataset.status, "", t);
  else if (a === "reject-form") {
    const box = $("#adRejectBox");
    if (box && !box.innerHTML) {
      box.innerHTML =
        '<form class="ad-inline-form" data-form="reject" data-id="' + esc(t.dataset.id) + '" style="margin-top: 12px;">' +
        '<label>Reason for rejection<textarea name="remarks" required maxlength="500" placeholder="This is recorded in the request history"></textarea></label>' +
        '<button type="submit" class="sa-btn sa-btn-danger">Reject request</button></form>';
      box.querySelector("textarea").focus();
    }
  } else if (a === "sched-view") {
    state.schedule.view = t.dataset.view;
    renderSchedule();
  } else if (a === "sched-move") {
    state.schedule.date = addDays(state.schedule.date, Number(t.dataset.dir) * (state.schedule.view === "weekly" ? 7 : 1));
    renderSchedule();
  } else if (a === "sched-today") {
    state.schedule.date = todayStr();
    renderSchedule();
  } else if (a === "report-range") {
    state.reportRange = t.dataset.range;
    render();
  }
}

function onInput(e) {
  const id = e.target.id;
  if (id === "adUserSearch") {
    state.filters.users.search = e.target.value;
    state.filters.users.page = 1;
    paintUsers();
  } else if (id === "adPickupSearch") {
    state.filters.pickups.search = e.target.value;
    state.filters.pickups.page = 1;
    paintPickups();
  } else if (id === "adWorkerSearch") {
    state.filters.workers.search = e.target.value;
    paintWorkers();
  }
}

function onChange(e) {
  const id = e.target.id;
  const v = e.target.value;
  if (id === "adUserStatus") {
    state.filters.users.status = v;
    state.filters.users.page = 1;
    paintUsers();
  } else if (id === "adPickupStatus" || id === "adPickupWorker" || id === "adPickupDate") {
    const key = { adPickupStatus: "status", adPickupWorker: "worker", adPickupDate: "date" }[id];
    state.filters.pickups[key] = v;
    state.filters.pickups.page = 1;
    paintPickups();
  } else if (id === "adWorkerAvailability" || id === "adWorkerStatus") {
    state.filters.workers[id === "adWorkerAvailability" ? "availability" : "status"] = v;
    paintWorkers();
  } else if (id === "adSchedDate" && v) {
    state.schedule.date = v;
    renderSchedule();
  } else if (id === "adSchedWorker") {
    state.schedule.worker = v;
    paintSchedule();
  }
}

function onSubmit(e) {
  const form = e.target;
  if (form.id === "adProfileForm") {
    e.preventDefault();
    saveProfile(form);
  } else if (form.id === "adPasswordForm") {
    e.preventDefault();
    changePassword(form);
  } else if (form.dataset.form === "assign") {
    e.preventDefault();
    const v = form.collector_id.value;
    if (!v) return showModalError("Please choose a worker.");
    assignWorker(form.dataset.id, v, form.querySelector("button[type=submit]"));
  } else if (form.dataset.form === "status") {
    e.preventDefault();
    const s = form.status.value;
    if (!s) return showModalError("Please choose the new status.");
    changePickupStatus(form.dataset.id, s, form.remarks.value.trim(), form.querySelector("button[type=submit]"));
  } else if (form.dataset.form === "reject") {
    e.preventDefault();
    const r = form.remarks.value.trim();
    if (!r) return showModalError("Please give a reason for rejecting this request.");
    changePickupStatus(form.dataset.id, "rejected", r, form.querySelector("button[type=submit]"));
  }
}

function hydrateHeader() {
  const u = state.user || session.getUser() || {};
  const name = u.name || "Admin";
  els.userAvatar.textContent = initials(u.name, u.email);
  els.userName.textContent = name;
  els.dropdownName.textContent = name;
  els.dropdownEmail.textContent = u.email || "";
}

// The shared sa-* styles show the dropdown when the menu container is
// marked expanded (same as the Super Admin dashboard).
function setMenu(open) {
  els.userDropdown.hidden = !open;
  els.userTrigger.setAttribute("aria-expanded", String(open));
  els.userTrigger.closest(".sa-user-menu").setAttribute("aria-expanded", String(open));
  if (!open && document.activeElement && els.userDropdown.contains(document.activeElement)) els.userTrigger.focus();
}

async function logout() {
  try {
    await api.logout();
  } catch (e) {
    // The local admin session is cleared regardless.
  }
  session.clear();
  window.location.href = "index.html";
}

function wireEvents() {
  els.nav.addEventListener("click", (e) => {
    const item = e.target.closest(".sa-nav-item[data-section]");
    if (!item) return;
    e.preventDefault();
    setSection(item.dataset.section);
  });
  els.logout.addEventListener("click", (e) => {
    e.preventDefault();
    logout();
  });
  els.dropdownLogout.addEventListener("click", logout);
  els.dropdownProfile.addEventListener("click", (e) => {
    e.preventDefault();
    setMenu(false);
    setSection("profile");
  });
  els.userTrigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setMenu(els.userDropdown.hidden);
  });
  document.addEventListener("click", (e) => {
    if (!els.userDropdown.hidden && !e.target.closest(".sa-user-menu")) setMenu(false);
  });
  els.menuToggle.addEventListener("click", () => {
    const open = !els.sidebar.classList.contains("sa-open");
    els.sidebar.classList.toggle("sa-open", open);
    els.menuToggle.setAttribute("aria-expanded", String(open));
  });
  els.refresh.addEventListener("click", () => {
    state.overview = null;
    state.pickups = null;
    state.workers = null;
    state.users = null;
    state.reports = {};
    render();
  });
  els.content.addEventListener("click", onAction);
  els.content.addEventListener("input", onInput);
  els.content.addEventListener("change", onChange);
  els.content.addEventListener("submit", onSubmit);
  els.modalBody.addEventListener("click", onAction);
  els.modalBody.addEventListener("submit", onSubmit);
  els.modalClose.addEventListener("click", closeModal);
  els.modalOverlay.addEventListener("click", (e) => {
    if (e.target === els.modalOverlay) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!els.modalOverlay.hidden) closeModal();
    else if (!els.userDropdown.hidden) setMenu(false);
  });
  window.addEventListener("hashchange", () => {
    const name = location.hash.replace("#", "");
    if (SECTIONS[name] && name !== state.section) setSection(name, { keepHash: true });
  });
}

// ---------- Start ----------
async function init() {
  let user;
  try {
    user = await requireRole(["admin"], "admin.html");
  } catch (e) {
    els.content.innerHTML =
      '<div class="sa-empty sa-empty--error"><p>Unable to connect to the server. Please check that the backend is running.</p>' +
      '<button type="button" class="sa-btn sa-btn-dark" onclick="location.reload()">Try again</button></div>';
    return;
  }
  if (!user) return; // redirecting to sign-in
  state.user = user;
  hydrateHeader();
  wireEvents();
  const start = location.hash.replace("#", "");
  setSection(SECTIONS[start] ? start : "dashboard", { keepHash: !!SECTIONS[start] });
}

init();
