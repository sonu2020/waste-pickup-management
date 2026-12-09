// signin.js — Email/password sign-in for Clean Calicut
// Uses SQLite-based authentication via the backend API.
import { api } from "./api.js";
import {
  setButtonLoading,
  showError,
  hideError,
  signOutApp,
} from "./auth.js";

const form = document.getElementById("signinForm");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const signinBtn = document.getElementById("signinBtn");
const errorEl = document.getElementById("signinError");
const togglePw = document.querySelector(".toggle-pw");

// Where to go after sign-in. Only same-site page names are allowed (never external URLs).
const nextParam = new URLSearchParams(window.location.search).get("next");
let homePage = "index.html";
if (
  nextParam &&
  /^[A-Za-z0-9_.-]+$/.test(nextParam) &&
  !nextParam.includes("://") &&
  !nextParam.startsWith("/") &&
  nextParam !== ".." &&
  !nextParam.startsWith("../")
) {
  homePage = nextParam;
}

// Show / hide the password
const EYE_OPEN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_CLOSED =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

togglePw.addEventListener("click", function () {
  const showing = passwordInput.type === "text";
  passwordInput.type = showing ? "password" : "text";
  togglePw.innerHTML = showing ? EYE_CLOSED : EYE_OPEN;
  togglePw.setAttribute("aria-label", showing ? "Show password" : "Hide password");
});

function goHome() {
  window.location.href = homePage;
}

// Email + password sign in
form.addEventListener("submit", async function (event) {
  event.preventDefault();
  hideError(errorEl);

  const email = emailInput.value.trim();
  const password = passwordInput.value;
  if (!email || !password) {
    showError(errorEl, "Please enter your email and password.");
    return;
  }

  setButtonLoading(signinBtn, true);
  try {
    const result = await api.login({ email, password });
    if (result.token) {
      const { session } = await import("./api.js");
      session.setToken(result.token);
      session.setUser(result.user);
    }
    if (result.requiresVerification) {
      window.location.href = "verify-email.html";
      return;
    }
    // Redirect based on role
    const role = result.user && result.user.role;
    if (role === "superadmin") {
      window.location.href = "superadmin.html";
    } else if (role === "admin") {
      window.location.href = "admin.html";
    } else {
      window.location.href = "user-dashboard.html";
    }
  } catch (error) {
    console.error("Sign-in failed:", error);
    showError(errorEl, error.message || "Invalid email or password.");
  } finally {
    setButtonLoading(signinBtn, false);
  }
});
