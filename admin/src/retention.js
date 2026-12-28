/* Keeps the analytics from growing without end. /api/collect is open to
   anyone, so what it can put on the disk has to have a limit. */
import { setImmediate } from "node:timers/promises";
import { manilaDay } from "./collect.js";

export const KEEP_DAYS = 400; // more than a year, so a month can be compared with the same month last year
export const MAX_EVENTS = 1_000_000; // at most about 700 MB, and reports stay fast
export const MAX_PER_DAY = 30_000; // so a flood needs a month, not minutes, to push out the older days

/**
 * Deletes events that are too old, then the oldest ones above the limit.
 * Runs daily and leaves room for the two calendar days that can pass until the next run,
 * so MAX_EVENTS is never exceeded. Small steps, with pauses, keep the site's requests going.
 */
export async function tidyEvents(db, nowMs, { keepDays = KEEP_DAYS, maxEvents = MAX_EVENTS, maxPerDay = MAX_PER_DAY, step = 5000 } = {}) {
  // Rows are added in order of time, so the lowest ids are the oldest.
  const tooOld = db.prepare("DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY id LIMIT ?) AND day < ?");
  const firstDay = manilaDay(Math.floor(nowMs / 1000) - keepDays * 86_400);
  let deleted = 0;
  for (let n; (n = Number(tooOld.run(step, firstDay).changes)); deleted += n) await setImmediate();

  const oldest = db.prepare("DELETE FROM events WHERE id IN (SELECT id FROM events ORDER BY id LIMIT ?)");
  let extra = db.prepare("SELECT COUNT(*) AS n FROM events").get().n - Math.max(0, maxEvents - 2 * maxPerDay);
  while (extra > 0) {
    const n = Number(oldest.run(Math.min(step, extra)).changes);
    extra -= n;
    deleted += n;
    await setImmediate();
  }
  return deleted;
}
