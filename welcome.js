// welcome.js - Welcome screen for Clean Calicut
(function () {
  // HOW LONG THE WELCOME SCREEN STAYS (in milliseconds). Change this number only.
  var WELCOME_MS = 6500;

  var root = document.documentElement;
  var overlay = document.getElementById("welcome");
  if (!overlay) return;

  // Tell the failsafe in <head> that this script loaded
  window.__welcomeReady = true;

  // If the head script did not add "welcome-on" (for example because
  // sessionStorage threw), add it now so the screen still shows.
  if (!root.classList.contains("welcome-on")) {
    root.classList.add("welcome-on");
  }

  // Make the CSS bar and the photo crossfade use the same time
  root.style.setProperty("--welcome-ms", WELCOME_MS + "ms");

  // The script in <head> decides if the screen should show
  if (!root.classList.contains("welcome-on")) {
    overlay.remove();
    return;
  }

  // You can see this line in the browser console (Cmd + Option + J)
  console.log("welcome ready");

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

  function markSeen() {
    try {
      sessionStorage.setItem("welcomeSeen", "1");
    } catch (e) {}
  }

  // Fade out, then remove the screen
  function closeWelcome() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    markSeen();

    overlay.classList.add("w-leaving");
    setTimeout(function () {
      overlay.remove();
      root.classList.remove("welcome-on");
    }, 850);
  }

  if (enterBtn) enterBtn.addEventListener("click", closeWelcome);
  if (skipBtn) skipBtn.addEventListener("click", closeWelcome);
  if (bookLink) bookLink.addEventListener("click", markSeen);

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeWelcome();
  });

  // Keep the Tab key inside the welcome screen
  overlay.addEventListener("keydown", function (event) {
    if (event.key !== "Tab" || !skipBtn || !bookLink) return;
    if (event.shiftKey && document.activeElement === skipBtn) {
      event.preventDefault();
      bookLink.focus();
    } else if (!event.shiftKey && document.activeElement === bookLink) {
      event.preventDefault();
      skipBtn.focus();
    }
  });

  // Live percentage next to the progress bar, and the automatic continue
  if (!reduceMotion) {
    var start = performance.now();

    function tick(now) {
      var p = Math.min(1, (now - start) / WELCOME_MS);
      if (percent) percent.textContent = Math.round(p * 100) + "%";
      if (p < 1 && !closed) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);

    timer = setTimeout(closeWelcome, WELCOME_MS + 300);
  }

  // The photo cards move a little with the mouse (computers only)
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

  // Keyboard focus on the main button
  if (enterBtn) enterBtn.focus({ preventScroll: true });
})();
