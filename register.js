// register.js — Customer registration for Clean Calicut
// Creates a user account via the backend API (SQLite-based authentication).
import { api } from "./api.js";
import { setButtonLoading, showError, hideError } from "./auth.js";

const form = document.getElementById("registerForm");
const nameInput = document.getElementById("name");
const emailInput = document.getElementById("email");
const mobileInput = document.getElementById("Phone");
const passwordInput = document.getElementById("password");
const confirmInput = document.getElementById("confirmPassword");
const registerBtn = document.getElementById("registerBtn");
const errorEl = document.getElementById("registerError");
const togglePws = document.querySelectorAll(".toggle-pw");

const EYE_OPEN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_CLOSED =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

// Show / hide each password field
togglePws.forEach(function (button) {
  button.addEventListener("click", function () {
    const input = button.previousElementSibling;
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    button.innerHTML = showing ? EYE_CLOSED : EYE_OPEN;
    button.setAttribute(
      "aria-label",
      showing ? "Show password" : "Hide password",
    );
  });
});

// Confirm-password match indicator (✓ / ✗)
const pwMatch = document.getElementById("pwMatch");
function updatePwMatch() {
  if (!pwMatch) return;
  if (!confirmInput.value) {
    pwMatch.textContent = "";
    pwMatch.className = "pw-match";
    return;
  }
  if (passwordInput.value === confirmInput.value) {
    pwMatch.textContent = "✓";
    pwMatch.className = "pw-match is-match";
  } else {
    pwMatch.textContent = "✗";
    pwMatch.className = "pw-match is-mismatch";
  }
}
passwordInput.addEventListener("input", updatePwMatch);
confirmInput.addEventListener("input", updatePwMatch);

form.addEventListener("submit", async function (event) {
  event.preventDefault();
  hideError(errorEl);

  const name = nameInput.value.trim();
  const email = emailInput.value.trim();
  const mobile = mobileInput.value.trim();
  const password = passwordInput.value;
  const confirm = confirmInput.value;

  // Browser validation
  if (!name || !email || !mobile || !password || !confirm) {
    showError(errorEl, "Please fill in every field.");
    return;
  }
  if (!/^[0-9]{10}$/.test(mobile)) {
    showError(errorEl, "Please enter a valid 10 digit mobile number.");
    return;
  }
  if (password.length < 8) {
    showError(errorEl, "Password must be at least 8 characters.");
    return;
  }
  if (password !== confirm) {
    showError(errorEl, "Passwords do not match.");
    return;
  }

  setButtonLoading(registerBtn, true);
  try {
    // Create the user account via the backend API
    const result = await api.register({
      name: name,
      email: email,
      phone: mobile,
      password: password,
      role: "user",
      address: "",
      district: "",
    });

    if (result.requiresVerification) {
      window.location.href = "verify-email.html";
      return;
    }

    // Auto-login after registration
    if (result.token && result.user && result.user.role) {
      const { setSession, setTabRole } = await import("./auth.js");
      setSession(result.user.role, { token: result.token, user: result.user });
      setTabRole(result.user.role);
    }

    window.location.href = "index.html";
  } catch (error) {
    console.error("Registration failed:", error);
    showError(
      errorEl,
      error.message || "Registration failed. Please try again.",
    );
  } finally {
    setButtonLoading(registerBtn, false);
  }
});
