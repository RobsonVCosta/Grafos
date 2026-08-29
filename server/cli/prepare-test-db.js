import { spawnSync } from "node:child_process";
import { seedProjectGraph } from "../seed.js";
import { closePool } from "../db.js";

const migration = spawnSync(process.execPath, ["server/cli/db-migrate.js", "--test"], { stdio: "inherit", env: process.env });
if (migration.status !== 0) process.exit(migration.status || 1);
try { await seedProjectGraph(); }
finally { await closePool(); }

