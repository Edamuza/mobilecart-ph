import { manilaDay } from "./collect.js";
import { getSetting } from "./db.js";

const DAY = 86_400;
export const RANGES = [7, 30, 90];

/** Everything the dashboard shows for the last `days` days in Manila, today included. */
export function report(db, days, nowMs = Date.now()) {
  const today = Math.floor(nowMs / 1000);
  const from = manilaDay(today - (days - 1) * DAY);
  const to = manilaDay(today);
  const previousFrom = manilaDay(today - (2 * days - 1) * DAY);
  const previousTo = manilaDay(today - days * DAY);
  const all = (sql, ...params) => db.prepare(sql).all(...params);

  const totals = (start, end) => {
    const out = { view: 0, order: 0, contact: 0 };
    const sql = "SELECT type, COUNT(*) AS n FROM events WHERE type IN ('view', 'order', 'contact') AND day BETWEEN ? AND ? GROUP BY type";
    for (const row of all(sql, start, end)) out[row.type] = row.n;
    return out;
  };

  const perDay = new Map();
  for (const row of all("SELECT day, type, COUNT(*) AS n FROM events WHERE type IN ('view', 'order') AND day BETWEEN ? AND ? GROUP BY type, day", from, to)) {
    perDay.set(`${row.type} ${row.day}`, row.n);
  }
  const daily = Array.from({ length: days }, (_, i) => {
    const day = manilaDay(today - (days - 1 - i) * DAY);
    return { day, views: perDay.get(`view ${day}`) || 0, orders: perDay.get(`order ${day}`) || 0 };
  });

  const group = (column, type) =>
    all(`SELECT ${column} AS name, COUNT(*) AS n FROM events WHERE type = ? AND day BETWEEN ? AND ? AND ${column} IS NOT NULL GROUP BY ${column} ORDER BY n DESC, name`, type, from, to);

  const picks = new Map();
  for (const row of all(`SELECT product, type, value, COUNT(*) AS n FROM events
      WHERE type IN ('colour', 'capacity') AND day BETWEEN ? AND ? GROUP BY type, product, value ORDER BY n DESC, value`, from, to)) {
    const entry = picks.get(row.product) || { product: row.product, total: 0, colour: [], capacity: [] };
    entry[row.type].push({ name: row.value, n: row.n });
    entry.total += row.n;
    picks.set(row.product, entry);
  }

  const full = getSetting(db, "events_full");
  return {
    days, from, to,
    // The last day on which counting stopped early, when this report includes it.
    incomplete: full && full >= from && full <= to ? full : null,
    totals: totals(from, to),
    previous: totals(previousFrom, previousTo),
    // Without a full earlier period a comparison would only show that counting had just started.
    comparable: Boolean(db.prepare("SELECT 1 FROM events WHERE type = 'view' AND day <= ? LIMIT 1").get(previousFrom)),
    daily,
    contacts: group("value", "contact"),
    orderChannels: group("value", "order"),
    viewsByProduct: group("product", "view"),
    ordersByProduct: group("product", "order"),
    picks: [...picks.values()].sort((a, b) => b.total - a.total),
    sources: group("source", "view").filter((row) => row.name !== "internal"),
    devices: group("device", "view"),
    campaigns: all(`SELECT utm_campaign AS name, utm_source AS source, COUNT(*) AS n FROM events
      WHERE type = 'view' AND utm_campaign IS NOT NULL AND day BETWEEN ? AND ? GROUP BY utm_campaign, utm_source ORDER BY n DESC LIMIT 10`, from, to),
  };
}
