// worker.js — Collector dashboard for Clean Calicut
// Loads real data from the SQLite backend API.
import { api } from "./api.js";

const escapeHtml = window.escapeHtml;
const formatDate = window.formatDate;
const statusBadge = window.statusBadge;

const loginForm = document.getElementById("loginForm");
const workerSelect = document.getElementById("workerSelect");
const loginBox = document.getElementById("loginBox");
const jobsBox = document.getElementById("jobsBox");
const jobsList = document.getElementById("jobs");

let currentWorker = null;
let allCollectors = [];

// ---------- Init ----------
async function init() {
  try {
    allCollectors = await api.listCollectors();
  } catch (e) {
    console.error("Failed to load collectors:", e.message);
    allCollectors = [];
  }

  allCollectors.forEach(function (w) {
    const option = document.createElement("option");
    option.value = w.id;
    option.textContent = w.name;
    workerSelect.appendChild(option);
  });

  if (allCollectors.length === 0) {
    loginForm.hidden = true;
    document.getElementById("noWorkers").hidden = false;
  }
}

init();

// When the worker presses "Show my pickups"
loginForm.addEventListener("submit", function (event) {
  event.preventDefault();

  const id = workerSelect.value;
  const phone = document.getElementById("workerPhone").value.trim();

  const worker = allCollectors.find(function (w) {
    return w.id === id;
  });

  if (!worker || worker.phone !== phone) {
    alert("The phone number does not match this worker.");
    return;
  }

  currentWorker = worker;
  loginBox.hidden = true;
  jobsBox.hidden = false;
  document.getElementById("hello").textContent = "Hello, " + worker.name;
  showJobs();
});

async function showJobs() {
  if (!currentWorker) return;

  try {
    const all = await api.listPickups();
    const mine = all.filter(function (b) {
      return b.assigned_collector_id === currentWorker.id;
    });

    const open = mine
      .filter(function (b) {
        return b.status === "scheduled" || b.status === "pending";
      })
      .sort(function (a, b) {
        return (a.pickup_date || a.date).localeCompare(b.pickup_date || b.date);
      });

    const done = mine.filter(function (b) {
      return b.status === "collected";
    }).length;
    const summaryEl = document.getElementById("summary");
    if (summaryEl) {
      summaryEl.textContent = open.length + " to collect · " + done + " done";
    }

    if (open.length === 0) {
      jobsList.innerHTML =
        "<div class='card-box empty'>No pickups assigned to you right now.</div>";
      return;
    }

    jobsList.innerHTML = "";
    open.forEach(function (b) {
      const mapLink =
        "https://www.google.com/maps/search/?api=1&query=" +
        encodeURIComponent(b.pickup_address || b.address + ", " + (b.district || b.area));

      const card = document.createElement("div");
      card.className = "card-box";
      card.innerHTML = `
        <div class="card-top">
          <b>${formatDate(b.pickup_date || b.date)} · ${escapeHtml(b.slot || "")}</b>
          ${statusBadge(b.status)}
        </div>
        <p><b>${escapeHtml(b.waste_type || b.service)}</b> (ID ${escapeHtml(b.id)})</p>
        <p><b>${escapeHtml(b.name)}</b> · ${escapeHtml(b.phone)}</p>
        <p>${escapeHtml(b.pickup_address || b.address)}, ${escapeHtml(b.district || b.area)}</p>
        ${b.notes ? "<p><i>Note: " + escapeHtml(b.notes) + "</i></p>" : ""}
        <div class="card-actions">
          <a class="btn-outline" target="_blank" href="${mapLink}">Open in Maps</a>
          <a class="btn-outline" href="tel:${escapeHtml(b.phone)}">Call customer</a>
          <button class="btn-collect" data-id="${b.id}">Mark collected</button>
        </div>
      `;
      jobsList.appendChild(card);
    });

    jobsList.querySelectorAll("button.btn-collect").forEach(function (button) {
      button.addEventListener("click", async function () {
        const id = button.dataset.id;
        if (!confirm("Mark this pickup as collected?")) return;
        try {
          await api.updatePickupRequest(id, { status: "collected" });
          showJobs();
        } catch (error) {
          alert("Failed to update status.");
        }
      });
    });
  } catch (error) {
    console.error("Failed to load jobs:", error.message);
    jobsList.innerHTML = "<div class='card-box empty'>Could not load pickups.</div>";
  }
});
