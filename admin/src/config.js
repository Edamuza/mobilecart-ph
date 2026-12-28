import path from "node:path";

const list = (value) => (value || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const digits = (name, value, prefix = "") => {
  const id = (value || "").trim().replace(new RegExp(`^${prefix}/`), "");
  if (id && !/^\d{1,30}$/.test(id)) throw new Error(`${name} must be a number`);
  return id;
};

/** Reads and checks the environment. Throws on anything unsafe, so a bad setup never starts. */
export function loadConfig(env = process.env) {
  const development = env.NODE_ENV === "development";
  if (env.ADMIN_DEV_LOGIN && !development) {
    throw new Error("ADMIN_DEV_LOGIN is set but NODE_ENV is not development: refusing to start");
  }
  const devLogin = development && env.ADMIN_DEV_LOGIN === "1";
  if (devLogin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(env.PUBLIC_ORIGIN || "")) {
    throw new Error("ADMIN_DEV_LOGIN only works when PUBLIC_ORIGIN is http://localhost or http://127.0.0.1: refusing to start");
  }

  const required = ["ADMIN_EMAILS", "SESSION_SECRET", "PUBLIC_ORIGIN", "REPO_DIR", "DB_PATH"];
  if (!devLogin) required.push("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET");
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")}`);
  if (env.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");

  const origin = new URL(env.PUBLIC_ORIGIN).origin;
  if (!development && !origin.startsWith("https://")) throw new Error("PUBLIC_ORIGIN must be https");

  const port = Number(env.PORT || 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT is not a valid port");

  return {
    development,
    devLogin,
    adminEmails: new Set(list(env.ADMIN_EMAILS)),
    googleClientId: env.GOOGLE_CLIENT_ID || "",
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || "",
    sessionSecret: env.SESSION_SECRET,
    origin,
    secureCookies: origin.startsWith("https://"),
    repoDir: path.resolve(env.REPO_DIR),
    dbPath: path.resolve(env.DB_PATH),
    sshKeyPath: env.GIT_SSH_KEY_PATH || "",
    gbpAccountId: digits("GBP_ACCOUNT_ID", env.GBP_ACCOUNT_ID, "accounts"),
    gbpLocationId: digits("GBP_LOCATION_ID", env.GBP_LOCATION_ID, "locations"),
    fbPageId: digits("FB_PAGE_ID", env.FB_PAGE_ID),
    fbPageToken: env.FB_PAGE_TOKEN || "",
    port,
  };
}
