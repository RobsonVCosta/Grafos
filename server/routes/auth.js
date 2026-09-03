import { Router } from "express";
import { z } from "zod";
import { asyncHandler, badRequest, forbidden, HttpError, notFound } from "../errors.js";
import { one, query, transaction } from "../db.js";
import { clearSessionCookie, createSession, hashPassword, randomToken, requireAuth, setCsrfCookie, setSessionCookie, sha256, verifyPassword } from "../security.js";
import { validate } from "../validation.js";
import { config } from "../config.js";
import { audit } from "../audit.js";

const router = Router();
const loginSchema = z.object({ email: z.string().email().max(320).transform((value) => value.trim().toLowerCase()), password: z.string().min(8).max(200) });
const passwordSchema = z.string().min(12).max(200).regex(/[a-z]/, "lowercase letter required").regex(/[A-Z]/, "uppercase letter required").regex(/[0-9]/, "number required");

async function sessionPayload(userId, csrfToken = null) {
  const user = await one("SELECT public_id, email, display_name, job_title, department, timezone, locale, bio, avatar_url, system_role, must_change_password FROM users WHERE id = ? AND deleted_at IS NULL", [userId]);
  const clients = await query(
    `SELECT c.public_id AS id, c.name, c.slug, c.status, cm.role
     FROM clients c JOIN client_memberships cm ON cm.client_id = c.id
     WHERE cm.user_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY c.name`,
    [userId]
  );
  if (user.system_role === "superadmin") {
    const all = await query("SELECT public_id AS id, name, slug, status, 'owner' AS role FROM clients WHERE deleted_at IS NULL ORDER BY name");
    const known = new Set(clients.map(({ id }) => id));
    all.filter(({ id }) => !known.has(id)).forEach((client) => clients.push(client));
  }
  for (const client of clients) {
    client.projects = await query(
      `SELECT DISTINCT p.public_id AS id, p.project_key AS projectKey, p.name, p.description, p.status,
         owner.public_id AS ownerUserId, owner.display_name AS ownerName,
         COALESCE(pm.role, IF(? IN ('owner','admin'), 'admin', NULL)) AS role
       FROM projects p LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.deleted_at IS NULL
       LEFT JOIN users owner ON owner.id = p.owner_user_id AND owner.deleted_at IS NULL
       WHERE p.client_id = (SELECT id FROM clients WHERE public_id = ?) AND p.deleted_at IS NULL
         AND (? IN ('owner','admin') OR pm.id IS NOT NULL OR ? = 'superadmin') ORDER BY p.name`,
      [client.role, userId, client.id, client.role, user.system_role]
    );
  }
  return {
    user: { id: user.public_id, email: user.email, displayName: user.display_name, jobTitle: user.job_title, department: user.department, timezone: user.timezone, locale: user.locale, bio: user.bio, avatarUrl: user.avatar_url, systemRole: user.system_role, mustChangePassword: Boolean(user.must_change_password) },
    clients,
    ...(csrfToken ? { csrfToken } : {})
  };
}

router.post("/login", asyncHandler(async (req, res) => {
  const body = validate(loginSchema, req.body);
  const user = await one("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", [body.email]);
  if (!user || user.status !== "active" || (user.locked_until && new Date(user.locked_until) > new Date()) || !await verifyPassword(body.password, user.password_hash)) {
    if (user) {
      const failures = Number(user.failed_login_count) + 1;
      const lockMinutes = failures >= 5 ? Math.min(60, 2 ** Math.min(6, failures - 5)) : 0;
      await query("UPDATE users SET failed_login_count = ?, locked_until = IF(? > 0, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), locked_until) WHERE id = ?", [failures, lockMinutes, lockMinutes, user.id]);
    }
    throw new HttpError(401, "Unauthorized", "Invalid email or password.");
  }
  await query("UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?", [user.id]);
  const session = await createSession(user.id, req);
  setSessionCookie(res, session.token, session.expiresAt);
  setCsrfCookie(res, session.csrfToken, session.expiresAt);
  res.json(await sessionPayload(user.id, session.csrfToken));
}));

router.post("/logout", requireAuth, asyncHandler(async (req, res) => {
  await query("UPDATE sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ?", [req.session.id]);
  clearSessionCookie(res);
  res.status(204).end();
}));

router.get("/session", asyncHandler(async (req, res) => {
  if (!req.user) return res.status(401).json({ user: null, clients: [] });
  res.json(await sessionPayload(req.user.id));
}));

router.post("/change-password", requireAuth, asyncHandler(async (req, res) => {
  const body = validate(z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }), req.body);
  const user = await one("SELECT * FROM users WHERE id = ?", [req.user.id]);
  if (!await verifyPassword(body.currentPassword, user.password_hash)) throw forbidden("Current password is incorrect.");
  const encoded = await hashPassword(body.newPassword);
  await transaction(async (connection) => {
    await query("UPDATE users SET password_hash = ?, must_change_password = FALSE, version = version + 1 WHERE id = ?", [encoded, user.id], connection);
    await query("UPDATE sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND id <> ? AND revoked_at IS NULL", [user.id, req.session.id], connection);
  });
  res.status(204).end();
}));

router.post("/context", requireAuth, asyncHandler(async (req, res) => {
  const body = validate(z.object({ clientId: z.string().uuid().nullable(), projectId: z.string().uuid().nullable() }), req.body);
  const client = body.clientId ? await one("SELECT id FROM clients WHERE public_id = ? AND deleted_at IS NULL", [body.clientId]) : null;
  const project = body.projectId ? await one("SELECT id, client_id FROM projects WHERE public_id = ? AND deleted_at IS NULL", [body.projectId]) : null;
  if (body.clientId && !client) throw notFound("Client not found.");
  if (body.projectId && (!project || project.client_id !== client?.id)) throw notFound("Project not found.");
  const membership = client ? await one("SELECT role FROM client_memberships WHERE client_id = ? AND user_id = ? AND status = 'active' AND deleted_at IS NULL", [client.id, req.user.id]) : null;
  const projectMembership = project ? await one("SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND deleted_at IS NULL", [project.id, req.user.id]) : null;
  if (req.user.systemRole !== "superadmin" && !membership) throw notFound("Client not found.");
  if (project && req.user.systemRole !== "superadmin" && !["owner", "admin"].includes(membership?.role) && !projectMembership) throw notFound("Project not found.");
  await query("UPDATE sessions SET active_client_id = ?, active_project_id = ? WHERE id = ?", [client?.id || null, project?.id || null, req.session.id]);
  res.status(204).end();
}));

router.get("/invitations/:token", asyncHandler(async (req, res) => {
  const invitation = await one(
    `SELECT i.email, i.client_role AS clientRole, i.project_role AS projectRole, i.expires_at AS expiresAt,
            c.name AS clientName, p.name AS projectName
     FROM invitations i JOIN clients c ON c.id = i.client_id LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > UTC_TIMESTAMP()`,
    [sha256(req.params.token)]
  );
  if (!invitation) throw notFound("Invitation not found or expired.");
  res.json(invitation);
}));

router.post("/invitations/:token/accept", asyncHandler(async (req, res) => {
  const body = validate(z.object({ displayName: z.string().trim().min(2).max(160), password: passwordSchema }), req.body);
  const tokenHash = sha256(req.params.token);
  const result = await transaction(async (connection) => {
    const invitation = await one("SELECT * FROM invitations WHERE token_hash = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP() FOR UPDATE", [tokenHash], connection);
    if (!invitation) throw notFound("Invitation not found or expired.");
    let user = await one("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", [invitation.email], connection);
    const passwordHash = await hashPassword(body.password);
    if (!user) {
      const insert = await query("INSERT INTO users (public_id, email, display_name, password_hash, status) VALUES (UUID(), ?, ?, ?, 'active')", [invitation.email, body.displayName, passwordHash], connection);
      user = await one("SELECT * FROM users WHERE id = ?", [insert.insertId], connection);
    } else {
      await query("UPDATE users SET display_name = ?, password_hash = ?, status = 'active', must_change_password = FALSE WHERE id = ?", [body.displayName, passwordHash, user.id], connection);
    }
    await query(
      `INSERT INTO client_memberships (public_id, client_id, user_id, role, status, joined_at) VALUES (UUID(), ?, ?, ?, 'active', UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE role = VALUES(role), status = 'active', joined_at = UTC_TIMESTAMP(3), deleted_at = NULL`,
      [invitation.client_id, user.id, invitation.client_role], connection
    );
    if (invitation.project_id && invitation.project_role) {
      await query(
        `INSERT INTO project_memberships (public_id, project_id, user_id, role) VALUES (UUID(), ?, ?, ?)
         ON DUPLICATE KEY UPDATE role = VALUES(role), deleted_at = NULL`,
        [invitation.project_id, user.id, invitation.project_role], connection
      );
    }
    await query("UPDATE invitations SET accepted_at = UTC_TIMESTAMP(3) WHERE id = ?", [invitation.id], connection);
    await audit(connection, { ...req, user: { id: user.id } }, { clientId: invitation.client_id, projectId: invitation.project_id, action: "invitation.accepted", entityType: "user", entityPublicId: user.public_id, after: { email: user.email } });
    return user;
  });
  const session = await createSession(result.id, req);
  setSessionCookie(res, session.token, session.expiresAt);
  setCsrfCookie(res, session.csrfToken, session.expiresAt);
  res.status(201).json(await sessionPayload(result.id, session.csrfToken));
}));

export default router;
