// ==================================================
// CLEAN DISTRICT - COMMON JAVASCRIPT
// Shared functions used by all pages
// ==================================================

// ---------- Bookings: Local Storage ----------
function getBookings() {
  try {
    return JSON.parse(localStorage.getItem("bookings")) || [];
  } catch (error) {
    console.error("Could not read bookings:", error);
    return [];
  }
}

function saveBookings(list) {
  localStorage.setItem("bookings", JSON.stringify(list));
}

// ---------- Workers: Local Storage ----------
function getWorkers() {
  try {
    return JSON.parse(localStorage.getItem("workers")) || [];
  } catch (error) {
    console.error("Could not read workers:", error);
    return [];
  }
}

function saveWorkers(list) {
  localStorage.setItem("workers", JSON.stringify(list));
}

// ---------- Helpers ----------

// Safely display text without allowing HTML injection
function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text == null ? "" : String(text);
  return div.innerHTML;
}

// Convert YYYY-MM-DD into DD/MM/YYYY
function formatDate(text) {
  if (!text) return "";

  const parts = String(text).split("-");
  if (parts.length !== 3) return text;

  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

// Today's date in YYYY-MM-DD format
function todayString() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${day}`;
}

// Create a status badge
function statusBadge(status) {
  const safeStatus = escapeHtml(status || "pending").toLowerCase();

  return `<span class="status status-${safeStatus}">${escapeHtml(status || "pending")}</span>`;
}

// Create a WhatsApp link
function whatsappLink(number, message) {
  const cleanNumber = String(number).replace(/\D/g, "");

  return `https://wa.me/${cleanNumber}?text=${encodeURIComponent(message)}`;
}

// Make shared functions available to normal scripts and ES modules
window.getBookings = getBookings;
window.saveBookings = saveBookings;
window.getWorkers = getWorkers;
window.saveWorkers = saveWorkers;
window.escapeHtml = escapeHtml;
window.formatDate = formatDate;
window.todayString = todayString;
window.statusBadge = statusBadge;
window.whatsappLink = whatsappLink;
