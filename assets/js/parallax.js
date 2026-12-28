/* ============================================================
   MOBILE CART PH — Parallax
   Reusable, dependency-free. Drifts an element against the scroll so it
   travels a little slower — or faster — than the page it sits on.

   USAGE
     <img data-parallax>              default speed
     <img data-parallax="0.25">       moves at 75% of the page's rate
     <img data-parallax="-0.15">      moves faster than the page instead

   The number is how much of the scroll to hold back: 0 is pinned to the
   page, 1 would stand still against the viewport. Anything past about 0.35
   reads as a slide rather than as depth.

   OPTIONS (all optional, all data attributes)
     data-parallax-from="top"    measure from the top of the page instead of centre
     data-parallax-axis="x"      drift sideways instead of down
     data-parallax-max="120"     clamp the travel, in px
     data-parallax-max="90 20"   clamp each direction separately — back
                                 first, then forward. The two often have
                                 different room: a bleed can have a whole
                                 band to rise into and a headline to avoid
                                 on the way down.
     data-parallax-x="0.2"       also drift sideways as the page scrolls —
                                 the fraction of the vertical distance to
                                 travel across. Negative drifts left. Works
                                 with data-parallax="0" for a pure slide.
     data-parallax-rotate="4"    also turn as it crosses the screen, in
                                 degrees per 100px from centre (±30 max)

   LAYERED ASSETS
     Give each layer of a separated asset its own speed and it pulls apart
     into depth as the page moves — the layer in front travelling most:
       <div class="stack">
         <img data-parallax="0.04"  …back…>
         <img data-parallax="-0.08" data-parallax-x="0.03" …front…>
       </div>

   HOW IT REACHES THE ELEMENT
     The offset is written to a custom property, --parallax, rather than to
     `transform` — several of the assets here already carry a transform of
     their own (a centring translate, a rotation), and overwriting it would
     drop them out of place. The stylesheet composes the two:

       transform: translateY(-50%) translate3d(0, var(--parallax, 0), 0);

     The sideways drift and the turn go out the same way, on --parallax-x and
     --parallax-rotate.

   NOTES
     - Everything is measured in one rAF per scroll — reads first, then
       writes, so there is no layout thrash — and centre-based layers well clear of the
       screen are skipped. IntersectionObserver only controls the .is-near
       hint for will-change. Its callbacks can be throttled in a background
       tab, so offsets never depend on observer timing.
     - An element that is moved needs room to move into, or it will pull its
       own edge into frame. That is the stylesheet's job, not this file's:
       give it a little more height than its box and pull it back up.
     - Honours prefers-reduced-motion by leaving every offset at zero.
   ============================================================ */
(function () {
  "use strict";

  var SELECTOR = "[data-parallax]";
  var DEFAULT_SPEED = 0.18;

  var items = [];
  var proximity = null;
  var ticking = false;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

  function read(el) {
    var raw = parseFloat(el.getAttribute("data-parallax"));
    var caps = (el.getAttribute("data-parallax-max") || "")
      .trim()
      .split(/\s+/)
      .map(parseFloat)
      .filter(function (n) {
        return !isNaN(n);
      });
    return {
      el: el,
      fromTop: el.getAttribute("data-parallax-from") === "top",
      speed: isNaN(raw) ? DEFAULT_SPEED : raw,
      axis: el.getAttribute("data-parallax-axis") === "x" ? "x" : "y",
      back: caps.length ? Math.abs(caps[0]) : Infinity,
      forward: caps.length ? Math.abs(caps.length > 1 ? caps[1] : caps[0]) : Infinity,
      drift: parseFloat(el.getAttribute("data-parallax-x")),
      turn: parseFloat(el.getAttribute("data-parallax-rotate")),
    };
  }

  /* The offset grows as the element rises past the middle of the screen, so
     the element ends up travelling (1 - speed) of the distance the page does.
     Measured against the element's own centre rather than its top, so a tall
     bleed and a short one drift about the same amount as they cross. */
  function update() {
    ticking = false;
    if (reduce.matches || !items.length) return;

    var vh = window.innerHeight;
    var vw = window.innerWidth;
    var scroll = Math.max(0, window.scrollY);
    var offsets = [];

    // read every position first, then write — never interleaved
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      // Top-based layers never read their own transform, even on a jump back up.
      var distance = scroll;
      var vertical = scroll;
      if (!item.fromTop) {
        var r = item.el.getBoundingClientRect();
        if (r.bottom < -vh * 0.25 || r.top > vh * 1.25) {
          offsets.push(null);
          continue;
        }

        // Drift and turn follow the vertical scroll even on a sideways layer.
        vertical = vh / 2 - (r.top + r.bottom) / 2;
        distance = item.axis === "x" ? vw / 2 - (r.left + r.right) / 2 : vertical;
      }
      var d = distance * item.speed;
      offsets.push({
        y: Math.max(-item.back, Math.min(item.forward, d)),
        x: isNaN(item.drift) ? null : Math.max(-item.back, Math.min(item.forward, vertical * item.drift)),
        turn: isNaN(item.turn) ? null : Math.max(-30, Math.min(30, (vertical / 100) * item.turn)),
      });
    }

    for (var j = 0; j < items.length; j++) {
      var o = offsets[j];
      if (o === null) continue;
      var style = items[j].el.style;
      style.setProperty("--parallax", round(o.y) + "px");
      if (o.x !== null) style.setProperty("--parallax-x", round(o.x) + "px");
      if (o.turn !== null) style.setProperty("--parallax-rotate", round(o.turn) + "deg");
    }
  }

  function round(n) {
    return Math.round(n * 100) / 100;
  }

  function request() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(update);
  }

  function clear() {
    if (proximity) proximity.disconnect();
    items.forEach(function (item) {
      item.el.classList.remove("is-near");
      item.el.style.setProperty("--parallax", "0px");
      item.el.style.removeProperty("--parallax-x");
      item.el.style.removeProperty("--parallax-rotate");
    });
  }

  var listening = false;

  function start() {
    var els = document.querySelectorAll(SELECTOR);
    if (!els.length) return;

    items = Array.prototype.map.call(els, read);

    if (reduce.matches) {
      clear();
      return;
    }

    if (window.IntersectionObserver) {
      if (!proximity) {
        proximity = new IntersectionObserver(function (entries) {
          if (reduce.matches) return;
          entries.forEach(function (entry) {
            entry.target.classList.toggle("is-near", entry.isIntersecting);
          });
        }, { rootMargin: "50% 0px" });
      }
      items.forEach(function (item) { proximity.observe(item.el); });
    }

    if (!listening) {
      window.addEventListener("scroll", request, { passive: true });
      window.addEventListener("resize", request);
      listening = true;
    }
    request();
  }

  /* Reduced motion can be switched on mid-session; drop back to nothing. */
  var onPrefChange = function () {
    if (reduce.matches) clear();
    else start();
  };
  if (reduce.addEventListener) reduce.addEventListener("change", onPrefChange);
  else if (reduce.addListener) reduce.addListener(onPrefChange);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
