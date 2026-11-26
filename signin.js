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
togglePw.addEventListener("click", function () {
  const showing = passwordInput.type === "text";
  passwordInput.type = showing ? "password" : "text";
  togglePw.textContent = showing ? "👁" : "🙈";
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
    if (role === "admin") {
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
