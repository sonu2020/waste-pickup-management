// user-dashboard.js — User dashboard for Clean Calicut
// Shows personal profile, pickup stats, and recent requests.
import { api, session } from "./api.js";

const escapeHtml = window.escapeHtml;
const formatDate = window.formatDate;
const statusBadge = window.statusBadge;

// ---------- Init ----------
async function init() {
  // Protect page: must be logged in
  if (!session.isLoggedIn()) {
    window.location.href = "signin.html?next=user-dashboard.html";
    return;
  }
  const user = session.getUser();
  if (!user) {
    window.location.href = "signin.html?next=user-dashboard.html";
    return;
  }
  // Admins should use admin dashboard
  if (user.role === "admin") {
    window.location.href = "admin.html";
    return;
  }

  await loadData(user);
  showWelcome(user);
  showProfile(user);
  showStats();
  showRecent();
}

// ---------- Data loading ----------
let allPickups = [];

async function loadData(user) {
  try {
    allPickups = await api.listPickupRequests();
  } catch (e) {
    console.error("Failed to load pickups:", e.message);
    allPickups = [];
  }
}

// ---------- Welcome ----------
function showWelcome(user) {
  const el = document.getElementById("welcomeMsg");
  if (el) {
    el.textContent = "Welcome, " + (user.name || "User");
  }
}

// ---------- Profile ----------
function showProfile(user) {
  document.getElementById("profileName").textContent = user.name || "";
  document.getElementById("profileEmail").textContent = user.email || "";
  document.getElementById("profilePhone").textContent = user.phone || "";
  document.getElementById("profileAddress").textContent = user.address || "";
  document.getElementById("profileDistrict").textContent = user.district || "";
}

// ---------- Stats ----------
function showStats() {
  function count(status) {
    return allPickups.filter(function (b) {
      return b.status === status;
    }).length;
  }
  document.getElementById("statTotal").textContent = allPickups.length;
  document.getElementById("statPending").textContent = count("pending");
  document.getElementById("statCompleted").textContent = count("collected");
  document.getElementById("statCancelled").textContent = count("cancelled");
}

// ---------- Recent pickups ----------
function showRecent() {
  const list = document.getElementById("recentList");
  if (!list) return;

  if (allPickups.length === 0) {
    list.innerHTML = "<div class='card-box empty'>No pickup requests yet. <a href='request.html'>Submit one now!</a></div>";
    return;
  }

  // Show most recent 5
  const recent = allPickups.slice(0, 5);
  list.innerHTML = "";
  recent.forEach(function (b) {
    const card = document.createElement("div");
    card.className = "card-box";
    card.innerHTML =
      "<div class='card-top'><b>" + escapeHtml(b.id) + "</b> " + statusBadge(b.status) + "</div>" +
      "<p><b>" + escapeHtml(b.waste_type || b.service) + "</b></p>" +
      "<p>" + formatDate(b.pickup_date || b.date) + ", " + escapeHtml(b.slot || "") + "</p>" +
      "<p>" + escapeHtml(b.pickup_address || b.address) + ", " + escapeHtml(b.district || b.area) + "</p>";
    list.appendChild(card);
  });
}

init();
