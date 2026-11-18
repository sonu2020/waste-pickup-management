const loginForm = document.getElementById("loginForm");
const workerSelect = document.getElementById("workerSelect");
const loginBox = document.getElementById("loginBox");
const jobsBox = document.getElementById("jobsBox");
const jobsList = document.getElementById("jobs");

let currentWorker = null;

// Put every worker's name in the dropdown
const workers = getWorkers();
workers.forEach(function (w) {
  const option = document.createElement("option");
  option.value = w.id;
  option.textContent = w.name;
  workerSelect.appendChild(option);
});

if (workers.length === 0) {
  loginForm.hidden = true;
  document.getElementById("noWorkers").hidden = false;
}

// When the worker presses "Show my pickups"
loginForm.addEventListener("submit", function (event) {
  event.preventDefault();

  const id = workerSelect.value;
  const phone = document.getElementById("workerPhone").value.trim();

  const worker = workers.find(function (w) {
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

function showJobs() {
  const mine = getBookings().filter(function (b) {
    return b.workerId === currentWorker.id;
  });

  // Pickups still to do, earliest date first
  const open = mine
    .filter(function (b) {
      return b.status === "scheduled" || b.status === "pending";
    })
    .sort(function (a, b) {
      return (a.date + a.slot).localeCompare(b.date + b.slot);
    });

  const done = mine.filter(function (b) {
    return b.status === "collected";
  }).length;
  document.getElementById("summary").textContent =
    open.length + " to collect · " + done + " done";

  if (open.length === 0) {
    jobsList.innerHTML =
      "<div class='card-box empty'>No pickups assigned to you right now.</div>";
    return;
  }

  jobsList.innerHTML = "";
  open.forEach(function (b) {
    const mapLink =
      "https://www.google.com/maps/search/?api=1&query=" +
      encodeURIComponent(b.address + ", " + b.area);

    const card = document.createElement("div");
    card.className = "card-box";
    card.innerHTML = `
      <div class="card-top">
        <b>${formatDate(b.date)} · ${escapeHtml(b.slot)}</b>
        ${statusBadge(b.status)}
      </div>
      <p><b>${escapeHtml(b.service)}</b> (ID ${escapeHtml(b.id)})</p>
      <p><b>${escapeHtml(b.name)}</b> · ${escapeHtml(b.phone)}</p>
      <p>${escapeHtml(b.address)}, ${escapeHtml(b.area)}</p>
      ${b.notes ? "<p><i>Note: " + escapeHtml(b.notes) + "</i></p>" : ""}
      <div class="card-actions">
        <a class="btn-outline" target="_blank" href="${mapLink}">Open in Maps</a>
        <a class="btn-outline" href="tel:${escapeHtml(b.phone)}">Call customer</a>
        <button onclick="markCollected('${b.id}')">Mark collected</button>
      </div>
    `;
    jobsList.appendChild(card);
  });
}

function markCollected(id) {
  if (!confirm("Mark this pickup as collected?")) return;

  const bookings = getBookings();
  const booking = bookings.find(function (b) {
    return b.id === id;
  });
  booking.status = "collected";
  saveBookings(bookings);
  showJobs();
}
