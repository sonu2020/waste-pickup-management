// worker.js — Clean Calicut Worker Dashboard
// Data comes from the backend worker API (/api/worker/*). Authentication is
// verified against the backend session — localStorage is never trusted alone.
import { api, session } from "./api.js";
import { escapeHtml, requireRole } from "./auth.js";

// ---------- Constants ----------
const SECTION_TITLES = {
  dashboard: "Dashboard",
  pickups: "My Pickups",
  map: "Live Map",
  schedule: "My Schedule",
  history: "Pickup History",
  profile: "My Profile",
};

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

const ACTIVE_STATUSES = [
  "pending",
  "approved",
  "scheduled",
  "accepted",
  "in_progress",
  "en_route",
  "arrived",
  "collecting",
];

const IN_PROGRESS_STATUSES = ["in_progress", "en_route", "arrived", "collecting"];

const ALL_STATUSES = [
  "pending",
  "approved",
  "scheduled",
  "accepted",
  "in_progress",
  "en_route",
  "arrived",
  "collecting",
  "collected",
  "completed",
  "cancelled",
  "rejected",
  "unable_to_collect",
];

const HISTORY_STATUSES = ["completed", "collected", "unable_to_collect", "cancelled"];

const PICKUPS_PER_PAGE = 8;
const HISTORY_PER_PAGE = 10;

// ---------- State ----------
const state = {
  section: "dashboard",
  profile: null,
  profileEditable: true,
  stats: null,
  pickups: [],
  history: [],
  categories: [],
  loadError: "",
  authState: "loading",
  filters: {
    pickups: { search: "", status: "", category: "", date: "", page: 1 },
    history: { search: "", status: "", date: "", page: 1 },
  },
  map: null,
  myLocation: null,
  geoRequested: false,
};

// ---------- DOM ----------
const els = {
  sidebar: document.getElementById("wdSidebar"),
  scrim: document.getElementById("wdScrim"),
  menuBtn: document.getElementById("wdMenuBtn"),
  content: document.getElementById("wdContent"),
  pageTitle: document.getElementById("wdPageTitle"),
  footName: document.getElementById("wdFootName"),
  footArea: document.getElementById("wdFootArea"),
  userMenu: document.getElementById("wdUserMenu"),
  userTrigger: document.getElementById("wdUserTrigger"),
  userAvatar: document.getElementById("wdUserAvatar"),
  userName: document.getElementById("wdUserName"),
  dropdown: document.getElementById("wdDropdown"),
  dropdownName: document.getElementById("wdDropdownName"),
  dropdownEmail: document.getElementById("wdDropdownEmail"),
  dropdownProfile: document.getElementById("wdDropdownProfile"),
  dropdownLogout: document.getElementById("wdDropdownLogout"),
  logout: document.getElementById("wdLogout"),
  modalOverlay: document.getElementById("wdModalOverlay"),
  modalBody: document.getElementById("wdModalBody"),
  modalClose: document.getElementById("wdModalClose"),
  toast: document.getElementById("wdToast"),
};

// ---------- Helpers ----------
function esc(value) {
  return escapeHtml(value == null ? "" : String(value));
}

function $(sel, root) {
  return (root || document).querySelector(sel);
}
function $$(sel, root) {
  return Array.from((root || document).querySelectorAll(sel));
}

function icon(name) {
  const paths = {
    grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    box: '<path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    history: '<path d="M3 3v5h5"/><path d="M3.05 13a9 9 0 1 0 .5-5L3 8"/><path d="M12 7v5l4 2"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    alertCircle: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
    truck: '<rect x="1" y="4" width="14" height="12" rx="1"/><path d="M15 8h4l4 4v4h-8z"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="19" r="2"/>',
    route: '<circle cx="6" cy="19" r="3"/><circle cx="18" cy="5" r="3"/><path d="M12 19h4.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H12"/>',
  };
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (paths[name] || paths.box) +
    "</svg>"
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-12-12" -> "12 Dec 2026" without timezone shifting
function fmtDate(value) {
  if (!value) return "—";
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return esc(value);
  return Number(m[3]) + " " + MONTHS[Number(m[2]) - 1] + " " + m[1];
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return esc(iso);
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

function statusLabel(status) {
  return STATUS_LABELS[status] || String(status || "—").replace(/_/g, " ");
}

function badge(status) {
  const s = status || "pending";
  return '<span class="wd-badge wd-badge--' + esc(s) + '">' + esc(statusLabel(s)) + "</span>";
}

function initialsOf(name, email) {
  const src = (name || email || "W").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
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
function isActive(p) {
  return ACTIVE_STATUSES.includes(p.status);
}
function isCompleted(p) {
  return p.status === "completed" || p.status === "collected";
}

function sortByDateAsc(list) {
  return list.slice().sort(function (a, b) {
    return (pickupDate(a) || "9999").localeCompare(pickupDate(b) || "9999");
  });
}

function directionsUrl(p) {
  const q = [pickupAddress(p), pickupArea(p)].filter(Boolean).join(", ");
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
}

function toast(message, type) {
  els.toast.textContent = message;
  els.toast.className = "wd-toast" + (type === "error" ? " wd-toast--error" : "");
  els.toast.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(function () {
    els.toast.hidden = true;
  }, 4200);
}

function showLoading(el) {
  el.innerHTML =
    '<div class="wd-loading"><span class="wd-spinner" aria-hidden="true"></span><span>Loading your pickups…</span></div>';
}

function emptyState(iconName, title, text, actionHtml) {
  return (
    '<div class="wd-empty">' +
    icon(iconName) +
    "<h3>" + esc(title) + "</h3><p>" + esc(text) + "</p>" +
    (actionHtml || "") +
    "</div>"
  );
}

function workerDisplayName() {
  if (state.profile && state.profile.name) return state.profile.name;
  const u = session.getUser();
  return (u && u.name) || "Worker";
}

function firstName(full) {
  return String(full || "there").trim().split(/\s+/)[0] || "there";
}

// Buttons for each status a worker may move a pickup to. Which ones are shown
// comes from the server (pickup.allowed_transitions, computed from the
// backend's WORKER_TRANSITIONS rules), so the UI never offers a change the
// server would reject. History records carry no transitions.
const TRANSITION_BUTTONS = {
  accepted: { action: "accept", label: "Accept Pickup", icon: "check", style: "wd-btn-primary" },
  in_progress: { action: "start", label: "Start Collection", icon: "play", style: "wd-btn-primary" },
  arrived: { action: "arrived", label: "Mark as Arrived", icon: "flag", style: "wd-btn-outline" },
  completed: { action: "complete", label: "Mark as Completed", icon: "checkCircle", style: "wd-btn-primary" },
  unable_to_collect: { action: "unable", label: "Unable to Collect", icon: "alertCircle", style: "wd-btn-danger" },
};

function transitionsFor(pickup) {
  const allowed = (pickup && Array.isArray(pickup.allowed_transitions) && pickup.allowed_transitions) || [];
  return allowed
    .filter(function (target) {
      return TRANSITION_BUTTONS[target];
    })
    .map(function (target) {
      return Object.assign({ target: target }, TRANSITION_BUTTONS[target]);
    });
}

// ---------- Data loading (real backend worker API) ----------
async function fetchAllPages(path) {
  const all = [];
  let page = 1;
  let pages = 1;
  do {
    const qs = path.indexOf("?") === -1 ? "?" : "&";
    const data = await api.request(path + qs + "limit=100&page=" + page);
    const rows = (data && data.pickups) || [];
    rows.forEach(function (r) {
      all.push(r);
    });
    pages = (data && data.pages) || 1;
    page += 1;
  } while (page <= pages && page <= 25);
  return all;
}

// Loads everything the six sections need. Concurrent calls share one
// in-flight request so the API is never hit twice at the same time.
let refreshInFlight = null;
function refreshData() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = loadAll().finally(function () {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function loadAll() {
  const errors = [];
  let authLost = false;
  function fail(what) {
    return function (e) {
      if (e && e.status === 401) authLost = true;
      errors.push(what);
    };
  }
  await Promise.all([
    api.request("/api/worker/stats").then(function (s) {
      state.stats = s;
    }, fail("statistics")),
    fetchAllPages("/api/worker/pickups").then(function (rows) {
      state.pickups = rows;
    }, fail("pickups")),
    fetchAllPages("/api/worker/history").then(function (rows) {
      state.history = rows;
    }, fail("history")),
    api.request("/api/categories").then(
      function (cats) {
        state.categories = Array.isArray(cats) ? cats : [];
      },
      function () {
        state.categories = [];
      }
    ),
  ]);
  if (authLost) throw Object.assign(new Error("Session expired"), { status: 401 });
  state.loadError = errors.length ? "Could not load your " + errors.join(", ") + "." : "";
}

// ---------- Auth ----------
// The backend session is the source of truth: /api/worker/profile only
// succeeds for a valid, active collector (or admin) session. A session token
// from sign-in is required; localStorage role data is never used to decide access.
async function loadProfileVerified() {
  if (!session.getToken()) {
    throw Object.assign(new Error("Not signed in"), { status: 401 });
  }
  return api.request("/api/worker/profile");
}

function handleAuthLost() {
  session.clear();
  session.clearUser();
  closeModal();
  renderAuthRequired("Your session has ended. Please sign in again with your worker account.");
}

function hydrateHeader() {
  const u = session.getUser() || {};
  const name = workerDisplayName();
  const email = (state.profile && state.profile.email) || u.email || "—";
  els.userAvatar.textContent = initialsOf(name, email);
  els.userName.textContent = name;
  els.dropdownName.textContent = name;
  els.dropdownEmail.textContent = email;
  els.footName.textContent = name;
  const area =
    (state.profile && state.profile.district) || u.district || "Clean Calicut";
  els.footArea.textContent = area ? "Assigned area: " + area : "Clean Calicut";
}

async function handleLogout() {
  try {
    await api.logout();
  } catch (e) {
    // Clear the local session either way.
  }
  session.clear();
  session.clearUser();
  toast("You have been logged out.");
  setTimeout(function () {
    window.location.href = "index.html";
  }, 600);
}

// ---------- Navigation ----------
function closeSidebar() {
  els.sidebar.classList.remove("is-open");
  els.scrim.hidden = true;
  els.menuBtn.setAttribute("aria-expanded", "false");
}

function setTitle(section) {
  els.pageTitle.textContent = SECTION_TITLES[section] || "Dashboard";
}

function navigate(section) {
  state.section = section;
  $$(".wd-nav-item[data-section]").forEach(function (item) {
    const active = item.getAttribute("data-section") === section;
    item.classList.toggle("is-active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  setTitle(section);
  closeSidebar();
  closeUserMenu();
  const renderers = {
    dashboard: renderDashboard,
    pickups: renderPickups,
    map: renderMap,
    schedule: renderSchedule,
    history: renderHistory,
    profile: renderProfile,
  };
  (renderers[section] || renderDashboard)();
  els.content.scrollTop = 0;
  window.scrollTo(0, 0);
}

$$(".wd-nav-item[data-section]").forEach(function (item) {
  item.addEventListener("click", function () {
    if (state.authState !== "ready") return;
    navigate(item.getAttribute("data-section"));
  });
});

els.menuBtn.addEventListener("click", function () {
  const open = els.sidebar.classList.toggle("is-open");
  els.scrim.hidden = !open;
  els.menuBtn.setAttribute("aria-expanded", String(open));
});
els.scrim.addEventListener("click", closeSidebar);
window.addEventListener("resize", function () {
  if (window.innerWidth > 1024) closeSidebar();
});

// ---------- User dropdown ----------
function closeUserMenu() {
  els.dropdown.hidden = true;
  els.userMenu.classList.remove("is-open");
  els.userTrigger.setAttribute("aria-expanded", "false");
}

els.userTrigger.addEventListener("click", function (e) {
  e.stopPropagation();
  const willOpen = els.dropdown.hidden;
  els.dropdown.hidden = !willOpen;
  els.userMenu.classList.toggle("is-open", willOpen);
  els.userTrigger.setAttribute("aria-expanded", String(willOpen));
});
document.addEventListener("click", function (e) {
  if (!els.userMenu.contains(e.target)) closeUserMenu();
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") {
    closeUserMenu();
    closeModal();
  }
});

els.dropdownProfile.addEventListener("click", function () {
  if (state.authState !== "ready") return;
  navigate("profile");
});
els.dropdownLogout.addEventListener("click", handleLogout);
els.logout.addEventListener("click", handleLogout);

// ---------- Modal ----------
function openModal(html) {
  els.modalBody.innerHTML = html;
  els.modalOverlay.hidden = false;
}

function closeModal() {
  els.modalOverlay.hidden = true;
  els.modalBody.innerHTML = "";
}

els.modalClose.addEventListener("click", closeModal);
els.modalOverlay.addEventListener("click", function (e) {
  if (e.target === els.modalOverlay) closeModal();
});

// ---------- Pickup status actions ----------
function findPickup(id) {
  return (
    state.pickups.find(function (p) {
      return p.id === id;
    }) ||
    state.history.find(function (p) {
      return p.id === id;
    }) ||
    null
  );
}

function applyStatus(pickup, targetStatus, remarks) {
  return api.request("/api/worker/pickups/" + encodeURIComponent(pickup.id), {
    method: "PATCH",
    body: JSON.stringify({ status: targetStatus, remarks: remarks || "" }),
  });
}

let actionBusy = false;

function confirmStatusAction(pickup, transition) {
  const isUnable = transition.action === "unable";
  const verb = {
    accept: "Accept this pickup?",
    start: "Start collection?",
    arrived: "Mark as arrived?",
    complete: "Mark this pickup as completed?",
    unable: "Mark as unable to collect?",
  }[transition.action] || "Update pickup?";

  openModal(
    "<h2>" + esc(verb) + "</h2>" +
      '<p class="wd-modal-sub">' +
      esc(pickup.id) +
      " · " +
      esc(pickup.name || "Customer") +
      " — " +
      esc(pickupAddress(pickup)) +
      "</p>" +
      '<div class="wd-field"><label for="wdRemarks">' +
      (isUnable ? "Reason (required, recorded in history)" : "Remarks (optional)") +
      '</label><textarea class="wd-input" id="wdRemarks" rows="3" maxlength="500"' +
      (isUnable ? " required" : "") +
      ' placeholder="' +
      (isUnable
        ? "e.g. Customer not available at the premises"
        : "Any note for the record") +
      '"></textarea></div>' +
      '<div class="wd-modal-actions">' +
      '<button type="button" class="wd-btn wd-btn-outline" id="wdConfirmCancel">Cancel</button>' +
      '<button type="button" class="wd-btn ' +
      (isUnable ? "wd-btn-danger" : "wd-btn-primary") +
      '" id="wdConfirmYes">' +
      esc(isUnable ? "Mark Unable to Collect" : transition.label) +
      "</button></div>"
  );

  $("#wdConfirmCancel").addEventListener("click", closeModal);
  $("#wdConfirmYes").addEventListener("click", async function () {
    if (actionBusy) return;
    const btn = this;
    const remarks = (($("#wdRemarks") || {}).value || "").trim();
    if (isUnable && remarks.length < 3) {
      toast("Please enter the reason the pickup could not be collected.", "error");
      $("#wdRemarks").focus();
      return;
    }
    actionBusy = true;
    btn.disabled = true;
    btn.textContent = "Updating…";
    try {
      await applyStatus(pickup, transition.target, remarks);
      closeModal();
      toast(
        transition.action === "complete"
          ? "Pickup marked as completed. Thank you!"
          : transition.action === "unable"
            ? "Pickup marked as unable to collect."
            : "Pickup updated to “" + statusLabel(transition.target) + "”."
      );
      await reloadAndRender();
    } catch (e) {
      if (e.status === 401) {
        handleAuthLost();
        return;
      }
      toast(e.message || "Could not update this pickup. Please try again.", "error");
      if (e.status === 409 || e.status === 404) {
        // The pickup changed on the server; show its current state.
        closeModal();
        await reloadAndRender();
        return;
      }
      btn.disabled = false;
      btn.textContent = isUnable ? "Mark Unable to Collect" : transition.label;
    } finally {
      actionBusy = false;
    }
  });
}

async function reloadAndRender() {
  try {
    await refreshData();
  } catch (e) {
    if (e.status === 401) {
      handleAuthLost();
      return;
    }
  }
  navigate(state.section);
}

function viewDetails(pickup) {
  const rows = [
    ["Pickup ID", esc(pickup.id)],
    ["Customer", esc(pickup.name || "—")],
    [
      "Phone",
      pickup.phone
        ? '<a href="tel:' + esc(pickup.phone) + '">' + esc(pickup.phone) + "</a>"
        : "—",
    ],
    ["Email", pickup.email ? esc(pickup.email) : "—"],
    ["Waste Category", esc(wasteOf(pickup) || "—")],
    ["Quantity", pickup.quantity ? esc(pickup.quantity) + " bag(s)" : "—"],
    ["Pickup Address", esc(pickupAddress(pickup) || "—")],
    ["Area", esc(pickupArea(pickup) || "—")],
    ["Scheduled Date", fmtDate(pickupDate(pickup))],
    ["Time Slot", esc(pickup.slot || "—")],
    ["Price", pickup.price != null && pickup.price !== "" ? "Rs. " + esc(pickup.price) : "—"],
    ["Status", badge(pickup.status)],
  ];
  if (pickup.outcome_at) rows.push(["Outcome Recorded", fmtDateTime(pickup.outcome_at)]);
  if (pickup.outcome_remarks) rows.push(["Outcome Remarks", esc(pickup.outcome_remarks)]);
  const defs = rows
    .map(function (r) {
      return "<div><dt>" + r[0] + "</dt><dd>" + r[1] + "</dd></div>";
    })
    .join("");

  const actions =
    '<a class="wd-btn wd-btn-outline wd-btn-sm" href="tel:' +
    esc((pickup.phone || "").replace(/\s/g, "")) +
    '">' +
    icon("phone") +
    " Call Customer</a>" +
    '<a class="wd-btn wd-btn-outline wd-btn-sm" target="_blank" rel="noopener" href="' +
    esc(directionsUrl(pickup)) +
    '">' +
    icon("nav") +
    " Directions</a>" +
    transitionsFor(pickup)
      .map(function (t) {
        return (
          '<button type="button" class="wd-btn wd-btn-sm ' +
          t.style +
          '" data-action="' + t.action + '" data-id="' + esc(pickup.id) + '">' +
          icon(t.icon) + esc(t.label) +
          "</button>"
        );
      })
      .join("");

  openModal(
    "<h2>Pickup Details</h2>" +
      '<p class="wd-modal-sub">Request ' + esc(pickup.id) + "</p>" +
      '<dl class="wd-deflist">' + defs + "</dl>" +
      (pickup.notes
        ? '<div class="wd-notes" style="margin-bottom:16px"><strong>Notes:</strong> ' +
          esc(pickup.notes) +
          "</div>"
        : "") +
      '<div class="wd-modal-actions" style="justify-content:flex-start">' +
      actions +
      "</div>"
  );
}

// Shared click handling for pickup cards, rows, modals and map popups.
document.addEventListener("click", function (e) {
  const el = e.target.closest("[data-action]");
  if (el) {
    const pickup = findPickup(el.getAttribute("data-id"));
    if (!pickup) return;
    const action = el.getAttribute("data-action");
    if (action === "view") {
      viewDetails(pickup);
      return;
    }
    const transition = transitionsFor(pickup).find(function (t) {
      return t.action === action;
    });
    if (transition) confirmStatusAction(pickup, transition);
  }
});

// ---------- Shared pickup card ----------
function pickupCard(p) {
  const actions = transitionsFor(p)
    .map(function (t) {
      return (
        '<button type="button" class="wd-btn wd-btn-sm ' +
        t.style +
        '" data-action="' + t.action + '" data-id="' + esc(p.id) + '">' +
        icon(t.icon) + esc(t.label) +
        "</button>"
      );
    })
    .join("");

  const chips = [];
  if (wasteOf(p)) chips.push('<span class="wd-chip">' + esc(wasteOf(p)) + "</span>");
  if (p.quantity) chips.push('<span class="wd-chip">' + esc(p.quantity) + " bag(s)</span>");
  if (pickupArea(p)) chips.push('<span class="wd-chip">' + esc(pickupArea(p)) + "</span>");

  return (
    '<article class="wd-card wd-pickup-card">' +
    '<div class="wd-pickup-head"><div><div class="wd-pickup-id">' +
    esc(p.id) +
    '</div><div class="wd-pickup-when">' +
    fmtDate(pickupDate(p)) +
    (p.slot ? " · " + esc(p.slot) : "") +
    "</div></div>" +
    badge(p.status) +
    "</div>" +
    '<div class="wd-pickup-body">' +
    '<div class="wd-detail-line">' + icon("user") + "<span><span class=\"wd-detail-label\">Customer</span>" +
    esc(p.name || "—") +
    (p.phone ? ' · <a href="tel:' + esc(p.phone.replace(/\s/g, "")) + '">' + esc(p.phone) + "</a>" : "") +
    "</span></div>" +
    '<div class="wd-detail-line">' + icon("pin") + "<span><span class=\"wd-detail-label\">Pickup address</span>" +
    esc(pickupAddress(p) || "—") +
    "</span></div>" +
    (chips.length ? '<div class="wd-chip-row">' + chips.join("") + "</div>" : "") +
    (p.notes ? '<div class="wd-notes">' + esc(p.notes) + "</div>" : "") +
    "</div>" +
    '<div class="wd-pickup-actions">' +
    '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" data-action="view" data-id="' + esc(p.id) + '">View Details</button>' +
    actions +
    (p.phone
      ? '<a class="wd-btn wd-btn-outline wd-btn-sm" href="tel:' + esc(p.phone.replace(/\s/g, "")) + '">' + icon("phone") + "Call</a>"
      : "") +
    '<a class="wd-btn wd-btn-outline wd-btn-sm" target="_blank" rel="noopener" href="' + esc(directionsUrl(p)) + '">' + icon("nav") + "Directions</a>" +
    "</div></article>"
  );
}

function paginationHtml(page, pages, total, kind) {
  if (pages <= 1) return "";
  return (
    '<nav class="wd-pagination" aria-label="Pagination">' +
    '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" data-page-kind="' + kind + '" data-page-dir="prev"' +
    (page <= 1 ? " disabled" : "") + ">Previous</button>" +
    "<span>Page " + page + " of " + pages + " · " + total + " record(s)</span>" +
    '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" data-page-kind="' + kind + '" data-page-dir="next"' +
    (page >= pages ? " disabled" : "") + ">Next</button></nav>"
  );
}

document.addEventListener("click", function (e) {
  const btn = e.target.closest("[data-page-kind]");
  if (!btn || btn.disabled) return;
  const kind = btn.getAttribute("data-page-kind");
  const dir = btn.getAttribute("data-page-dir");
  const f = state.filters[kind];
  if (!f) return;
  f.page += dir === "next" ? 1 : -1;
  if (f.page < 1) f.page = 1;
  if (kind === "pickups") paintPickupResults();
  if (kind === "history") paintHistoryResults();
});

// ---------- Section: Dashboard ----------
function renderDashboard() {
  // All counts come from the backend aggregate (/api/worker/stats).
  const stats = state.stats;
  const val = function (key) {
    return stats && typeof stats[key] === "number" ? stats[key] : "—";
  };

  const kpis = [
    { label: "Total Assigned", value: val("totalAssigned"), sub: "Pickups assigned to you", icon: "box" },
    {
      label: "Pending",
      value: val("pending"),
      sub: stats ? "Awaiting your acceptance" : "Unavailable",
      icon: "clock",
    },
    { label: "Accepted", value: val("accepted"), sub: "Accepted, not yet started", icon: "check" },
    { label: "In Progress", value: val("inProgress"), sub: "Collection under way", icon: "truck" },
    {
      label: "Completed",
      value: val("completedTotal"),
      sub: stats ? stats.completedToday + " completed today" : "Unavailable",
      icon: "checkCircle",
    },
    {
      label: "Today's Pickups",
      value: val("todaysPickups"),
      sub: stats && stats.date ? "Scheduled for " + fmtDate(stats.date) : "Scheduled for today",
      icon: "calendar",
    },
  ];

  const upcoming = sortByDateAsc(state.pickups.filter(isActive)).slice(0, 5);
  const overviewRows = upcoming.length
    ? upcoming
        .map(function (p) {
          return (
            '<div class="wd-row"><div class="wd-row-main">' +
            '<div class="wd-row-title">' + esc(p.id) + " · " + esc(p.name || "Customer") + "</div>" +
            '<div class="wd-row-sub">' +
            fmtDate(pickupDate(p)) +
            (p.slot ? " · " + esc(p.slot) : "") +
            " · " + esc(pickupAddress(p) || "—") +
            "</div></div>" +
            '<div class="wd-row-side">' + badge(p.status) +
            '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" data-action="view" data-id="' +
            esc(p.id) + '">View</button></div></div>'
          );
        })
        .join("")
    : '<div class="wd-empty" style="padding:28px 24px">' + icon("checkCircle") +
      "<h3>Nothing awaiting collection</h3><p>You have no pending or in-progress pickups right now.</p></div>";

  els.content.innerHTML =
    '<div class="wd-welcome">' +
    '<h2 class="wd-section-title">Welcome back, ' + esc(firstName(workerDisplayName())) + "</h2>" +
    '<p class="wd-section-sub">Here is your collection overview for Clean Calicut.</p></div>' +
    (state.loadError
      ? '<div class="wd-alert" style="margin-bottom:20px">' + esc(state.loadError) + " Showing the data that could be loaded.</div>"
      : "") +
    '<div class="wd-kpi-grid">' +
    kpis
      .map(function (k) {
        return (
          '<div class="wd-card wd-kpi"><div class="wd-kpi-top"><span class="wd-kpi-label">' +
          esc(k.label) +
          '</span><span class="wd-kpi-icon">' + icon(k.icon) + "</span></div>" +
          '<div class="wd-kpi-value">' + esc(k.value) + "</div>" +
          '<div class="wd-kpi-sub">' + esc(k.sub) + "</div></div>"
        );
      })
      .join("") +
    "</div>" +
    '<section class="wd-card" aria-label="Assigned pickups overview">' +
    '<div class="wd-panel-head"><h3 class="wd-h3">Assigned Pickups</h3>' +
    '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" id="wdDashViewAll">View all pickups</button></div>' +
    '<div class="wd-row-list">' + overviewRows + "</div></section>";

  const viewAll = $("#wdDashViewAll");
  if (viewAll) viewAll.addEventListener("click", function () { navigate("pickups"); });
}

// ---------- Section: My Pickups ----------
function filteredPickups() {
  const f = state.filters.pickups;
  const q = f.search.trim().toLowerCase();
  return state.pickups.filter(function (p) {
    if (f.status && p.status !== f.status) return false;
    if (f.category && wasteOf(p) !== f.category) return false;
    if (f.date && pickupDate(p) !== f.date) return false;
    if (q) {
      const hay = [p.id, p.name, p.phone, pickupAddress(p), wasteOf(p)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function categoryOptions() {
  const names = new Set();
  state.categories.forEach(function (c) {
    if (c && c.name) names.add(c.name);
  });
  state.pickups.forEach(function (p) {
    if (wasteOf(p)) names.add(wasteOf(p));
  });
  return Array.from(names).sort();
}

function paintPickupResults() {
  const host = $("#wdPickupResults");
  if (!host) return;
  const f = state.filters.pickups;
  const rows = filteredPickups();
  const pages = Math.max(1, Math.ceil(rows.length / PICKUPS_PER_PAGE));
  if (f.page > pages) f.page = pages;
  const slice = rows.slice((f.page - 1) * PICKUPS_PER_PAGE, f.page * PICKUPS_PER_PAGE);
  // No assignments at all is different from filters hiding them.
  const noneAssigned = state.pickups.length === 0;

  host.innerHTML =
    '<p class="wd-meta" style="margin:0 0 16px">' +
    (rows.length
      ? "Showing " + slice.length + " of " + rows.length + " pickup(s)"
      : noneAssigned
        ? "No pickups are assigned to you yet."
        : "No pickups match the current filters.") +
    "</p>" +
    (slice.length
      ? '<div class="wd-pickup-grid">' + slice.map(pickupCard).join("") + "</div>"
      : '<div class="wd-card">' +
        (noneAssigned
          ? emptyState(
              "box",
              "No pickups assigned yet",
              "Pickups assigned to you by the administrator will appear here."
            )
          : emptyState(
              "box",
              "No pickups found",
              "Try a different search or clear the filters to see all assigned pickups."
            )) +
        "</div>") +
    paginationHtml(f.page, pages, rows.length, "pickups");
}

function renderPickups() {
  const f = state.filters.pickups;
  const statusOpts =
    '<option value="">All Statuses</option>' +
    ALL_STATUSES.map(function (s) {
      return (
        '<option value="' + esc(s) + '"' + (f.status === s ? " selected" : "") + ">" +
        esc(statusLabel(s)) + "</option>"
      );
    }).join("");
  const catOpts =
    '<option value="">All Categories</option>' +
    categoryOptions()
      .map(function (c) {
        return (
          '<option value="' + esc(c) + '"' + (f.category === c ? " selected" : "") + ">" +
          esc(c) + "</option>"
        );
      })
      .join("");

  els.content.innerHTML =
    '<div class="wd-section-head"><div><h2 class="wd-section-title">My Pickups</h2>' +
    '<p class="wd-section-sub">Pickups assigned to you. Update each one as you work through your route.</p></div></div>' +
    (state.loadError ? '<div class="wd-alert" style="margin-bottom:20px">' + esc(state.loadError) + "</div>" : "") +
    '<div class="wd-card wd-filters" role="search">' +
    '<div class="wd-field wd-search-wrap">' + icon("search") +
    '<input class="wd-input" id="wdPickupSearch" type="search" placeholder="Search by ID, customer, phone or address" value="' +
    esc(f.search) + '" aria-label="Search pickups" /></div>' +
    '<div class="wd-field"><label for="wdPickupStatus">Status</label><select class="wd-select" id="wdPickupStatus">' + statusOpts + "</select></div>" +
    '<div class="wd-field"><label for="wdPickupCategory">Waste Category</label><select class="wd-select" id="wdPickupCategory">' + catOpts + "</select></div>" +
    '<div class="wd-field"><label for="wdPickupDate">Date</label><input class="wd-input" id="wdPickupDate" type="date" value="' + esc(f.date) + '" /></div>' +
    '<button type="button" class="wd-btn wd-btn-outline" id="wdPickupClear">Clear Filters</button></div>' +
    '<div id="wdPickupResults"></div>';

  paintPickupResults();

  let debounce = null;
  $("#wdPickupSearch").addEventListener("input", function (e) {
    clearTimeout(debounce);
    const value = e.target.value;
    debounce = setTimeout(function () {
      state.filters.pickups.search = value;
      state.filters.pickups.page = 1;
      paintPickupResults();
    }, 220);
  });
  $("#wdPickupStatus").addEventListener("change", function (e) {
    state.filters.pickups.status = e.target.value;
    state.filters.pickups.page = 1;
    paintPickupResults();
  });
  $("#wdPickupCategory").addEventListener("change", function (e) {
    state.filters.pickups.category = e.target.value;
    state.filters.pickups.page = 1;
    paintPickupResults();
  });
  $("#wdPickupDate").addEventListener("change", function (e) {
    state.filters.pickups.date = e.target.value;
    state.filters.pickups.page = 1;
    paintPickupResults();
  });
  $("#wdPickupClear").addEventListener("click", function () {
    state.filters.pickups = { search: "", status: "", category: "", date: "", page: 1 };
    renderPickups();
  });
}

// ---------- Section: Live Map ----------
function pickupCoords(p) {
  const lat = parseFloat(p.latitude != null ? p.latitude : p.lat);
  const lng = parseFloat(
    p.longitude != null ? p.longitude : p.lng != null ? p.lng : p.lon
  );
  if (isFinite(lat) && isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return [lat, lng];
  }
  return null;
}

function popupHtml(p) {
  return (
    '<div class="wd-popup"><strong>' + esc(p.id) + "</strong><br>" +
    esc(p.name || "") +
    "<br>" +
    esc(pickupAddress(p) || "") +
    "<br>" +
    fmtDate(pickupDate(p)) +
    (p.slot ? " · " + esc(p.slot) : "") +
    "<br>" +
    badge(p.status) +
    '<br><button type="button" class="wd-btn wd-btn-primary wd-btn-sm" data-action="view" data-id="' +
    esc(p.id) + '">View Details</button></div>'
  );
}

function statusPinColor(status) {
  if (IN_PROGRESS_STATUSES.includes(status)) return "#5b4399";
  if (status === "accepted") return "#2e7d32";
  return "#9a6500";
}

function initMap() {
  const mapEl = $("#wdMap");
  if (!mapEl) return;
  if (typeof L === "undefined") {
    mapEl.innerHTML =
      '<div class="wd-empty">' + icon("alertCircle") +
      "<h3>Map could not be loaded</h3><p>The map library could not be reached. Your pickup list below is still available.</p></div>";
    return;
  }

  const active = state.pickups.filter(isActive);
  const plotted = active
    .map(function (p) {
      return { p: p, coords: pickupCoords(p) };
    })
    .filter(function (x) {
      return x.coords;
    });

  if (state.map) {
    state.map.remove();
    state.map = null;
  }

  const fallbackCenter = [11.2588, 75.7804];
  const center = plotted.length
    ? plotted[0].coords
    : state.myLocation || fallbackCenter;

  const map = L.map(mapEl, { scrollWheelZoom: true }).setView(center, plotted.length ? 13 : 12);
  state.map = map;

  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const bounds = [];
  plotted.forEach(function (item) {
    bounds.push(item.coords);
    const pin = L.divIcon({
      className: "",
      html: '<div class="wd-pin" style="background:' + statusPinColor(item.p.status) + '"></div>',
      iconSize: [30, 30],
      iconAnchor: [15, 28],
      popupAnchor: [0, -26],
    });
    L.marker(item.coords, { icon: pin })
      .addTo(map)
      .bindPopup(popupHtml(item.p));
  });

  if (state.myLocation) {
    const me = L.divIcon({
      className: "",
      html: '<div class="wd-pin wd-pin--me"></div>',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      popupAnchor: [0, -12],
    });
    L.marker(state.myLocation, { icon: me }).addTo(map).bindPopup("<strong>Your location</strong>");
    bounds.push(state.myLocation);
  }

  if (bounds.length > 1) {
    map.fitBounds(L.latLngBounds(bounds).pad(0.25));
  } else if (bounds.length === 1) {
    map.setView(bounds[0], 14);
  }

  setTimeout(function () {
    map.invalidateSize();
  }, 120);
}

function requestMyLocation() {
  if (state.geoRequested || !("geolocation" in navigator)) return;
  state.geoRequested = true;
  navigator.geolocation.getCurrentPosition(
    function (pos) {
      state.myLocation = [pos.coords.latitude, pos.coords.longitude];
      if (state.section === "map") initMap();
    },
    function () {
      state.myLocation = null;
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 120000 }
  );
}

function renderMap() {
  const active = sortByDateAsc(state.pickups.filter(isActive));
  const plotted = active.filter(function (p) {
    return pickupCoords(p);
  });
  const withoutCoords = active.length - plotted.length;

  els.content.innerHTML =
    '<div class="wd-section-head"><div><h2 class="wd-section-title">Live Map</h2>' +
    '<p class="wd-section-sub">Your assigned pickups plotted on OpenStreetMap.</p></div></div>' +
    '<div class="wd-card wd-map-card">' +
    (plotted.length && withoutCoords > 0
      ? '<div class="wd-map-note">' + icon("alert") + "<span><strong>Location data unavailable for " +
        withoutCoords +
        " pickup(s).</strong> Those requests have no stored coordinates, so they cannot be plotted yet. Use the address list below to navigate.</span></div>"
      : "") +
    (plotted.length
      ? '<div class="wd-map" id="wdMap" role="application" aria-label="Pickup map"></div>'
      : emptyState(
          "pin",
          active.length ? "No pickup locations available" : "No active pickups",
          active.length
            ? "None of your active pickups has stored map coordinates, so no markers can be shown. Use the addresses below to navigate."
            : "You have no active pickups to show on the map."
        )) +
    (plotted.length ? '<div class="wd-map-foot">' : '<div class="wd-map-foot" hidden>') +
    '<span><span class="wd-legend-dot" style="background:#9a6500"></span>Awaiting acceptance</span>' +
    '<span><span class="wd-legend-dot" style="background:#2e7d32"></span>Accepted</span>' +
    '<span><span class="wd-legend-dot" style="background:#5b4399"></span>In progress</span>' +
    (state.myLocation
      ? '<span><span class="wd-legend-dot" style="background:#1668b4"></span>You</span>'
      : '<span>Allow location access to see your own position.</span>') +
    '<span style="margin-left:auto">' + plotted.length + " location(s) plotted</span>" +
    "</div></div>" +
    '<section class="wd-card" aria-label="Pickup addresses"><div class="wd-panel-head">' +
    '<h3 class="wd-h3">Pickup Addresses</h3><span class="wd-meta">' + active.length + " active pickup(s)</span></div>" +
    '<div class="wd-row-list">' +
    (active.length
      ? active
          .map(function (p) {
            return (
              '<div class="wd-row"><div class="wd-row-main"><div class="wd-row-title">' +
              esc(p.id) + " · " + esc(p.name || "Customer") + "</div>" +
              '<div class="wd-row-sub">' +
              fmtDate(pickupDate(p)) +
              (p.slot ? " · " + esc(p.slot) : "") +
              "<br>" + esc(pickupAddress(p) || "—") +
              "</div></div>" +
              '<div class="wd-row-side">' + badge(p.status) +
              '<a class="wd-btn wd-btn-outline wd-btn-sm" target="_blank" rel="noopener" href="' +
              esc(directionsUrl(p)) + '">' + icon("nav") + "Directions</a></div></div>"
            );
          })
          .join("")
      : '<div class="wd-empty" style="padding:28px 24px">' + icon("pin") +
        "<h3>No active pickups</h3><p>There are no active pickups to show on the map.</p></div>") +
    "</div></section>";

  if (plotted.length) {
    initMap();
    requestMyLocation();
  } else if (state.map) {
    state.map.remove();
    state.map = null;
  }
}

// ---------- Section: My Schedule ----------
function renderSchedule() {
  const upcoming = sortByDateAsc(state.pickups.filter(isActive));
  const today = todayStr();

  let body;
  if (!upcoming.length) {
    body =
      '<div class="wd-card">' +
      emptyState(
        "calendar",
        "No schedule yet",
        "You have no upcoming collections. New assignments will appear here as soon as they are scheduled."
      ) +
      "</div>";
  } else {
    const groups = new Map();
    upcoming.forEach(function (p) {
      const day = pickupDate(p) || "No date set";
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(p);
    });
    body = Array.from(groups.entries())
      .map(function (entry) {
        const day = entry[0];
        const rows = entry[1]
          .map(function (p) {
            return (
              '<div class="wd-row wd-schedule-row">' +
              '<div class="wd-time-pill">' + esc(p.slot || "Time to be confirmed") + "</div>" +
              '<div class="wd-row-main"><div class="wd-row-title">' +
              esc(p.name || "Customer") + " · " + esc(wasteOf(p) || "Pickup") +
              '</div><div class="wd-row-sub"><span>' + esc(pickupAddress(p) || "—") + "</span>" +
              (pickupArea(p) ? "<span>" + esc(pickupArea(p)) + "</span>" : "") +
              (p.quantity ? "<span>" + esc(p.quantity) + " bag(s)</span>" : "") +
              "<span>" + esc(p.id) + "</span></div></div>" +
              '<div class="wd-row-side">' + badge(p.status) +
              '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" data-action="view" data-id="' +
              esc(p.id) + '">View</button></div></div>'
            );
          })
          .join("");
        const label =
          day === today ? "Today · " + fmtDate(day) : day === "No date set" ? day : fmtDate(day);
        return (
          '<div class="wd-card" style="margin-bottom:20px"><div class="wd-panel-head" style="padding:16px 24px">' +
          '<h3 class="wd-day-title">' + esc(label) + "</h3>" +
          '<span class="wd-meta">' + entry[1].length + " pickup(s)</span></div>" +
          '<div class="wd-row-list">' + rows + "</div></div>"
        );
      })
      .join("");
  }

  els.content.innerHTML =
    '<div class="wd-section-head"><div><h2 class="wd-section-title">My Schedule</h2>' +
    '<p class="wd-section-sub">Your upcoming collections, grouped by day.</p></div></div>' +
    body;
}

// ---------- Section: Pickup History ----------
function filteredHistory() {
  const f = state.filters.history;
  const q = f.search.trim().toLowerCase();
  return state.history.filter(function (p) {
    if (f.status && p.status !== f.status) return false;
    if (f.date && pickupDate(p) !== f.date) return false;
    if (q) {
      const hay = [p.id, p.name, p.phone, pickupAddress(p), wasteOf(p)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function paintHistoryResults() {
  const host = $("#wdHistoryResults");
  if (!host) return;
  const f = state.filters.history;
  const rows = filteredHistory();
  const pages = Math.max(1, Math.ceil(rows.length / HISTORY_PER_PAGE));
  if (f.page > pages) f.page = pages;
  const slice = rows.slice((f.page - 1) * HISTORY_PER_PAGE, f.page * HISTORY_PER_PAGE);

  const list = slice.length
    ? slice
        .map(function (p) {
          return (
            '<div class="wd-row"><div class="wd-row-main">' +
            '<div class="wd-row-title">' + esc(p.id) + " · " + esc(p.name || "Customer") + "</div>" +
            '<div class="wd-row-sub">' +
            fmtDate(pickupDate(p)) +
            (p.slot ? " · " + esc(p.slot) : "") +
            " · " + esc(wasteOf(p) || "Pickup") +
            (p.quantity ? " · " + esc(p.quantity) + " bag(s)" : "") +
            (pickupAddress(p) ? "<br>" + esc(pickupAddress(p)) : "") +
            "<br>" + esc(statusLabel(p.status)) + " on " + fmtDateTime(p.outcome_at || p.updated_at) +
            (p.outcome_remarks ? " — " + esc(p.outcome_remarks) : "") +
            "</div></div>" +
            '<div class="wd-row-side">' + badge(p.status) +
            '<button type="button" class="wd-btn wd-btn-outline wd-btn-sm" data-action="view" data-id="' +
            esc(p.id) + '">View</button></div></div>'
          );
        })
        .join("")
    : state.history.length === 0
      ? emptyState(
          "history",
          "No pickup history yet",
          "Completed and unable-to-collect pickups will appear here."
        )
      : emptyState(
          "history",
          "No history found",
          "Completed and unable-to-collect pickups will appear here. Try clearing the filters."
        );

  host.innerHTML =
    '<div class="wd-card"><div class="wd-row-list">' + list + "</div></div>" +
    '<p class="wd-meta" style="margin:12px 4px 0">' + rows.length + " record(s) found</p>" +
    paginationHtml(f.page, pages, rows.length, "history");
}

function renderHistory() {
  const f = state.filters.history;
  const statusOpts =
    '<option value="">All Outcomes</option>' +
    HISTORY_STATUSES.map(function (s) {
      return (
        '<option value="' + esc(s) + '"' + (f.status === s ? " selected" : "") + ">" +
        esc(statusLabel(s)) + "</option>"
      );
    }).join("");

  els.content.innerHTML =
    '<div class="wd-section-head"><div><h2 class="wd-section-title">Pickup History</h2>' +
    '<p class="wd-section-sub">Completed pickups and records where collection was not possible.</p></div></div>' +
    '<div class="wd-card wd-filters wd-filters--history" role="search">' +
    '<div class="wd-field wd-search-wrap">' + icon("search") +
    '<input class="wd-input" id="wdHistorySearch" type="search" placeholder="Search by ID, customer or address" value="' +
    esc(f.search) + '" aria-label="Search history" /></div>' +
    '<div class="wd-field"><label for="wdHistoryStatus">Outcome</label><select class="wd-select" id="wdHistoryStatus">' + statusOpts + "</select></div>" +
    '<div class="wd-field"><label for="wdHistoryDate">Date</label><input class="wd-input" id="wdHistoryDate" type="date" value="' + esc(f.date) + '" /></div>' +
    '<button type="button" class="wd-btn wd-btn-outline" id="wdHistoryClear">Clear Filters</button></div>' +
    '<div id="wdHistoryResults"></div>';

  paintHistoryResults();

  let debounce = null;
  $("#wdHistorySearch").addEventListener("input", function (e) {
    clearTimeout(debounce);
    const value = e.target.value;
    debounce = setTimeout(function () {
      state.filters.history.search = value;
      state.filters.history.page = 1;
      paintHistoryResults();
    }, 220);
  });
  $("#wdHistoryStatus").addEventListener("change", function (e) {
    state.filters.history.status = e.target.value;
    state.filters.history.page = 1;
    paintHistoryResults();
  });
  $("#wdHistoryDate").addEventListener("change", function (e) {
    state.filters.history.date = e.target.value;
    state.filters.history.page = 1;
    paintHistoryResults();
  });
  $("#wdHistoryClear").addEventListener("click", function () {
    state.filters.history = { search: "", status: "", date: "", page: 1 };
    renderHistory();
  });
}

// ---------- Section: My Profile ----------
function availabilityBadge(value) {
  if (!value) return "—";
  const v = value;
  return (
    '<span class="wd-availability wd-availability--' + esc(v) + '">' + esc(v) + "</span>"
  );
}

function renderProfile() {
  const p0 = state.profile || {};
  const u = session.getUser() || {};
  const name = p0.name || u.name || "Worker";
  const email = p0.email || u.email || "—";
  const workerId = p0.id != null ? "#" + p0.id : "Not linked to a worker record";
  const active = p0.is_active == null ? null : p0.is_active;

  const details = [
    ["Worker ID", esc(workerId)],
    ["Email Address", esc(email)],
    ["Phone Number", esc(p0.phone || "Not provided")],
    ["Assigned Area", esc(p0.district || "Not assigned")],
    ["Vehicle Number", esc(p0.vehicle_number || "Not provided")],
    [
      "Account Status",
      active === null ? "—" : active ? "Active" : "Inactive",
    ],
    ["Account Role", "Field Worker (Collector)"],
    ["Member Since", p0.created_at ? fmtDateTime(p0.created_at) : "—"],
    ["Availability", availabilityBadge(p0.availability)],
  ];

  const grid = details
    .map(function (d) {
      return "<div><dt>" + d[0] + "</dt><dd>" + d[1] + "</dd></div>";
    })
    .join("");

  const availabilityOpts = ["available", "busy", "offline"]
    .map(function (a) {
      return (
        '<option value="' + a + '"' +
        ((p0.availability || "available") === a ? " selected" : "") +
        ">" + a.charAt(0).toUpperCase() + a.slice(1) + "</option>"
      );
    })
    .join("");

  const disabled = state.profileEditable ? "" : " disabled";
  const availabilityKnown = !!p0.availability;

  els.content.innerHTML =
    '<div class="wd-section-head"><div><h2 class="wd-section-title">My Profile</h2>' +
    '<p class="wd-section-sub">Your worker account details with Clean Calicut.</p></div></div>' +
    '<div class="wd-card">' +
    '<div class="wd-profile-head">' +
    '<span class="wd-avatar wd-avatar-lg">' + esc(initialsOf(name, email)) + "</span>" +
    "<div><h3 class=\"wd-profile-name\">" + esc(name) + "</h3>" +
    '<div class="wd-profile-role"><span>Field Worker</span>' +
    (availabilityKnown ? availabilityBadge(p0.availability) : "") +
    "</div></div></div>" +
    '<dl class="wd-profile-grid">' + grid + "</dl>" +
    '<form class="wd-profile-form" id="wdProfileForm">' +
    '<h3 class="wd-h3" style="font-size:17px;margin-bottom:16px">Edit Profile</h3>' +
    (state.profileEditable
      ? ""
      : '<p class="wd-meta" style="margin:0 0 16px">Editing is not available: this account is not linked to a worker record yet. Please contact the administrator.</p>') +
    '<div class="wd-form-grid">' +
    '<div class="wd-field"><label for="wdProfName">Full Name</label>' +
    '<input class="wd-input" id="wdProfName" name="name" required value="' + esc(name) + '"' + disabled + " /></div>" +
    '<div class="wd-field"><label for="wdProfPhone">Phone Number</label>' +
    '<input class="wd-input" id="wdProfPhone" name="phone" value="' + esc(p0.phone || "") + '"' + disabled + " /></div>" +
    '<div class="wd-field"><label for="wdProfVehicle">Vehicle Number</label>' +
    '<input class="wd-input" id="wdProfVehicle" name="vehicle_number" value="' +
    esc(p0.vehicle_number || "") + '"' + disabled + " /></div>" +
    '<div class="wd-field"><label for="wdProfAvailability">Availability</label>' +
    '<select class="wd-select" id="wdProfAvailability" name="availability"' + disabled + ">" +
    availabilityOpts + "</select></div>" +
    "</div>" +
    '<button type="submit" class="wd-btn wd-btn-primary" id="wdProfileSave"' + disabled + ">Save Changes</button>" +
    "</form></div>";

  const form = $("#wdProfileForm");
  if (form) {
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      const saveBtn = $("#wdProfileSave");
      const payload = {
        name: $("#wdProfName").value.trim(),
        phone: $("#wdProfPhone").value.trim(),
        vehicle_number: $("#wdProfVehicle").value.trim(),
        availability: $("#wdProfAvailability").value,
      };
      if (!payload.name) {
        toast("Please enter your full name.", "error");
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
      try {
        const res = await api.request("/api/worker/profile", {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        if (res && res.worker) state.profile = res.worker;
        const currentUser = session.getUser();
        if (currentUser) {
          currentUser.name = payload.name;
          session.setUser(currentUser);
        }
        hydrateHeader();
        toast("Profile updated successfully.");
        renderProfile();
      } catch (err) {
        if (err.status === 401) {
          handleAuthLost();
          return;
        }
        if (err.status === 404) {
          state.profileEditable = false;
          toast("Profile editing is not available for this account.", "error");
          renderProfile();
        } else {
          toast(err.message || "Could not save your profile. Please try again.", "error");
        }
        saveBtn.disabled = false;
        saveBtn.textContent = "Save Changes";
      }
    });
  }
}

// ---------- Auth / error screens ----------
function renderAuthRequired(message) {
  state.authState = "required";
  els.content.innerHTML =
    '<div class="wd-card">' +
    emptyState(
      "user",
      "Worker sign-in required",
      message ||
        "This dashboard is for signed-in Clean Calicut workers. Sign in with your worker account to view your assigned pickups.",
      '<div style="display:flex;gap:12px;flex-wrap:wrap;justify-content:center">' +
        '<a class="wd-btn wd-btn-primary" href="signin.html?next=worker.html">Sign In as Worker</a>' +
        '<a class="wd-btn wd-btn-outline" href="index.html">Back to Home</a></div>'
    ) +
    "</div>";
}

function renderLoadFailed() {
  state.authState = "error";
  els.content.innerHTML =
    '<div class="wd-card">' +
    emptyState(
      "alertCircle",
      "Could not reach the server",
      "We could not load your worker dashboard. Check that the Clean Calicut server is running, then try again.",
      '<button type="button" class="wd-btn wd-btn-primary" id="wdRetryBtn">Try Again</button>'
    ) +
    "</div>";
  const retry = $("#wdRetryBtn");
  if (retry) retry.addEventListener("click", init);
}

// ---------- Bootstrap ----------
async function init() {
  hydrateHeader();
  showLoading(els.content);
  setTitle("dashboard");

  // Only worker (collector) accounts use this page; other signed-in roles are
  // sent to their own dashboards, signed-out visitors to sign-in.
  try {
    if (!(await requireRole(["collector"], "worker.html"))) return;
  } catch (e) {
    renderLoadFailed();
    return;
  }

  let profile;
  try {
    profile = await loadProfileVerified();
  } catch (e) {
    if (e.status === 401) {
      session.clear();
      session.clearUser();
      renderAuthRequired();
      return;
    }
    if (e.status === 403) {
      renderAuthRequired(
        e.message && e.message !== "Worker access required"
          ? e.message
          : "This account is not a worker account. Sign in with your Clean Calicut worker account to view assigned pickups."
      );
      return;
    }
    console.error("Worker profile load failed:", e.message);
    renderLoadFailed();
    return;
  }

  state.profile = profile;
  state.profileEditable = profile.editable !== false;
  state.authState = "ready";
  hydrateHeader();
  try {
    await refreshData();
  } catch (e) {
    if (e.status === 401) {
      handleAuthLost();
      return;
    }
  }
  navigate("dashboard");
}

init();




