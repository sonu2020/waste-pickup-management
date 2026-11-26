// auth.js — Shared session-based auth for Clean Calicut
// Firebase Authentication removed; all auth goes through the backend API.
// Session token and user profile are stored in localStorage.

// Makes text safe to show on a page (no HTML can be injected)
export function escapeHtml(text) {
  if (text == null) return "";
  const div = document.createElement("div");
  div.textContent = String(text);
  return div.innerHTML;
}

// Show / hide a loading state on a button (stops double submits)
export function setButtonLoading(button, loading) {
  if (!button) return;
  button.disabled = loading;
  if (loading) {
    button.dataset.origText = button.textContent;
    button.textContent = "Please wait…";
  } else if (button.dataset.origText) {
    button.textContent = button.dataset.origText;
    delete button.dataset.origText;
  }
}

// Show an error message under a form
export function showError(element, message) {
  if (!element) return;
  element.textContent = message;
  element.hidden = false;
}

export function hideError(element) {
  if (!element) return;
  element.hidden = true;
}

// Update the header on every page:
// Logged out → "Sign in" button
// Logged in  → "Hi, <first name>" + Account + Logout
export async function renderAuthBar() {
  const bar = document.getElementById("authBar");
  if (!bar) return;
  bar.innerHTML = "";

  const { session } = await import("./api.js");
  const user = session.getUser();
  if (user) {
    const firstName = (user.name || "").split(" ")[0] || "there";
    const isAdmin = user.role === "admin";

    const hi = document.createElement("span");
    hi.className = "auth-hi";
    hi.textContent = "Hi, " + escapeHtml(firstName);
    bar.appendChild(hi);

    if (isAdmin) {
      const adminLink = document.createElement("a");
      adminLink.href = "admin.html";
      adminLink.className = "auth-btn";
      adminLink.textContent = "Admin Dashboard";
      bar.appendChild(adminLink);
    } else {
      const bookingsLink = document.createElement("a");
      bookingsLink.href = "bookings.html";
      bookingsLink.className = "auth-btn";
      bookingsLink.textContent = "My Bookings";
      bar.appendChild(bookingsLink);
    }

    const accountLink = document.createElement("a");
    accountLink.href = "account.html";
    accountLink.className = "auth-btn";
    accountLink.textContent = "Account";
    bar.appendChild(accountLink);

    const logoutLink = document.createElement("a");
    logoutLink.href = "#";
    logoutLink.className = "auth-btn auth-logout";
    logoutLink.textContent = "Logout";
    logoutLink.addEventListener("click", function (event) {
      event.preventDefault();
      signOutApp();
    });
    bar.appendChild(logoutLink);
  } else {
    const signinLink = document.createElement("a");
    signinLink.href = "signin.html";
    signinLink.className = "auth-btn auth-btn--signin";
    signinLink.textContent = "Sign In";
    bar.appendChild(signinLink);

    const registerLink = document.createElement("a");
    registerLink.href = "register.html";
    registerLink.className = "auth-btn auth-btn--register";
    registerLink.textContent = "Register";
    bar.appendChild(registerLink);
  }
}

// Log out: clear session and go to home page
export async function signOutApp() {
  try {
    const { api } = await import("./api.js");
    await api.logout();
  } catch (e) {
    // Ignore logout errors; clear session anyway
  }
  const { session } = await import("./api.js");
  session.clear();
  session.clearUser();
  renderAuthBar();
  window.location.href = "index.html";
}

// Auto-render auth bar when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", function () {
    renderAuthBar();
  });
} else {
  renderAuthBar();
}
