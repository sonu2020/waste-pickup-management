// ==================================================
// CLEAN DISTRICT - SHARED HEADER COMPONENT
// ==================================================

import { renderAuthBar } from "../auth.js";
import { session } from "../api.js";

const placeholder = document.getElementById("header-placeholder");
const headerPath = "components/header.html";

// Stop if this page does not contain the header placeholder
if (!placeholder) {
  console.warn("Header placeholder not found on this page.");
} else {
  loadHeader();
}

// ---------- Load Header ----------

async function loadHeader() {
  try {
    const response = await fetch(headerPath);

    if (!response.ok) {
      throw new Error(`Could not load header. Status: ${response.status}`);
    }

    const html = await response.text();

    placeholder.innerHTML = html;

    // Highlight the current page in the navigation
    highlightCurrentPage();

    // Activate mobile navigation
    setupMobileMenu();

    // Display login/logout buttons
    await renderAuthBar();

    // Show admin links only to administrators
    const user = session.getUser();
    const isAdmin = user && user.role === "admin";

    syncAdminLinks(isAdmin);

    // Show super admin link only to super admins
    const isSuperAdmin = user && user.role === "superadmin";
    placeholder.querySelectorAll(".superadmin-only").forEach((link) => {
      link.hidden = !isSuperAdmin;
    });

    // Copy authentication controls into the mobile header
    syncMobileAuthBar();
  } catch (error) {
    console.error("Header component error:", error);

    placeholder.innerHTML = `
      <p class="error-msg">
        Header could not be loaded. Please refresh the page.
      </p>
    `;
  }
}

// ---------- Highlight Current Page ----------

function highlightCurrentPage() {
  const currentPath = window.location.pathname.split("/").pop() || "index.html";

  const links = placeholder.querySelectorAll("#header-menu a, #mobile-menu a");

  links.forEach((link) => {
    const href = link.getAttribute("href");
    // Compare only the file name, ignoring ?query and #hash (e.g. index.html?home=1)
    const linkPath = (href || "").split(/[?#]/)[0];

    if (linkPath === currentPath) {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    } else {
      link.classList.remove("active");
      link.removeAttribute("aria-current");
    }
  });
}

// ---------- Admin Navigation ----------

function syncAdminLinks(isAdmin) {
  placeholder.querySelectorAll(".admin-only").forEach((link) => {
    link.hidden = !isAdmin;
  });
}

// ---------- Mobile Menu ----------

function setupMobileMenu() {
  const toggle = placeholder.querySelector(".mobile-menu-toggle");
  const mobileMenu = placeholder.querySelector("#mobile-menu");

  if (!toggle || !mobileMenu) {
    return;
  }

  toggle.setAttribute("aria-expanded", "false");

  toggle.addEventListener("click", () => {
    const isOpen = mobileMenu.classList.toggle("open");

    toggle.setAttribute("aria-expanded", String(isOpen));
  });

  mobileMenu.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      mobileMenu.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    });
  });
}

// ---------- Mobile Authentication ----------

function syncMobileAuthBar() {
  const desktopBar = placeholder.querySelector("#authBar");
  const mobileBar = placeholder.querySelector("#mobile-authBar");

  if (!desktopBar || !mobileBar) {
    return;
  }

  // Copy the rendered authentication controls
  mobileBar.innerHTML = desktopBar.innerHTML;

  // Avoid duplicate HTML IDs
  mobileBar.querySelectorAll("[id]").forEach((element) => {
    element.removeAttribute("id");
  });
}
