// register.js — Customer registration for Clean Calicut
// Creates a user account via the backend API (SQLite-based authentication).
import { api } from "./api.js";
import {
  setButtonLoading,
  showError,
  hideError,
} from "./auth.js";

const form = document.getElementById("registerForm");
const nameInput = document.getElementById("name");
const emailInput = document.getElementById("email");
const mobileInput = document.getElementById("mobile");
const passwordInput = document.getElementById("password");
const confirmInput = document.getElementById("confirmPassword");
const registerBtn = document.getElementById("registerBtn");
const errorEl = document.getElementById("registerError");
const togglePws = document.querySelectorAll(".toggle-pw");

// Show / hide each password field
togglePws.forEach(function (button) {
  button.addEventListener("click", function () {
    const input = button.previousElementSibling;
    const showing = input.type === "text";
    input.type = showing ? "password" : "text";
    button.textContent = showing ? "👁" : "🙈";
  });
});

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
    if (result.token) {
      const { session } = await import("./api.js");
      session.setToken(result.token);
      session.setUser(result.user);
    }

    window.location.href = "index.html";
  } catch (error) {
    console.error("Registration failed:", error);
    showError(errorEl, error.message || "Registration failed. Please try again.");
  } finally {
    setButtonLoading(registerBtn, false);
  }
});
