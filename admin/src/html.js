/** Minimal templating: everything is escaped unless it came from `html` itself. */
class Safe {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
}

const MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escape = (value) => String(value).replace(/[&<>"']/g, (c) => MAP[c]);

function render(value) {
  if (value === null || value === undefined || value === false || value === true) return "";
  if (Array.isArray(value)) return value.map(render).join("");
  return value instanceof Safe ? value.text : escape(value);
}

export function html(strings, ...values) {
  return new Safe(strings.reduce((out, part, i) => out + render(values[i - 1]) + part));
}
