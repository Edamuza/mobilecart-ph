/* Anonymous counts for the store's own dashboard: page views, order and
   contact taps, colour and capacity picks. No cookies, no storage, no visitor
   ID. Nothing breaks when /api/collect is not there. */
(function () {
  "use strict";
  if (navigator.webdriver || !navigator.sendBeacon) return;

  function send(type, value, extra) {
    var data = extra || {};
    data.t = type;
    data.p = location.pathname;
    if (value) data.v = value;
    try {
      navigator.sendBeacon("/api/collect", new Blob([JSON.stringify(data)], { type: "application/json" }));
    } catch (e) {}
  }

  function view() {
    var query = new URLSearchParams(location.search);
    // The site's address only, never the full page the visitor came from.
    var from = /^[a-z-]+:\/\/([^\/:?#]+)/i.exec(document.referrer);
    send("view", "", {
      r: from ? from[1] : "",
      us: query.get("utm_source") || undefined,
      um: query.get("utm_medium") || undefined,
      uc: query.get("utm_campaign") || undefined
    });
  }
  if (document.prerendering) document.addEventListener("prerenderingchange", view, { once: true });
  else view();

  var CONTACTS = [
    [/^https?:\/\/(www\.)?instagram\.com\//, "instagram"],
    [/^https?:\/\/(www\.|m\.)?facebook\.com\//, "facebook"],
    [/^https?:\/\/(www\.)?tiktok\.com\//, "tiktok"],
    [/^tel:/, "phone"],
    [/^mailto:/, "email"]
  ];

  function onClick(event) {
    if (event.type === "auxclick" && event.button !== 1) return; // middle click opens a tab
    var target = event.target.closest && event.target.closest("a[href], .swatch[data-colour], .capacity");
    if (!target) return;
    if (target.matches(".swatch")) return send("colour", target.getAttribute("data-colour"));
    if (target.matches(".capacity")) return send("capacity", target.textContent.trim());

    var href = target.href;
    if (/^https?:\/\/ig\.me\//.test(href)) return send("order", "instagram");
    if (/^https?:\/\/(www\.)?m\.me\//.test(href)) return send("order", "messenger");
    for (var i = 0; i < CONTACTS.length; i++) {
      if (!CONTACTS[i][0].test(href)) continue;
      // Some "Message to Order" buttons open the Instagram profile instead of a chat.
      var order = i === 0 && /message to order/i.test(target.textContent);
      return send(order ? "order" : "contact", CONTACTS[i][1]);
    }
  }
  document.addEventListener("click", onClick, true);
  document.addEventListener("auxclick", onClick, true);
  document.addEventListener("submit", function () { send("contact", "form"); }, true);
})();
