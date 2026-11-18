const list = document.getElementById("list");
const filter = document.getElementById("filter");
const workerForm = document.getElementById("workerForm");
const workerList = document.getElementById("workerList");

// Fill the 4 number boxes at the top
function showStats(all) {
  function count(status) {
    return all.filter(function (b) {
      return b.status === status;
    }).length;
  }
  document.getElementById("statTotal").textContent = all.length;
  document.getElementById("statPending").textContent = count("pending");
  document.getElementById("statScheduled").textContent = count("scheduled");
  document.getElementById("statCollected").textContent = count("collected");
}

/* ---------------- WORKERS ---------------- */

function showWorkers() {
  const workers = getWorkers();
  const bookings = getBookings();

  if (workers.length === 0) {
    workerList.innerHTML =
      "<div class='card-box empty'>No workers yet. Add your first worker above.</div>";
    return;
  }

  workerList.innerHTML = "";
  workers.forEach(function (w) {
    // How many open pickups this worker has
    const open = bookings.filter(function (b) {
      return (
        b.workerId === w.id &&
        b.status !== "collected" &&
        b.status !== "cancelled"
      );
    }).length;

    const card = document.createElement("div");
    card.className = "card-box";
    card.innerHTML = `
      <div class="card-top">
        <b>${escapeHtml(w.name)}</b>
        <span class="status status-scheduled">${open} open</span>
      </div>
      <p>${escapeHtml(w.phone)}${w.area ? " · " + escapeHtml(w.area) : ""}</p>
      <div class="card-actions">
        <button class="btn-danger" onclick="deleteWorker('${w.id}')">Remove worker</button>
      </div>
    `;
    workerList.appendChild(card);
  });
}

workerForm.addEventListener("submit", function (event) {
  event.preventDefault();

  const workers = getWorkers();
  workers.push({
    id: "W" + Date.now().toString().slice(-6),
    name: document.getElementById("workerName").value.trim(),
    phone: document.getElementById("workerPhone").value.trim(),
    area: document.getElementById("workerArea").value.trim(),
  });
  saveWorkers(workers);

  workerForm.reset();
  showWorkers();
  showBookings();
});

function deleteWorker(id) {
  if (!confirm("Remove this worker? Their pickups will become unassigned."))
    return;

  // Take the worker's pickups back
  const bookings = getBookings();
  bookings.forEach(function (b) {
    if (b.workerId === id) {
      b.workerId = "";
      if (b.status === "scheduled") b.status = "pending";
    }
  });
  saveBookings(bookings);

  // Remove the worker
  const workers = getWorkers().filter(function (w) {
    return w.id !== id;
  });
  saveWorkers(workers);

  showWorkers();
  showBookings();
}

/* ---------------- BOOKINGS ---------------- */

function showBookings() {
  const all = getBookings();
  const workers = getWorkers();
  showStats(all);

  // newest first, then apply the filter
  let bookings = all.slice().reverse();
  const chosen = filter.value;

  if (chosen === "unassigned") {
    bookings = bookings.filter(function (b) {
      return (
        !b.workerId && (b.status === "pending" || b.status === "scheduled")
      );
    });
  } else if (chosen !== "all") {
    bookings = bookings.filter(function (b) {
      return b.status === chosen;
    });
  }

  if (bookings.length === 0) {
    list.innerHTML = "<div class='card-box empty'>No bookings found.</div>";
    return;
  }

  list.innerHTML = "";
  bookings.forEach(function (b) {
    const worker = workers.find(function (w) {
      return w.id === b.workerId;
    });

    // The dropdown to choose a worker
    let workerOptions = "<option value=''>-- not assigned --</option>";
    workers.forEach(function (w) {
      const selected = b.workerId === w.id ? "selected" : "";
      workerOptions += `<option value="${w.id}" ${selected}>${escapeHtml(w.name)}${w.area ? " (" + escapeHtml(w.area) + ")" : ""}</option>`;
    });

    // WhatsApp to the customer
    const customerMessage =
      "Hello " +
      b.name +
      ", your " +
      b.service +
      " pickup (ID " +
      b.id +
      ") is " +
      b.status +
      " for " +
      formatDate(b.date) +
      ", " +
      b.slot +
      ". - Clean Calicut";

    // WhatsApp to the worker (only if one is assigned)
    let workerButton = "";
    if (worker) {
      const jobMessage =
        "New pickup for you\n" +
        "ID: " +
        b.id +
        "\n" +
        "Service: " +
        b.service +
        "\n" +
        "Customer: " +
        b.name +
        " (" +
        b.phone +
        ")\n" +
        "Address: " +
        b.address +
        ", " +
        b.area +
        "\n" +
        "Date: " +
        formatDate(b.date) +
        ", " +
        b.slot;
      workerButton = `<a class="btn-outline" target="_blank" href="${whatsappLink("91" + worker.phone, jobMessage)}">WhatsApp worker</a>`;
    }

    const card = document.createElement("div");
    card.className = "card-box";
    card.innerHTML = `
      <div class="card-top">
        <b>${escapeHtml(b.id)} · ${escapeHtml(b.service)} (₹${b.price})</b>
        ${statusBadge(b.status)}
      </div>
      <p><b>${escapeHtml(b.name)}</b> · ${escapeHtml(b.phone)}</p>
      <p>${escapeHtml(b.address)}, ${escapeHtml(b.area)}</p>
      <p>${formatDate(b.date)}, ${escapeHtml(b.slot)}</p>
      ${b.notes ? "<p><i>Note: " + escapeHtml(b.notes) + "</i></p>" : ""}
      <p><b>Worker:</b> ${worker ? escapeHtml(worker.name) : "Not assigned"}</p>
      <div class="card-actions">
        <select onchange="assignWorker('${b.id}', this.value)">${workerOptions}</select>
        <select onchange="changeStatus('${b.id}', this.value)">
          <option value="pending" ${b.status === "pending" ? "selected" : ""}>pending</option>
          <option value="scheduled" ${b.status === "scheduled" ? "selected" : ""}>scheduled</option>
          <option value="collected" ${b.status === "collected" ? "selected" : ""}>collected</option>
          <option value="cancelled" ${b.status === "cancelled" ? "selected" : ""}>cancelled</option>
        </select>
      </div>
      <div class="card-actions">
        ${workerButton}
        <a class="btn-outline" target="_blank" href="${whatsappLink("91" + b.phone, customerMessage)}">WhatsApp customer</a>
        <button class="btn-danger" onclick="deleteBooking('${b.id}')">Delete</button>
      </div>
    `;
    list.appendChild(card);
  });
}

// Give a booking to a worker
function assignWorker(bookingId, workerId) {
  const bookings = getBookings();
  const booking = bookings.find(function (b) {
    return b.id === bookingId;
  });

  booking.workerId = workerId;

  // Assigned: pending becomes scheduled. Unassigned: scheduled goes back to pending.
  if (workerId && booking.status === "pending") booking.status = "scheduled";
  if (!workerId && booking.status === "scheduled") booking.status = "pending";

  saveBookings(bookings);
  showWorkers();
  showBookings();
}

function changeStatus(id, newStatus) {
  const bookings = getBookings();
  const booking = bookings.find(function (b) {
    return b.id === id;
  });
  booking.status = newStatus;
  saveBookings(bookings);
  showWorkers();
  showBookings();
}

function deleteBooking(id) {
  if (!confirm("Delete this booking for good?")) return;
  const bookings = getBookings().filter(function (b) {
    return b.id !== id;
  });
  saveBookings(bookings);
  showWorkers();
  showBookings();
}

filter.addEventListener("change", showBookings);
showWorkers();
showBookings();
