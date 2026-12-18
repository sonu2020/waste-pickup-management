// superadmin.js — Clean Calicut Super Admin Dashboard
import { api, session } from "./api.js";
import { escapeHtml, setButtonLoading, requireRole } from "./auth.js";

const API = "/api/superadmin";

// ---------- State ----------
const state = {
  section: "dashboard",
  token: session.getToken(),
  user: session.getUser(),
  page: {
    users: 1,
    workers: 1,
    admins: 1,
    pickups: 1,
  },

  filters: {
    users: { search: "", status: "" },
    workers: { search: "", status: "" },
    admins: { search: "", status: "" },
    pickups: { search: "", status: "", category: "", date: "" },
  },
  reportsRange: "month",
};

// ---------- DOM ----------
const els = {
  sidebar: document.getElementById("saSidebar"),
  navItems: document.querySelectorAll(".sa-nav-item"),
  content: document.getElementById("saContent"),
  pageTitle: document.getElementById("saPageTitle"),
  menuToggle: document.getElementById("saMenuToggle"),
  logout: document.getElementById("saLogout"),
  toast: document.getElementById("saToast"),
  modalOverlay: document.getElementById("saModalOverlay"),
  modal: document.getElementById("saModal"),
  modalClose: document.getElementById("saModalClose"),
  modalBody: document.getElementById("saModalBody"),
  userBadge: document.getElementById("saUserBadge"),
  // Header user menu
  userMenu: document.getElementById("saUserMenu"),
  userMenuTrigger: document.getElementById("saUserMenuTrigger"),
  userDropdown: document.getElementById("saUserDropdown"),
  userAvatar: document.getElementById("saUserAvatar"),
  userName: document.getElementById("saUserName"),
  dropdownName: document.getElementById("saDropdownName"),
  dropdownEmail: document.getElementById("saDropdownEmail"),
  dropdownProfile: document.getElementById("saDropdownProfile"),
  dropdownLogout: document.getElementById("saDropdownLogout"),
  refreshBtn: document.getElementById("saRefreshBtn"),
};

// ---------- Helpers ----------
function $(sel, root = document) {
  return root.querySelector(sel);
}
function $$(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
function fmtDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function esc(t) {
  return escapeHtml(t ?? "");
}

function icon(name) {
  const icons = {
    users:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>',
    worker:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>',
    shield:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    truck:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13" rx="2"/><path d="M16 8v8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>',
    clock:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 16"/></svg>',
    checkCircle:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="9 12 12 15 15 9"/></svg>',
    briefcase:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M10 7V3"/><path d="M14 7V3"/><path d="M6 11h12"/></svg>',
  };
  return icons[name] || icons.users;
}

function toast(message, type = "success") {
  const el = els.toast;
  el.textContent = message;
  el.className = "sa-toast sa-toast--" + type;
  el.hidden = false;
  setTimeout(() => {
    el.hidden = true;
  }, 4000);
}

function showLoading(el) {
  if (!el) return;
  el.innerHTML =
    '<div class="sa-loading"><div class="sa-spinner"></div><span>Loading…</span></div>';
}
function showEmpty(el, msg = "No records found.") {
  if (!el) return;
  el.innerHTML = '<div class="sa-empty"><p>' + esc(msg) + "</p></div>";
}
function showErrorMsg(el, msg) {
  if (!el) return;
  // Check for AUTH_REQUIRED error
  if (msg && msg.startsWith("AUTH_REQUIRED:")) {
    el.innerHTML = `
      <div class="sa-empty sa-empty--auth">
        <div class="sa-auth-icon">${icon("shield")}</div>
        <h3 style="margin:12px 0 8px;color:var(--color-primary-dark);">Super Admin Access Required</h3>
        <p style="color:var(--color-muted);margin-bottom:20px;max-width:400px;">${esc(msg.replace("AUTH_REQUIRED: ", ""))}</p>
        <a href="signin.html?next=superadmin.html" class="sa-btn sa-btn-dark">Sign In to Load Live Data</a>
      </div>
    `;
    return;
  }
  el.innerHTML =
    '<div class="sa-empty sa-empty--error"><p style="color:var(--color-danger);">' +
    esc(msg) +
    "</p></div>";
}

async function apiGet(path, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== "" && v !== undefined && v !== null) qs.set(k, v);
  }
  const url = qs.toString() ? path + "?" + qs.toString() : path;
  try {
    return await api.request(url);
  } catch (e) {
    if (e instanceof TypeError && e.message.includes("fetch")) {
      throw new Error("Unable to connect to server");
    }
    if (e.status === 401 || e.status === 403) {
      throw new Error(
        "AUTH_REQUIRED: " + (e.message || "Super Admin access required"),
      );
    }
    throw e;
  }
}
async function apiPost(path, body) {
  try {
    return await api.request(path, {
      method: "POST",
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e instanceof TypeError && e.message.includes("fetch")) {
      throw new Error("Unable to connect to server");
    }
    if (e.status === 401 || e.status === 403) {
      throw new Error(
        "AUTH_REQUIRED: " + (e.message || "Super Admin access required"),
      );
    }
    throw e;
  }
}
async function apiPatch(path, body) {
  try {
    return await api.request(path, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e instanceof TypeError && e.message.includes("fetch")) {
      throw new Error("Unable to connect to server");
    }
    if (e.status === 401 || e.status === 403) {
      throw new Error(
        "AUTH_REQUIRED: " + (e.message || "Super Admin access required"),
      );
    }
    throw e;
  }
}
async function apiDel(path) {
  try {
    return await api.request(path, { method: "DELETE" });
  } catch (e) {
    if (e instanceof TypeError && e.message.includes("fetch")) {
      throw new Error("Unable to connect to server");
    }
    if (e.status === 401 || e.status === 403) {
      throw new Error(
        "AUTH_REQUIRED: " + (e.message || "Super Admin access required"),
      );
    }
    throw e;
  }
}

// ---------- Auth / Role guard ----------
// The role is verified with the backend (GET /api/auth/me); localStorage is
// not trusted. Signed-out visitors go to sign-in, other roles to their own
// dashboard. The backend still enforces superadmin on every API route.
async function requireSuperAdmin() {
  let usr;
  try {
    usr = await requireRole(["superadmin"], "superadmin.html");
  } catch (e) {
    showErrorMsg(els.content, "Unable to connect to server");
    return false;
  }
  if (!usr) return false;
  state.token = session.getToken();
  state.user = usr;
  if (els.userBadge)
    els.userBadge.textContent = usr.name ? usr.name : "Super Admin";
  return true;
}

// ---------- Activity logging ----------
async function logActivity(type, description) {
  try {
    // Best-effort: fire and forget via backend mutation endpoints already log.
    // This helper is kept for future client-side logging if needed.
  } catch (e) {}
}

// ---------- Navigation ----------
function renderNav() {
  $$(".sa-nav-item").forEach((item) => {
    const sec = item.getAttribute("data-section");
    if (sec === state.section) {
      item.classList.add("sa-active");
      item.setAttribute("aria-current", "page");
    } else {
      item.classList.remove("sa-active");
      item.removeAttribute("aria-current");
    }
  });
  if (els.pageTitle) {
    const map = {
      dashboard: "Dashboard",
      users: "User Management",
      workers: "Worker Management",
      admins: "Admin Management",
      pickups: "Pickup Management",
      areas: "Area Management",
      reports: "Reports & Analytics",
      profile: "My Profile",
    };
    els.pageTitle.textContent = map[state.section] || "Dashboard";
  }
  els.content.scrollTop = 0;
}

function navigate(section) {
  state.section = section;
  renderNav();
  renderSection(section);
}

$$(".sa-nav-item").forEach((item) => {
  item.addEventListener("click", (e) => {
    e.preventDefault();
    const sec = item.getAttribute("data-section");
    if (sec === "logout") {
      handleLogout();
      return;
    }
    navigate(sec);
    if (els.sidebar.classList.contains("sa-open")) {
      els.sidebar.classList.remove("sa-open");
    }
  });
});

els.menuToggle.addEventListener("click", () => {
  els.sidebar.classList.toggle("sa-open");
});

// Close sidebar when clicking a nav item on mobile
window.addEventListener("resize", () => {
  if (window.innerWidth > 768) els.sidebar.classList.remove("sa-open");
});

// ---------- Logout ----------
async function handleLogout() {
  try {
    await api.logout();
  } catch (e) {}
  session.clear();
  session.clearUser();
  toast("Logged out.");
  setTimeout(() => {
    window.location.href = "index.html";
  }, 600);
}
els.logout.addEventListener("click", (e) => {
  e.preventDefault();
  handleLogout();
});

// ---------- Modal ----------
function openModal(title, html, onSubmit) {
  const overlay = els.modalOverlay;
  const body = els.modalBody;
  overlay.hidden = false;
  body.innerHTML =
    '<h3 style="margin:0 0 12px 0;font-size:1rem;color:var(--color-primary-dark);">' +
    esc(title) +
    "</h3>" +
    html;
  if (onSubmit) {
    const form = body.querySelector("form");
    if (form) {
      const once = (ev) => {
        ev.preventDefault();
        const data = Object.fromEntries(new FormData(form));
        setButtonLoading(form.querySelector("button[type=submit]"), true);
        Promise.resolve(onSubmit(data))
          .then(() => {
            setButtonLoading(form.querySelector("button[type=submit]"), false);
            closeModal();
          })
          .catch((err) => {
            setButtonLoading(form.querySelector("button[type=submit]"), false);
            toast(err.message || "Operation failed.", "error");
          });
      };
      form.removeEventListener("submit", once);
      form.addEventListener("submit", once);
    }
  }
}
function closeModal() {
  els.modalOverlay.hidden = true;
}
els.modalClose.addEventListener("click", closeModal);
els.modalOverlay.addEventListener("click", (e) => {
  if (e.target === els.modalOverlay) closeModal();
});

// ---------- Confirm dialog ----------
function confirmAction(message, onYes) {
  if (!window.confirm(message)) return;
  onYes();
}

// ---------- Section: Dashboard ----------
async function renderDashboard() {
  showLoading(els.content);
  try {
    const stats = await apiGet(API + "/stats");
    const activityLogs = await apiGet(API + "/activity", { limit: 8 });

    const cards = [
      {
        key: "users",
        title: "Total Registered Users",
        value: stats.totalUsers,
        subtitle: stats.activeUsers + " active users",
        icon: "users",
        iconColor: "var(--color-primary-light)",
        accent: "var(--color-primary-light)",
        accentText: "var(--color-primary-dark)",
      },
      {
        key: "workers",
        title: "Total Registered Workers",
        value: stats.totalWorkers,
        subtitle: stats.activeWorkers + " active workers",
        icon: "briefcase",
        iconColor: "var(--color-accent)",
        accent: "var(--color-accent)",
        accentText: "var(--color-primary-dark)",
      },
      {
        key: "admins",
        title: "Total Administrators",
        value: stats.totalAdmins + stats.totalSuperAdmins,
        subtitle: "Including Super Admin",
        icon: "shield",
        iconColor: "rgba(2, 136, 209, 0.15)",
        accent: "rgba(2, 136, 209, 0.12)",
        accentText: "#0288d1",
      },
      {
        key: "totalPickups",
        title: "Total Pickup Requests",
        value: stats.totalPickups,
        subtitle: "",
        icon: "truck",
        iconColor: "rgba(115, 128, 113, 0.15)",
        accent: "rgba(115, 128, 113, 0.12)",
        accentText: "var(--color-secondary)",
      },
      {
        key: "pendingPickups",
        title: "Pending Pickup Requests",
        value: stats.pendingPickups,
        subtitle: "Awaiting collection",
        icon: "clock",
        iconColor: "rgba(239, 108, 0, 0.15)",
        accent: "rgba(239, 108, 0, 0.12)",
        accentText: "#ef6c00",
      },
      {
        key: "completedPickups",
        title: "Completed Pickups",
        value: stats.completedPickups,
        subtitle: "Successfully collected",
        icon: "checkCircle",
        iconColor: "rgba(46, 125, 50, 0.15)",
        accent: "rgba(46, 125, 50, 0.12)",
        accentText: "#2e7d32",
      },
    ];

    let html = `
      <div class="sa-kpi-grid">${cards
        .map(
          (c) => `
        <article class="sa-kpi-card" data-key="${esc(c.key)}" style="--accent: ${c.accent}; --accent-text: ${c.accentText};">
          <header class="sa-kpi-header">
            <h3 class="sa-kpi-title">${esc(c.title)}</h3>
            <div class="sa-kpi-icon" style="background: ${c.iconColor}; color: ${c.accentText};">
              ${icon(c.icon)}
            </div>
          </header>
          <div class="sa-kpi-value">${esc(c.value.toLocaleString())}</div>
          ${c.subtitle ? `<div class="sa-kpi-subtitle">${esc(c.subtitle)}</div>` : ""}
        </article>
      `,
        )
        .join("")}</div>

      <div class="sa-section-row">
        <div class="sa-card sa-half">
          <div class="sa-card-head">
            <h2>Recent Activity</h2>
          </div>
          <div class="sa-activity-list" id="saDashActivity"></div>
        </div>
        <div class="sa-card sa-half">
          <div class="sa-card-head">
            <h2>Quick Actions</h2>
          </div>
          <div class="sa-quick-actions" id="saDashQuick"></div>
        </div>
      </div>
    `;
    els.content.innerHTML = html;

    // Recent activity
    const actList = $("#saDashActivity");
    if (activityLogs && activityLogs.logs && activityLogs.logs.length) {
      actList.innerHTML = activityLogs.logs
        .map(
          (a) => `
        <div class="sa-activity-item">
          <div class="sa-activity-meta">
            <span class="sa-activity-type">${esc(a.activity_type)}</span>
            <span class="sa-activity-time">${fmtDateTime(a.created_at)}</span>
          </div>
          <div class="sa-activity-desc">${esc(a.description)}</div>
          ${a.actor_name ? '<div class="sa-activity-actor">by ' + esc(a.actor_name) + "</div>" : ""}
        </div>
      `,
        )
        .join("");
    } else {
      actList.innerHTML =
        '<div class="sa-empty"><p>No recent activity.</p></div>';
    }

    // Quick actions
    const quick = $("#saDashQuick");
    quick.innerHTML = `
      <button class="sa-btn sa-btn-dark sa-btn-full" onclick="appNavigate('admins')"><span class="sa-q-icon">+</span> Add New Admin</button>
      <button class="sa-btn sa-btn-dark sa-btn-full" onclick="appNavigate('users')"><span class="sa-q-icon">U</span> View All Users</button>
      <button class="sa-btn sa-btn-dark sa-btn-full" onclick="appNavigate('workers')"><span class="sa-q-icon">W</span> View All Workers</button>
      <button class="sa-btn sa-btn-dark sa-btn-full" onclick="appNavigate('pickups')"><span class="sa-q-icon">P</span> View Pickup Requests</button>
      <button class="sa-btn sa-btn-dark sa-btn-full" onclick="appNavigate('areas')"><span class="sa-q-icon">A</span> Manage Service Areas</button>
      <button class="sa-btn sa-btn-dark sa-btn-full" onclick="appNavigate('reports')"><span class="sa-q-icon">R</span> View Reports</button>
    `;
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load dashboard.");
  }
}

window.appNavigate = navigate;

// ---------- Section: Users ----------
async function renderUsers() {
  showLoading(els.content);
  const f = state.filters.users;
  try {
    const response = await apiGet(API + "/users", {
      search: f.search,
      status: f.status,
      page: state.page.users,
      limit: 10,
    });
    const users = response.users || [];

    let html = `
      <div class="sa-section-head">
        <h2>User Management</h2>
        <button class="sa-btn sa-btn-dark" onclick="appToggleUserFilter()">Filters</button>
      </div>
      <div class="sa-filter-bar" id="saUserFilterBar" style="display:none;">
        <input type="text" id="saUserSearch" placeholder="Search name, email, phone" value="${esc(f.search)}" />
        <select id="saUserStatus"><option value="">All</option><option value="active" ${f.status === "active" ? "selected" : ""}>Active</option><option value="inactive" ${f.status === "inactive" ? "selected" : ""}>Inactive</option><option value="pending" ${f.status === "pending" ? "selected" : ""}>Pending</option></select>
        <button class="sa-btn sa-btn-dark" onclick="appApplyUserFilter()">Apply</button>
        <button class="sa-btn sa-btn-outline" onclick="appResetUserFilter()">Reset</button>
      </div>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr>
            <th>User ID</th><th>Full Name</th><th>Email Address</th><th>Phone Number</th><th>Registration Date</th><th>Account Status</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${
              users
                .map(
                  (u) => `
              <tr>
                <td>#${esc(u.id)}</td>
                <td>${esc(u.name)}</td>
                <td>${esc(u.email)}</td>
                <td>${esc(u.phone) || "—"}</td>
                <td>${fmtDate(u.created_at)}</td>
                <td><span class="sa-badge ${u.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${u.is_active ? "Active" : "Inactive"}</span></td>
                <td>
                  <div class="sa-action-group">
                    <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appViewUser(${u.id})">View</button>
                    <button class="sa-btn sa-btn-sm ${u.is_active ? "sa-btn-danger" : "sa-btn-success"}" onclick="appToggleUser(${u.id}, ${u.is_active ? 0 : 1})">${u.is_active ? "Deactivate" : "Activate"}</button>
                  </div>
                </td>
              </tr>
            `,
                )
                .join("") ||
              `<tr><td colspan="7"><div class="sa-empty"><p>No users found.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      ${renderPagination("users", { pages: response.pages || 1, total: response.total || 0 })}
    `;
    els.content.innerHTML = html;
    wireFilter("user", f);
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load users.");
  }
}

async function appViewUser(id) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  try {
    const user = await apiGet(API + "/users/" + id);
    // Fetch pickups for this user via existing endpoint
    let pickups = [];
    try {
      const pk = await api.request("/api/pickups?user_id=" + id);
      pickups = Array.isArray(pk) ? pk : [];
    } catch (e) {}
    const rows = pickups
      .map(
        (p) => `
      <tr><td>${esc(p.id)}</td><td>${esc(p.waste_type)}</td><td>${fmtDate(p.pickup_date)}</td><td><span class="sa-badge sa-badge-${p.status}">${esc(p.status)}</span></td><td>Rs. ${esc(p.price)}</td></tr>
    `,
      )
      .join("");
    els.modalBody.innerHTML = `
      <h3 style="margin:0 0 12px 0;">User Profile</h3>
      <div class="sa-profile-grid">
        <div><b>ID</b><span>#${esc(user.id)}</span></div>
        <div><b>Name</b><span>${esc(user.name)}</span></div>
        <div><b>Email</b><span>${esc(user.email)}</span></div>
        <div><b>Phone</b><span>${esc(user.phone) || "—"}</span></div>
        <div><b>Role</b><span>${esc(user.role)}</span></div>
        <div><b>Status</b><span class="sa-badge ${user.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${user.is_active ? "Active" : "Inactive"}</span></div>
        <div><b>Address</b><span>${esc(user.address) || "—"}</span></div>
        <div><b>District</b><span>${esc(user.district) || "—"}</span></div>
        <div><b>Created</b><span>${fmtDate(user.created_at)}</span></div>
      </div>
      <h3 style="margin:16px 0 8px 0;">Pickup History</h3>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr><th>Booking ID</th><th>Waste Type</th><th>Pickup Date</th><th>Status</th><th>Amount</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5"><div class="sa-empty" style="padding:8px;"><p>No pickups.</p></div></td></tr>'}</tbody>
        </table>
      </div>
    `;
  } catch (e) {
    els.modalBody.innerHTML =
      '<p style="color:var(--color-danger);">Failed to load user.</p>';
  }
}
window.appViewUser = appViewUser;

async function appToggleUser(id, isActive) {
  confirmAction(
    isActive ? "Deactivate this account?" : "Activate this account?",
    async () => {
      try {
        await apiPatch(API + "/users/" + id, { is_active: isActive });
        toast(isActive ? "Account activated." : "Account deactivated.");
        renderUsers();
      } catch (e) {
        toast(e.message || "Failed.", "error");
      }
    },
  );
}
window.appToggleUser = appToggleUser;

function appToggleUserFilter() {
  const bar = $("#saUserFilterBar");
  bar.style.display = bar.style.display === "none" ? "block" : "none";
}
window.appToggleUserFilter = appToggleUserFilter;

function appApplyUserFilter() {
  state.filters.users.search = $("#saUserSearch").value;
  state.filters.users.status = $("#saUserStatus").value;
  state.page.users = 1;
  renderUsers();
}
window.appApplyUserFilter = appApplyUserFilter;

function appResetUserFilter() {
  state.filters.users = { search: "", status: "" };
  state.page.users = 1;
  renderUsers();
}
window.appResetUserFilter = appResetUserFilter;

function wireFilter(prefix, f) {
  const sel = $(
    "#sa" + prefix.charAt(0).toUpperCase() + prefix.slice(1) + "Search",
  );
  const ssel = $(
    "#sa" + prefix.charAt(0).toUpperCase() + prefix.slice(1) + "Status",
  );
  const renderFn = {
    user: renderUsers,
    worker: renderWorkers,
    admin: renderAdmins,
    pickup: renderPickups,
  }[prefix];
  if (sel)
    sel.oninput = () => {
      f.search = sel.value;
    };
  if (ssel)
    ssel.onchange = () => {
      f.status = ssel.value;
      state.page[prefix] = 1;
      if (renderFn) renderFn();
    };
}

// ---------- Pagination ----------
function renderPagination(key, data) {
  const page = state.page[key];
  const pages = data.pages || 1;
  const total = data.total || 0;
  if (pages <= 1) return "";
  return `
    <div class="sa-pagination">
      <button class="sa-btn sa-btn-sm sa-btn-outline" ${page <= 1 ? "disabled" : ""} onclick="appPrevPage('${key}')">Prev</button>
      <span>Page ${page} of ${pages} (${total} total)</span>
      <button class="sa-btn sa-btn-sm sa-btn-outline" ${page >= pages ? "disabled" : ""} onclick="appNextPage('${key}')">Next</button>
    </div>
  `;
}
window.appPrevPage = function (key) {
  if (state.page[key] > 1) {
    state.page[key]--;
    renderSection(state.section);
  }
};
window.appNextPage = function (key) {
  state.page[key]++;
  renderSection(state.section);
};

// ---------- Section: Workers ----------
async function renderWorkers() {
  showLoading(els.content);
  const f = state.filters.workers;
  try {
    const response = await apiGet(API + "/workers", {
      search: f.search,
      status: f.status,
      page: state.page.workers,
      limit: 10,
    });
    const workers = response.workers || [];

    let html = `
      <div class="sa-section-head">
        <h2>Worker Management</h2>
        <button class="sa-btn sa-btn-dark" onclick="appOpenCreateWorker()">Add New Worker</button>
        <button class="sa-btn sa-btn-dark" onclick="appToggleWorkerFilter()">Filters</button>
      </div>
      <div class="sa-filter-bar" id="saWorkerFilterBar" style="display:none;">
        <input type="text" id="saWorkerSearch" placeholder="Search name, email, phone" value="${esc(f.search)}" />
        <select id="saWorkerStatus"><option value="">All</option><option value="active" ${f.status === "active" ? "selected" : ""}>Active</option><option value="inactive" ${f.status === "inactive" ? "selected" : ""}>Inactive</option></select>
        <button class="sa-btn sa-btn-dark" onclick="appApplyWorkerFilter()">Apply</button>
        <button class="sa-btn sa-btn-outline" onclick="appResetWorkerFilter()">Reset</button>
      </div>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr>
            <th>Worker ID</th><th>Full Name</th><th>Email Address</th><th>Phone Number</th><th>Assigned Area</th><th>Registration Date</th><th>Account Status</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${
              workers
                .map(
                  (w) => `
              <tr>
                <td>#${esc(w.id)}</td>
                <td>${esc(w.name)}</td>
                <td>${esc(w.email)}</td>
                <td>${esc(w.phone) || "—"}</td>
                <td>${esc(w.district) || "—"}</td>
                <td>${fmtDate(w.created_at)}</td>
                <td><span class="sa-badge ${w.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${w.is_active ? "Active" : "Inactive"}</span></td>
                <td>
                  <div class="sa-action-group">
                    <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appViewWorker(${w.id})">View</button>
                    <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appEditWorker(${w.id})">Edit</button>
                    <button class="sa-btn sa-btn-sm ${w.is_active ? "sa-btn-danger" : "sa-btn-success"}" onclick="appToggleWorker(${w.id}, ${w.is_active ? 0 : 1})">${w.is_active ? "Deactivate" : "Activate"}</button>
                  </div>
                </td>
              </tr>
            `,
                )
                .join("") ||
              `<tr><td colspan="8"><div class="sa-empty"><p>No workers found.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      ${renderPagination("workers", { pages: response.pages || 1, total: response.total || 0 })}
    `;
    els.content.innerHTML = html;
    wireFilter("worker", f);
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load workers.");
  }
}

async function appOpenCreateWorker() {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  let areas = [];
  try {
    areas = (await apiGet(API + "/areas")) || [];
  } catch (e) {
    areas = [];
  }
  const areaOpts = areas
    .filter((a) => a.is_active)
    .map((a) => '<option value="' + esc(a.name) + '">' + esc(a.name) + "</option>")
    .join("");
  els.modalBody.innerHTML = `
    <h3 style="margin:0 0 12px 0;">Create New Worker</h3>
    <form id="saCreateWorkerForm" novalidate>
      <div class="sa-form-grid">
        <label><span>Full Name</span><input type="text" name="name" required minlength="2" maxlength="100" autocomplete="off" /></label>
        <label><span>Email Address</span><input type="email" name="email" required maxlength="254" autocomplete="off" /></label>
        <label><span>Phone Number</span><input type="tel" name="phone" required pattern="\\+?[0-9][0-9 \\-]{6,18}" /></label>
        <label><span>Assigned Area</span><select name="district"><option value="">Not assigned</option>${areaOpts}</select></label>
        <label><span>Password</span><input type="password" name="password" required minlength="8" maxlength="128" autocomplete="new-password" /></label>
        <label><span>Confirm Password</span><input type="password" name="confirm_password" required minlength="8" maxlength="128" autocomplete="new-password" /></label>
      </div>
      <p id="saCreateWorkerError" style="color:var(--color-danger);margin:0 0 12px 0;" hidden></p>
      <button type="submit" class="sa-btn sa-btn-dark">Create Worker</button>
    </form>
  `;
  const form = $("#saCreateWorkerForm");
  const errEl = $("#saCreateWorkerError");
  const showErr = (msg) => {
    errEl.textContent = msg;
    errEl.hidden = false;
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const data = Object.fromEntries(new FormData(form));
    data.name = (data.name || "").trim();
    data.email = (data.email || "").trim();
    data.phone = (data.phone || "").trim();
    if (!data.name || !data.email || !data.phone || !data.password || !data.confirm_password) {
      showErr("Please fill in all required fields.");
      return;
    }
    if (!form.checkValidity()) {
      const bad = form.querySelector(":invalid");
      showErr("Please check the " + (bad && bad.closest("label") ? bad.closest("label").textContent.trim() : "form") + " field.");
      return;
    }
    if (data.password !== data.confirm_password) {
      showErr("Passwords do not match.");
      return;
    }
    const btn = form.querySelector("button[type=submit]");
    setButtonLoading(btn, true);
    try {
      const res = await apiPost(API + "/workers", data);
      toast((res && res.message ? res.message : "Worker account created") + ". They can now sign in.");
      closeModal();
      state.page.workers = 1;
      renderWorkers();
    } catch (err) {
      setButtonLoading(btn, false);
      showErr(String(err.message || "Could not create the worker.").replace(/^AUTH_REQUIRED: /, ""));
    }
  };
}
window.appOpenCreateWorker = appOpenCreateWorker;

async function appViewWorker(id) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  try {
    const w = await apiGet(API + "/workers/" + id);
    let pickups = [];
    try {
      const pk = await api.request("/api/pickups?assigned_collector_id=" + id);
      pickups = Array.isArray(pk) ? pk : [];
    } catch (e) {}
    const rows = pickups
      .map(
        (p) => `
      <tr><td>${esc(p.id)}</td><td>${esc(p.name)}</td><td>${fmtDate(p.pickup_date)}</td><td><span class="sa-badge sa-badge-${p.status}">${esc(p.status)}</span></td><td>Rs. ${esc(p.price)}</td></tr>
    `,
      )
      .join("");
    els.modalBody.innerHTML = `
      <h3 style="margin:0 0 12px 0;">Worker Profile</h3>
      <div class="sa-profile-grid">
        <div><b>ID</b><span>#${esc(w.id)}</span></div>
        <div><b>Name</b><span>${esc(w.name)}</span></div>
        <div><b>Email</b><span>${esc(w.email)}</span></div>
        <div><b>Phone</b><span>${esc(w.phone) || "—"}</span></div>
        <div><b>Area / District</b><span>${esc(w.district) || "—"}</span></div>
        <div><b>Vehicle</b><span>${esc(w.vehicle_number) || "—"}</span></div>
        <div><b>Availability</b><span>${esc(w.availability) || "—"}</span></div>
        <div><b>Status</b><span class="sa-badge ${w.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${w.is_active ? "Active" : "Inactive"}</span></div>
        <div><b>Created</b><span>${fmtDate(w.created_at)}</span></div>
      </div>
      <h3 style="margin:16px 0 8px 0;">Assigned Pickups</h3>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr><th>Booking ID</th><th>Customer</th><th>Date</th><th>Status</th><th>Amount</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5"><div class="sa-empty" style="padding:8px;"><p>No assigned pickups.</p></div></td></tr>'}</tbody>
        </table>
      </div>
    `;
  } catch (e) {
    els.modalBody.innerHTML =
      '<p style="color:var(--color-danger);">Failed to load worker.</p>';
  }
}
window.appViewWorker = appViewWorker;

async function appEditWorker(id) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  try {
    const w = await apiGet(API + "/workers/" + id);
    const areas = await apiGet(API + "/areas");
    const areaOpts = (areas || [])
      .map(
        (a) =>
          '<option value="' + esc(a.name) + '">' + esc(a.name) + "</option>",
      )
      .join("");
    els.modalBody.innerHTML = `
      <h3 style="margin:0 0 12px 0;">Edit Worker</h3>
      <form id="saEditWorkerForm">
        <div class="sa-form-grid">
          <label><span>Name</span><input type="text" name="name" value="${esc(w.name)}" required /></label>
          <label><span>Email</span><input type="email" name="email" value="${esc(w.email)}" required /></label>
          <label><span>Phone</span><input type="tel" name="phone" value="${esc(w.phone) || ""}" /></label>
          <label><span>Vehicle Number</span><input type="text" name="vehicle_number" value="${esc(w.vehicle_number) || ""}" /></label>
          <label><span>Area / District</span><select name="district">${areaOpts}<option value="">None</option></select></label>
          <label><span>Availability</span><select name="availability"><option value="available" ${w.availability === "available" ? "selected" : ""}>Available</option><option value="busy" ${w.availability === "busy" ? "selected" : ""}>Busy</option><option value="offline" ${w.availability === "offline" ? "selected" : ""}>Offline</option></select></label>
          <label><span>Status</span><select name="is_active"><option value="1" ${w.is_active ? "selected" : ""}>Active</option><option value="0" ${!w.is_active ? "selected" : ""}>Inactive</option></select></label>
        </div>
        <button type="submit" class="sa-btn sa-btn-dark">Save Changes</button>
      </form>
    `;
    const form = $("#saEditWorkerForm");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      data.is_active = data.is_active === "1";
      try {
        await apiPatch(API + "/workers/" + id, data);
        toast("Worker updated.");
        closeModal();
        renderWorkers();
      } catch (err) {
        toast(err.message || "Failed.", "error");
      }
    };
  } catch (e) {
    els.modalBody.innerHTML =
      '<p style="color:var(--color-danger);">Failed to load worker.</p>';
  }
}
window.appEditWorker = appEditWorker;

async function appToggleWorker(id, isActive) {
  confirmAction(
    isActive ? "Activate this worker?" : "Deactivate this worker?",
    async () => {
      try {
        await apiPatch(API + "/workers/" + id, { is_active: isActive });
        toast(isActive ? "Worker activated." : "Worker deactivated.");
        renderWorkers();
      } catch (e) {
        toast(e.message || "Failed.", "error");
      }
    },
  );
}
window.appToggleWorker = appToggleWorker;

function appToggleWorkerFilter() {
  const bar = $("#saWorkerFilterBar");
  bar.style.display = bar.style.display === "none" ? "block" : "none";
}
window.appToggleWorkerFilter = appToggleWorkerFilter;

function appApplyWorkerFilter() {
  state.filters.workers.search = $("#saWorkerSearch").value;
  state.filters.workers.status = $("#saWorkerStatus").value;
  state.page.workers = 1;
  renderWorkers();
}
window.appApplyWorkerFilter = appApplyWorkerFilter;

function appResetWorkerFilter() {
  state.filters.workers = { search: "", status: "" };
  state.page.workers = 1;
  renderWorkers();
}
window.appResetWorkerFilter = appResetWorkerFilter;

// ---------- Section: Admins ----------
async function renderAdmins() {
  showLoading(els.content);
  const f = state.filters.admins;
  try {
    const response = await apiGet(API + "/admins", {
      search: f.search,
      status: f.status,
      page: state.page.admins,
      limit: 10,
    });
    const admins = response.admins || [];

    let html = `
      <div class="sa-section-head">
        <h2>Admin Management</h2>
        <button class="sa-btn sa-btn-dark" onclick="appOpenCreateAdmin()">Add New Admin</button>
        <button class="sa-btn sa-btn-dark" onclick="appToggleAdminFilter()">Filters</button>
      </div>
      <div class="sa-filter-bar" id="saAdminFilterBar" style="display:none;">
        <input type="text" id="saAdminSearch" placeholder="Search name, email, phone" value="${esc(f.search)}" />
        <select id="saAdminStatus"><option value="">All</option><option value="active" ${f.status === "active" ? "selected" : ""}>Active</option><option value="inactive" ${f.status === "inactive" ? "selected" : ""}>Inactive</option></select>
        <button class="sa-btn sa-btn-dark" onclick="appApplyAdminFilter()">Apply</button>
        <button class="sa-btn sa-btn-outline" onclick="appResetAdminFilter()">Reset</button>
      </div>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr>
            <th>Admin ID</th><th>Full Name</th><th>Email Address</th><th>Phone Number</th><th>Role</th><th>Created Date</th><th>Account Status</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${
              admins
                .map(
                  (a) => `
              <tr>
                <td>#${esc(a.id)}</td>
                <td>${esc(a.name)}</td>
                <td>${esc(a.email)}</td>
                <td>${esc(a.phone) || "—"}</td>
                <td>${esc(a.role)}</td>
                <td>${fmtDate(a.created_at)}</td>
                <td><span class="sa-badge ${a.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${a.is_active ? "Active" : "Inactive"}</span></td>
                <td>
                  <div class="sa-action-group">
                    <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appEditAdmin(${a.id})">Edit</button>
                    <button class="sa-btn sa-btn-sm ${a.is_active ? "sa-btn-danger" : "sa-btn-success"}" onclick="appToggleAdmin(${a.id}, ${a.is_active ? 0 : 1})">${a.is_active ? "Deactivate" : "Activate"}</button>
                  </div>
                </td>
              </tr>
            `,
                )
                .join("") ||
              `<tr><td colspan="8"><div class="sa-empty"><p>No administrators found.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      ${renderPagination("admins", { pages: response.pages || 1, total: response.total || 0 })}
    `;
    els.content.innerHTML = html;
    wireFilter("admin", f);
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load administrators.");
  }
}

async function appOpenCreateAdmin() {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  els.modalBody.innerHTML = `
    <h3 style="margin:0 0 12px 0;">Create New Administrator</h3>
    <form id="saCreateAdminForm">
      <div class="sa-form-grid">
        <label><span>Full Name</span><input type="text" name="name" required /></label>
        <label><span>Email</span><input type="email" name="email" required /></label>
        <label><span>Phone</span><input type="tel" name="phone" /></label>
        <label><span>Password</span><input type="password" name="password" required minlength="8" /></label>
        <label><span>Address</span><input type="text" name="address" /></label>
        <label><span>District</span><input type="text" name="district" /></label>
        <label><span>Role</span><select name="role"><option value="admin">Administrator</option></select></label>
      </div>
      <button type="submit" class="sa-btn sa-btn-dark">Create Admin</button>
    </form>
  `;
  const form = $("#saCreateAdminForm");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const data = Object.fromEntries(fd);
    try {
      await apiPost(API + "/admins", data);
      toast("Administrator created.");
      closeModal();
      renderAdmins();
    } catch (err) {
      toast(err.message || "Failed.", "error");
    }
  };
}
window.appOpenCreateAdmin = appOpenCreateAdmin;

async function appEditAdmin(id) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  try {
    const a = await apiGet(API + "/admins/" + id);
    if (a.role === "superadmin") {
      els.modalBody.innerHTML =
        '<h3>Super Admin</h3><p>Super Admin accounts cannot be modified from here.</p><button class="sa-btn sa-btn-dark" onclick="closeModal()">OK</button>';
      return;
    }
    els.modalBody.innerHTML = `
      <h3 style="margin:0 0 12px 0;">Edit Administrator</h3>
      <form id="saEditAdminForm">
        <div class="sa-form-grid">
          <label><span>Full Name</span><input type="text" name="name" value="${esc(a.name)}" required /></label>
          <label><span>Email</span><input type="email" name="email" value="${esc(a.email)}" required /></label>
          <label><span>Phone</span><input type="tel" name="phone" value="${esc(a.phone) || ""}" /></label>
          <label><span>Address</span><input type="text" name="address" value="${esc(a.address) || ""}" /></label>
          <label><span>District</span><input type="text" name="district" value="${esc(a.district) || ""}" /></label>
          <label><span>Role</span><select name="role"><option value="admin" ${a.role === "admin" ? "selected" : ""}>Administrator</option></select></label>
          <label><span>Status</span><select name="is_active"><option value="1" ${a.is_active ? "selected" : ""}>Active</option><option value="0" ${!a.is_active ? "selected" : ""}>Inactive</option></select></label>
        </div>
        <button type="submit" class="sa-btn sa-btn-dark">Save Changes</button>
      </form>
    `;
    const form = $("#saEditAdminForm");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      data.is_active = data.is_active === "1";
      try {
        await apiPatch(API + "/admins/" + id, data);
        toast("Administrator updated.");
        closeModal();
        renderAdmins();
      } catch (err) {
        toast(err.message || "Failed.", "error");
      }
    };
  } catch (e) {
    els.modalBody.innerHTML =
      '<p style="color:var(--color-danger);">Failed to load admin.</p>';
  }
}
window.appEditAdmin = appEditAdmin;

async function appToggleAdmin(id, isActive) {
  confirmAction(
    isActive
      ? "Deactivate this administrator?"
      : "Activate this administrator?",
    async () => {
      try {
        await apiPatch(API + "/admins/" + id, { is_active: isActive });
        toast(
          isActive ? "Administrator activated." : "Administrator deactivated.",
        );
        renderAdmins();
      } catch (e) {
        toast(e.message || "Failed.", "error");
      }
    },
  );
}
window.appToggleAdmin = appToggleAdmin;

function appToggleAdminFilter() {
  const bar = $("#saAdminFilterBar");
  bar.style.display = bar.style.display === "none" ? "block" : "none";
}
window.appToggleAdminFilter = appToggleAdminFilter;

function appApplyAdminFilter() {
  state.filters.admins.search = $("#saAdminSearch").value;
  state.filters.admins.status = $("#saAdminStatus").value;
  state.page.admins = 1;
  renderAdmins();
}
window.appApplyAdminFilter = appApplyAdminFilter;

function appResetAdminFilter() {
  state.filters.admins = { search: "", status: "" };
  state.page.admins = 1;
  renderAdmins();
}
window.appResetAdminFilter = appResetAdminFilter;

// ---------- Section: Pickups ----------
async function renderPickups() {
  showLoading(els.content);
  const f = state.filters.pickups;
  try {
    const response = await apiGet(API + "/pickups", {
      search: f.search,
      status: f.status,
      category: f.category,
      page: state.page.pickups,
      limit: 10,
    });
    const pickups = response.pickups || [];

    let html = `
      <div class="sa-section-head">
        <h2>Pickup Management</h2>
        <button class="sa-btn sa-btn-dark" onclick="appTogglePickupFilter()">Filters</button>
      </div>
      <div class="sa-filter-bar" id="saPickupFilterBar" style="display:none;">
        <input type="text" id="saPickupSearch" placeholder="Search booking ID or customer" value="${esc(f.search)}" />
        <select id="saPickupStatus"><option value="">All Status</option><option value="pending" ${f.status === "pending" ? "selected" : ""}>Pending</option><option value="approved" ${f.status === "approved" ? "selected" : ""}>Approved</option><option value="scheduled" ${f.status === "scheduled" ? "selected" : ""}>Scheduled</option><option value="collected" ${f.status === "collected" ? "selected" : ""}>Collected</option><option value="completed" ${f.status === "completed" ? "selected" : ""}>Completed</option><option value="cancelled" ${f.status === "cancelled" ? "selected" : ""}>Cancelled</option></select>
        <select id="saPickupCategory"><option value="">All Categories</option></select>
        <input type="date" id="saPickupDate" value="${esc(f.date)}" />
        <button class="sa-btn sa-btn-dark" onclick="appApplyPickupFilter()">Apply</button>
        <button class="sa-btn sa-btn-outline" onclick="appResetPickupFilter()">Reset</button>
      </div>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr>
            <th>Booking ID</th><th>Customer Name</th><th>Waste Category</th><th>Bag Quantity</th><th>Pickup Address</th><th>Assigned Worker</th><th>Booking Date</th><th>Scheduled Date</th><th>Total Amount</th><th>Pickup Status</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${
              pickups
                .map((p) => {
                  const workerName = p.assigned_collector_id
                    ? "Worker #" + esc(p.assigned_collector_id)
                    : "Unassigned";
                  return `<tr>
                <td>${esc(p.id)}</td>
                <td>${esc(p.name)}</td>
                <td>${esc(p.waste_type)}</td>
                <td>${esc(p.quantity)}</td>
                <td>${esc(p.pickup_address || p.address)}</td>
                <td>${workerName}</td>
                <td>${fmtDate(p.date || p.pickup_date)}</td>
                <td>${fmtDate(p.pickup_date)}</td>
                <td>Rs. ${esc(p.price)}</td>
                <td><span class="sa-badge sa-badge-${p.status}">${esc(p.status)}</span></td>
                <td>
                  <div class="sa-action-group">
                    <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appViewPickup('${esc(p.id)}')">View</button>
                    <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appEditPickup('${esc(p.id)}')">Edit</button>
                  </div>
                </td>
              </tr>`;
                })
                .join("") ||
              `<tr><td colspan="11"><div class="sa-empty"><p>No pickup requests found.</p></div></td></tr>`
            }
          </tbody>
        </table>
      </div>
      ${renderPagination("pickups", { pages: response.pages || 1, total: response.total || 0 })}
    `;
    els.content.innerHTML = html;
    // populate categories
    try {
      const cats = await api.request("/api/categories");
      const sel = $("#saPickupCategory");
      if (sel && cats) {
        sel.innerHTML =
          '<option value="">All Categories</option>' +
          cats
            .map(
              (c) =>
                '<option value="' +
                esc(c.name) +
                '">' +
                esc(c.name) +
                "</option>",
            )
            .join("");
        if (f.category) sel.value = f.category;
      }
    } catch (e) {}
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load pickups.");
  }
}

async function appViewPickup(id) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  try {
    const p = await api.request("/api/pickups/" + encodeURIComponent(id));
    const hist = await api.request(
      "/api/pickups/" + encodeURIComponent(id) + "/status_history",
    );
    const rows = (hist || [])
      .map(
        (h) => `
      <tr><td>${fmtDateTime(h.updated_at)}</td><td>${esc(h.previous_status)} → ${esc(h.new_status)}</td><td>${esc(h.remarks)}</td><td>${esc(h.updated_by)}</td></tr>
    `,
      )
      .join("");
    els.modalBody.innerHTML = `
      <h3 style="margin:0 0 12px 0;">Pickup Details</h3>
      <div class="sa-profile-grid">
        <div><b>Booking ID</b><span>${esc(p.id)}</span></div>
        <div><b>Customer</b><span>${esc(p.name)}</span></div>
        <div><b>Phone</b><span>${esc(p.phone)}</span></div>
        <div><b>Email</b><span>${esc(p.email) || "—"}</span></div>
        <div><b>Waste Category</b><span>${esc(p.waste_type)}</span></div>
        <div><b>Quantity</b><span>${esc(p.quantity)}</span></div>
        <div><b>Address</b><span>${esc(p.pickup_address || p.address)}</span></div>
        <div><b>Area</b><span>${esc(p.area || p.district) || "—"}</span></div>
        <div><b>Booking Date</b><span>${fmtDate(p.date)}</span></div>
        <div><b>Scheduled Date</b><span>${fmtDate(p.pickup_date)}</span></div>
        <div><b>Slot</b><span>${esc(p.slot) || "—"}</span></div>
        <div><b>Total Amount</b><span>Rs. ${esc(p.price)}</span></div>
        <div><b>Status</b><span class="sa-badge sa-badge-${p.status}">${esc(p.status)}</span></div>
        <div><b>Assigned Worker</b><span>${esc(p.assigned_collector_id || "Unassigned")}</span></div>
        <div><b>Notes</b><span>${esc(p.notes) || "—"}</span></div>
      </div>
      <h3 style="margin:16px 0 8px 0;">Status History</h3>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr><th>Date</th><th>Change</th><th>Remarks</th><th>Updated By</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="4"><div class="sa-empty" style="padding:8px;"><p>No history.</p></div></td></tr>'}</tbody>
        </table>
      </div>
    `;
  } catch (e) {
    els.modalBody.innerHTML =
      '<p style="color:var(--color-danger);">Failed to load pickup.</p>';
  }
}
window.appViewPickup = appViewPickup;

async function appEditPickup(id) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  try {
    const p = await api.request("/api/pickups/" + encodeURIComponent(id));
    const workers = await apiGet(API + "/workers");
    const workerOpts = ((workers && workers.workers) || [])
      .map(
        (w) =>
          '<option value="' +
          esc(w.id) +
          '">' +
          esc(w.name) +
          " (#" +
          esc(w.id) +
          ")</option>",
      )
      .join("");
    els.modalBody.innerHTML = `
      <h3 style="margin:0 0 12px 0;">Edit Pickup</h3>
      <form id="saEditPickupForm">
        <div class="sa-form-grid">
          <label><span>Status</span><select name="status"><option value="pending" ${p.status === "pending" ? "selected" : ""}>Pending</option><option value="approved" ${p.status === "approved" ? "selected" : ""}>Approved</option><option value="scheduled" ${p.status === "scheduled" ? "selected" : ""}>Scheduled</option><option value="collected" ${p.status === "collected" ? "selected" : ""}>Collected</option><option value="completed" ${p.status === "completed" ? "selected" : ""}>Completed</option><option value="cancelled" ${p.status === "cancelled" ? "selected" : ""}>Cancelled</option></select></label>
          <label><span>Assigned Worker</span><select name="assigned_collector_id"><option value="">Unassigned</option>${workerOpts}</select></label>
          <label><span>Pickup Date</span><input type="date" name="pickup_date" value="${esc(p.pickup_date)}" /></label>
          <label><span>Slot</span><input type="text" name="slot" value="${esc(p.slot) || ""}" /></label>
          <label><span>Notes</span><textarea name="notes">${esc(p.notes || "")}</textarea></label>
          <label><span>Remarks</span><input type="text" name="remarks" placeholder="Reason for change" /></label>
        </div>
        <button type="submit" class="sa-btn sa-btn-dark">Save Changes</button>
      </form>
    `;
    const form = $("#saEditPickupForm");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      if (data.assigned_collector_id === "") delete data.assigned_collector_id;
      if (data.pickup_date === "") delete data.pickup_date;
      try {
        await apiPatch(API + "/pickups/" + id, data);
        toast("Pickup updated.");
        closeModal();
        renderPickups();
      } catch (err) {
        toast(err.message || "Failed.", "error");
      }
    };
  } catch (e) {
    els.modalBody.innerHTML =
      '<p style="color:var(--color-danger);">Failed to load pickup.</p>';
  }
}
window.appEditPickup = appEditPickup;

function appTogglePickupFilter() {
  const bar = $("#saPickupFilterBar");
  bar.style.display = bar.style.display === "none" ? "block" : "none";
}
window.appTogglePickupFilter = appTogglePickupFilter;

function appApplyPickupFilter() {
  state.filters.pickups.search = $("#saPickupSearch").value;
  state.filters.pickups.status = $("#saPickupStatus").value;
  state.filters.pickups.category = $("#saPickupCategory").value;
  state.filters.pickups.date = $("#saPickupDate").value;
  state.page.pickups = 1;
  renderPickups();
}
window.appApplyPickupFilter = appApplyPickupFilter;

function appResetPickupFilter() {
  state.filters.pickups = { search: "", status: "", category: "", date: "" };
  state.page.pickups = 1;
  renderPickups();
}
window.appResetPickupFilter = appResetPickupFilter;

// ---------- Section: Areas ----------
async function renderAreas() {
  showLoading(els.content);
  try {
    const areas = await apiGet(API + "/areas");
    // Fetch all pickups once and count by area (district)
    let pickupCounts = {};
    try {
      const allPickups = await api.request("/api/pickups");
      if (Array.isArray(allPickups)) {
        for (const p of allPickups) {
          const areaName = p.area || p.district;
          if (areaName)
            pickupCounts[areaName] = (pickupCounts[areaName] || 0) + 1;
        }
      }
    } catch (e) {}

    let html = `
      <div class="sa-section-head">
        <h2>Area Management</h2>
        <button class="sa-btn sa-btn-dark" onclick="appOpenCreateArea()">Add New Area</button>
      </div>
      <div class="sa-table-wrap">
        <table class="sa-table">
          <thead><tr>
            <th>Area ID</th><th>Area Name</th><th>District</th><th>Description</th><th>Status</th><th>Pickup Requests</th><th>Actions</th>
          </tr></thead>
          <tbody>
    `;
    for (const a of areas || []) {
      const count = pickupCounts[a.name] || 0;
      html += `
        <tr>
          <td>#${esc(a.id)}</td>
          <td>${esc(a.name)}</td>
          <td>${esc(a.district) || "—"}</td>
          <td>${esc(a.description) || "—"}</td>
          <td><span class="sa-badge ${a.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${a.is_active ? "Active" : "Inactive"}</span></td>
          <td>${count}</td>
          <td>
            <div class="sa-action-group">
              <button class="sa-btn sa-btn-sm sa-btn-outline" onclick="appEditArea(${a.id}, '${esc(a.name)}', '${esc(a.district || "")}', '${esc(a.description || "")}', ${a.is_active})">Edit</button>
              <button class="sa-btn sa-btn-sm ${a.is_active ? "sa-btn-danger" : "sa-btn-success"}" onclick="appToggleArea(${a.id}, ${a.is_active ? 0 : 1})">${a.is_active ? "Deactivate" : "Activate"}</button>
              <button class="sa-btn sa-btn-sm sa-btn-danger" onclick="appDeleteArea(${a.id})">Delete</button>
            </div>
          </td>
        </tr>
      `;
    }
    html += `</tbody></table></div>`;
    els.content.innerHTML = html;
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load areas.");
  }
}

async function appOpenCreateArea() {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  els.modalBody.innerHTML = `
    <h3 style="margin:0 0 12px 0;">Add New Service Area</h3>
    <form id="saCreateAreaForm">
      <div class="sa-form-grid">
        <label><span>Area Name</span><input type="text" name="name" required /></label>
        <label><span>District</span><input type="text" name="district" value="Calicut" /></label>
        <label><span>Description</span><input type="text" name="description" /></label>
        <label><span>Status</span><select name="is_active"><option value="1">Active</option><option value="0">Inactive</option></select></label>
      </div>
      <button type="submit" class="sa-btn sa-btn-dark">Create Area</button>
    </form>
  `;
  const form = $("#saCreateAreaForm");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const data = Object.fromEntries(fd);
    data.is_active = data.is_active === "1";
    try {
      await apiPost(API + "/areas", data);
      toast("Area created.");
      closeModal();
      renderAreas();
    } catch (err) {
      toast(err.message || "Failed.", "error");
    }
  };
}
window.appOpenCreateArea = appOpenCreateArea;

async function appEditArea(id, name, district, description, isActive) {
  showLoading(els.modalBody);
  els.modalOverlay.hidden = false;
  els.modalBody.innerHTML = `
    <h3 style="margin:0 0 12px 0;">Edit Service Area</h3>
    <form id="saEditAreaForm">
      <div class="sa-form-grid">
        <label><span>Area Name</span><input type="text" name="name" value="${name}" required /></label>
        <label><span>District</span><input type="text" name="district" value="${district}" /></label>
        <label><span>Description</span><input type="text" name="description" value="${description}" /></label>
        <label><span>Status</span><select name="is_active"><option value="1" ${isActive ? "selected" : ""}>Active</option><option value="0" ${!isActive ? "selected" : ""}>Inactive</option></select></label>
      </div>
      <button type="submit" class="sa-btn sa-btn-dark">Save Changes</button>
    </form>
  `;
  const form = $("#saEditAreaForm");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const data = Object.fromEntries(fd);
    data.is_active = data.is_active === "1";
    try {
      await apiPatch(API + "/areas/" + id, data);
      toast("Area updated.");
      closeModal();
      renderAreas();
    } catch (err) {
      toast(err.message || "Failed.", "error");
    }
  };
}
window.appEditArea = appEditArea;

async function appToggleArea(id, isActive) {
  confirmAction(
    isActive ? "Deactivate this area?" : "Activate this area?",
    async () => {
      try {
        await apiPatch(API + "/areas/" + id, { is_active: isActive });
        toast(isActive ? "Area activated." : "Area deactivated.");
        renderAreas();
      } catch (e) {
        toast(e.message || "Failed.", "error");
      }
    },
  );
}
window.appToggleArea = appToggleArea;

async function appDeleteArea(id) {
  confirmAction("Delete this area? This cannot be undone.", async () => {
    try {
      await apiDel(API + "/areas/" + id);
      toast("Area deleted.");
      renderAreas();
    } catch (e) {
      toast(e.message || "Failed.", "error");
    }
  });
}
window.appDeleteArea = appDeleteArea;

// ---------- Section: Reports ----------
async function renderReports() {
  showLoading(els.content);
  try {
    const rep = await apiGet(API + "/reports", { range: state.reportsRange });
    const statusDist = rep.statusDist || [];
    const monthlyPickups = rep.monthlyPickups || [];
    const wasteDist = rep.wasteDist || [];
    const revenueByCat = rep.revenueByCategory || [];
    const monthlyUsers = rep.monthlyUsers || [];
    const workerPerf = rep.workerPerformance || [];

    let html = `
      <div class="sa-section-head">
        <h2>Reports &amp; Analytics</h2>
        <div class="sa-range-select">
          <label>Range</label>
          <select id="saReportsRange"><option value="month" ${state.reportsRange === "month" ? "selected" : ""}>Last 6 Months</option><option value="year" ${state.reportsRange === "year" ? "selected" : ""}>Year to Date</option></select>
        </div>
      </div>

      <div class="sa-stats-grid sa-compact">
        <div class="sa-stat-card"><div class="sa-stat-body"><div class="sa-stat-label">Total Pickup Requests</div><div class="sa-stat-value">${esc(rep.totalPickups || 0)}</div></div></div>
        <div class="sa-stat-card"><div class="sa-stat-body"><div class="sa-stat-label">Pending Pickups</div><div class="sa-stat-value">${esc(rep.pendingPickups || 0)}</div></div></div>
        <div class="sa-stat-card"><div class="sa-stat-body"><div class="sa-stat-label">Completed Pickups</div><div class="sa-stat-value">${esc(rep.completedPickups || 0)}</div></div></div>
        <div class="sa-stat-card"><div class="sa-stat-body"><div class="sa-stat-label">Cancelled Pickups</div><div class="sa-stat-value">${esc(rep.cancelledPickups || 0)}</div></div></div>
        <div class="sa-stat-card"><div class="sa-stat-body"><div class="sa-stat-label">Total Booking Value</div><div class="sa-stat-value">Rs. ${esc(rep.totalRevenue || 0)}</div></div></div>
      </div>

      <div class="sa-charts-grid">
        <div class="sa-card">
          <div class="sa-card-head"><h2>Monthly Pickup Requests</h2></div>
          <canvas id="saChartMonthlyPickups"></canvas>
        </div>
        <div class="sa-card">
          <div class="sa-card-head"><h2>Pickup Status Distribution</h2></div>
          <canvas id="saChartStatus"></canvas>
        </div>
        <div class="sa-card">
          <div class="sa-card-head"><h2>Monthly User Registrations</h2></div>
          <canvas id="saChartUsers"></canvas>
        </div>
        <div class="sa-card">
          <div class="sa-card-head"><h2>Waste Category Distribution</h2></div>
          <canvas id="saChartWaste"></canvas>
        </div>
        <div class="sa-card">
          <div class="sa-card-head"><h2>Monthly Revenue</h2></div>
          <canvas id="saChartRevenue"></canvas>
        </div>
      </div>

      <div class="sa-card">
        <div class="sa-card-head"><h2>Top Workers by Completed Pickups</h2></div>
        <div class="sa-table-wrap">
          <table class="sa-table">
            <thead><tr><th>Worker</th><th>Completed Pickups</th></tr></thead>
            <tbody>
              ${workerPerf.map((w) => `<tr><td>${esc(w.name)}</td><td>${esc(w.completed)}</td></tr>`).join("") || '<tr><td colspan="2"><div class="sa-empty" style="padding:8px;"><p>No data.</p></div></td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
    els.content.innerHTML = html;

    // Render charts after DOM is in place
    setTimeout(() => {
      drawChart(
        "saChartMonthlyPickups",
        "bar",
        monthlyPickups.map((m) => m.month),
        monthlyPickups.map((m) => m.c),
        "#2e7d32",
      );
      drawChart(
        "saChartStatus",
        "doughnut",
        statusDist.map((s) => s.status),
        statusDist.map((s) => s.c),
        null,
      );
      drawChart(
        "saChartUsers",
        "line",
        monthlyUsers.map((m) => m.month),
        monthlyUsers.map((m) => m.c),
        "#1f3a1a",
      );
      drawChart(
        "saChartWaste",
        "doughnut",
        wasteDist.map((w) => w.category),
        wasteDist.map((w) => w.c),
        null,
      );
      drawChart(
        "saChartRevenue",
        "bar",
        revenueByCat.map((r) => r.category),
        revenueByCat.map((r) => r.revenue),
        "#3b5a2f",
      );
    }, 100);

    $("#saReportsRange").onchange = () => {
      state.reportsRange = $("#saReportsRange").value;
      renderReports();
    };
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load reports.");
  }
}

// Simple canvas chart renderer (no external library)
function drawChart(canvasId, type, labels, values, color) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = rect.width || 400;
  const h = rect.height || 240;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const maxVal = Math.max(...values, 1);
  const pad = 40;
  const chartW = w - pad * 2;
  const chartH = h - pad * 2;

  if (type === "doughnut") {
    const cx = w / 2,
      cy = h / 2,
      r = Math.min(chartW, chartH) / 2 - 10;
    const total = values.reduce((a, b) => a + b, 0) || 1;
    let start = -Math.PI / 2;
    const colors = [
      "#2e7d32",
      "#1f3a1a",
      "#3b5a2f",
      "#a8dc8f",
      "#d6f2c4",
      "#738071",
    ];
    values.forEach((v, i) => {
      const sweep = (v / total) * 2 * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, start, start + sweep);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      start += sweep;
    });
    // center hole
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.45, 0, 2 * Math.PI);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    // legend
    let ly = h - 24;
    labels.forEach((lab, i) => {
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(pad, ly - 8, 12, 12);
      ctx.fillStyle = "#243024";
      ctx.font = "12px DM Sans";
      ctx.fillText(lab + " (" + values[i] + ")", pad + 18, ly - 2);
      ly += 20;
    });
    return;
  }

  // bar / line
  ctx.font = "12px DM Sans";
  ctx.fillStyle = "#738071";
  labels.forEach((lab, i) => {
    const x = pad + (i + 0.5) * (chartW / labels.length);
    ctx.fillText(lab, x - 15, h - 8);
  });

  if (type === "bar") {
    const barW = (chartW / labels.length) * 0.5;
    values.forEach((v, i) => {
      const bh = (v / maxVal) * chartH;
      const x =
        pad +
        i * (chartW / labels.length) +
        (chartW / labels.length - barW) / 2;
      const y = h - pad - bh;
      ctx.fillStyle = color || "#2e7d32";
      ctx.fillRect(x, y, barW, bh);
    });
  } else if (type === "line") {
    ctx.strokeStyle = color || "#1f3a1a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = pad + (i + 0.5) * (chartW / labels.length);
      const y = h - pad - (v / maxVal) * chartH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    values.forEach((v, i) => {
      const x = pad + (i + 0.5) * (chartW / labels.length);
      const y = h - pad - (v / maxVal) * chartH;
      ctx.fillStyle = color || "#1f3a1a";
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, 2 * Math.PI);
      ctx.fill();
    });
  }
}

// ---------- Section: My Profile ----------
async function renderProfile() {
  showLoading(els.content);
  try {
    const user = await apiGet(API + "/profile");
    let html = `
      <div class="sa-section-head"><h2>My Profile</h2></div>
      <div class="sa-card sa-profile-card">
        <div class="sa-profile-avatar">${(user.name || user.email).charAt(0).toUpperCase()}</div>
        <div class="sa-profile-grid">
          <div><b>Full Name</b><span>${esc(user.name)}</span></div>
          <div><b>Email Address</b><span>${esc(user.email)}</span></div>
          <div><b>Phone Number</b><span>${esc(user.phone) || "—"}</span></div>
          <div><b>Account Role</b><span class="sa-badge sa-badge-active">${esc(user.role)}</span></div>
          <div><b>Account Status</b><span class="sa-badge ${user.is_active ? "sa-badge-active" : "sa-badge-inactive"}">${user.is_active ? "Active" : "Inactive"}</span></div>
          <div><b>Account Created</b><span>${fmtDate(user.created_at)}</span></div>
        </div>
      </div>
      <div class="sa-card">
        <div class="sa-card-head"><h2>Update Profile</h2></div>
        <form id="saFormProfileUpdate">
          <div class="sa-form-grid">
            <label><span>Full Name</span><input type="text" name="name" value="${esc(user.name)}" required /></label>
            <label><span>Email Address</span><input type="email" name="email" value="${esc(user.email)}" required /></label>
            <label><span>Phone Number</span><input type="tel" name="phone" value="${esc(user.phone) || ""}" /></label>
            <label><span>Address</span><input type="text" name="address" value="${esc(user.address) || ""}" /></label>
            <label><span>District</span><input type="text" name="district" value="${esc(user.district) || ""}" /></label>
          </div>
          <button type="submit" class="sa-btn sa-btn-dark">Update Profile</button>
        </form>
      </div>
      <div class="sa-card">
        <div class="sa-card-head"><h2>Change Password</h2></div>
        <form id="saFormPassword">
          <div class="sa-form-grid">
            <label><span>New Password</span><input type="password" name="password" required minlength="8" /></label>
          </div>
          <button type="submit" class="sa-btn sa-btn-dark">Change Password</button>
        </form>
      </div>
    `;
    els.content.innerHTML = html;

    $("#saFormProfileUpdate").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const data = Object.fromEntries(fd);
      try {
        await apiPatch(API + "/profile", data);
        toast("Profile updated.");
        renderProfile();
      } catch (err) {
        toast(err.message || "Failed.", "error");
      }
    };
    $("#saFormPassword").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const data = Object.fromEntries(fd);
      try {
        await apiPatch(API + "/profile", data);
        toast("Password changed.");
        e.target.reset();
      } catch (err) {
        toast(err.message || "Failed.", "error");
      }
    };
  } catch (e) {
    showErrorMsg(els.content, e.message || "Failed to load profile.");
  }
}

// ---------- Section router ----------
async function renderSection(section) {
  switch (section) {
    case "dashboard":
      await renderDashboard();
      break;
    case "users":
      await renderUsers();
      break;
    case "workers":
      await renderWorkers();
      break;
    case "admins":
      await renderAdmins();
      break;
    case "pickups":
      await renderPickups();
      break;
    case "areas":
      await renderAreas();
      break;
    case "reports":
      await renderReports();
      break;
    case "profile":
      await renderProfile();
      break;
    default:
      await renderDashboard();
  }
}

// ---------- Header User Menu ----------
function initHeaderUserMenu() {
  const user = state.user;
  if (!user) return;

  // Set avatar initials
  const initials = (user.name || user.email || "SA")
    .split(" ")
    .map((s) => s[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  if (els.userAvatar) els.userAvatar.textContent = initials;
  if (els.userName) els.userName.textContent = esc(user.name || "Super Admin");
  if (els.dropdownName)
    els.dropdownName.textContent = esc(user.name || "Super Admin");
  if (els.dropdownEmail) els.dropdownEmail.textContent = esc(user.email || "");

  // Refresh button
  if (els.refreshBtn) {
    els.refreshBtn.addEventListener("click", async () => {
      els.refreshBtn.classList.add("sa-spinning");
      try {
        await renderSection(state.section);
        toast("Data refreshed.");
      } catch (e) {
        toast("Failed to refresh: " + e.message, "error");
      } finally {
        els.refreshBtn.classList.remove("sa-spinning");
      }
    });
  }

  // Toggle dropdown
  if (els.userMenuTrigger && els.userDropdown) {
    els.userMenuTrigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const expanded =
        els.userMenuTrigger.getAttribute("aria-expanded") === "true";
      els.userMenuTrigger.setAttribute("aria-expanded", String(!expanded));
      els.userDropdown.hidden = expanded;
      els.userMenu.setAttribute("aria-expanded", String(!expanded));
    });

    // Close on outside click
    document.addEventListener("click", (e) => {
      if (!els.userMenu.contains(e.target)) {
        els.userMenuTrigger.setAttribute("aria-expanded", "false");
        els.userDropdown.hidden = true;
        els.userMenu.setAttribute("aria-expanded", "false");
      }
    });

    // Close on Escape
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !els.userDropdown.hidden) {
        els.userMenuTrigger.setAttribute("aria-expanded", "false");
        els.userDropdown.hidden = true;
        els.userMenu.setAttribute("aria-expanded", "false");
        els.userMenuTrigger.focus();
      }
    });
  }

  // Profile link
  if (els.dropdownProfile) {
    els.dropdownProfile.addEventListener("click", (e) => {
      e.preventDefault();
      els.userMenuTrigger.setAttribute("aria-expanded", "false");
      els.userDropdown.hidden = true;
      els.userMenu.setAttribute("aria-expanded", "false");
      navigate("profile");
    });
  }

  // Logout from dropdown
  if (els.dropdownLogout) {
    els.dropdownLogout.addEventListener("click", (e) => {
      e.preventDefault();
      handleLogout();
    });
  }
}

// ---------- Init ----------
async function init() {
  const ok = await requireSuperAdmin();
  if (!ok) return;
  renderNav();
  initHeaderUserMenu();
  await renderSection("dashboard");
}

init();
