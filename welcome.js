/*
 * welcome.js
 * Clean District - First Visit Welcome Screen
 *
 * Show welcome screen only on the first visit.
 * Once dismissed, users go directly to the homepage.
 */

(function () {
  "use strict";

  var WELCOME_MS = 6500;

  var root = document.documentElement;
  var overlay = document.getElementById("welcome");

  // Tell the head script that welcome.js has loaded.
  window.__welcomeReady = true;

  // If there is no welcome screen, do nothing.
  if (!overlay) {
    root.classList.remove("welcome-on");
    return;
  }

  // Check whether the visitor has already seen the welcome screen.
  var alreadySeen = false;

  try {
    alreadySeen = localStorage.getItem("welcomeSeen") === "1";
  } catch (error) {
    console.warn("Welcome storage unavailable.", error);
  }

  // If already seen, remove the welcome screen immediately.
  if (alreadySeen) {
    overlay.remove();
    root.classList.remove("welcome-on");
    return;
  }

  // Only show the welcome screen when activated by index.html.
  if (!root.classList.contains("welcome-on")) {
    overlay.remove();
    return;
  }

  root.style.setProperty("--welcome-ms", WELCOME_MS + "ms");

  console.log("Clean District: First-visit welcome screen displayed.");

  var enterBtn = document.getElementById("welcomeEnter");
  var skipBtn = document.getElementById("welcomeSkip");
  var bookLink = document.getElementById("welcomeBook");
  var percent = document.getElementById("welcomePercent");
  var collage = overlay.querySelector(".w-collage");

  var reduceMotion =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var closed = false;
  var timer = null;
  var frame = null;

  // Remember that the welcome screen has been seen.
  function markSeen() {
    try {
      localStorage.setItem("welcomeSeen", "1");
    } catch (error) {
      console.warn("Could not save welcome status.", error);
    }
  }

  // Close the welcome screen.
  function closeWelcome() {
    if (closed) return;

    closed = true;

    clearTimeout(timer);

    if (frame !== null) {
      cancelAnimationFrame(frame);
    }

    markSeen();

    overlay.classList.add("w-leaving");

    setTimeout(
      function () {
        overlay.remove();
        root.classList.remove("welcome-on");
      },
      reduceMotion ? 0 : 850,
    );
  }

  // Enter Site button.
  if (enterBtn) {
    enterBtn.addEventListener("click", closeWelcome);
  }

  // Skip button.
  if (skipBtn) {
    skipBtn.addEventListener("click", closeWelcome);
  }

  // Book Pickup link: remember before navigating.
  if (bookLink) {
    bookLink.addEventListener("click", function () {
      markSeen();
    });
  }

  // Escape key closes the welcome screen.
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !closed) {
      closeWelcome();
    }
  });

  // Automatically continue after 6.5 seconds.
  var start = performance.now();

  function tick(now) {
    if (closed) return;

    var progress = Math.min(1, (now - start) / WELCOME_MS);

    if (percent) {
      percent.textContent = Math.round(progress * 100) + "%";
    }

    if (progress < 1) {
      frame = requestAnimationFrame(tick);
    }
  }

  if (!reduceMotion) {
    frame = requestAnimationFrame(tick);
  }

  timer = setTimeout(closeWelcome, WELCOME_MS);

  // Mouse movement effect on photo collage.
  if (
    collage &&
    !reduceMotion &&
    window.matchMedia("(pointer: fine)").matches
  ) {
    overlay.addEventListener("pointermove", function (event) {
      var x = (event.clientX / window.innerWidth - 0.5) * 2;
      var y = (event.clientY / window.innerHeight - 0.5) * 2;

      collage.style.setProperty("--mx", x.toFixed(3));
      collage.style.setProperty("--my", y.toFixed(3));
    });
  }

  // Focus the Enter Site button.
  if (enterBtn) {
    enterBtn.focus({ preventScroll: true });
  }
})();
