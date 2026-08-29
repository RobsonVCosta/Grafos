import fs from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import mariadb from "mariadb";
import { config } from "../config.js";

const action = process.argv[2] || "status";
const { localDataDir, localPidFile, localLogFile, adminSocket } = config.database;

async function running() {
  try {
    const connection = await mariadb.createConnection({ socketPath: adminSocket, user: config.database.adminUser, password: config.database.adminPassword, connectTimeout: 1000 });
    await connection.end();
    return true;
  } catch { return false; }
}

async function initialize() {
  await fs.mkdir(path.dirname(adminSocket), { recursive: true, mode: 0o750 });
  await fs.mkdir(path.dirname(localLogFile), { recursive: true, mode: 0o750 });
  try { await fs.access(path.join(localDataDir, "mysql")); return; } catch {}
  await fs.mkdir(localDataDir, { recursive: true, mode: 0o750 });
  const result = spawnSync("mariadb-install-db", [
    `--datadir=${localDataDir}`,
    "--auth-root-authentication-method=normal",
    "--skip-test-db"
  ], { stdio: "inherit" });
  if (result.status !== 0) throw new Error("Could not initialize the local MariaDB data directory.");
}

if (action === "start") {
  if (await running()) { console.log(`MariaDB already running on ${adminSocket}`); process.exit(0); }
  await initialize();
  const child = spawn("/usr/sbin/mariadbd", [
    `--datadir=${localDataDir}`,
    `--socket=${adminSocket}`,
    `--pid-file=${localPidFile}`,
    `--log-error=${localLogFile}`,
    `--port=${config.database.port}`,
    `--bind-address=${config.database.host}`,
    "--skip-name-resolve",
    "--max-connections=100"
  ], { detached: true, stdio: "ignore" });
  child.unref();
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (await running()) { console.log(`MariaDB started on ${config.database.host}:${config.database.port}`); process.exit(0); }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const log = await fs.readFile(localLogFile, "utf8").catch(() => "No MariaDB log was written.");
  throw new Error(`MariaDB did not start.\n${log.slice(-4000)}`);
}

if (action === "stop") {
  if (!await running()) { console.log("MariaDB is not running."); process.exit(0); }
  const connection = await mariadb.createConnection({ socketPath: adminSocket, user: config.database.adminUser, password: config.database.adminPassword });
  await connection.query("SHUTDOWN");
  await connection.end().catch(() => {});
  console.log("MariaDB stopped.");
  process.exit(0);
}

if (action === "status") {
  const active = await running();
  console.log(active ? `MariaDB is running on ${config.database.host}:${config.database.port}` : "MariaDB is stopped.");
  process.exit(active ? 0 : 1);
}

throw new Error(`Unknown db-local action: ${action}`);
