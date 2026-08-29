import { createApp } from "./app.js";
import { config } from "./config.js";
import { closePool, readiness } from "./db.js";

const ready = await readiness().catch((error) => {
  console.error("MariaDB is unavailable or migrations are pending.", error.message);
  process.exitCode = 1;
  return null;
});

if (!ready?.database || !ready?.migration || !ready?.migrationsReady) {
  if (process.exitCode !== 1) console.error("MariaDB schema is not ready. Run npm run db:setup && npm run db:migrate && npm run db:seed.");
  process.exit(1);
}

const server = createApp().listen(config.port, "0.0.0.0", () => {
  console.log(`GraphFlow running on ${config.appOrigin}`);
});

server.on("error", async (error) => {
  if (error.code === "EADDRINUSE") console.error(`Port ${config.port} is already in use. Stop the other service or change PORT and APP_ORIGIN in .env.`);
  else console.error("GraphFlow could not start.", error);
  await closePool();
  process.exit(1);
});

const shutdown = async (signal) => {
  console.log(`${signal}: closing GraphFlow`);
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
