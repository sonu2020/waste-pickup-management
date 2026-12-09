// bookings.js — Show the logged-in customer's own bookings from SQLite via backend API
// This page requires login. It loads bookings where user_id matches the logged-in user.
import { api, session } from "./api.js";

const escapeHtml = window.escapeHtml;
const formatDate = window.formatDate;
const statusBadge = window.statusBadge;

const list = document.getElementById("list");
const empty = document.getElementById("empty");
const bookingsCard = document.querySelector(".bookings-card");

function renderBookings(bookings) {
  list.innerHTML = "";

  // Enable in-panel scrolling only when there are more than 2 bookings
  if (bookingsCard) {
    bookingsCard.classList.toggle("has-many-bookings", bookings.length > 2);
  }

  if (bookings.length === 0) {
    empty.hidden = false;
    return;
  }

  empty.hidden = true;

  // Newest bookings first
  bookings.sort(function (a, b) {
    return (b.id || "").localeCompare(a.id || "");
  });

  bookings.forEach(function (b) {
    const card = document.createElement("div");
    card.className = "card-box";

    let cancelButton = "";
    if (b.status === "pending") {
      cancelButton =
        '<button class="btn-danger" data-id="' + escapeHtml(b.id) + '">Cancel booking</button>';
    }

    card.innerHTML =
      '<div class="card-top">' +
      "<b>" +
      escapeHtml(b.id) +
      "</b>" +
      statusBadge(b.status) +
      "</div>" +
      '<p><b>' +
      escapeHtml(b.waste_type || b.service) +
      "</b> (₹" +
      (b.price || 0) +
      ")</p>" +
      "<p>" +
      formatDate(b.pickup_date || b.date) +
      ", " +
      escapeHtml(b.slot || "") +
      "</p>" +
      "<p>" +
      escapeHtml(b.pickup_address || b.address) +
      ", " +
      escapeHtml(b.district || b.area) +
      "</p>" +
      cancelButton;
    list.appendChild(card);
  });

  // Wire up cancel buttons
  list.querySelectorAll("button[data-id]").forEach(function (button) {
    button.addEventListener("click", async function () {
      const id = button.dataset.id;
      if (!confirm("Cancel this booking?")) return;

      try {
        await api.cancelPickupRequest(id);
        loadBookings();
      } catch (error) {
        alert("Could not cancel the booking. Please try again.");
      }
    });
  });
}

async function loadBookings() {
  if (!session.isLoggedIn()) return;

  try {
    const bookings = await api.listPickupRequests();
    renderBookings(bookings);
  } catch (error) {
    list.innerHTML =
      "<div class='card-box empty'>Could not load your bookings right now.</div>";
    empty.hidden = true;
  }
}

// Check login state, then load bookings (or redirect).
if (session.isLoggedIn()) {
  loadBookings();
} else {
  window.location.href = "signin.html?next=bookings.html";
}
