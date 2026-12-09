// forgot-password.js — Password reset for Clean Calicut
// Sends a password reset email via the backend API (SQLite-based).
import { api } from "./api.js";
import { setButtonLoading, showError, hideError } from "./auth.js";

const form = document.getElementById("resetForm");
const resetBtn = document.getElementById("resetBtn");
const emailInput = document.getElementById("email");
const errorEl = document.getElementById("resetError");
const doneEl = document.getElementById("resetDone");

form.addEventListener("submit", async function (event) {
  event.preventDefault();
  hideError(errorEl);

  const email = emailInput.value.trim();

  // Validate the email field before hitting the API
  if (!email || !emailInput.checkValidity()) {
    showError(errorEl, "Please enter a valid email address.");
    emailInput.focus();
    return;
  }

  // Prevent duplicate submissions while the request is in flight
  setButtonLoading(resetBtn, true);
  try {
    await api.resetPassword({ email });
    // Always show the same message so nobody can guess which emails are registered
    form.hidden = true;
    doneEl.hidden = false;
  } catch (error) {
    // Generic message only; never reveal whether the account exists
    showError(errorEl, "Could not send the reset link right now. Please try again.");
  } finally {
    setButtonLoading(resetBtn, false);
  }
});