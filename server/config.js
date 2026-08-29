import "dotenv/config";
import path from "node:path";

const number = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const rootDir = process.cwd();

export const config = Object.freeze({
  env: process.env.NODE_ENV || "development",
  port: number(process.env.PORT, 4173),
  appOrigin: process.env.APP_ORIGIN || "http://localhost:4173",
  rootDir,
  uploadDir: path.resolve(rootDir, process.env.UPLOAD_DIR || "var/uploads"),
  uploadMaxBytes: number(process.env.UPLOAD_MAX_MB, 100) * 1024 * 1024,
  sessionIdleMs: number(process.env.SESSION_IDLE_HOURS, 8) * 60 * 60 * 1000,
  sessionAbsoluteMs: number(process.env.SESSION_ABSOLUTE_DAYS, 7) * 24 * 60 * 60 * 1000,
  invitationMs: number(process.env.INVITATION_HOURS, 72) * 60 * 60 * 1000,
  database: {
    host: process.env.DB_HOST || "127.0.0.1",
    port: number(process.env.DB_PORT, 3306),
    database: process.env.DB_NAME || "graphflow",
    testDatabase: process.env.DB_TEST_NAME || "graphflow_test",
    user: process.env.DB_USER || "graphflow_app",
    password: process.env.DB_PASSWORD || "graphflow_local",
    adminUser: process.env.DB_ADMIN_USER || "root",
    adminPassword: process.env.DB_ADMIN_PASSWORD || "",
    adminSocket: path.resolve(rootDir, process.env.DB_ADMIN_SOCKET || "var/run/mariadb.sock"),
    localDataDir: path.resolve(rootDir, process.env.DB_LOCAL_DATA_DIR || "var/mariadb"),
    localPidFile: path.resolve(rootDir, process.env.DB_LOCAL_PID_FILE || "var/run/mariadb.pid"),
    localLogFile: path.resolve(rootDir, process.env.DB_LOCAL_LOG_FILE || "var/log/mariadb.log")
  },
  bootstrap: {
    email: (process.env.BOOTSTRAP_ADMIN_EMAIL || "").trim().toLowerCase(),
    password: process.env.BOOTSTRAP_ADMIN_PASSWORD || "",
    name: process.env.BOOTSTRAP_ADMIN_NAME || "GraphFlow Administrator"
  }
});

export function databaseConfig({ admin = false, database = config.database.database } = {}) {
  if (admin) {
    const base = {
      user: config.database.adminUser,
      password: config.database.adminPassword,
      database,
      bigIntAsNumber: true,
      insertIdAsNumber: true,
      timezone: "Z"
    };
    return config.database.adminSocket ? { ...base, socketPath: config.database.adminSocket } : {
      ...base,
      host: config.database.host,
      port: config.database.port
    };
  }
  return {
    host: config.database.host,
    port: config.database.port,
    database,
    user: config.database.user,
    password: config.database.password,
    connectionLimit: 10,
    acquireTimeout: 10000,
    bigIntAsNumber: true,
    insertIdAsNumber: true,
    timezone: "Z"
  };
}
