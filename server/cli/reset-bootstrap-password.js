import mariadb from "mariadb";
import { config, databaseConfig } from "../config.js";
import { hashPassword } from "../security.js";

if (!config.bootstrap.email || !config.bootstrap.password) {
  throw new Error("BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD are required.");
}

const database = process.argv.includes("--test") ? config.database.testDatabase : config.database.database;
const connection = await mariadb.createConnection(databaseConfig({ database }));
try {
  const encoded = await hashPassword(config.bootstrap.password);
  const result = await connection.query(
    `UPDATE users SET password_hash = ?, status = 'active', failed_login_count = 0, locked_until = NULL,
            must_change_password = TRUE, version = version + 1
     WHERE email = ? AND system_role = 'superadmin' AND deleted_at IS NULL`,
    [encoded, config.bootstrap.email]
  );
  if (result.affectedRows !== 1) throw new Error(`Superadmin ${config.bootstrap.email} was not found in ${database}.`);
  await connection.query(
    `UPDATE sessions SET revoked_at = UTC_TIMESTAMP(3)
     WHERE user_id = (SELECT id FROM users WHERE email = ?) AND revoked_at IS NULL`,
    [config.bootstrap.email]
  );
  console.log(`Bootstrap superadmin password reset in ${database}: ${config.bootstrap.email}`);
} finally {
  await connection.end();
}
