// account.js — My Account page for Clean Calicut
// The profile is loaded from the backend session (GET /api/auth/me) and saved
// through PATCH /api/users/:id. Nothing is shown from localStorage alone.
import { api, session } from "./api.js";
import { fetchVerifiedUser, dashboardForRole, signOutApp } from "./auth.js";

const ROLE_LABELS = {
  user: "Customer",
  collector: "Field Worker",
  admin: "Administrator",
  superadmin: "Super Administrator",
};

const $ = (id) => document.getElementById(id);

const els = {
  main: $("acctMain"),
  loading: $("acctLoading"),
  loadError: $("acctLoadError"),
  loadErrorText: $("acctLoadErrorText"),
  retry: $("acctRetry"),
  content: $("acctContent"),
  // overview
  avatar: $("acctAvatar"),
  overviewName: $("acctOverviewName"),
  roleBadge: $("acctRoleBadge"),
  statusBadge: $("acctStatusBadge"),
  overviewEmail: $("acctOverviewEmail"),
  overviewPhone: $("acctOverviewPhone"),
  // actions
  editBtn: $("acctEditBtn"),
  editInline: $("acctEditInline"),
  passwordBtn: $("acctPasswordBtn"),
  dashboardLink: $("acctDashboardLink"),
  logoutBtn: $("acctLogoutBtn"),
  // details
  details: $("acctDetails"),
  name: $("acctName"),
  email: $("acctEmail"),
  phone: $("acctPhone"),
  created: $("acctCreated"),
  role: $("acctRole"),
  status: $("acctStatus"),
  id: $("acctId"),
  // profile form
  profileForm: $("acctProfileForm"),
  profileError: $("acctProfileError"),
  profileSuccess: $("acctProfileSuccess"),
  nameInput: $("acctNameInput"),
  emailInput: $("acctEmailInput"),
  phoneInput: $("acctPhoneInput"),
  cancelEdit: $("acctCancelEdit"),
  saveProfile: $("acctSaveProfile"),
  // password
  passwordCard: $("acctPasswordCard"),
  passwordForm: $("acctPasswordForm"),
  passwordError: $("acctPasswordError"),
  passwordSuccess: $("acctPasswordSuccess"),
  currentPassword: $("acctCurrentPassword"),
  newPassword: $("acctNewPassword"),
  confirmPassword: $("acctConfirmPassword"),
  cancelPassword: $("acctCancelPassword"),
  savePassword: $("acctSavePassword"),
};

let user = null;

// ---------- Helpers ----------
function initials(name, email) {
  const src = String(name || email || "").trim();
  if (!src) return "?";
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

// Shows a value, or a muted "Not provided" when it is empty.
function setValue(el, value) {
  const v = value == null ? "" : String(value).trim();
  el.textContent = v || "Not provided";
  el.classList.toggle("acct-empty", !v);
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}

function showMessage(el, text) {
  el.textContent = text;
  el.hidden = false;
}

function hideMessage(el) {
  el.hidden = true;
  el.textContent = "";
}

function setBusy(button, busy, busyText) {
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyText;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}

function markInvalid(input, invalid) {
  if (invalid) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function goToSignIn() {
  window.location.replace("signin.html?next=account.html");
}

// ---------- Rendering ----------
function render() {
  const active = !!user.is_active;
  const roleLabel = ROLE_LABELS[user.role] || "Member";

  els.avatar.textContent = initials(user.name, user.email);
  els.overviewName.textContent = user.name || user.email;
  els.roleBadge.textContent = roleLabel;
  els.statusBadge.textContent = active ? "Active" : "Inactive";
  els.statusBadge.classList.toggle("acct-badge--inactive", !active);
  els.overviewEmail.textContent = user.email || "";
  els.overviewPhone.textContent = user.phone || "No phone number added";

  setValue(els.name, user.name);
  setValue(els.email, user.email);
  setValue(els.phone, user.phone);

  setValue(els.created, formatDate(user.created_at));
  els.role.textContent = roleLabel;
  els.status.textContent = active ? "Active" : "Inactive";
  els.id.textContent = "#" + user.id;

  const dashboard = dashboardForRole(user.role);
  if (dashboard && dashboard !== "index.html") {
    els.dashboardLink.href = dashboard;
    els.dashboardLink.hidden = false;
  } else {
    els.dashboardLink.hidden = true;
  }

  // Keep the shared header avatar in step with the saved name.
  const navAvatar = document.querySelector(".auth-avatar");
  if (navAvatar) navAvatar.textContent = (user.name || user.email || "U").trim().charAt(0).toUpperCase();
}

// ---------- Loading ----------
async function load() {
  els.loading.hidden = false;
  els.loadError.hidden = true;
  els.content.hidden = true;
  els.main.setAttribute("aria-busy", "true");
  try {
    user = await fetchVerifiedUser();
  } catch (e) {
    els.loading.hidden = true;
    els.loadErrorText.textContent =
      e instanceof TypeError
        ? "We could not reach the Clean Calicut server. Please check your connection and try again."
        : "We could not load your account. " + (e.message || "");
    els.loadError.hidden = false;
    els.main.setAttribute("aria-busy", "false");
    return;
  }
  if (!user) {
    goToSignIn();
    return;
  }
  render();
  els.loading.hidden = true;
  els.content.hidden = false;
  els.main.setAttribute("aria-busy", "false");
}

// ---------- Edit profile ----------
function openEdit() {
  hideMessage(els.profileError);
  hideMessage(els.profileSuccess);
  els.nameInput.value = user.name || "";
  els.emailInput.value = user.email || "";
  els.phoneInput.value = user.phone || "";
  [els.nameInput, els.phoneInput].forEach((i) => markInvalid(i, false));
  els.details.hidden = true;
  els.profileForm.hidden = false;
  els.editInline.hidden = true;
  els.profileForm.closest(".acct-card").scrollIntoView({ behavior: "smooth", block: "start" });
  els.nameInput.focus({ preventScroll: true });
}

function closeEdit() {
  els.profileForm.hidden = true;
  els.details.hidden = false;
  els.editInline.hidden = false;
  hideMessage(els.profileError);
}

function validateProfile(data) {
  const errors = [];
  const bad = (input, msg) => {
    markInvalid(input, true);
    errors.push(msg);
  };
  [els.nameInput, els.phoneInput].forEach((i) => markInvalid(i, false));
  if (data.name.length < 2 || data.name.length > 100) bad(els.nameInput, "Full name must be between 2 and 100 characters.");
  if (data.phone && !/^\+?[0-9][0-9 -]{6,18}$/.test(data.phone)) bad(els.phoneInput, "Please enter a valid phone number (digits, spaces, + or -).");
  return errors;
}

els.editBtn.addEventListener("click", openEdit);
els.editInline.addEventListener("click", openEdit);
els.cancelEdit.addEventListener("click", closeEdit);

els.profileForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (els.saveProfile.disabled) return;
  hideMessage(els.profileError);
  hideMessage(els.profileSuccess);

  const data = {
    name: els.nameInput.value.trim(),
    phone: els.phoneInput.value.trim(),
  };
  const errors = validateProfile(data);
  if (errors.length) {
    showMessage(els.profileError, errors.join(" "));
    return;
  }
  // Send only the fields that changed.
  const changes = {};
  Object.keys(data).forEach((k) => {
    if (data[k] !== String(user[k] || "")) changes[k] = data[k];
  });
  if (!Object.keys(changes).length) {
    closeEdit();
    showMessage(els.profileSuccess, "No changes to save.");
    return;
  }

  setBusy(els.saveProfile, true, "Saving…");
  try {
    const res = await api.updateUser(user.id, changes);
    user = Object.assign({}, user, res.user);
    session.setUser(user);
    render();
    closeEdit();
    showMessage(els.profileSuccess, "Your profile has been updated.");
  } catch (err) {
    if (err.status === 401) return goToSignIn();
    showMessage(els.profileError, err.message || "Could not save your profile. Please try again.");
  } finally {
    setBusy(els.saveProfile, false);
  }
});

// ---------- Change password ----------
function togglePassword(open) {
  els.passwordCard.hidden = !open;
  els.passwordBtn.setAttribute("aria-expanded", String(open));
  if (open) {
    hideMessage(els.passwordError);
    hideMessage(els.passwordSuccess);
    els.passwordCard.scrollIntoView({ behavior: "smooth", block: "start" });
    els.currentPassword.focus({ preventScroll: true });
  } else {
    els.passwordForm.reset();
  }
}

els.passwordBtn.addEventListener("click", () => togglePassword(els.passwordCard.hidden));
els.cancelPassword.addEventListener("click", () => togglePassword(false));

els.passwordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (els.savePassword.disabled) return;
  hideMessage(els.passwordError);
  hideMessage(els.passwordSuccess);

  const current = els.currentPassword.value;
  const next = els.newPassword.value;
  const confirm = els.confirmPassword.value;
  [els.currentPassword, els.newPassword, els.confirmPassword].forEach((i) => markInvalid(i, false));

  if (!current || !next || !confirm) {
    [els.currentPassword, els.newPassword, els.confirmPassword].forEach((i) => markInvalid(i, !i.value));
    showMessage(els.passwordError, "Please fill in all three fields.");
    return;
  }
  if (next.length < 8) {
    markInvalid(els.newPassword, true);
    showMessage(els.passwordError, "Your new password must be at least 8 characters.");
    return;
  }
  if (next !== confirm) {
    markInvalid(els.confirmPassword, true);
    showMessage(els.passwordError, "The new passwords do not match.");
    return;
  }

  setBusy(els.savePassword, true, "Updating…");
  try {
    // The server checks the current password before changing it.
    const res = await api.updateUser(user.id, { current_password: current, password: next });
    els.passwordForm.reset();
    showMessage(
      els.passwordSuccess,
      "Your password has been changed." +
        (res && res.otherSessionsEnded ? " Your other signed-in devices have been signed out." : "")
    );
  } catch (err) {
    if (err.status === 401) return goToSignIn();
    if (/current password/i.test(err.message || "")) markInvalid(els.currentPassword, true);
    showMessage(els.passwordError, err.message || "Could not change your password. Please try again.");
  } finally {
    setBusy(els.savePassword, false);
  }
});

// ---------- Logout ----------
els.logoutBtn.addEventListener("click", () => {
  els.logoutBtn.disabled = true;
  signOutApp();
});

els.retry.addEventListener("click", load);

load();
