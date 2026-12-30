import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDb(file) {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ":memory:") chmodSync(file, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_size_limit = 67108864;

    -- One row per view or tap. No IP, user agent, cookie or visitor id, by design.
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      ts INTEGER NOT NULL,          -- unix seconds, rounded down to the minute
      day TEXT NOT NULL,            -- YYYY-MM-DD in Manila
      type TEXT NOT NULL,
      path TEXT NOT NULL,
      product TEXT,
      value TEXT,
      ref_host TEXT,
      source TEXT,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
      device TEXT NOT NULL
    );
    -- Covers every dashboard query, so a 90-day report never reads the table itself.
    CREATE INDEX IF NOT EXISTS events_report ON events (type, day, product, value, source, device);
    CREATE INDEX IF NOT EXISTS events_campaign ON events (day, utm_campaign, utm_source) WHERE utm_campaign IS NOT NULL;

    CREATE TABLE IF NOT EXISTS sessions (
      id_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      csrf TEXT NOT NULL,
      flash TEXT,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS review_queue (
      id TEXT PRIMARY KEY,
      review TEXT NOT NULL,         -- JSON in the data/reviews.json shape
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      imported_at INTEGER NOT NULL,
      decided_by TEXT
    );
    CREATE TABLE IF NOT EXISTS publishes (
      id INTEGER PRIMARY KEY,
      what TEXT NOT NULL,
      email TEXT NOT NULL,
      status TEXT NOT NULL,         -- queued | running | deploying | unsure | live | unchanged | failed
      step TEXT,
      error TEXT,
      sha TEXT,
      draft TEXT,                   -- JSON of a submitted product or post, so a failed save can be reopened
      created_at INTEGER NOT NULL
    );
  `);
  return db;
}

export const getSetting = (db, key) => db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;
export function setSetting(db, key, value) {
  if (value === null) db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  else db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
}
