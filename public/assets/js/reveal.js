/* ============================================================
   MOBILE CART PH — Text reveal
   Reusable, dependency-free. Masks text at its base and slides it up
   into view, line by line.

   USAGE
     <h2 data-reveal-text>One<br>Two</h2>     split on authored <br>
     <h2 data-reveal-text>a long heading</h2>  split on rendered lines
     <h2 data-reveal-text="words">…</h2>       one mask per word

   OPTIONS (all optional, all data attributes)
     data-reveal-stagger="110"   ms between lines            (default 110)
     data-reveal-delay="200"     ms before the first line    (default 0)
     data-reveal-duration="600"  ms per line, overrides CSS  (default: CSS)
     data-reveal-repeat          re-animate on every re-entry, not just once
     Total staggered delay is capped at 200ms and explicit duration at 650ms.

   NOTES
     - `lines` mode splits on <br> when present, otherwise measures where
       the browser actually broke the text and re-splits on resize.
     - Elements containing markup other than <br> are revealed as a single
       mask, so their markup survives.
     - `words` mode needs no re-measuring: each word carries its own mask,
       so it reflows freely. Leave body paragraphs in natural flow.
     - Honours prefers-reduced-motion by revealing with no movement.
   ============================================================ */
(function () {
  "use strict";

  var SELECTOR = "[data-reveal-text]";
  var READY = "is-reveal-ready";
  var REVEALED = "is-revealed";
  var INSTANT = "is-reveal-instant";
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  var items = []; // { el, mode, needsRemeasure, revealed }
  var observer = null;
  var lastWidth = window.innerWidth;

  function number(el, attr, fallback) {
    var value = parseFloat(el.getAttribute(attr));
    return isNaN(value) ? fallback : value;
  }

  /* One masked line: the outer span clips, the inner span moves. */
  function buildLine(nodes, isWord) {
    var line = document.createElement("span");
    line.className = "reveal__line" + (isWord ? " reveal__line--word" : "");
    var inner = document.createElement("span");
    inner.className = "reveal__inner";
    for (var i = 0; i < nodes.length; i++) inner.appendChild(nodes[i]);
    line.appendChild(inner);
    return line;
  }

  /* Authored line breaks win over measured ones. */
  function groupsFromBreaks(el) {
    var groups = [];
    var current = [];
    var nodes = Array.prototype.slice.call(el.childNodes);
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].nodeName === "BR") {
        if (current.length) groups.push(current);
        current = [];
      } else {
        current.push(nodes[i]);
      }
    }
    if (current.length) groups.push(current);
    return groups;
  }

  /* Where did the browser actually break this text? Probe each word for its
     offsetTop and group by row. Costs one layout pass per element. */
  function groupsFromLayout(el) {
    var text = el.textContent.replace(/\s+/g, " ").trim();
    if (!text) return [];

    var words = text.split(" ");
    var probes = [];
    el.textContent = "";
    for (var i = 0; i < words.length; i++) {
      if (i) el.appendChild(document.createTextNode(" "));
      var probe = document.createElement("span");
      probe.textContent = words[i];
      el.appendChild(probe);
      probes.push(probe);
    }

    var rows = [];
    var lastTop = null;
    for (var j = 0; j < probes.length; j++) {
      var top = probes[j].offsetTop;
      if (lastTop === null || Math.abs(top - lastTop) > 2) {
        rows.push([]);
        lastTop = top;
      }
      rows[rows.length - 1].push(probes[j].textContent);
    }

    return rows.map(function (row) {
      return [document.createTextNode(row.join(" "))];
    });
  }

  function split(item) {
    var el = item.el;

    // keep the source markup so a resize can re-split from scratch
    if (item.original === undefined) item.original = el.innerHTML;
    else el.innerHTML = item.original;

    /* Measure in the element's natural flow. While READY is applied the
       element is a flex column, which is not the layout the text will be
       measured against. */
    el.classList.remove(READY);

    var frag = document.createDocumentFragment();
    var lines = [];
    var i;
    var authoredBreaks = false;

    if (item.mode === "words") {
      var words = el.textContent.replace(/\s+/g, " ").trim().split(" ");
      for (i = 0; i < words.length; i++) {
        if (i) frag.appendChild(document.createTextNode(" "));
        var word = buildLine([document.createTextNode(words[i])], true);
        frag.appendChild(word);
        lines.push(word);
      }
    } else {
      var groups;
      /* Read the authored markup, not the split DOM: from here on the
         teardown below drops every <br> from the element, so a check made
         after it could never see an authored break. */
      if (el.querySelector("br")) {
        authoredBreaks = true;
        groups = groupsFromBreaks(el);
      } else if (el.children.length) {
        // contains markup — reveal in one piece rather than destroy it
        groups = [Array.prototype.slice.call(el.childNodes)];
      } else {
        groups = groupsFromLayout(el);
      }
      for (i = 0; i < groups.length; i++) {
        var line = buildLine(groups[i], false);
        frag.appendChild(line);
        lines.push(line);
      }
    }

    el.innerHTML = "";
    el.appendChild(frag);
    el.classList.add(READY);

    /* A measured line that renders as more than one row is half-hidden inside
       its own mask — the classic symptom of splitting against metrics that
       later changed (a font swapping in, a container resizing). Rather than
       ship clipped text, fall back to per-word masks, which cannot wrap. */
    if (item.mode === "lines" && !item.fellBack) {
      for (i = 0; i < lines.length; i++) {
        if (lines[i].firstChild.getClientRects().length > 1) {
          item.fellBack = true;
          item.mode = "words";
          split(item);
          return;
        }
      }
    }

    // stagger + optional duration override, applied to the moving inner span
    var delay = number(el, "data-reveal-delay", 0);
    var stagger = number(el, "data-reveal-stagger", 110);
    var duration = parseFloat(el.getAttribute("data-reveal-duration"));
    for (i = 0; i < lines.length; i++) {
      var inner = lines[i].firstChild;
      inner.style.transitionDelay = Math.min(delay + i * stagger, 200) + "ms";
      if (!isNaN(duration)) inner.style.transitionDuration = Math.min(duration, 650) + "ms";
    }

    /* Only a heading split on *measured* breaks can re-split usefully:
       authored <br> groups keep their breaks at any width, and a single
       measured line has nothing to re-wrap. The <br> test uses the flag
       captured above, before the teardown emptied the element. */
    item.needsRemeasure =
      item.mode !== "words" && !authoredBreaks && lines.length > 1;
  }

  function reveal(item) {
    item.revealed = true;
    item.el.classList.add(REVEALED);
  }

  function hide(item) {
    item.revealed = false;
    item.el.classList.remove(REVEALED);
  }

  /* Words-mode paragraphs are revealed whole (see init): no mask, no
     measuring, no animation. Waiting for the web font before showing them
     only keeps real text invisible — the stylesheet already paints them,
     this lands the matching classes early so nothing down the line ever
     sees them as pending. Split modes still need the font gate below. */
  function showParagraphs() {
    var paragraphs = document.querySelectorAll('p[data-reveal-text="words"]');
    for (var i = 0; i < paragraphs.length; i++) {
      paragraphs[i].classList.add(READY, REVEALED);
    }
  }

  function init() {
    lastWidth = window.innerWidth;
    var nodes = document.querySelectorAll(SELECTOR);
    if (!nodes.length) return;

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var mode = el.getAttribute("data-reveal-text") === "words" ? "words" : "lines";
      if (mode === "words" && el.matches("p")) {
        el.classList.add(READY, REVEALED);
        continue;
      }
      var item = { el: el, mode: mode, revealed: false, needsRemeasure: false };
      split(item);
      items.push(item);
    }

    if (reduced.matches) {
      items.forEach(reveal); // no movement, just present
      return;
    }

    if (!("IntersectionObserver" in window)) {
      items.forEach(reveal);
      return;
    }

    observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var item = null;
          for (var i = 0; i < items.length; i++) {
            if (items[i].el === entry.target) item = items[i];
          }
          if (!item) return;

          if (entry.isIntersecting) {
            reveal(item);
            if (!item.el.hasAttribute("data-reveal-repeat")) {
              observer.unobserve(entry.target);
            }
          } else if (item.el.hasAttribute("data-reveal-repeat")) {
            hide(item);
          }
        });
      },
      { threshold: 0.15, rootMargin: "0px 0px -8% 0px" }
    );

    items.forEach(function (item) {
      /* Both gates have to clear: the media one so the copy doesn't animate
         over black, and the intro one so it doesn't animate behind a plate
         that hasn't lifted yet. */
      var gates = [introGate(), gateFor(item.el)].filter(Boolean);

      if (!gates.length) {
        observer.observe(item.el);
        return;
      }

      Promise.all(gates).then(function () {
        observer.observe(item.el);
      });
    });
  }

  /* The intro plate covers the page for as long as it is up, so a reveal
     that runs underneath it is spent before anyone sees it. Where a plate
     exists, hold every gated reveal until it reports itself gone.

     Nothing here knows what the plate is or how it leaves — only that it
     announces itself on intro:done. Pages without one are unaffected. */
  function introGate() {
    var plate = document.querySelector("[data-intro]");
    if (!plate || plate.classList.contains("is-done")) return null;

    return new Promise(function (resolve) {
      document.addEventListener("intro:done", resolve, { once: true });
      /* a signal that never arrives must not strand the copy off screen */
      setTimeout(resolve, 8000);
    });
  }

  /* Optional hold: don't reveal until some media is actually showing a frame.
     Put data-reveal-wait="<selector>" on the target or any ancestor —
     <div class="hero__copy" data-reveal-wait="[data-hero-bg]"> gates every
     reveal inside it. Waits for the first decoded frame, NOT the full file, so
     a big clip doesn't stall the copy. Resolves on error and on a timeout
     (data-reveal-wait-timeout, default 2500ms) so a missing or slow source can
     never leave the text hidden for good. */
  function gateFor(el) {
    var host = el.closest ? el.closest("[data-reveal-wait]") : null;
    if (!host) return null;

    var selector = host.getAttribute("data-reveal-wait");
    var media = selector ? document.querySelector(selector) : null;
    if (!media) return null;

    var timeout = number(host, "data-reveal-wait-timeout", 2500);

    return new Promise(function (resolve) {
      var settled = false;
      var finish = function () {
        if (settled) return;
        settled = true;
        resolve();
      };

      if (media.readyState >= 2) return finish(); // already has a frame
      media.addEventListener("loadeddata", finish, { once: true });
      media.addEventListener("error", finish, { once: true });
      setTimeout(finish, timeout);
    });
  }

  /* A measured line can re-wrap when the column changes width or when the web
     font finally arrives, which would leave the tail clipped inside the mask.
     Re-split those, keeping anything already revealed revealed — no replay. */
  function remeasureAll() {
    items.forEach(function (item) {
      if (!item.needsRemeasure) return;
      var wasRevealed = item.revealed;
      item.el.classList.remove(REVEALED);
      split(item);
      if (!wasRevealed) return;

      /* Restore the landed state with no animation at all. Zeroing only the
         duration is not enough: the fresh spans still carry this element's
         transition-delay, so the text would sit below its mask for the length
         of that delay and then snap back — a visible blink on every reflow.
         INSTANT kills both, and comes off a frame later so the next genuine
         reveal still animates. */
      item.el.classList.add(INSTANT);
      reveal(item);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          item.el.classList.remove(INSTANT);
        });
      });
    });
  }

  /* iOS fires resize whenever its toolbars collapse or expand — a height-only
     change that cannot move a line break. Skip resize events whose viewport
     width has not changed so headings are not torn down mid-scroll; genuine
     width changes (rotation, desktop resize) still re-split after debounce. */
  var resizeTimer = null;
  window.addEventListener("resize", function () {
    if (window.innerWidth === lastWidth) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var width = window.innerWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      remeasureAll();
    }, 180);
  });

  /* Line measuring has to happen against the metrics the text will actually
     be rendered with. The stylesheet loads its web fonts with display=swap,
     so a cold visit lays the text out in the fallback face first — splitting
     then bakes in break points that are wrong the moment the real font swaps
     in. Wait for the fonts, but never hold the text hidden for long: if they
     are slow, split against the fallback and re-split once they land. */
  function start() {
    showParagraphs();
    var fonts = document.fonts;
    if (!fonts || !fonts.ready) {
      init();
      return;
    }
    var started = false;
    var fontsSettled = false;

    fonts.ready.then(function () {
      fontsSettled = true;
      if (started) {
        remeasureAll(); // we split against fallback metrics — redo them
      } else {
        started = true;
        init();
      }
    });

    // Fonts taking too long? Split against the fallback rather than keep the
    // text hidden; the handler above re-splits once they arrive.
    setTimeout(function () {
      if (started || fontsSettled) return;
      started = true;
      init();
    }, 700);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
