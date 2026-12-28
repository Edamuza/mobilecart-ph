import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, hkdfSync, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { HttpError } from "./http.js";

export const SESSION_SECONDS = 12 * 60 * 60;
export const FLOW_SECONDS = 10 * 60;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

const random = () => randomBytes(32).toString("base64url");
const sha256 = (text) => createHash("sha256").update(text).digest("base64url");
export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Signing and encryption, with a separate key for each use derived from SESSION_SECRET. */
export function createVault(secret) {
  const key = (use) => Buffer.from(hkdfSync("sha256", secret, "mobilecart-admin", use, 32));
  const signKey = key("sign");
  const sealKey = key("seal");
  const mac = (text) => createHmac("sha256", signKey).update(text).digest("base64url");
  return {
    sign: (text) => `${text}.${mac(text)}`,
    unsign(signed) {
      const at = String(signed || "").lastIndexOf(".");
      if (at < 1) return null;
      const text = signed.slice(0, at);
      return safeEqual(signed.slice(at + 1), mac(text)) ? text : null;
    },
    seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", sealKey, iv);
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
    },
    /** null when it was sealed with another secret or altered. */
    unseal(sealed) {
      try {
        const raw = Buffer.from(sealed, "base64url");
        const decipher = createDecipheriv("aes-256-gcm", sealKey, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}

export function createSessions({ db, vault, config, now = Date.now }) {
  const seconds = () => Math.floor(now() / 1000);
  return {
    create(email) {
      const id = random();
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(seconds());
      db.prepare("INSERT INTO sessions (id_hash, email, csrf, expires_at) VALUES (?, ?, ?, ?)")
        .run(sha256(id), email, random(), seconds() + SESSION_SECONDS);
      return vault.sign(id);
    },
    read(cookieValue) {
      const id = vault.unsign(cookieValue);
      if (!id) return null;
      const row = db.prepare("SELECT * FROM sessions WHERE id_hash = ? AND expires_at > ?").get(sha256(id), seconds());
      // Checked on every request, so removing someone from ADMIN_EMAILS locks them out at the next restart.
      return row && config.adminEmails.has(row.email) ? row : null;
    },
    destroy: (session) => db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(session.id_hash),
    flash: (session, text) => db.prepare("UPDATE sessions SET flash = ? WHERE id_hash = ?").run(text, session.id_hash),
    takeFlash(session) {
      if (session.flash) db.prepare("UPDATE sessions SET flash = NULL WHERE id_hash = ?").run(session.id_hash);
      return session.flash;
    },
  };
}

/** Google's authorization-code flow: used for sign-in and for the Business Profile connection. */
export function createGoogle({ config, vault, fetch = globalThis.fetch, now = Date.now }) {
  let keys = { at: 0, jwks: [] };

  async function post(url, params) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new HttpError(502, `Google refused the request (${String(body.error || res.status).slice(0, 60)}). Try again.`);
      error.code = body.error;
      throw error;
    }
    return body;
  }

  async function signingKey(kid) {
    const find = () => keys.jwks.find((key) => key.kid === kid);
    if (!find() || now() - keys.at > 3600_000) {
      const res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new HttpError(502, "Could not reach Google to check the sign-in. Try again.");
      keys = { at: now(), jwks: (await res.json()).keys || [] };
    }
    const jwk = find();
    if (!jwk) throw new HttpError(403, "Google's sign-in response could not be verified.");
    return createPublicKey({ key: jwk, format: "jwk" });
  }

  async function verifyIdToken(token, nonce) {
    const bad = () => new HttpError(403, "Google's sign-in response could not be verified.");
    const parts = String(token || "").split(".");
    if (parts.length !== 3) throw bad();
    let header, claims;
    try {
      [header, claims] = parts.slice(0, 2).map((part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
    } catch {
      throw bad();
    }
    if (header.alg !== "RS256") throw bad();
    const key = await signingKey(header.kid);
    if (!verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"))) throw bad();
    const seconds = now() / 1000;
    if (!ISSUERS.has(claims.iss) || claims.aud !== config.googleClientId) throw bad();
    if (!(claims.exp > seconds - 60) || !(claims.iat < seconds + 300)) throw bad();
    if (!claims.nonce || !safeEqual(claims.nonce, nonce)) throw bad();
    return claims;
  }

  return {
    verifyIdToken,

    /** Starts a flow. `flow` goes in a short-lived signed cookie, so a callback only works in the browser that started it. */
    begin({ kind, redirectPath, scope, extra = {} }) {
      const state = random();
      const nonce = random();
      const verifier = random();
      const url = new URL(AUTH_URL);
      url.search = new URLSearchParams({
        client_id: config.googleClientId,
        redirect_uri: config.origin + redirectPath,
        response_type: "code",
        scope,
        state,
        nonce,
        code_challenge: sha256(verifier),
        code_challenge_method: "S256",
        ...extra,
      }).toString();
      const payload = { kind, state, nonce, verifier, exp: now() + FLOW_SECONDS * 1000 };
      return { url: url.toString(), flow: vault.sign(Buffer.from(JSON.stringify(payload)).toString("base64url")) };
    },

    /** Checks the callback against the flow cookie, then swaps the code for tokens. */
    async finish({ kind, redirectPath, query, flowCookie }) {
      const raw = vault.unsign(flowCookie);
      const flow = raw && JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (!flow || flow.kind !== kind || flow.exp < now() || !safeEqual(query.get("state") || "", flow.state)) {
        throw new HttpError(403, "This sign-in link expired or was opened in another browser. Start again.");
      }
      if (query.get("error")) throw new HttpError(403, "Google sign-in was cancelled.");
      const code = query.get("code");
      if (!code) throw new HttpError(400, "Google did not send a sign-in code. Start again.");
      const tokens = await post(TOKEN_URL, {
        grant_type: "authorization_code",
        code,
        code_verifier: flow.verifier,
        redirect_uri: config.origin + redirectPath,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
      });
      return { tokens, nonce: flow.nonce };
    },

    /** The admin's email, or an error when the account is not on the list. */
    async adminEmail({ tokens, nonce }) {
      const claims = await verifyIdToken(tokens.id_token, nonce);
      const email = String(claims.email || "").toLowerCase();
      // Google's own docs show this as both a boolean and a string.
      const verified = claims.email_verified === true || claims.email_verified === "true";
      if (!verified || !config.adminEmails.has(email)) {
        throw new HttpError(403, "This Google account does not have access. Ask the owner to add it, or use another account.");
      }
      return email;
    },

    async accessToken(refreshToken) {
      const tokens = await post(TOKEN_URL, {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
      });
      return tokens.access_token;
    },

    revoke: (token) => post(REVOKE_URL, { token }),
  };
}
