// ==================================================
// CLEAN DISTRICT - SHARED HEADER COMPONENT
// ==================================================

import { renderAuthBar } from "../auth.js";
import { session } from "../api.js";

// ==================================================
// CONFIGURATION
// ==================================================

const HEADER_PATH = "components/header.html";

const placeholder = document.getElementById("header-placeholder");

// ==================================================
// INITIALIZE HEADER
// ==================================================

if (!placeholder) {
  console.warn(
    "Clean District Header: #header-placeholder not found on this page.",
  );
} else {
  initializeHeader();
}

// ==================================================
// LOAD HEADER COMPONENT
// ==================================================

async function initializeHeader() {
  try {
    const response = await fetch(HEADER_PATH, {
      cache: "no-cache",
    });

    if (!response.ok) {
      throw new Error(`Header loading failed. HTTP Status: ${response.status}`);
    }

    const html = await response.text();

    // Insert shared header HTML
    placeholder.innerHTML = html;

    // Initialize all header functionality
    highlightCurrentPage();
    setupMobileMenu();

    // Render desktop authentication
    await renderAuthBar();

    // Apply role-based navigation
    setupRoleNavigation();

    // Synchronize mobile authentication
    syncMobileAuthBar();

    console.info("Clean District Header: Loaded successfully.");
  } catch (error) {
    console.error("Clean District Header Error:", error);

    placeholder.innerHTML = `
      <div class="header-load-error" role="alert">
        Header could not be loaded. Please refresh the page.
      </div>
    `;
  }
}

// ==================================================
// CURRENT PAGE HIGHLIGHT
// ==================================================

function highlightCurrentPage() {
  const currentPath = window.location.pathname.split("/").pop() || "index.html";

  const navigationLinks = placeholder.querySelectorAll(
    "#header-menu a, #mobile-menu a",
  );

  navigationLinks.forEach((link) => {
    const href = link.getAttribute("href");

    if (!href) return;

    const linkPath = href.split(/[?#]/)[0];

    const isCurrentPage = linkPath === currentPath;

    link.classList.toggle("active", isCurrentPage);

    if (isCurrentPage) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

// ==================================================
// ROLE-BASED NAVIGATION
// ==================================================

function setupRoleNavigation() {
  const user = session.getUser();

  const role = String(user?.role || "").toLowerCase();

  const isAdmin = role === "admin";
  const isWorker = role === "collector"; // backend role name for workers
  const isSuperAdmin = role === "superadmin";

  // Admin navigation
  setRoleLinks(".admin-only", isAdmin);

  // Worker navigation
  setRoleLinks(".worker-only", isWorker);

  // Super Admin navigation
  setRoleLinks(".superadmin-only", isSuperAdmin);
}

function setRoleLinks(selector, visible) {
  placeholder.querySelectorAll(selector).forEach((link) => {
    link.hidden = !visible;
  });
}

// ==================================================
// MOBILE NAVIGATION
// ==================================================

function setupMobileMenu() {
  const toggle = placeholder.querySelector(".mobile-menu-toggle");
  const mobileMenu = placeholder.querySelector("#mobile-menu");

  if (!toggle || !mobileMenu) {
    console.warn("Mobile navigation elements not found.");
    return;
  }

  const menuIcon = toggle.querySelector(".menu-icon");

  // Initial state
  mobileMenu.classList.remove("open");
  mobileMenu.hidden = true;

  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-label", "Open navigation menu");

  // Open / close mobile menu
  toggle.addEventListener("click", () => {
    const isOpen = toggle.getAttribute("aria-expanded") === "true";

    setMobileMenuState(!isOpen);
  });

  // Close menu after selecting a navigation link
  mobileMenu.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      setMobileMenuState(false);
    });
  });

  // Close menu when Escape is pressed
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setMobileMenuState(false);
    }
  });

  // Close menu when switching to desktop layout
  window.addEventListener("resize", () => {
    if (window.innerWidth > 900) {
      setMobileMenuState(false);
    }
  });

  function setMobileMenuState(isOpen) {
    mobileMenu.hidden = !isOpen;

    mobileMenu.classList.toggle("open", isOpen);

    toggle.setAttribute("aria-expanded", String(isOpen));

    toggle.setAttribute(
      "aria-label",
      isOpen ? "Close navigation menu" : "Open navigation menu",
    );

    if (menuIcon) {
      menuIcon.textContent = isOpen ? "✕" : "☰";
    }
  }
}

// ==================================================
// MOBILE AUTHENTICATION
// ==================================================

function syncMobileAuthBar() {
  const desktopBar = placeholder.querySelector("#authBar");
  const mobileBar = placeholder.querySelector("#mobile-authBar");

  if (!desktopBar || !mobileBar) {
    return;
  }

  // Remove previous mobile authentication content
  mobileBar.replaceChildren();

  // Clone rendered authentication controls
  const clonedContent = desktopBar.cloneNode(true);

  // Remove duplicate IDs from cloned elements
  clonedContent.querySelectorAll("[id]").forEach((element) => {
    element.removeAttribute("id");
  });

  clonedContent.removeAttribute("id");

  // Insert authentication controls into mobile navigation
  while (clonedContent.firstChild) {
    mobileBar.appendChild(clonedContent.firstChild);
  }
}

// ==================================================
// END OF SHARED HEADER COMPONENT
// ==================================================
