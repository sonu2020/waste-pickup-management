// forgot-password.js — Password reset for Clean Calicut
// Sends a password reset email via the backend API (SQLite-based).
import { api } from "./api.js";
import { setButtonLoading } from "./auth.js";

const form = document.getElementById("resetForm");
const resetBtn = document.getElementById("resetBtn");

form.addEventListener("submit", async function (event) {
  event.preventDefault();

  const email = document.getElementById("email").value.trim();

  setButtonLoading(resetBtn, true);
  try {
    await api.resetPassword({ email });
    // Always show the same message so nobody can guess which emails are registered
  } catch (error) {
    // do not reveal anything
  } finally {
    setButtonLoading(resetBtn, false);
  }

  document.getElementById("resetForm").hidden = true;
  document.getElementById("resetDone").hidden = false;
});
