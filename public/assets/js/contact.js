/* MobileCart PH — /contact/ only, loaded with defer from contact/index.astro.
   1. The message form ships without action="mailto:...": Chrome logs a form
      POST to a non-https action as mixed content and the site's Best
      Practices score fails for it. This script keeps the visitor's experience
      exactly as before: on submit it opens the visitor's email app addressed
      to admin@mobilecartph.com with the entered fields in the body, as the
      same "name=value" lines the old enctype="text/plain" POST produced.
      Leak guard: the submit button ships disabled in the HTML; this script
      wires the submit handler first and enables the button in the same
      synchronous step, so without it (JavaScript off, or this file failing
      to load) nothing can submit the form — a disabled default button also
      blocks Enter-in-a-field implicit submission, and the form's method="post"
      (no action) means even a forced submission could never put the typed
      values in a URL. The fallback line under the button (Instagram, phone)
      remains the script-free contact route.
   2. The interactive Google map frame is only inserted when the visitor asks
      for it (the neutral placeholder carries the address until then; the two
      map links live in the line under the box, where the site has always had
      them). The frame is cloned from the page's <template>, so its title, src,
      loading, referrerpolicy and allowfullscreen are exactly what the page
      shipped before the facade. Keyboard users get the same result: the
      button is a real <button>, and focus moves to the frame after it loads. */
(function () {
  "use strict";

  var RECIPIENT = "admin@mobilecartph.com";
  var FIELDS = ["first_name", "last_name", "email", "subject", "message"];

  var form = document.querySelector("form.message-card");
  var submitButton = form ? form.querySelector('button[type="submit"]') : null;
  if (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var data = new FormData(form);
      var body = "";
      for (var i = 0; i < FIELDS.length; i++) {
        body += FIELDS[i] + "=" + String(data.get(FIELDS[i]) || "") + "\r\n";
      }
      window.location.href = "mailto:" + RECIPIENT + "?body=" + encodeURIComponent(body);
    });
    // Only now, with the handler wired, does the button become clickable.
    if (submitButton) submitButton.disabled = false;
  }

  var box = document.querySelector(".find-us__map");
  var button = box ? box.querySelector("[data-map-open]") : null;
  var template = box ? box.querySelector("template[data-map-frame]") : null;
  if (box && button && template) {
    button.addEventListener("click", function () {
      if (box.querySelector("iframe")) return;
      var frame = template.content.cloneNode(true);
      box.replaceChildren(frame);
      var iframe = box.querySelector("iframe");
      if (iframe) iframe.focus();
    });
  }
})();
