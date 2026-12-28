// Text and HTML helpers. Data fields are either plain text (escaped here on
// the way out) or "inline HTML" (written to the page as they are, after
// inlineHtmlProblem has vetted them).

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", middot: "·", bull: "•", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", times: "×", deg: "°", frac12: "½",
  sup1: "¹", sup2: "²", sup3: "³", reg: "®", trade: "™", copy: "©", eacute: "é", ntilde: "ñ", Ntilde: "Ñ",
};
const INLINE_TAGS = new Set(["b", "strong", "i", "em", "small", "sub", "sup"]);
const ENTITY = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/g;

export const escapeText = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const escapeAttr = (text) => escapeText(text).replace(/"/g, "&quot;");
/** Product names in page text: quotes (inch marks) and em dashes are written as entities. */
export const escapeName = (text) => escapeAttr(text).replace(/—/g, "&mdash;");

export function decodeEntities(html) {
  return html.replace(ENTITY, (whole, dec, hex, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** What a reader sees of an inline HTML string, for JSON-LD. */
export const toPlainText = (html) =>
  decodeEntities(html.replace(/<br\s*\/?>/g, " ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

/** Why `html` may not go into a page as it is, or null when it may. */
export function inlineHtmlProblem(html) {
  for (const [whole, , , name] of html.matchAll(ENTITY)) {
    if (name && !Object.hasOwn(ENTITIES, name)) return `unknown entity ${whole}, type the character itself`;
  }
  if (html.replace(ENTITY, "").includes("&")) return "a bare & must be written &amp;";
  const open = [];
  for (const [tag] of html.matchAll(/<[^>]*>?/g)) {
    if (tag === "<br />") continue;
    const match = /^<(\/?)([a-z]+)>$/.exec(tag);
    if (!match || !INLINE_TAGS.has(match[2])) {
      return `${tag} is not allowed: use only <br /> and plain ${[...INLINE_TAGS].join(", ")} tags, and write a bare < as &lt;`;
    }
    if (!match[1]) open.push(match[2]);
    else if (open.pop() !== match[2]) return `${tag} closes a tag that is not open`;
  }
  return open.length ? `<${open.pop()}> is never closed` : null;
}

/**
 * JSON on one line with ", " and ": " separators, the way the site's JSON-LD is
 * written. "<" is escaped so no string can close the surrounding <script>.
 */
export function jsonLine(value) {
  if (Array.isArray(value)) return `[${value.map(jsonLine).join(", ")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${jsonLine(item)}`).join(", ")}}`;
  }
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** Fills every {{slot}} of a template, once: slot values are never expanded again. */
export function fillTemplate(template, slots) {
  const unused = new Set(Object.keys(slots));
  const filled = template.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!Object.hasOwn(slots, name)) throw new Error(`template slot {{${name}}} has no value`);
    unused.delete(name);
    return slots[name];
  });
  if (unused.size) throw new Error(`template has no slot for ${[...unused].join(", ")}`);
  return filled;
}
