import { isIPv6 } from "node:net";
import { setSetting } from "./db.js";
import { clientIp, HttpError, readBody } from "./http.js";

export const MAX_BODY = 2048;
export const PER_IP_PER_MINUTE = 120; // generous: Philippine mobile networks put many people behind one address
export const TOTAL_PER_MINUTE = 1000;

const BOT = /(?<!cu)bot|crawl|spider|slurp|preview|scan|monitor|lighthouse|pagespeed|headless|phantom|puppeteer|playwright|selenium|facebookexternalhit|meta-external|whatsapp|curl|wget|python|java\/|okhttp|go-http|node-fetch|axios|undici|httpclient|libwww/i;
const CHANNELS = {
  order: new Set(["instagram", "messenger"]),
  contact: new Set(["instagram", "facebook", "tiktok", "phone", "email", "form"]),
};
const MAX_OPTION = 80; // the longest today has 44 characters
// Any wording a colour or option can have on the site. It is always escaped when shown.
const OPTION = /^[^<>]*[\p{L}\p{N}][^<>]*$/u;
const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/;
const MANILA = 8 * 3600; // no daylight saving
const CONTROL = /[\p{Cc}\p{Cf}]/gu;

export const manilaDay = (seconds) => new Date((seconds + MANILA) * 1000).toISOString().slice(0, 10);

const HOST_SOURCES = [
  [/(^|\.)(chatgpt\.com|openai\.com)$/, "ai:chatgpt"],
  [/(^|\.)perplexity\.ai$/, "ai:perplexity"],
  [/^(gemini|bard)\.google\.com$/, "ai:gemini"],
  [/^copilot\.microsoft\.com$|^copilot\.com$|\.copilot\.com$/, "ai:copilot"],
  [/(^|\.)claude\.(ai|com)$/, "ai:claude"],
  // Search and Maps on any country domain, and the Android search app; not Gmail or Docs.
  [/^((www|maps|search|news)\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$|^com\.google\.android\.googlequicksearchbox$/, "google"],
  [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com|m\.me)$|^com\.facebook\./, "facebook"],
  [/(^|\.)(instagram\.com|ig\.me)$|^com\.instagram\./, "instagram"],
  [/(^|\.)tiktok\.com$|^com\.(zhiliaoapp|ss\.android)\./, "tiktok"],
];
const UTM_SOURCES = [
  [/chatgpt|openai/, "ai:chatgpt"], [/perplexity/, "ai:perplexity"], [/gemini/, "ai:gemini"], [/copilot/, "ai:copilot"], [/claude/, "ai:claude"],
  [/^(google|gbp|gmb)/, "google"], [/^bing/, "bing"], [/^(facebook|fb$|messenger)/, "facebook"], [/^(instagram|ig$)/, "instagram"], [/^tiktok/, "tiktok"],
];

/** Where a visit came from. "internal" is a click between our own pages, kept out of the sources report. */
export function sourceOf(refHost, utmSource, ownHost) {
  const own = refHost && refHost.replace(/^www\./, "") === ownHost.replace(/^www\./, "");
  if (own) return "internal";
  const tagged = utmSource && UTM_SOURCES.find(([pattern]) => pattern.test(utmSource));
  if (tagged) return tagged[1];
  if (refHost) return HOST_SOURCES.find(([pattern]) => pattern.test(refHost))?.[1] ?? "other";
  return utmSource ? "other" : "direct";
}

export function deviceOf(userAgent) {
  if (/iPad|Tablet|PlayBook|Silk/i.test(userAgent) || (/Android/i.test(userAgent) && !/Mobile/i.test(userAgent))) return "tablet";
  return /Mobi|iPhone|iPod|Android/i.test(userAgent) ? "mobile" : "desktop";
}

export const isBot = (userAgent) => !userAgent || userAgent.length < 20 || BOT.test(userAgent);

/** Turns an untrusted message into a row, or null when any part of it is not something track.js sends. */
export function parseEvent(text, { site, ownHost }) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const field = (value, max) => {
    if (typeof value !== "string") return null;
    return value.replace(CONTROL, "").trim().slice(0, max) || null;
  };
  const type = raw.t;
  if (!["view", "order", "contact", "colour", "capacity"].includes(type)) return null;
  if (typeof raw.p !== "string" || !raw.p.startsWith("/") || raw.p.length > 300) return null;

  let path = raw.p.split(/[?#]/)[0].replace(/index\.html$/, "");
  if (!path.endsWith("/")) path += "/";
  // Unknown addresses are counted together, so nobody can fill the report with made-up pages.
  if (!site.pages.has(path)) path = "(other)";
  const slug = /^\/products\/([a-z0-9-]+)\/$/.exec(path)?.[1];
  const product = slug && site.products.has(slug) ? slug : null;

  let value = null;
  if (CHANNELS[type]) {
    if (!CHANNELS[type].has(raw.v)) return null;
    value = raw.v;
  } else if (type !== "view") {
    value = field(raw.v, MAX_OPTION);
    if (!product || !value || !OPTION.test(value)) return null;
  }

  let refHost = field(raw.r, 100)?.toLowerCase() ?? null;
  if (refHost && !HOST.test(refHost)) refHost = null;
  const campaign = (tag) => (type === "view" ? field(tag, 80) : null);
  const utmSource = campaign(raw.us)?.toLowerCase() ?? null;
  return {
    type, path, product, value,
    refHost: type === "view" ? refHost : null,
    source: type === "view" ? sourceOf(refHost, utmSource, ownHost) : null,
    utmSource, utmMedium: campaign(raw.um), utmCampaign: campaign(raw.uc),
  };
}

/** What counts as one sender. An IPv6 customer has a whole /64 to pick addresses from, so that is one. */
export function senderOf(ip) {
  const address = ip.split("%")[0];
  if (!isIPv6(address)) return address;
  const [head, tail] = new URL(`http://[${address}]/`).hostname.slice(1, -1).split("::").map((part) => part.split(":").filter(Boolean));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  if (groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff") { // IPv4 written as IPv6
    return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join(".");
  }
  return groups.slice(0, 4).join(":");
}

/** Counts requests per sender. Addresses live only here, in memory, and are gone when the minute ends. */
export function createLimiter(now = Date.now) {
  const hits = new Map();
  let minute = 0;
  let total = 0;
  let timer;
  const forget = () => { hits.clear(); total = 0; };
  return {
    allowed(ip) {
      const current = Math.floor(now() / 60_000);
      if (current !== minute) {
        minute = current;
        forget();
        // Without this, the last addresses of a busy minute would stay until the next visitor.
        clearTimeout(timer);
        timer = setTimeout(forget, 60_000 - (now() % 60_000)).unref();
      }
      const sender = senderOf(ip);
      const count = (hits.get(sender) || 0) + 1;
      if (count > PER_IP_PER_MINUTE || total >= TOTAL_PER_MINUTE) return false;
      hits.set(sender, count);
      total += 1;
      return true;
    },
    get remembered() { return hits.size; },
  };
}

export function createCollector({ db, site, config, maxPerDay, now = Date.now, log = console.error }) {
  const ownHost = new URL(config.origin).hostname;
  const insert = db.prepare(`INSERT INTO events
    (ts, day, type, path, product, value, ref_host, source, utm_source, utm_medium, utm_campaign, device)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  const limiter = createLimiter(now);

  const countDay = db.prepare("SELECT COUNT(*) AS n FROM events WHERE type IN ('view', 'order', 'contact', 'colour', 'capacity') AND day = ?");
  let day = "";
  let stored = 0;
  /** False once the day has its share of the disk. The dashboard then says the day is incomplete. */
  function roomFor(today) {
    if (today !== day) { day = today; stored = countDay.get(today).n; }
    if (stored < maxPerDay) { stored += 1; return true; }
    if (stored === maxPerDay) {
      stored += 1; // so this is noted once
      setSetting(db, "events_full", today);
      log(`collect: ${maxPerDay} events on ${today}, the rest of the day is not counted`);
    }
    return false;
  }

  function fromOurSite(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).hostname.replace(/^www\./, "") === ownHost.replace(/^www\./, ""); } catch { return false; }
  }

  /** Always 204 for a message that was dropped on purpose: a sender learns nothing from the answer. */
  return async function collect(req, res) {
    const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (type && type !== "application/json" && type !== "text/plain") throw new HttpError(415, "Unsupported content type.");
    if (!limiter.allowed(clientIp(req))) throw new HttpError(429, "Too many requests.");
    const body = await readBody(req, MAX_BODY);
    const userAgent = String(req.headers["user-agent"] || "");
    if (!isBot(userAgent) && fromOurSite(req)) {
      const event = parseEvent(body, { site, ownHost });
      if (event) {
        const ts = Math.floor(now() / 60_000) * 60;
        const today = manilaDay(ts);
        if (roomFor(today)) insert.run(ts, today, event.type, event.path, event.product, event.value, event.refHost, event.source,
          event.utmSource, event.utmMedium, event.utmCampaign, deviceOf(userAgent));
      }
    }
    res.writeHead(204, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end();
  };
}
