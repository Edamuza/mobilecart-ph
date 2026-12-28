/** An error whose message is safe to show to the person using the admin. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** A form with fields to correct: problems are [{ field, where, what }], see views/fields.js. */
export class FormError extends HttpError {
  constructor(problems) {
    super(400, problems.map(({ where, what }) => `${where}: ${what}`).join("\n"));
    this.problems = problems;
  }
}

/** Security headers for every admin response. No inline script or style is ever used. */
export function securityHeaders(config) {
  return {
    "Content-Security-Policy": [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      // The Google buttons are forms that redirect to Google, which browsers check here too.
      "form-action 'self' https://accounts.google.com",
      "base-uri 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    // Not no-referrer: that makes browsers send "Origin: null" on our own forms.
    "Referrer-Policy": "same-origin",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": "no-store",
    ...(config.secureCookies ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
  };
}

export function readCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return out;
}

export function cookie(config, name, value, maxAge) {
  const secure = config.secureCookies ? "; Secure" : "";
  return `${cookieName(config, name)}=${value}; Path=/admin; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}
export const cookieName = (config, name) => (config.secureCookies ? `__Secure-${name}` : name);

/** Reads a request body, giving up as soon as it passes `limit` bytes. */
export async function readBytes(req, limit) {
  if (Number(req.headers["content-length"] || 0) > limit) throw new HttpError(413, "That is too much data to send at once.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "That is too much data to send at once.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export const readBody = async (req, limit) => (await readBytes(req, limit)).toString("utf8");

/** The visitor's address as set by our own nginx. The app only listens on 127.0.0.1. */
export function clientIp(req) {
  const real = req.headers["x-real-ip"];
  if (real) return String(real).trim();
  // Only the last hop is added by our nginx; anything before it can be forged.
  const hops = String(req.headers["x-forwarded-for"] || "").split(",");
  return hops[hops.length - 1].trim() || req.socket.remoteAddress || "unknown";
}
