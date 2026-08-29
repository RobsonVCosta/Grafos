import mariadb from "mariadb";
import { config, databaseConfig } from "../config.js";

const identifier = (value) => {
  if (!/^[A-Za-z0-9_]+$/.test(value)) throw new Error(`Invalid database identifier: ${value}`);
  return `\`${value}\``;
};
const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;

const admin = databaseConfig({ admin: true });
delete admin.database;
const connection = await mariadb.createConnection(admin);
try {
  for (const database of [config.database.database, config.database.testDatabase]) {
    await connection.query(`CREATE DATABASE IF NOT EXISTS ${identifier(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  }
  for (const host of ["localhost", "127.0.0.1"]) {
    await connection.query(`CREATE USER IF NOT EXISTS ${literal(config.database.user)}@${literal(host)} IDENTIFIED BY ${literal(config.database.password)}`);
    await connection.query(`ALTER USER ${literal(config.database.user)}@${literal(host)} IDENTIFIED BY ${literal(config.database.password)}`);
    for (const database of [config.database.database, config.database.testDatabase]) {
      await connection.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${identifier(database)}.* TO ${literal(config.database.user)}@${literal(host)}`);
    }
  }
  await connection.query("FLUSH PRIVILEGES");
  console.log(`MariaDB ready: ${config.database.database}, ${config.database.testDatabase}, user ${config.database.user}`);
} finally {
  await connection.end();
}

