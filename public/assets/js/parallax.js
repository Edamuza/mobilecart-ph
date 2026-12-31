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
     On a scroll timeline, set the endpoints once and let the browser
     interpolate the transform. Otherwise, fine pointers keep the original
     rAF path with --parallax, --parallax-x and --parallax-rotate. Touch
     browsers without timelines leave the layers still.

   NOTES
     - IntersectionObserver scopes will-change to nearby layers and keeps
       distant layers out of the fallback's read/write loop.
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

  var fine = window.matchMedia("(hover: hover) and (pointer: fine)");
  var timelines = window.CSS && CSS.supports("animation-timeline: view()") &&
    CSS.supports("animation-timeline: scroll(root)") &&
    CSS.supports("animation-range: cover calc(50% - 1px) cover 50%");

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

  /* The old loop measured the already translated centre. At rest its
     offset y = speed * (distance - y), so use speed / (1 + speed) with
     view(), which tracks the untransformed box. Shorten the animation
     range at each cap so the slope stays the same between the limits. */
  function configure(item) {
    if (item.el.classList.contains("has-timeline")) return;
    var scale = item.fromTop ? 1 : 1 / (1 + item.speed);
    var slope = item.speed * scale;
    var drift = (item.drift || 0) * scale;
    var turn = (item.turn || 0) * scale / 100;
    // Uncapped layers have already left their clipped bands by 4096px.
    var extent = turn ? 30 / Math.abs(turn) : 4096;
    function distance(cap) {
      return slope ? Math.min(extent, cap / Math.abs(slope)) : extent;
    }
    var before = item.fromTop ? 0 : distance(slope < 0 ? item.forward : item.back);
    var after = distance(slope < 0 ? item.back : item.forward);
    var style = item.el.style;
    // The first paint of these two banners used the untranslated centre.
    // Keep that initial framing, blending into the steady path on scroll.
    if (item.el.matches(".about-hero__bg, .page-intro__art")) {
      var rect = item.el.getBoundingClientRect();
      var centre = window.innerHeight / 2 - (rect.top + rect.bottom) / 2 - window.scrollY;
      var y = Math.max(-item.back, Math.min(item.forward, centre * item.speed));
      var settled = Math.max(-item.back, Math.min(item.forward, centre * slope));
      style.setProperty("--initial-y", round(y - settled) + "px");
      style.setProperty("--initial-x", round(settled * (item.drift || 0)) + "px");
    }
    style.setProperty("--slope", slope);
    style.setProperty("--enter", before + "px");
    style.setProperty("--leave", after + "px");
    if (drift) {
      style.setProperty("--drift", drift);
      if (item.el.matches(".page-intro__art")) {
        // Category art keeps drifting sideways after hitting its vertical cap.
        style.setProperty("--end-x", item.forward + "px");
        style.setProperty("--drift-end", item.forward * (1 + 1 / item.drift) + "px");
      }
    }
    if (turn) {
      style.setProperty("--start-turn", -before * turn + "deg");
      style.setProperty("--end-turn", after * turn + "deg");
    }
    item.el.classList.add("has-timeline");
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
      if (item.pinned || (proximity && !item.el.classList.contains("is-near"))) {
        offsets.push(null);
        continue;
      }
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

  function resize() {
    items.forEach(function (item) {
      item.pinned = getComputedStyle(item.el).getPropertyValue("--parallax-motion").trim() === "none";
    });
    request();
  }

  function start() {
    if (proximity) proximity.disconnect();
    window.removeEventListener("scroll", request);
    window.removeEventListener("resize", resize);
    items.forEach(function (item) {
      item.el.style.removeProperty("--parallax");
      item.el.style.removeProperty("--parallax-x");
      item.el.style.removeProperty("--parallax-rotate");
    });
    items = [];
    var layers = Array.prototype.map.call(document.querySelectorAll(SELECTOR), read);
    layers.forEach(function (item) {
      item.el.classList.remove("is-near");
      if (reduce.matches) return;
      // The optional horizontal axis measures the viewport's x centre.
      // No current page uses it. Keep its desktop fallback.
      if (timelines && item.axis === "y") configure(item);
      else if (fine.matches) items.push(item);
    });
    if (reduce.matches || !layers.length || (!timelines && !items.length)) return;

    if (window.IntersectionObserver) {
      proximity = new IntersectionObserver(function (entries) {
        if (reduce.matches) return;
        entries.forEach(function (entry) {
          entry.target.classList.toggle("is-near", entry.isIntersecting);
        });
        if (items.length) request();
      }, { rootMargin: "50% 0px" });
      layers.forEach(function (item) { proximity.observe(item.el); });
    }

    if (items.length) {
      window.addEventListener("scroll", request, { passive: true });
      window.addEventListener("resize", resize);
      resize();
    }
  }

  /* Reduced motion can be switched on mid-session; drop back to nothing. */
  [reduce, fine].forEach(function (query) {
    if (query.addEventListener) query.addEventListener("change", start);
    else if (query.addListener) query.addListener(start);
  });

  // Wait for the first frame, when Safari has settled the initial viewport.
  function init() {
    window.requestAnimationFrame(start);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
