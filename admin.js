// admin.js — Admin dashboard for Clean Calicut
// Loads real data from the SQLite backend API.
import { api, session } from "./api.js";

const escapeHtml = window.escapeHtml;
const formatDate = window.formatDate;
const statusBadge = window.statusBadge;
const whatsappLink = window.whatsappLink;

const list = document.getElementById("list");
const filter = document.getElementById("filter");
const searchInput = document.getElementById("searchInput");
const workerForm = document.getElementById("workerForm");
const workerList = document.getElementById("workerList");
const userList = document.getElementById("userList");

let allBookings = [];
let allCollectors = [];
let allUsers = [];

// ---------- Init ----------
async function init() {
  // Protect page: must be logged in and be admin
  if (!session.isLoggedIn()) {
    window.location.href = "signin.html?next=admin.html";
    return;
  }
  const user = session.getUser();
  if (!user || user.role !== "admin") {
    alert("Access denied. Admin privileges required.");
    window.location.href = "index.html";
    return;
  }
  await loadData();
  showStats();
  showUsers();
  showWorkers();
  showBookings();
}

// ---------- Data loading ----------
async function loadData() {
  try {
    allBookings = await api.listPickups();
  } catch (e) {
    console.error("Failed to load bookings:", e.message);
    allBookings = [];
  }
  try {
    allCollectors = await api.listCollectors();
  } catch (e) {
    console.error("Failed to load collectors:", e.message);
    allCollectors = [];
  }
  try {
    allUsers = await api.listUsers();
  } catch (e) {
    console.error("Failed to load users:", e.message);
    allUsers = [];
  }
}

// ---------- Stats ----------
function showStats() {
  function count(status) {
    return allBookings.filter(function (b) {
      return b.status === status;
    }).length;
  }
  const elTotal = document.getElementById("statTotal");
  const elPending = document.getElementById("statPending");
  const elApproved = document.getElementById("statApproved");
  const elCompleted = document.getElementById("statCompleted");
  const elCancelled = document.getElementById("statCancelled");
  if (elTotal) elTotal.textContent = allBookings.length;
  if (elPending) elPending.textContent = count("pending");
  if (elApproved) elApproved.textContent = count("approved") + count("scheduled");
  if (elCompleted) elCompleted.textContent = count("collected") + count("completed");
  if (elCancelled) elCancelled.textContent = count("cancelled") + count("rejected");
}

// ---------- Users ----------
function showUsers() {
  if (!userList) return;
  if (allUsers.length === 0) {
    userList.innerHTML = "<div class='card-box empty'>No registered users yet.</div>";
    return;
  }

  let html = "<div class='card-box'><div class='table-wrapper'><table style='width:100%;border-collapse:collapse;'>";
  html += "<tr style='border-bottom:2px solid #e5eadf;'><th style='text-align:left;padding:8px;'>ID</th><th style='text-align:left;padding:8px;'>Name</th><th style='text-align:left;padding:8px;'>Email</th><th style='text-align:left;padding:8px;'>Role</th><th style='text-align:left;padding:8px;'>Status</th><th style='text-align:left;padding:8px;'>Created</th></tr>";
  allUsers.forEach(function (u) {
    html += "<tr style='border-bottom:1px solid #f0f4ec;'>";
    html += "<td style='padding:8px;'>" + escapeHtml(String(u.id)) + "</td>";
    html += "<td style='padding:8px;'>" + escapeHtml(u.name || "") + "</td>";
    html += "<td style='padding:8px;'>" + escapeHtml(u.email || "") + "</td>";
    html += "<td style='padding:8px;'>" + escapeHtml(u.role || "user") + "</td>";
    html += "<td style='padding:8px;'>" + (u.is_active ? "Active" : "Inactive") + "</td>";
    html += "<td style='padding:8px;'>" + escapeHtml(u.created_at || "") + "</td>";
    html += "</tr>";
  });
  html += "</table></div></div>";
  userList.innerHTML = html;
}

// ---------- Workers / Collectors ----------
async function showWorkers() {
  if (!workerList) return;
  if (allCollectors.length === 0) {
    workerList.innerHTML =
      "<div class='card-box empty'>No collectors yet. Add your first collector below.</div>";
    return;
  }

  workerList.innerHTML = "";
  allCollectors.forEach(function (w) {
    const open = allBookings.filter(function (b) {
      return (
        b.assigned_collector_id === w.id &&
        b.status !== "collected" &&
        b.status !== "cancelled" &&
        b.status !== "completed"
      );
    }).length;

    const card = document.createElement("div");
    card.className = "card-box";
    card.innerHTML = `
      <div class="card-top">
        <b>${escapeHtml(w.name)}</b>
        <span class="status status-scheduled">${open} open</span>
      </div>
      <p>${escapeHtml(w.phone || "")}${w.district ? " · " + escapeHtml(w.district) : ""}</p>
      <div class="card-actions">
        <button class="btn-danger" data-id="${w.id}">Remove collector</button>
      </div>
    `;
    workerList.appendChild(card);
  });

  workerList.querySelectorAll("button[data-id]").forEach(function (button) {
    button.addEventListener("click", async function () {
      const id = button.dataset.id;
      if (!confirm("Remove this collector? Their pickups will become unassigned.")) return;
      try {
        const bookings = await api.listPickups();
        for (const b of bookings) {
          if (b.assigned_collector_id === id) {
            await api.updatePickupRequest(b.id, { assigned_collector_id: "", status: "pending" });
          }
        }
        await loadData();
        showWorkers();
        showBookings();
      } catch (error) {
        alert("Could not remove collector.");
      }
    });
  });
}

if (workerForm) {
  workerForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    const name = document.getElementById("workerName").value.trim();
    const phone = document.getElementById("workerPhone").value.trim();
    const area = document.getElementById("workerArea").value.trim();
    if (!name || !phone) return;
    try {
      await api.createCollector({
        name: name,
        email: "",
        phone: phone,
        vehicle_number: "",
        district: area || "",
        availability: "available",
        is_active: true,
      });
      workerForm.reset();
      await loadData();
      showWorkers();
      showBookings();
    } catch (error) {
      alert("Failed to create collector.");
    }
  });
}

// ---------- Bookings ----------
function getFilteredBookings() {
  let bookings = allBookings.slice().reverse();
  const chosen = filter ? filter.value : "all";
  const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : "";

  // Status filter
  if (chosen !== "all") {
    bookings = bookings.filter(function (b) {
      return b.status === chosen;
    });
  }

  // Search filter
  if (searchTerm) {
    bookings = bookings.filter(function (b) {
      const name = (b.name || "").toLowerCase();
      const email = (b.email || "").toLowerCase();
      const id = (b.id || "").toLowerCase();
      const location = (b.pickup_address || b.address || "").toLowerCase() + " " + (b.district || b.area || "").toLowerCase();
      return name.includes(searchTerm) || email.includes(searchTerm) || id.includes(searchTerm) || location.includes(searchTerm);
    });
  }

  return bookings;
}

async function showBookings() {
  if (!list) return;
  const bookings = getFilteredBookings();

  if (bookings.length === 0) {
    list.innerHTML = "<div class='card-box empty'>No bookings found.</div>";
    return;
  }

  list.innerHTML = "";
  bookings.forEach(function (b) {
    const worker = allCollectors.find(function (w) {
      return w.id === b.assigned_collector_id;
    });

    let workerOptions = "<option value=''>-- not assigned --</option>";
    allCollectors.forEach(function (w) {
      const selected = b.assigned_collector_id === w.id ? "selected" : "";
      workerOptions += `<option value="${w.id}" ${selected}>${escapeHtml(w.name)}${w.district ? " (" + escapeHtml(w.district) + ")" : ""}</option>`;
    });

    const customerMessage =
      "Hello " +
      escapeHtml(b.name) +
      ", your " +
      escapeHtml(b.waste_type || b.service) +
      " pickup (ID " +
      escapeHtml(b.id) +
      ") is " +
      b.status +
      " for " +
      formatDate(b.pickup_date || b.date) +
      ", " +
      escapeHtml(b.slot || "") +
      ". - Clean Calicut";

    let workerButton = "";
    if (worker) {
      const jobMessage =
        "New pickup for you\n" +
        "ID: " +
        b.id +
        "\n" +
        "Service: " +
        escapeHtml(b.waste_type || b.service) +
        "\n" +
        "Customer: " +
        escapeHtml(b.name) +
        " (" +
        escapeHtml(b.phone) +
        ")\n" +
        "Address: " +
        escapeHtml(b.pickup_address || b.address) +
        ", " +
        escapeHtml(b.district || b.area) +
        "\n" +
        "Date: " +
        formatDate(b.pickup_date || b.date) +
        ", " +
        escapeHtml(b.slot || "");
      workerButton = `<a class="btn-outline" target="_blank" href="${whatsappLink("91" + (worker.phone || ""), jobMessage)}">WhatsApp worker</a>`;
    }

    const card = document.createElement("div");
    card.className = "card-box";
    card.innerHTML = `
      <div class="card-top">
        <b>${escapeHtml(b.id)} · ${escapeHtml(b.waste_type || b.service)} (₹${b.price || 0})</b>
        ${statusBadge(b.status)}
      </div>
      <p><b>${escapeHtml(b.name)}</b> · ${escapeHtml(b.phone)} · ${escapeHtml(b.email || "")}</p>
      <p>${escapeHtml(b.pickup_address || b.address)}, ${escapeHtml(b.district || b.area)}</p>
      <p>Pickup: ${formatDate(b.pickup_date || b.date)}, ${escapeHtml(b.slot || "")}</p>
      <p>Created: ${escapeHtml(b.created_at || "")}</p>
      ${b.notes ? "<p><i>Note: " + escapeHtml(b.notes) + "</i></p>" : ""}
      <p><b>Worker:</b> ${worker ? escapeHtml(worker.name) : "Not assigned"}</p>
      <div class="card-actions">
        <select class="worker-select" data-id="${b.id}">${workerOptions}</select>
        <select class="status-select" data-id="${b.id}">
          <option value="pending" ${b.status === "pending" ? "selected" : ""}>Pending</option>
          <option value="approved" ${b.status === "approved" ? "selected" : ""}>Approved</option>
          <option value="scheduled" ${b.status === "scheduled" ? "selected" : ""}>Scheduled</option>
          <option value="collected" ${b.status === "collected" ? "selected" : ""}>Collected</option>
          <option value="completed" ${b.status === "completed" ? "selected" : ""}>Completed</option>
          <option value="cancelled" ${b.status === "cancelled" ? "selected" : ""}>Cancelled</option>
          <option value="rejected" ${b.status === "rejected" ? "selected" : ""}>Rejected</option>
        </select>
        <button class="btn-danger" data-delete="${b.id}">Delete</button>
      </div>
      <div class="card-actions">
        ${workerButton}
        <a class="btn-outline" target="_blank" href="${whatsappLink("91" + b.phone, customerMessage)}">WhatsApp customer</a>
      </div>
    `;
    list.appendChild(card);
  });

  // Wire up worker select
  list.querySelectorAll("select.worker-select").forEach(function (select) {
    select.addEventListener("change", async function () {
      const bookingId = select.dataset.id;
      const collectorId = select.value || null;
      try {
        await api.assignCollectorToPickup(bookingId, collectorId);
        await loadData();
        showWorkers();
        showBookings();
      } catch (error) {
        alert("Failed to assign collector.");
      }
    });
  });

  // Wire up status select
  list.querySelectorAll("select.status-select").forEach(function (select) {
    select.addEventListener("change", async function () {
      const bookingId = select.dataset.id;
      const newStatus = select.value;
      try {
        await api.updatePickupRequest(bookingId, { status: newStatus });
        await loadData();
        showStats();
        showBookings();
      } catch (error) {
        alert("Failed to update status.");
      }
    });
  });

  // Wire up delete buttons
  list.querySelectorAll("button[data-delete]").forEach(function (button) {
    button.addEventListener("click", async function () {
      const bookingId = button.dataset.delete;
      if (!confirm("Are you sure you want to delete booking " + bookingId + "? This action cannot be undone.")) return;
      try {
        await api.deletePickupRequest(bookingId);
        await loadData();
        showStats();
        showUsers();
        showBookings();
        alert("Booking deleted successfully.");
      } catch (error) {
        alert("Failed to delete booking: " + (error.message || "Unknown error"));
      }
    });
  });
}

if (filter) {
  filter.addEventListener("change", showBookings);
}
if (searchInput) {
  searchInput.addEventListener("input", showBookings);
}

init();
