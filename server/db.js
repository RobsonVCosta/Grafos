import mariadb from "mariadb";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config, databaseConfig } from "./config.js";

let pool;

export function getPool() {
  pool ||= mariadb.createPool(databaseConfig());
  return pool;
}

export async function query(sql, params = [], connection = null) {
  const executor = connection || getPool();
  return executor.query(sql, params);
}

export async function one(sql, params = [], connection = null) {
  const rows = await query(sql, params, connection);
  return rows[0] || null;
}

export async function transaction(work) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function readiness() {
  const row = await one("SELECT 1 AS ok");
  const appliedRows = await query("SELECT version, checksum FROM schema_migrations ORDER BY version").catch(() => []);
  const applied = new Map(appliedRows.map(({ version, checksum }) => [version, checksum]));
  const directory = path.join(config.rootDir, "server/migrations");
  const files = (await fs.readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  const pendingMigrations = [];
  const modifiedMigrations = [];
  for (const file of files) {
    const checksum = crypto.createHash("sha256").update(await fs.readFile(path.join(directory, file))).digest("hex");
    if (!applied.has(file)) pendingMigrations.push(file);
    else if (applied.get(file) !== checksum) modifiedMigrations.push(file);
  }
  return {
    database: row?.ok === 1,
    migration: appliedRows.at(-1)?.version || null,
    migrationsReady: pendingMigrations.length === 0 && modifiedMigrations.length === 0,
    pendingMigrations,
    modifiedMigrations
  };
}

export async function closePool() {
  if (pool) await pool.end();
  pool = null;
}

export { config };
