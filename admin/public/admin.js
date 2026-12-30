(function () {
  "use strict";

  /* ---------- Chart values on hover, tap or keyboard ---------- */
  document.querySelectorAll("[data-plot]").forEach(function (plot) {
    var box = plot.querySelector("[data-tipbox]");
    var marks = Array.prototype.slice.call(plot.querySelectorAll("[data-tip]"));
    var svg = plot.querySelector("svg");
    var current = -1;
    function show(index) {
      if (index < 0 || index >= marks.length) return;
      if (marks[current]) marks[current].classList.remove("is-on");
      current = index;
      marks[index].classList.add("is-on");
      box.textContent = marks[index].getAttribute("data-tip");
      box.hidden = false;
      var area = plot.getBoundingClientRect();
      var mark = marks[index].querySelector(".hit").getBoundingClientRect();
      var left = mark.left + mark.width / 2 - area.left - box.offsetWidth / 2;
      box.style.left = Math.max(0, Math.min(left, area.width - box.offsetWidth)) + "px";
    }
    function hide() {
      if (marks[current]) marks[current].classList.remove("is-on");
      current = -1;
      box.hidden = true;
    }
    function follow(event) {
      var area = svg.getBoundingClientRect();
      show(Math.max(0, Math.min(marks.length - 1, Math.floor(((event.clientX - area.left) / area.width) * marks.length))));
    }
    svg.addEventListener("pointermove", follow);
    svg.addEventListener("pointerdown", follow);
    plot.addEventListener("pointerleave", hide);
    svg.setAttribute("tabindex", "0");
    svg.addEventListener("focus", function () { if (current < 0) show(marks.length - 1); });
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", function (event) {
      var step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      show(current + step);
    });
  });

  /* ---------- Page choices: "all pages" and single products exclude each other ---------- */
  document.querySelectorAll(".pages").forEach(function (picker) {
    var every = picker.querySelector("[data-every]");
    var label = picker.querySelector("[data-pages-label]");
    var single = Array.prototype.slice.call(picker.querySelectorAll("input:not([data-every])"));
    picker.addEventListener("change", function (event) {
      if (event.target === every && every.checked) single.forEach(function (box) { box.checked = false; });
      else if (event.target !== every && event.target.checked) every.checked = false;
      var count = single.filter(function (box) { return box.checked; }).length;
      label.textContent = every.checked ? "all pages with reviews" : count ? count + (count === 1 ? " page" : " pages") : "no page chosen";
    });
  });

  /* ---------- Lists that can be reordered ---------- */
  function refreshEnds(list) {
    Array.prototype.forEach.call(list.children, function (item, i) {
      item.querySelector('[data-move="-1"]').disabled = i === 0;
      item.querySelector('[data-move="1"]').disabled = i === list.children.length - 1;
    });
  }
  document.querySelectorAll(".moves").forEach(function (moves) { moves.hidden = false; });
  document.querySelectorAll("[data-list]").forEach(function (list) {
    refreshEnds(list);
    list.addEventListener("click", function (event) {
      var button = event.target.closest("[data-move]");
      if (!button) return;
      var item = button.closest("li");
      if (button.getAttribute("data-move") === "-1") list.insertBefore(item, item.previousElementSibling);
      else list.insertBefore(item.nextElementSibling, item);
      refreshEnds(list);
      item.scrollIntoView({ block: "nearest" });
      (button.disabled ? item.querySelector("[data-move]:not(:disabled)") : button).focus();
      list.dispatchEvent(new CustomEvent("listchange", { bubbles: true, detail: "Moved to position " + (Array.prototype.indexOf.call(list.children, item) + 1) + ". " }));
    });
  });

  /* ---------- Forms with a save bar: say when there are unsaved changes ---------- */
  document.querySelectorAll("[data-arrange], [data-editor]").forEach(function (form) {
    var status = form.querySelector("[data-dirty]");
    // A form that came back with problems, or a reopened one, is not saved either.
    var dirty = Boolean(document.querySelector('[role="alert"]')) || /[?&]draft=/.test(location.search);
    var changed = function (event) {
      dirty = true;
      status.textContent = (typeof event.detail === "string" ? event.detail : "") + "You have unsaved changes";
    };
    if (dirty) changed({});
    ["input", "change", "listchange"].forEach(function (name) { form.addEventListener(name, changed); });
    form.addEventListener("change", function (event) {
      if (event.target.name === "visible") event.target.closest("li").setAttribute("data-hidden", event.target.checked ? "no" : "yes");
    });
    form.addEventListener("submit", function (event) {
      // A preview opens beside the form, which stays unsaved.
      if (!event.submitter || !event.submitter.hasAttribute("data-aside")) dirty = false;
    });
    window.addEventListener("beforeunload", function (event) { if (dirty) event.preventDefault(); });
  });

  /* ---------- A form that came back with problems ---------- */
  var errors = document.querySelector("[data-errors]");
  if (errors) errors.focus();
  document.addEventListener("input", function (event) {
    // It is being corrected; the next save checks it again.
    if (event.target.getAttribute("aria-invalid") !== "true") return;
    var note = document.getElementById(event.target.getAttribute("aria-describedby"));
    event.target.removeAttribute("aria-invalid");
    event.target.removeAttribute("aria-describedby");
    if (note) note.remove();
  });

  /* ---------- Product and post editor ---------- */
  var editor = document.querySelector("[data-editor]");
  if (editor) setUpEditor(editor);

  function setUpEditor(form) {
    var announce = function () { form.dispatchEvent(new CustomEvent("listchange", { detail: "" })); };

    form.querySelectorAll("[data-rows]").forEach(function (box) {
      var list = box.querySelector("[data-list]");
      box.querySelector("[data-add]").addEventListener("click", function () {
        list.appendChild(box.querySelector("template").content.cloneNode(true));
        refreshEnds(list);
        var first = list.lastElementChild.querySelector("input:not([type=hidden]), select, textarea");
        if (first) first.focus();
        syncColours();
        announce();
      });
      list.addEventListener("click", function (event) {
        if (!event.target.closest("[data-remove]")) return;
        event.target.closest("li").remove();
        refreshEnds(list);
        box.querySelector("[data-add]").focus();
        syncColours();
        announce();
      });
    });

    /* The choice of first colour follows the names as they are typed. */
    var choice = form.querySelector("[data-default-colour]"); // not in a post
    var chosen = null;
    var colourInputs = function () { return Array.prototype.slice.call(form.querySelectorAll("[data-rows=colour] [data-list] [data-colour-name]")); };
    function syncColours() {
      if (!choice) return;
      var inputs = colourInputs();
      if (inputs.indexOf(chosen) < 0) chosen = inputs[0] || null;
      choice.textContent = "";
      inputs.forEach(function (input) { choice.add(new Option(input.value || "(no name)", input.value, false, input === chosen)); });
      choice.disabled = !inputs.length;
    }
    if (choice) {
      chosen = colourInputs().filter(function (input) { return input.value === choice.value; })[0] || null;
      syncColours();
      choice.addEventListener("change", function () { chosen = colourInputs()[choice.selectedIndex]; });
    }
    form.addEventListener("input", function (event) {
      if (event.target.matches("[data-colour-name]")) syncColours();
      form.querySelectorAll("[data-max]").forEach(function (field) {
        if (field === event.target || field.getAttribute("data-or") === event.target.name) count(field);
      });
    });
    form.addEventListener("listchange", syncColours);

    var measure = function (field) { return field.value.replace(/\s+/g, " ").trim().length; };
    function count(field) {
      var max = Number(field.getAttribute("data-max"));
      var length = measure(field);
      // Left empty, this field takes its text from another one.
      var other = !length && form.elements[field.getAttribute("data-or")];
      if (other) length = measure(other);
      var note = field.parentNode.querySelector("[data-count]");
      note.textContent = (other ? "The title of the post has " : "") + length + " of " + max + " characters" + (length > max ? ". Too long" : "");
      note.classList.toggle("is-over", length > max);
    }
    form.querySelectorAll("[data-max]").forEach(count);

    form.querySelectorAll("[data-shows]").forEach(function (box) {
      var toggle = function () { form.querySelector('[data-shown-by="' + box.getAttribute("data-shows") + '"]').hidden = !box.checked; };
      box.addEventListener("change", toggle);
      toggle();
    });
    form.querySelectorAll("[data-switch]").forEach(function (choice) {
      var name = choice.getAttribute("data-switch") + " ";
      var update = function () {
        form.querySelectorAll('[data-shown-for^="' + name + '"]').forEach(function (part) { part.hidden = part.getAttribute("data-shown-for") !== name + choice.value; });
      };
      choice.addEventListener("change", update);
      update();
    });

    form.querySelectorAll("[data-chosen]").forEach(function (note) {
      var picker = note.closest("details");
      picker.addEventListener("change", function () { note.textContent = " " + picker.querySelectorAll("input:checked").length + " chosen"; });
    });

    /* The address of a new product or post follows its name until someone types their own. */
    var slug = form.querySelector("[data-slug]");
    if (slug && !slug.value) {
      var own = false;
      var source = form.elements[slug.getAttribute("data-slug") || "name"];
      slug.addEventListener("input", function () { own = true; });
      source.addEventListener("input", function () {
        if (!own) slug.value = source.value.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 100).replace(/^-|-$/g, "");
      });
    }

    /* What only makes sense with a photo is hidden without one. */
    function showPhotoParts(box, hasPhoto) {
      var clear = box.querySelector("[data-clear]");
      if (clear) clear.hidden = !hasPhoto;
      if (box.getAttribute("data-photo") === "blog") form.querySelectorAll("[data-with-photo]").forEach(function (part) { part.hidden = !hasPhoto; });
    }

    /* ---------- Photos: fitted to the site's canvas here, then sent at once ---------- */
    var CANVAS = { product: [1360, 1360], box: [1120, 1352], blog: [1600, 900] };
    var sending = 0;
    var submit = form.querySelector(".savebar .btn");

    function fit(file, kind) {
      // createImageBitmap also turns phone photos the right way up.
      return createImageBitmap(file).then(function (picture) {
        // The cover of a post fills its canvas and loses its edges; other photos are shown whole.
        var fills = kind === "blog";
        if (fills ? picture.width < 800 || picture.height < 450 : Math.max(picture.width, picture.height) < 680) {
          throw new Error("That photo is too small. Use one at least " + (fills ? "800 pixels wide and 450 high." : "680 pixels wide or high."));
        }
        var canvas = document.createElement("canvas");
        canvas.width = CANVAS[kind][0];
        canvas.height = CANVAS[kind][1];
        var scale = Math[fills ? "max" : "min"](canvas.width / picture.width, canvas.height / picture.height);
        var width = Math.round(picture.width * scale);
        var height = Math.round(picture.height * scale);
        var context = canvas.getContext("2d");
        context.imageSmoothingQuality = "high";
        context.drawImage(picture, Math.round((canvas.width - width) / 2), Math.round((canvas.height - height) / 2), width, height);
        return new Promise(function (resolve) { canvas.toBlob(resolve, "image/png"); });
      }, function () { throw new Error("That file is not a photo this browser can open. Use a JPEG, PNG or WebP."); });
    }

    form.addEventListener("change", function (event) {
      var file = event.target.type === "file" && event.target.files[0];
      if (!file) return;
      var box = event.target.closest("[data-photo]");
      var kind = box.getAttribute("data-photo");
      var status = box.querySelector("[data-photo-status]");
      event.target.value = "";
      if (file.size > 15 * 1024 * 1024) { status.textContent = "That photo is larger than 15 MB."; return; }
      status.textContent = "Preparing the photo…";
      sending += 1;
      submit.disabled = true;
      fit(file, kind).then(function (blob) {
        return fetch("/admin/uploads?kind=" + kind, {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "image/png", "X-CSRF-Token": form.elements._csrf.value }, body: blob
        });
      }).then(function (res) {
        return res.json().catch(function () { throw new Error("The photo could not be sent. Try again."); });
      }).then(function (answer) {
        if (answer.error) throw new Error(answer.error);
        box.querySelector('[name$="_upload"]').value = answer.id;
        var picture = new Image();
        picture.alt = "New photo";
        picture.src = "/admin/uploads/" + answer.id + ".webp";
        box.querySelector("[data-view]").replaceChildren(picture);
        status.textContent = kind === "blog" ? "Ready. Save to keep it." : "Ready. Save to publish it.";
        showPhotoParts(box, true);
        announce();
      }).catch(function (error) {
        status.textContent = error instanceof TypeError ? "The photo could not be sent. Check your connection and try again." : error.message;
      }).then(function () {
        sending -= 1;
        submit.disabled = sending > 0;
      });
    });
    form.addEventListener("click", function (event) {
      if (!event.target.closest("[data-clear]")) return;
      var box = event.target.closest("[data-photo]");
      box.querySelectorAll("input[type=hidden]").forEach(function (field) { field.value = ""; });
      box.querySelector("[data-view]").textContent = "No photo";
      box.querySelector("[data-photo-status]").textContent = box.getAttribute("data-photo") === "blog" ? "Removed. Save to keep it that way." : "Removed. Save to publish.";
      showPhotoParts(box, false);
      box.querySelector("[type=file]").focus();
      announce();
    });
  }

  /* ---------- Follow a save until it is on the site ---------- */
  var save = document.querySelector("[data-save]");
  var url = save && save.getAttribute("data-save");
  if (url) {
    var text = save.querySelector("[data-save-text]");
    var last = "";
    var poll = function () {
      fetch(url, { credentials: "same-origin" }).then(function (res) {
        if (res.status === 401) { location.reload(); return null; }
        return res.ok ? res.json() : null;
      }).then(function (state) {
        if (state) {
          // Reload once at the end, so the page can show the commit or the error.
          if (state.finished) return location.reload();
          if (state.text !== last) {
            last = state.text;
            text.textContent = state.text;
            text.className = "state state--" + state.status;
          }
        }
        setTimeout(poll, state && /deploying|unsure/.test(state.status) ? 5000 : 1000);
      }).catch(function () { setTimeout(poll, 5000); });
    };
    setTimeout(poll, 600);
  }
})();
