// track.js — Tracking page for Clean Calicut
// Looks up a booking by ID and phone from the SQLite backend API.
import { api } from "./api.js";

const escapeHtml = window.escapeHtml;
const formatDate = window.formatDate;
const statusBadge = window.statusBadge;

const trackForm = document.getElementById("trackForm");
const result = document.getElementById("result");

// The 3 steps of a pickup
const steps = ["pending", "scheduled", "collected"];
const stepNames = ["Requested", "Scheduled", "Collected"];

trackForm.addEventListener("submit", async function (event) {
  event.preventDefault();

  const id = document.getElementById("bookingId").value.trim().toUpperCase();
  const phone = document.getElementById("phone").value.trim();

  try {
    const booking = await api.getPickupRequest(id);
    if (!booking || booking.phone !== phone) {
      result.innerHTML =
        "<div class='card-box empty'>No booking found. Check the ID and phone number.</div>";
      return;
    }

    // Build the progress bar
    let progress = "";
    if (booking.status === "cancelled") {
      progress = "<p class='cancelled-note'>This booking was cancelled.</p>";
    } else {
      const current = steps.indexOf(booking.status);
      progress = "<div class='progress'>";
      stepNames.forEach(function (name, i) {
        const done = i <= current ? "done" : "";
        progress += `<div class="progress-step ${done}"><span>${i + 1}</span>${name}</div>`;
      });
      progress += "</div>";
    }

    // Get status history
    let historyHtml = "";
    try {
      const history = await api.getStatusHistory(id);
      if (history && history.length > 0) {
        historyHtml = "<h3>Status History</h3><ul>";
        history.forEach(function (h) {
          historyHtml += "<li>" + (h.new_status || h.status) + " — " + formatDate(h.updated_at || h.updatedAt) + "</li>";
        });
        historyHtml += "</ul>";
      }
    } catch (e) {
      // History is optional
    }

    result.innerHTML = `
      <div class="card-box">
        <div class="card-top">
          <b>${escapeHtml(booking.id)}</b>
          ${statusBadge(booking.status)}
        </div>
        ${progress}
        <p><b>Service:</b> ${escapeHtml(booking.waste_type || booking.service)} (₹${booking.price || 0})</p>
        <p><b>Date:</b> ${formatDate(booking.pickup_date || booking.date)}, ${escapeHtml(booking.slot || "")}</p>
        <p><b>Address:</b> ${escapeHtml(booking.pickup_address || booking.address)}, ${escapeHtml(booking.district || booking.area)}</p>
        ${booking.assigned_collector_id ? "<p><b>Assigned worker ID:</b> " + escapeHtml(booking.assigned_collector_id) + "</p>" : ""}
        ${historyHtml}
      </div>
    `;
  } catch (error) {
    result.innerHTML =
      "<div class='card-box empty'>No booking found. Check the ID and phone number.</div>";
  }
});
