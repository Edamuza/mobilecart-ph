import { RANGES } from "../analytics.js";
import { html } from "../html.js";
import { day, number, plural } from "./layout.js";

const SOURCES = {
  google: "Google", bing: "Bing", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok",
  "ai:chatgpt": "ChatGPT", "ai:perplexity": "Perplexity", "ai:gemini": "Gemini", "ai:copilot": "Copilot", "ai:claude": "Claude",
  direct: "Direct or unknown", other: "Other websites",
};
const CHANNELS = { instagram: "Instagram", facebook: "Facebook", messenger: "Messenger", tiktok: "TikTok", phone: "Phone call", email: "Email", form: "Contact form" };
const DEVICES = { mobile: "Phone", tablet: "Tablet", desktop: "Computer" };

/** A round axis top just above the highest value, always splitting into whole halves. */
function axisTop(max) {
  if (max <= 4) return 4;
  const unit = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((n) => n * unit).find((n) => n >= max && n % 2 === 0);
}

function delta(now, before, comparable, days) {
  if (!comparable || !before) return html`<small>${comparable ? `None in the ${days} days before` : "No earlier period to compare yet"}</small>`;
  const change = Math.round(((now - before) / before) * 100);
  const word = change > 0 ? "up" : "down";
  if (change === 0) return html`<small>Same as the ${days} days before</small>`;
  return html`<small><b class="delta delta--${word}">${change > 0 ? "▲" : "▼"} ${number(Math.abs(change))}%</b> vs the ${days} days before</small>`;
}

const tile = (label, value, note, kind = "") => html`<div class="tile ${kind}"><h3>${label}</h3><p>${value}</p>${note}</div>`;

/** Daily columns. Sizes are percentages inside the SVG, so it fits any width without scaling the text. */
function columns({ title, series, one, many, kind }) {
  const top = axisTop(Math.max(...series.map((d) => d.n)));
  const band = 100 / series.length;
  const at = (i) => `${((i + 0.5) * band).toFixed(3)}%`;
  const total = series.reduce((sum, d) => sum + d.n, 0);
  return html`<section class="card chart chart--${kind}">
    <h2>${title}</h2>
    <div class="plot" data-plot>
      <div class="plot__y" aria-hidden="true"><span>${number(top)}</span><span>${number(top / 2)}</span><span>0</span></div>
      <svg class="cols cols--${series.length}" role="img" aria-label="${title}: ${plural(total, one, many)} in ${series.length} days. The table below has every day.">
        <line class="grid" x1="0" x2="100%" y1="0" y2="0"/><line class="grid" x1="0" x2="100%" y1="50%" y2="50%"/>
        ${series.map((d, i) => html`<g data-tip="${day(d.day, { weekday: "short", day: "numeric", month: "short" })}: ${plural(d.n, one, many)}"><rect class="hit" x="${(i * band).toFixed(3)}%" width="${band.toFixed(3)}%" height="100%"/>${d.n > 0 && html`<line class="col" x1="${at(i)}" x2="${at(i)}" y1="100%" y2="${(100 - (d.n / top) * 100).toFixed(2)}%"/>`}</g>`)}
        <line class="base" x1="0" x2="100%" y1="100%" y2="100%"/>
      </svg>
      <div class="plot__x" aria-hidden="true"><span>${day(series[0].day)}</span><span>${day(series[Math.floor(series.length / 2)].day)}</span><span>${day(series[series.length - 1].day)}</span></div>
      <div class="tip" data-tipbox hidden></div>
    </div>
  </section>`;
}

/** A ranked list with thin bars. The number is always written out, so the bar is never the only cue. */
function bars(rows, { names = {}, kind = "views", share = false, limit = 10, link } = {}) {
  const shown = rows.slice(0, limit);
  const max = Math.max(1, ...shown.map((r) => r.n));
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  return html`<ol class="bars bars--${kind}">${shown.map((r) => {
    const name = names[r.name] ?? r.name;
    return html`<li>
      <span class="bars__name">${link ? html`<a href="${link(r.name)}">${name}</a>` : name}</span>
      <span class="bars__n">${number(r.n)}${share && html` <i>${Math.round((r.n / total) * 100)}%</i>`}</span>
      <svg aria-hidden="true"><rect class="track" width="100%" height="100%" rx="3"/><rect class="fill" width="${((r.n / max) * 100).toFixed(1)}%" height="100%" rx="3"/></svg>
    </li>`;
  })}</ol>`;
}

const listCard = (title, rows, empty, options, note) => html`<section class="card">
  <h2>${title}</h2>${note && html`<p class="note">${note}</p>`}
  ${rows.length ? bars(rows, options) : html`<p class="empty">${empty}</p>`}
</section>`;

export function dashboard(r, products) {
  const names = Object.fromEntries(products);
  const link = (slug) => `/products/${slug}/`;
  const { view, order, contact } = r.totals;
  const ai = r.sources.filter((s) => s.name.startsWith("ai:")).reduce((sum, s) => sum + s.n, 0);
  const arrivals = r.sources.reduce((sum, s) => sum + s.n, 0);

  return html`<div class="pagehead">
    <div><h1>Overview</h1><p>${day(r.from)} to ${day(r.to, { day: "numeric", month: "short", year: "numeric" })}, Manila time</p></div>
    <nav class="ranges" aria-label="Period">${RANGES.map((n) => html`<a href="/admin/?days=${n}"${n === r.days ? html` aria-current="true"` : ""}>${n} days</a>`)}</nav>
  </div>
  ${r.incomplete && html`<p class="notice">Counting stopped early on ${day(r.incomplete)}: the site received far more traffic than normal, probably from a program. The numbers for that day are not reliable.</p>`}
  ${view + order + contact === 0 && html`<p class="notice">Nothing has been counted in this period yet. Numbers appear here within a minute of someone opening a page on the site.</p>`}

  <div class="tiles">
    ${tile("Order clicks", number(order), delta(order, r.previous.order, r.comparable, r.days), "tile--lead")}
    ${tile("Page views", number(view), delta(view, r.previous.view, r.comparable, r.days))}
    ${tile("Contact clicks", number(contact), delta(contact, r.previous.contact, r.comparable, r.days))}
    ${tile("Visits from AI assistants", number(ai), html`<small>${arrivals ? `${((ai / arrivals) * 100).toFixed(1)}% of arrivals` : "No arrivals yet"}</small>`)}
  </div>

  <div class="grid2">
    ${columns({ title: "Page views per day", series: r.daily.map((d) => ({ day: d.day, n: d.views })), one: "page view", many: "page views", kind: "views" })}
    ${columns({ title: "Order clicks per day", series: r.daily.map((d) => ({ day: d.day, n: d.orders })), one: "order click", many: "order clicks", kind: "orders" })}
  </div>
  <details class="daytable"><summary>Show every day as a table</summary>
    <div class="scroll"><table><thead><tr><th scope="col">Day</th><th scope="col" class="num">Page views</th><th scope="col" class="num">Order clicks</th></tr></thead>
    <tbody>${r.daily.toReversed().map((d) => html`<tr><th scope="row">${day(d.day)}</th><td class="num">${number(d.views)}</td><td class="num">${number(d.orders)}</td></tr>`)}</tbody></table></div>
  </details>

  <div class="grid2">
    ${listCard("Most ordered products", r.ordersByProduct, "No order clicks from a product page yet.", { names, kind: "orders", link }, "Order clicks made on each product's page")}
    ${listCard("Most viewed products", r.viewsByProduct, "No product pages viewed yet.", { names, link }, "Page views of each product's page")}
  </div>
  <div class="grid3">
    ${listCard("Where visitors come from", r.sources, "No visits yet.", { names: SOURCES, share: true, limit: 12 }, "Arrivals only, not clicks between our pages")}
    ${listCard("How people contact us", r.contacts, "No contact clicks yet.", { names: CHANNELS, share: true }, "Taps on contact links, besides ordering")}
    ${listCard("Devices", r.devices, "No visits yet.", { names: DEVICES, share: true }, "Newer iPads count as computers")}
  </div>

  <section class="card">
    <h2>Colours and capacities people pick</h2>
    ${r.picks.length ? html`<div class="picks">${r.picks.slice(0, 40).map((p, i) => html`<details${i < 3 ? html` open` : ""}>
      <summary><span>${names[p.product] ?? p.product}</span> <small>${plural(p.total, "pick")}</small></summary>
      <div class="picks__in">
        ${p.colour.length > 0 && html`<div><h3>Colour</h3>${bars(p.colour)}</div>`}
        ${p.capacity.length > 0 && html`<div><h3>Capacity</h3>${bars(p.capacity)}</div>`}
      </div></details>`)}</div>`
    : html`<p class="empty">Nobody has picked a colour or capacity yet.</p>`}
  </section>
  ${r.campaigns.length > 0 && html`<section class="card"><h2>Campaign links</h2><div class="scroll"><table>
    <thead><tr><th scope="col">Campaign</th><th scope="col">Source</th><th scope="col" class="num">Page views</th></tr></thead>
    <tbody>${r.campaigns.map((c) => html`<tr><th scope="row">${c.name}</th><td>${c.source || "not set"}</td><td class="num">${number(c.n)}</td></tr>`)}</tbody></table></div></section>`}
  <p class="note">These are counts of views and taps, not of people or sales. No visitor is identified.</p>`;
}
