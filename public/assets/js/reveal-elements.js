/* ============================================================
   MOBILE CART PH — Element reveal
   Reusable, dependency-free. Fades whole blocks — cards, pictures, buttons,
   list items — into place as they scroll into view. The companion to
   reveal.js, which works on lines of text rather than on boxes.

   USAGE
     <div data-reveal>…</div>              fade up (default)
     <div data-reveal="fade">…</div>       opacity only
     <div data-reveal="down">…</div>       drop in from above
     <div data-reveal="left">…</div>       slide in from the left
     <div data-reveal="right">…</div>      slide in from the right
     <div data-reveal="scale">…</div>      grow in from slightly smaller

   CINEMATIC (slower, further, out of a blur — for product shots)
     rise · sink · zoom · tilt · from-left · from-right · wipe · wipe-left
     See motion.css for what each one does. Give each layer of a separated
     asset its own variant and delay so the picture assembles in sequence.

   OPTIONS (all optional, all data attributes)
     data-reveal-delay="150"      ms before this element starts   (default 0)
     data-reveal-duration="900"   ms, overrides CSS               (default: CSS)
     data-reveal-repeat           re-animate on every re-entry, not just once

   STAGGERED GROUPS
     <ul data-reveal-group="90">            ms between children  (default 90)
       <li data-reveal>…</li>
       <li data-reveal>…</li>
     </ul>
     Every [data-reveal] inside the group gets group-index x step added to
     its own delay, in document order. Groups don't nest — the nearest wins.

   NOTES
     - The motion is a transform, so do NOT put data-reveal on the same
       element as data-parallax: the reveal's `transform: none` would
       overwrite the parallax offset. Reveal the wrapper, parallax the child.
     - Hidden only when <html> carries .js (set inline in <head>), so with
       JS off everything is simply visible.
     - Honours prefers-reduced-motion by showing everything at once.
   ============================================================ */
(function () {
  "use strict";

  var SELECTOR = "[data-reveal]";
  var GROUP = "[data-reveal-group]";
  var VISIBLE = "is-visible";
  var DEFAULT_STEP = 90;
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  function number(el, attr, fallback) {
    var value = parseFloat(el.getAttribute(attr));
    return isNaN(value) ? fallback : value;
  }

  /* Timing goes out as custom properties rather than inline transitions, so
     the stylesheet stays the one place that decides what animates. */
  function prepare(els) {
    var groupIndex = typeof Map === "function" ? new Map() : null;

    els.forEach(function (el) {
      var delay = number(el, "data-reveal-delay", 0);

      var group = el.parentElement ? el.parentElement.closest(GROUP) : null;
      if (group && groupIndex) {
        var index = groupIndex.get(group) || 0;
        delay += index * number(group, "data-reveal-group", DEFAULT_STEP);
        groupIndex.set(group, index + 1);
      }

      if (delay) el.style.setProperty("--reveal-delay", delay + "ms");

      var duration = parseFloat(el.getAttribute("data-reveal-duration"));
      if (!isNaN(duration)) el.style.setProperty("--reveal-block-duration", duration + "ms");
    });
  }

  function showAll(els) {
    els.forEach(function (el) {
      el.classList.add(VISIBLE);
    });
  }

  function start() {
    var els = Array.prototype.slice.call(document.querySelectorAll(SELECTOR));
    if (!els.length) return;

    if (reduced.matches || !("IntersectionObserver" in window)) {
      showAll(els);
      return;
    }

    prepare(els);

    /* What to watch. An element's own starting pose can carry it out of the
       frame — a 160px slide from the left on a 390px phone puts a picture
       entirely off-screen — and a transformed box that never counts as
       visible never gets revealed. So watch something that doesn't move:
         data-reveal-watch=".selector"  the nearest matching ancestor
         inside a .layer                the layer, which holds the resting
                                        position (only the child moves)
         otherwise                      the element itself */
    var watchTargetFor = function (el) {
      var selector = el.getAttribute("data-reveal-watch");
      var ancestor = selector && el.parentElement ? el.parentElement.closest(selector) : null;
      if (ancestor) return ancestor;
      var parent = el.parentElement;
      if (parent && parent.classList.contains("layer")) return parent;
      return el;
    };

    var watched = [];
    var targets = [];

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var index = watched.indexOf(entry.target);
          if (index === -1) return;
          var group = targets[index];
          var keepWatching = false;

          group.forEach(function (el) {
            var repeat = el.hasAttribute("data-reveal-repeat");
            if (repeat) keepWatching = true;
            if (entry.isIntersecting) el.classList.add(VISIBLE);
            else if (repeat) el.classList.remove(VISIBLE);
          });

          if (entry.isIntersecting && !keepWatching) observer.unobserve(entry.target);
        });
      },
      /* any part of the watched box past the bottom 10% of the screen counts
         — a ratio threshold can never be met by a box taller than the screen
         or a strip that runs off its side */
      { threshold: 0, rootMargin: "0px 0px -10% 0px" }
    );

    els.forEach(function (el) {
      var target = watchTargetFor(el);
      var index = watched.indexOf(target);
      if (index === -1) {
        watched.push(target);
        targets.push([el]);
        observer.observe(target);
      } else {
        targets[index].push(el);
      }
    });
  }

  /* Reduced motion switched on mid-session: stop hiding anything. */
  var onPrefChange = function () {
    if (reduced.matches) showAll(Array.prototype.slice.call(document.querySelectorAll(SELECTOR)));
  };
  if (reduced.addEventListener) reduced.addEventListener("change", onPrefChange);
  else if (reduced.addListener) reduced.addListener(onPrefChange);

  /* This file loads at the end of <body>, after every reveal target is
     parsed, and its classes decide visibility only after the stylesheets
     are applied — so the first layout that can paint anything is also the
     first one that can reveal it. Starting here (rather than at
     DOMContentLoaded) puts the above-the-fold entrances at the first
     render instead of a beat behind it; the observer below still owns
     everything that scrolls into view later. A deferred load lands after
     parsing too, so both script modes run against the full DOM. */
  start();
})();
