// verify-email.js — Email verification screen for Clean Calicut
// Handles two cases:
//   1. The user clicked the verification link in their email (URL has ?token=...)
//   2. The user is logged in but not yet verified (show resend button)
import { api } from "./api.js";
import { setButtonLoading, showError, escapeHtml } from "./auth.js";

const emailEl = document.getElementById("verifyEmail");
const emailLine = document.getElementById("verifyEmailLine");
const infoEl = document.getElementById("verifyInfo");
const errorEl = document.getElementById("verifyError");
const successEl = document.getElementById("verifySuccess");
const resendBtn = document.getElementById("resendBtn");

function showInfoMsg(msg) { infoEl.textContent = msg; infoEl.hidden = false; }
function showSuccessMsg(msg) { successEl.textContent = msg; successEl.hidden = false; }
function showErrMsg(msg) { errorEl.textContent = msg; errorEl.hidden = false; }

// --- Case 1: user clicked the verification link in their email ---
const params = new URLSearchParams(window.location.search);
const token = params.get("token");

if (token) {
  if (resendBtn) resendBtn.hidden = true;
  if (emailLine) emailLine.hidden = true;

  api.verifyEmail({ token: token })
    .then(function () {
      showSuccessMsg("Your email has been verified successfully. You can now sign in.");
      setTimeout(function () {
        window.location.href = "signin.html";
      }, 2500);
    })
    .catch(function (error) {
      console.error("Email verification failed:", error);
      showErrMsg(error.message || "Email verification failed.");
    });
} else {
  // --- Case 2: logged-in user who has not verified yet ---
  const userData = localStorage.getItem("sessionUser");
  if (!userData) {
    showErrMsg("Please sign in first, then request a new verification email.");
    if (resendBtn) resendBtn.disabled = true;
    if (emailLine) emailLine.hidden = true;
  } else {
    const user = JSON.parse(userData);
    if (emailEl) emailEl.textContent = escapeHtml(user.email || "");

    if (user.is_active) {
      showSuccessMsg("Your email is already verified. You can sign in now.");
      if (resendBtn) resendBtn.hidden = true;
    } else {
      showInfoMsg("Please verify your email address to continue.");

      if (resendBtn) {
        resendBtn.addEventListener("click", async function () {
          hideError(errorEl);
          successEl.hidden = true;
          infoEl.hidden = true;
          setButtonLoading(resendBtn, true);
          try {
            await api.resetPassword({ email: user.email });
            showSuccessMsg("A new verification email has been sent. Please check your inbox.");
          } catch (error) {
            console.error("Resend verification failed:", error);
            showErrMsg(error.message || "Could not send verification email.");
          } finally {
            setButtonLoading(resendBtn, false);
          }
        });
      }
    }
  }
}
