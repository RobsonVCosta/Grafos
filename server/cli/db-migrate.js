import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import mariadb from "mariadb";
import { config, databaseConfig } from "../config.js";

const targetDatabase = process.argv.includes("--test") ? config.database.testDatabase : config.database.database;
const connection = await mariadb.createConnection(databaseConfig({ admin: true, database: targetDatabase }));

try {
  await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(120) NOT NULL PRIMARY KEY,
    checksum CHAR(64) NOT NULL,
    applied_at DATETIME(3) NOT NULL DEFAULT UTC_TIMESTAMP(3)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const directory = path.resolve(config.rootDir, "server/migrations");
  const files = (await fs.readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = await fs.readFile(path.join(directory, file), "utf8");
    const checksum = crypto.createHash("sha256").update(sql).digest("hex");
    const rows = await connection.query("SELECT checksum FROM schema_migrations WHERE version = ?", [file]);
    if (rows[0]) {
      if (rows[0].checksum !== checksum) throw new Error(`Migration ${file} was modified after being applied.`);
      continue;
    }
    const statements = sql.split(/;\s*(?:\r?\n|$)/).map((statement) => statement.trim()).filter(Boolean);
    await connection.beginTransaction();
    try {
      for (const statement of statements) await connection.query(statement);
      await connection.query("INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)", [file, checksum]);
      await connection.commit();
      console.log(`Applied ${file} to ${targetDatabase}`);
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  }
} finally {
  await connection.end();
}

