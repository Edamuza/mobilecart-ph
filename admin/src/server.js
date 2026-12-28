import http from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const db = openDb(config.dbPath);
const app = createApp({ config, db });

const server = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 16 * 1024 }, app.handle);
server.listen(config.port, "127.0.0.1", () => {
  console.log(`mobilecart-admin on http://127.0.0.1:${config.port}${config.devLogin ? " (development, test sign-in on)" : ""}`);
  const tidy = () => app.tidy().catch((error) => console.error(`Could not delete old events: ${error.message}`));
  tidy();
  setInterval(tidy, 24 * 3600_000).unref();
  app.publisher.sync().catch((error) => console.error(`Could not update the site copy: ${error.message}`));
});

// Let a save that is already running finish before stopping.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close();
    server.closeIdleConnections();
    app.publisher.idle().then(() => { db.close(); process.exit(0); });
  });
}
