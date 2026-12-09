// account.js — Logged-in account page for Clean Calicut
// Shows the user's profile and lets them change their password.
import { api, session } from "./api.js";
import {
  setButtonLoading,
  showError,
  hideError,
  escapeHtml,
  signOutApp,
} from "./auth.js";

const nameEl = document.getElementById("accountName");
const emailEl = document.getElementById("accountEmail");
const mobileEl = document.getElementById("accountMobile");
const changeCard = document.getElementById("changePasswordCard");
const googleCard = document.getElementById("googleNotice");
const form = document.getElementById("passwordForm");
const pwError = document.getElementById("pwError");
const pwSuccess = document.getElementById("pwSuccess");
const pwBtn = document.getElementById("pwBtn");
const logoutBtn = document.getElementById("logoutBtn");

async function loadProfile() {
  const user = session.getUser();
  if (!user) {
    window.location.href = "signin.html?next=account.html";
    return;
  }

  // Load the profile from SQLite via the backend API
  let profile = null;
  try {
    profile = await api.getUser(user.id);
  } catch (apiError) {
    console.error("Backend profile load failed:", apiError.message);
  }

  // Show user data safely with textContent (escapeHtml for extra safety)
  nameEl.textContent = escapeHtml((profile && profile.name) || "");
  emailEl.textContent = escapeHtml(user.email || "");
  mobileEl.textContent = escapeHtml((profile && profile.phone) || "");

  // Dynamic header name + avatar initial
  const headerName = document.getElementById("accountHeaderName");
  const avatar = document.getElementById("accountAvatar");
  const displayName = ((profile && profile.name) || "").trim();
  if (headerName) headerName.textContent = displayName || "Your account";
  if (avatar) {
    avatar.textContent = displayName ? displayName.charAt(0).toUpperCase() : "D";
  }
  // Keep the navbar avatar initial in sync when present
  const navAvatar = document.querySelector(".auth-avatar");
  if (navAvatar && displayName) {
    navAvatar.textContent = displayName.charAt(0).toUpperCase();
  }

  // Show email verification status
  const verifiedEl = document.getElementById("accountVerified");
  const resendBtn = document.getElementById("resendVerifyBtn");
  if (verifiedEl) {
    verifiedEl.textContent = user.is_active ? "Verified" : "Not verified";
  }
  if (resendBtn) {
    if (user.is_active) {
      resendBtn.hidden = true;
    } else {
      resendBtn.hidden = false;
      resendBtn.addEventListener("click", async function () {
        hideError(pwError);
        pwSuccess.hidden = true;
        setButtonLoading(resendBtn, true);
        try {
          await api.verifyEmail({ token: "" });
          // Re-send verification: call reset-password endpoint which sends email
          await api.resetPassword({ email: user.email });
          alert("A new verification email has been sent.");
        } catch (error) {
          console.error("Resend verification failed:", error);
          alert(error.message || "Could not send verification email.");
        } finally {
          setButtonLoading(resendBtn, false);
        }
      });
    }
  }

  // No Google sign-in anymore; tab visibility is handled by the page markup
  if (googleCard) googleCard.hidden = true;
}

logoutBtn.addEventListener("click", function (event) {
  event.preventDefault();
  signOutApp();
});

form.addEventListener("submit", async function (event) {
  event.preventDefault();
  hideError(pwError);
  pwSuccess.hidden = true;

  const user = session.getUser();
  if (!user) return;

  const current = document.getElementById("currentPassword").value;
  const newPassword = document.getElementById("newPassword").value;
  const confirm = document.getElementById("confirmNewPassword").value;

  if (!current || !newPassword || !confirm) {
    showError(pwError, "Please fill in all three fields.");
    return;
  }
  if (newPassword.length < 8) {
    showError(pwError, "New password must be at least 8 characters.");
    return;
  }
  if (newPassword !== confirm) {
    showError(pwError, "Passwords do not match.");
    return;
  }

  setButtonLoading(pwBtn, true);
  try {
    // Verify current password by attempting login
    try {
      await api.login({ email: user.email, password: current });
    } catch (loginError) {
      showError(pwError, "Current password is incorrect.");
      return;
    }

    // Update password via reset mechanism - we need the user to be logged in
    // For now, update directly via the users endpoint (authenticated)
    await api.updateUser(user.id, { password: newPassword });

    form.reset();
    pwSuccess.hidden = false;
    pwSuccess.textContent = "Your password has been changed.";
  } catch (error) {
    showError(pwError, error.message || "Password change failed.");
  } finally {
    setButtonLoading(pwBtn, false);
  }
});

// Initialize
loadProfile();
