/* ============================================================
   MOBILE CART PH — Site scripts

   The shell every page shares: the mobile nav, the header's scroll states
   and the footer year. Motion lives in its own modules — reveal.js (text),
   reveal-elements.js (blocks) and parallax.js — so they can be lifted into
   another project untouched. Section-specific behaviour goes below in its
   own labelled block, in the order the sections appear on the page.
   ============================================================ */
(function () {
  "use strict";

  /* ---------- Mobile nav toggle ---------- */
  var toggle = document.querySelector(".nav-toggle");
  var headerInner = document.querySelector(".site-header__inner");
  if (toggle && headerInner) {
    toggle.addEventListener("click", function () {
      var open = headerInner.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    // close menu when a link is tapped
    headerInner.querySelectorAll(".nav-links a").forEach(function (link) {
      link.addEventListener("click", function () {
        headerInner.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }

  /* ---------- Nav bar: transparent at rest, solid once moved ----------
     Three states, and the order of the checks below is what decides them:
       at the top      — no ground at all, so the hero shows through
       scrolling down  — out of the way, solid for when it comes back
       scrolling up    — solid, on screen, because that is when it is wanted

     The top check comes first: it has to beat the direction checks, or
     scrolling down through the last stretch to the top would leave the bar
     hidden right where it should be sitting plain over the hero. */
  var navBar = document.querySelector(".site-header");

  if (navBar) {
    var NAV_TOP = 40; /* the first stretch still counts as "at the top" */
    var NAV_STEP = 4; /* ignore jitter smaller than this */
    var navLastY = window.scrollY;
    var navFrame = 0;

    var syncNav = function () {
      var y = window.scrollY;

      if (y <= NAV_TOP) {
        navBar.classList.remove("is-solid", "is-hidden");
      } else {
        navBar.classList.add("is-solid");
        if (y < navLastY - NAV_STEP) navBar.classList.remove("is-hidden");
        else if (y > navLastY + NAV_STEP) navBar.classList.add("is-hidden");
      }

      /* only move the reference when the reading was a real move, or a slow
         drag would never accumulate past NAV_STEP and nothing would fire */
      if (Math.abs(y - navLastY) > NAV_STEP) navLastY = y;
    };

    window.addEventListener(
      "scroll",
      function () {
        if (navFrame) return;
        navFrame = requestAnimationFrame(function () {
          navFrame = 0;
          syncNav();
        });
      },
      { passive: true }
    );
    syncNav();
  }

  /* ---------- Section behaviour ----------
     Add one labelled block per section that needs script, in page order.
     Each one starts by looking for its own hook and bails when the page
     doesn't have it, so every page can load this single file. */

  /* ---------- Home hero — unfold once, then rest on the open frame ---------- */
  document.querySelectorAll("[data-play-once]").forEach(function (video) {
    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    var delay = Number(video.getAttribute("data-play-delay")) || 0;
    var visible = false;
    var finished = false;
    var timer;
    var observer;

    function finish() {
      finished = true;
      clearTimeout(timer);
      if (observer) observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      if (reduce.removeEventListener) reduce.removeEventListener("change", sync);
      else if (reduce.removeListener) reduce.removeListener(sync);
    }

    function showStill() {
      if (finished) return;
      finish();
      video.pause();
      video.poster = video.getAttribute("data-still");
      // Reset any frame already on screen so the new poster can show.
      video.preload = "none";
      video.load();
    }

    function play() {
      if (finished || !visible || document.hidden || reduce.matches) return;
      delay = 0;
      /* Asked here, not at load: every video reports NO_SOURCE for a moment
         while the browser is still choosing between its <source>s. */
      if (video.networkState === video.NETWORK_NO_SOURCE) return showStill();
      var attempt = video.play();
      if (attempt) attempt.catch(function (error) {
        if (error.name !== "AbortError") showStill();
      });
    }

    function sync() {
      clearTimeout(timer);
      if (finished || video.ended) return finish();
      if (reduce.matches) return showStill();
      if (!visible || document.hidden) video.pause();
      else if (delay) timer = setTimeout(play, delay);
      else play();
    }

    if (reduce.matches || video.error || !window.IntersectionObserver) return showStill();

    video.addEventListener("ended", finish);
    /* A <source> skipped by its media query also reports an error, and the
       browser moves on to the next. Only the last one failing is the end. */
    video.addEventListener("error", function (event) {
      if (event.target === video || event.target === video.lastElementChild) showStill();
    }, true);
    document.addEventListener("visibilitychange", sync);
    if (reduce.addEventListener) reduce.addEventListener("change", sync);
    else if (reduce.addListener) reduce.addListener(sync);

    observer = new IntersectionObserver(function (entries) {
      /* Judged by height alone: on a phone the clip's white margins hang off
         both sides, so its visible AREA never gets near the whole. */
      var entry = entries[entries.length - 1];
      var shown = entry.intersectionRect.height >= entry.boundingClientRect.height * 0.55;
      if (shown === visible) return;
      visible = shown;
      sync();
    }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] });
    observer.observe(video);
  });

  /* ---------- Shelf carousels (All Products) ----------
     Each rail scrolls natively (touch, trackpad, snap); the round buttons
     move it by one tile and grey out at either end. */
  document.querySelectorAll(".shelf").forEach(function (shelf) {
    var rail = shelf.querySelector("[data-rail]");
    var prev = shelf.querySelector("[data-rail-prev]");
    var next = shelf.querySelector("[data-rail-next]");
    if (!rail || !prev || !next) return;

    var step = function () {
      var first = rail.firstElementChild;
      var gap = parseFloat(getComputedStyle(rail).columnGap) || 0;
      return first ? first.getBoundingClientRect().width + gap : rail.clientWidth;
    };

    var sync = function () {
      var max = rail.scrollWidth - rail.clientWidth - 2;
      prev.disabled = rail.scrollLeft <= 2;
      next.disabled = rail.scrollLeft >= max;
    };

    prev.addEventListener("click", function () { rail.scrollBy({ left: -step(), behavior: "smooth" }); });
    next.addEventListener("click", function () { rail.scrollBy({ left: step(), behavior: "smooth" }); });
    rail.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    sync();
  });

  /* ---------- The way you want to buy: pinned, one way at a time ----------
     The band stands still for a screen while the three rows land in turn.
     The section is made taller than the screen in CSS; how far we are
     through that extra height is the progress the rows step on.

     The rows carry data-reveal for the phone layout, where they simply
     arrive as they scroll in. Here that would fire all three at once — the
     sticky column never leaves the screen — so while the band is pinned the
     attribute is lifted off them and the stepping below owns the reveal. */
  (function () {
    var section = document.querySelector(".ways");
    if (!section) return;
    var ways = Array.prototype.slice.call(section.querySelectorAll(".way"));
    if (!ways.length) return;

    /* must match the stylesheet's query exactly, or the band would be
       classed as pinned while none of the pinned rules applied */
    var desktop = window.matchMedia("(min-width: 1001px) and (min-height: 700px)");
    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    var pinned = false;
    var frame = 0;

    /* 0 as the band arrives, 1 as it lets go */
    function progress() {
      var r = section.getBoundingClientRect();
      var run = r.height - window.innerHeight;
      if (run <= 0) return 1;
      return Math.max(0, Math.min(1, -r.top / run));
    }

    function sync() {
      frame = 0;
      if (!pinned) return;
      var p = progress();
      ways.forEach(function (way, i) {
        /* the first row is already there when the band arrives, so the
           column is never sat empty beside the heading; the other two land
           across the run, both in with a third of it left to read them */
        way.classList.toggle("is-step", p >= i * 0.3);
      });
    }

    function onScroll() {
      if (frame) return;
      frame = window.requestAnimationFrame(sync);
    }

    function pin() {
      if (pinned) return;
      /* class first, then the attribute: hiding stays unbroken between the
         two, so the rows cannot flash into view for a frame */
      section.classList.add("ways--pinned");
      ways.forEach(function (way) {
        var kind = way.getAttribute("data-reveal");
        if (kind !== null) {
          way.setAttribute("data-reveal-pinned", kind);
          way.removeAttribute("data-reveal");
        }
      });
      pinned = true;
      sync();
    }

    function unpin() {
      if (!pinned) return;
      ways.forEach(function (way) {
        var kind = way.getAttribute("data-reveal-pinned");
        if (kind !== null) {
          way.setAttribute("data-reveal", kind);
          way.removeAttribute("data-reveal-pinned");
        }
        way.classList.remove("is-step");
      });
      section.classList.remove("ways--pinned");
      pinned = false;
    }

    function apply() {
      if (desktop.matches && !reduce.matches) pin();
      else unpin();
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", function () { apply(); onScroll(); });
    if (desktop.addEventListener) {
      desktop.addEventListener("change", apply);
      reduce.addEventListener("change", apply);
    }

    apply();
  })();

  /* ---------- Creeping strips (customer photos, reviews) ----------
     The page scroll used to deal these sideways. They scroll by hand at
     every width now, and on a pointer device they also creep along on
     their own, so a desktop still sees the cards past the edge move.

     The loop is seamless because the cards are cloned once: passing the
     end of the first set jumps back by exactly that set's width, which
     lands on the identical card. A hover, a focus or a hidden tab stops
     the creep, so it never fights a hand on the strip. */
  (function () {
    var strips = Array.prototype.slice.call(
      document.querySelectorAll(".customers__track, .reviews__track")
    );
    if (!strips.length) return;

    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    /* desktop view, by the same 900px line the stylesheet splits on */
    var desktop = window.matchMedia("(min-width: 901px)");
    var SPEED = 26; // px a second

    strips.forEach(function (strip) {
      var frame = null;
      var last = 0;
      var pos = 0;
      var span = 0; // width of one full set of cards
      var held = false;
      var firstCopy = null;

      function wanted() {
        return desktop.matches && !reduce.matches;
      }

      function addCopies() {
        if (firstCopy) return;
        Array.prototype.slice.call(strip.children).forEach(function (card) {
          var copy = card.cloneNode(true);
          copy.setAttribute("aria-hidden", "true");
          copy.setAttribute("data-strip-copy", "");
          /* the copy must not sit waiting on a reveal that already fired */
          copy.removeAttribute("data-reveal");
          copy.removeAttribute("data-reveal-watch");
          copy.removeAttribute("data-reveal-delay");
          strip.appendChild(copy);
          if (!firstCopy) firstCopy = copy;
        });
      }

      function dropCopies() {
        if (!firstCopy) return;
        strip.querySelectorAll("[data-strip-copy]").forEach(function (copy) {
          copy.parentNode.removeChild(copy);
        });
        firstCopy = null;
      }

      /* measured off the first copy, not scrollWidth/2: the track's own
         padding sits outside the sets and would skew a halving */
      function measure() {
        var first = strip.firstElementChild;
        span = firstCopy && first ? firstCopy.offsetLeft - first.offsetLeft : 0;
      }

      function tick(now) {
        var dt = last ? Math.min(now - last, 100) : 0; // a woken tab must not lurch
        last = now;
        pos += (SPEED * dt) / 1000;
        if (span > 0 && pos >= span) pos -= span;
        strip.scrollLeft = pos;
        frame = window.requestAnimationFrame(tick);
      }

      function play() {
        if (frame || held || document.hidden || !wanted()) return;
        if (strip.scrollWidth <= strip.clientWidth + 1) return;
        pos = strip.scrollLeft; // pick up wherever a hand left it
        last = 0;
        frame = window.requestAnimationFrame(tick);
      }

      function stop() {
        if (!frame) return;
        window.cancelAnimationFrame(frame);
        frame = null;
      }

      function apply() {
        if (!wanted()) {
          stop();
          dropCopies();
          strip.style.scrollSnapType = "";
          return;
        }
        addCopies();
        /* snapping would haul the strip back to a card edge every frame */
        strip.style.scrollSnapType = "none";
        measure();
        play();
      }

      function hold() { held = true; stop(); }
      function release() { held = false; play(); }

      strip.addEventListener("pointerenter", hold);
      strip.addEventListener("pointerleave", release);
      /* a press counts too: on a touchscreen there is no hover to go by */
      strip.addEventListener("pointerdown", hold);
      strip.addEventListener("pointerup", release);
      strip.addEventListener("pointercancel", release);
      strip.addEventListener("focusin", hold);
      strip.addEventListener("focusout", release);
      document.addEventListener("visibilitychange", function () {
        if (document.hidden) stop(); else play();
      });
      window.addEventListener("resize", measure);
      if (desktop.addEventListener) {
        desktop.addEventListener("change", apply);
        reduce.addEventListener("change", apply);
      }

      apply();
    });
  })();

  /* ---------- Product gallery ----------
     Thumbs carry the picture they stand for on data-full; a colour swatch
     can carry one on data-image. Picking either preloads the picture, fades
     the main one out, then swaps and fades back, so the slot never blinks
     empty. Only the latest pick may land: a slow picture asked for earlier
     never overwrites a newer one. */
  (function () {
    var thumbs = Array.prototype.slice.call(document.querySelectorAll(".pdp-thumbs .pdp-thumb"));
    var main = document.querySelector("[data-gallery-main]");
    var hero = document.querySelector(".pdp-hero__art");
    if (!thumbs.length || !main || !hero) return;

    var swatchBox = document.querySelector("[data-swatches]");
    var colourName = document.querySelector("[data-colour-name]");
    var wanted = hero.getAttribute("src"); /* the picture showing, or on its way */
    var ticket = 0;

    var thumbFor = function (src) {
      for (var i = 0; i < thumbs.length; i++) {
        if (thumbs[i].getAttribute("data-full") === src) return i;
      }
      return -1;
    };

    /* the thumb standing for the opening picture, or -1 when the page opens
       on a designed shot that has no thumb of its own */
    var current = thumbFor(wanted);

    var mark = function (index) {
      current = index;
      thumbs.forEach(function (thumb, i) {
        thumb.classList.toggle("is-selected", i === index);
        if (i === index) thumb.setAttribute("aria-current", "true");
        else thumb.removeAttribute("aria-current");
      });
    };
    mark(current);

    var swap = function (src) {
      if (src === wanted) return;
      wanted = src;
      var mine = ++ticket;
      var next = new Image();
      next.onload = function () {
        if (mine !== ticket) return;
        main.classList.add("is-swapping");
        setTimeout(function () {
          if (mine !== ticket) return;
          hero.src = src;
          main.classList.remove("is-swapping");
        }, 260);
      };
      next.onerror = function () {
        if (mine !== ticket) return;
        /* keep the picture that is there rather than a broken one */
        wanted = hero.getAttribute("src");
        main.classList.remove("is-swapping");
      };
      next.src = src;
    };

    /* a thumb that is one colour's own picture presses that colour too, so
       the name, the pressed swatch and the picture never disagree */
    var pressColourOf = function (src) {
      if (!swatchBox) return;
      var buttons = swatchBox.querySelectorAll("button");
      var match = null;
      for (var i = 0; i < buttons.length; i++) {
        if (buttons[i].getAttribute("data-image") === src) match = buttons[i];
      }
      if (!match) return;
      for (var j = 0; j < buttons.length; j++) {
        buttons[j].setAttribute("aria-pressed", buttons[j] === match ? "true" : "false");
      }
      if (colourName) colourName.textContent = match.getAttribute("data-colour");
    };

    var show = function (index) {
      index = (index + thumbs.length) % thumbs.length;
      var src = thumbs[index].getAttribute("data-full");
      if (!src) return;
      mark(index);
      pressColourOf(src);
      swap(src);
    };

    thumbs.forEach(function (thumb, i) {
      thumb.addEventListener("click", function () { show(i); });
    });

    var prev = main.querySelector("[data-gallery-prev]");
    var nextBtn = main.querySelector("[data-gallery-next]");
    /* from a picture with no thumb, Prev starts at the last thumb, Next at the first */
    if (prev) prev.addEventListener("click", function () { show(current < 0 ? thumbs.length - 1 : current - 1); });
    if (nextBtn) nextBtn.addEventListener("click", function () { show(current + 1); });

    /* A colour swatch that names a picture shows that finish: through its
       thumb when the gallery has one, so the arrows carry on from there, or
       straight into the main slot when it is a colour-only shot. Pressing
       the swatch and renaming the legend is the options block's job. */
    if (swatchBox) {
      swatchBox.querySelectorAll("[data-image]").forEach(function (swatch) {
        swatch.addEventListener("click", function () {
          var src = swatch.getAttribute("data-image");
          mark(thumbFor(src));
          swap(src);
        });
      });
    }
  })();

  /* ---------- Product options ----------
     Colour swatches rename the legend; storage pills set the headline
     price; the stepper keeps the quantity between 1 and 10. */
  (function () {
    var group = function (container, onPick) {
      if (!container) return;
      var buttons = container.querySelectorAll("button");
      buttons.forEach(function (button) {
        button.addEventListener("click", function () {
          buttons.forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
          button.setAttribute("aria-pressed", "true");
          onPick(button);
        });
      });
    };

    var colourName = document.querySelector("[data-colour-name]");
    group(document.querySelector("[data-swatches]"), function (button) {
      if (colourName) colourName.textContent = button.getAttribute("data-colour");
    });

    var price = document.querySelector("[data-price-display]");
    group(document.querySelector("[data-capacities]"), function (button) {
      if (price) price.textContent = button.getAttribute("data-price");
    });

    var qty = document.querySelector("[data-qty]");
    if (qty) {
      var out = qty.querySelector("output");
      qty.querySelectorAll("[data-qty-step]").forEach(function (button) {
        button.addEventListener("click", function () {
          var value = parseInt(out.textContent, 10) + parseInt(button.getAttribute("data-qty-step"), 10);
          out.textContent = Math.max(1, Math.min(10, value));
        });
      });
    }
  })();

  /* ---------- Footer year ---------- */
  var yearEl = document.querySelector("[data-year]");
  if (yearEl) yearEl.textContent = new Date().getFullYear();
})();
