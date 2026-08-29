import crypto from "node:crypto";
import { promisify } from "node:util";
import { config } from "./config.js";
import { one, query } from "./db.js";
import { HttpError, forbidden } from "./errors.js";

const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = "graphflow_session";
const CSRF_COOKIE = "graphflow_csrf";

export const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("base64url");
  const derived = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt}$${Buffer.from(derived).toString("base64url")}`;
}

export async function verifyPassword(password, encoded) {
  if (!encoded) return false;
  const [algorithm, n, r, p, salt, expected] = encoded.split("$");
  if (algorithm !== "scrypt" || !salt || !expected) return false;
  const derived = await scrypt(password, salt, Buffer.from(expected, "base64url").length, { N: Number(n), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(Buffer.from(expected, "base64url"), Buffer.from(derived));
}

function cookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const index = part.indexOf("=");
    return [decodeURIComponent(part.slice(0, index)), decodeURIComponent(part.slice(index + 1))];
  }));
}

export function setSessionCookie(res, token, expiresAt) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.env === "production",
    expires: expiresAt,
    path: "/"
  });
}

export function setCsrfCookie(res, token, expiresAt) {
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: "lax",
    secure: config.env === "production",
    expires: expiresAt,
    path: "/"
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", secure: config.env === "production", path: "/" });
  res.clearCookie(CSRF_COOKIE, { httpOnly: false, sameSite: "lax", secure: config.env === "production", path: "/" });
}

export async function createSession(userId, req, connection = null) {
  const token = randomToken();
  const csrfToken = randomToken(24);
  const now = Date.now();
  const idleExpires = new Date(now + config.sessionIdleMs);
  const absoluteExpires = new Date(now + config.sessionAbsoluteMs);
  await query(
    `INSERT INTO sessions (public_id, user_id, token_hash, csrf_token_hash, idle_expires_at, absolute_expires_at, ip_address, user_agent)
     VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?)`,
    [userId, sha256(token), sha256(csrfToken), idleExpires, absoluteExpires, req.ip, String(req.get("user-agent") || "").slice(0, 500)],
    connection
  );
  return { token, csrfToken, expiresAt: absoluteExpires };
}

export async function sessionMiddleware(req, _res, next) {
  try {
    const token = cookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return next();
    const session = await one(
      `SELECT s.id, s.public_id, s.user_id, s.csrf_token_hash, s.active_client_id, s.active_project_id,
              s.idle_expires_at, s.absolute_expires_at, u.public_id AS user_public_id, u.email,
              u.display_name, u.system_role, u.status, u.must_change_password
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.deleted_at IS NULL
         AND s.idle_expires_at > UTC_TIMESTAMP() AND s.absolute_expires_at > UTC_TIMESTAMP()
       LIMIT 1`,
      [sha256(token)]
    );
    if (!session || session.status !== "active") return next();
    req.session = session;
    req.user = {
      id: session.user_id,
      publicId: session.user_public_id,
      email: session.email,
      displayName: session.display_name,
      systemRole: session.system_role,
      mustChangePassword: Boolean(session.must_change_password)
    };
    await query("UPDATE sessions SET last_seen_at = UTC_TIMESTAMP(), idle_expires_at = LEAST(absolute_expires_at, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND)) WHERE id = ?", [Math.floor(config.sessionIdleMs / 1000), session.id]);
    next();
  } catch (error) { next(error); }
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, "Unauthorized", "Authentication is required."));
  next();
}

export function requireCsrf(req, _res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (origin !== config.appOrigin) return next(forbidden("Invalid or missing request origin."));
  if (!req.user) return next();
  const token = req.get("x-csrf-token");
  if (!token || sha256(token) !== req.session.csrf_token_hash) return next(forbidden("Invalid CSRF token."));
  next();
}
