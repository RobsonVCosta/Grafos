import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { asyncHandler, badRequest, conflict, forbidden, notFound } from "../errors.js";
import { one, query, transaction } from "../db.js";
import { audit } from "../audit.js";
import { canManageOwners, clientAccess, projectAccess } from "../access.js";
import { config } from "../config.js";
import { randomToken, sha256 } from "../security.js";
import { pagination, requestedVersion, validate } from "../validation.js";

const router = Router();
const clientRoles = z.enum(["owner", "admin", "member", "viewer"]);
const projectRoles = z.enum(["admin", "editor", "commenter", "viewer", "stakeholder"]);
const slug = z.string().trim().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

async function resolveProjectOwner(clientId, ownerPublicId, fallbackUserId, connection = null) {
  const parameters = ownerPublicId ? [ownerPublicId, clientId] : [fallbackUserId, clientId];
  let owner = await one(
    `SELECT u.id, u.public_id, u.display_name FROM users u JOIN client_memberships membership ON membership.user_id = u.id
     WHERE ${ownerPublicId ? "u.public_id" : "u.id"} = ? AND membership.client_id = ? AND membership.status = 'active'
       AND membership.deleted_at IS NULL AND u.deleted_at IS NULL`, parameters, connection
  );
  if (!owner && !ownerPublicId) owner = await one(
    `SELECT u.id, u.public_id, u.display_name FROM users u JOIN client_memberships membership ON membership.user_id = u.id
     WHERE membership.client_id = ? AND membership.status = 'active' AND membership.deleted_at IS NULL AND u.deleted_at IS NULL
     ORDER BY FIELD(membership.role, 'owner', 'admin', 'member', 'viewer'), membership.id LIMIT 1`, [clientId], connection
  );
  if (!owner) throw notFound("Project owner must be an active client member.");
  return owner;
}

router.get("/clients", asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT c.public_id AS id, c.slug, c.name, c.status, c.version, c.created_at AS createdAt,
            COALESCE(cm.role, IF(? = 'superadmin', 'owner', NULL)) AS role
     FROM clients c LEFT JOIN client_memberships cm ON cm.client_id = c.id AND cm.user_id = ? AND cm.deleted_at IS NULL
     WHERE c.deleted_at IS NULL AND (? = 'superadmin' OR (cm.status = 'active')) ORDER BY c.name`,
    [req.user.systemRole, req.user.id, req.user.systemRole]
  );
  res.json({ data: rows });
}));

router.post("/clients", asyncHandler(async (req, res) => {
  const body = validate(z.object({ name: z.string().trim().min(2).max(180), slug }), req.body);
  const created = await transaction(async (connection) => {
    const publicId = randomUUID();
    const insert = await query("INSERT INTO clients (public_id, slug, name, created_by_user_id) VALUES (?, ?, ?, ?)", [publicId, body.slug, body.name, req.user.id], connection);
    await query("INSERT INTO client_memberships (public_id, client_id, user_id, role, status, joined_at) VALUES (UUID(), ?, ?, 'owner', 'active', UTC_TIMESTAMP(3))", [insert.insertId, req.user.id], connection);
    await audit(connection, req, { clientId: insert.insertId, action: "client.created", entityType: "client", entityPublicId: publicId, after: body });
    return { id: publicId, ...body, status: "active", version: 1, role: "owner" };
  });
  res.status(201).json(created);
}));

router.get("/clients/:clientId", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId);
  res.json({ id: access.public_id, slug: access.slug, name: access.name, status: access.status, version: access.version, role: access.client_role || "owner" });
}));

router.patch("/clients/:clientId", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const body = validate(z.object({ name: z.string().trim().min(2).max(180).optional(), slug: slug.optional(), status: z.enum(["active", "suspended", "archived"]).optional() }).refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== access.version) throw conflict("Client was changed by another user.", { version: access.version });
  await transaction(async (connection) => {
    await query("UPDATE clients SET name = COALESCE(?, name), slug = COALESCE(?, slug), status = COALESCE(?, status), version = version + 1 WHERE id = ?", [body.name ?? null, body.slug ?? null, body.status ?? null, access.id], connection);
    await audit(connection, req, { clientId: access.id, action: "client.updated", entityType: "client", entityPublicId: access.public_id, before: access, after: body });
  });
  const current = await clientAccess(req, req.params.clientId);
  res.json({ id: current.public_id, slug: current.slug, name: current.name, status: current.status, version: current.version });
}));

router.delete("/clients/:clientId", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "owner");
  if (!canManageOwners(req, access)) throw forbidden("Only a client owner can archive this client.");
  await transaction(async (connection) => {
    await query("UPDATE clients SET status = 'archived', deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [access.id], connection);
    await query("UPDATE sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE active_client_id = ? AND revoked_at IS NULL", [access.id], connection);
    await audit(connection, req, { clientId: access.id, action: "client.deleted", entityType: "client", entityPublicId: access.public_id, before: access });
  });
  res.status(204).end();
}));

router.get("/clients/:clientId/members", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId);
  const rows = await query(
    `SELECT cm.public_id AS id, u.public_id AS userId, u.display_name AS displayName, u.email, u.job_title AS jobTitle,
            u.department, u.timezone, u.locale, u.avatar_url AS avatarUrl, cm.role, cm.status,
            cm.version, cm.joined_at AS joinedAt
     FROM client_memberships cm JOIN users u ON u.id = cm.user_id
     WHERE cm.client_id = ? AND cm.deleted_at IS NULL AND u.deleted_at IS NULL ORDER BY u.display_name`,
    [access.id]
  );
  res.json({ data: rows });
}));

router.patch("/clients/:clientId/members/:membershipId", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const body = validate(z.object({ role: clientRoles.optional(), status: z.enum(["active", "suspended"]).optional() }).refine((value) => Object.keys(value).length > 0), req.body);
  const membership = await one("SELECT * FROM client_memberships WHERE public_id = ? AND client_id = ? AND deleted_at IS NULL", [req.params.membershipId, access.id]);
  if (!membership) throw notFound("Membership not found.");
  if ((membership.role === "owner" || body.role === "owner") && !canManageOwners(req, access)) throw forbidden("Only owners can manage the owner role.");
  if (membership.role === "owner" && (body.role && body.role !== "owner" || body.status === "suspended")) {
    const count = await one("SELECT COUNT(*) AS count FROM client_memberships WHERE client_id = ? AND role = 'owner' AND status = 'active' AND deleted_at IS NULL", [access.id]);
    if (Number(count.count) <= 1) throw conflict("The last active owner cannot be removed or demoted.");
  }
  const expected = requestedVersion(req);
  if (expected && expected !== membership.version) throw conflict("Membership was changed by another user.", { version: membership.version });
  await transaction(async (connection) => {
    await query("UPDATE client_memberships SET role = COALESCE(?, role), status = COALESCE(?, status), version = version + 1 WHERE id = ?", [body.role ?? null, body.status ?? null, membership.id], connection);
    await audit(connection, req, { clientId: access.id, action: "client_membership.updated", entityType: "client_membership", entityPublicId: membership.public_id, before: membership, after: body });
  });
  res.json(await one("SELECT public_id AS id, role, status, version FROM client_memberships WHERE id = ?", [membership.id]));
}));

router.delete("/clients/:clientId/members/:membershipId", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const membership = await one("SELECT * FROM client_memberships WHERE public_id = ? AND client_id = ? AND deleted_at IS NULL", [req.params.membershipId, access.id]);
  if (!membership) throw notFound("Membership not found.");
  if (membership.role === "owner") {
    if (!canManageOwners(req, access)) throw forbidden("Only owners can remove owners.");
    const count = await one("SELECT COUNT(*) AS count FROM client_memberships WHERE client_id = ? AND role = 'owner' AND status = 'active' AND deleted_at IS NULL", [access.id]);
    if (Number(count.count) <= 1) throw conflict("The last active owner cannot be removed.");
  }
  await transaction(async (connection) => {
    await query("UPDATE client_memberships SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [membership.id], connection);
    await query("UPDATE project_memberships pm JOIN projects p ON p.id = pm.project_id SET pm.deleted_at = UTC_TIMESTAMP(3) WHERE p.client_id = ? AND pm.user_id = ?", [access.id, membership.user_id], connection);
    await query("UPDATE sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND active_client_id = ? AND revoked_at IS NULL", [membership.user_id, access.id], connection);
    await audit(connection, req, { clientId: access.id, action: "client_membership.deleted", entityType: "client_membership", entityPublicId: membership.public_id, before: membership });
  });
  res.status(204).end();
}));

router.get("/clients/:clientId/invitations", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const page = validate(pagination, req.query);
  const rows = await query(
    `SELECT i.public_id AS id, i.email, i.client_role AS clientRole, i.project_role AS projectRole, p.public_id AS projectId,
            p.name AS projectName, i.expires_at AS expiresAt, i.accepted_at AS acceptedAt, i.revoked_at AS revokedAt, i.created_at AS createdAt
            , i.id AS rowCursor
     FROM invitations i LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.client_id = ? AND (? IS NULL OR i.id < ?) ORDER BY i.id DESC LIMIT ?`,
    [access.id, page.cursor ?? null, page.cursor ?? null, page.limit]
  );
  res.json({ data: rows, nextCursor: rows.length === page.limit ? rows.at(-1).rowCursor : null });
}));

router.post("/clients/:clientId/invitations", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const body = validate(z.object({
    email: z.string().email().max(320).transform((value) => value.trim().toLowerCase()),
    clientRole: clientRoles.default("member"), projectId: z.string().uuid().nullable().optional(), projectRole: projectRoles.nullable().optional()
  }), req.body);
  if (body.clientRole === "owner" && !canManageOwners(req, access)) throw forbidden("Only owners can invite another owner.");
  let project = null;
  if (body.projectId) {
    project = await one("SELECT * FROM projects WHERE public_id = ? AND client_id = ? AND deleted_at IS NULL", [body.projectId, access.id]);
    if (!project) throw notFound("Project not found.");
  }
  const token = randomToken();
  const invitation = await transaction(async (connection) => {
    await query("UPDATE invitations SET revoked_at = UTC_TIMESTAMP(3) WHERE client_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL", [access.id, body.email], connection);
    const publicId = randomUUID();
    await query(
      `INSERT INTO invitations (public_id, client_id, project_id, email, client_role, project_role, token_hash, invited_by_user_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? HOUR))`,
      [publicId, access.id, project?.id || null, body.email, body.clientRole, project ? body.projectRole || "viewer" : null, sha256(token), req.user.id, Math.floor(config.invitationMs / 3600000)], connection
    );
    await audit(connection, req, { clientId: access.id, projectId: project?.id || null, action: "invitation.created", entityType: "invitation", entityPublicId: publicId, after: { email: body.email, clientRole: body.clientRole, projectRole: body.projectRole } });
    return { id: publicId, email: body.email, clientRole: body.clientRole, projectId: body.projectId || null, projectRole: project ? body.projectRole || "viewer" : null };
  });
  res.status(201).json({ ...invitation, inviteUrl: `${config.appOrigin}/#/invite/${token}`, expiresInHours: Math.floor(config.invitationMs / 3600000) });
}));

router.delete("/clients/:clientId/invitations/:invitationId", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const invitation = await one("SELECT * FROM invitations WHERE public_id = ? AND client_id = ?", [req.params.invitationId, access.id]);
  if (!invitation) throw notFound("Invitation not found.");
  await transaction(async (connection) => {
    await query("UPDATE invitations SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ?", [invitation.id], connection);
    await audit(connection, req, { clientId: access.id, projectId: invitation.project_id, action: "invitation.revoked", entityType: "invitation", entityPublicId: invitation.public_id, before: invitation });
  });
  res.status(204).end();
}));

router.get("/clients/:clientId/projects", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId);
  const rows = await query(
    `SELECT DISTINCT p.public_id AS id, p.project_key AS projectKey, p.name, p.description, p.status, p.version, p.created_at AS createdAt,
            owner.public_id AS ownerUserId, owner.display_name AS ownerName, pm.role
     FROM projects p LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.deleted_at IS NULL
     LEFT JOIN users owner ON owner.id = p.owner_user_id AND owner.deleted_at IS NULL
     WHERE p.client_id = ? AND p.deleted_at IS NULL AND (? IN ('owner','admin') OR ? = 'superadmin' OR pm.id IS NOT NULL) ORDER BY p.name`,
    [req.user.id, access.id, access.client_role, req.user.systemRole]
  );
  res.json({ data: rows });
}));

router.post("/clients/:clientId/projects", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const body = validate(z.object({
    projectKey: slug, name: z.string().trim().min(2).max(180), description: z.string().trim().max(10000).nullable().optional(),
    ownerUserId: z.string().uuid().optional()
  }), req.body);
  const result = await transaction(async (connection) => {
    const owner = await resolveProjectOwner(access.id, body.ownerUserId, req.user.id, connection);
    const publicId = randomUUID();
    const insert = await query("INSERT INTO projects (public_id, client_id, project_key, name, description, owner_user_id) VALUES (?, ?, ?, ?, ?, ?)", [publicId, access.id, body.projectKey, body.name, body.description ?? null, owner.id], connection);
    await query("INSERT INTO project_memberships (public_id, project_id, user_id, role) VALUES (UUID(), ?, ?, 'admin')", [insert.insertId, req.user.id], connection);
    if (owner.id !== req.user.id) await query("INSERT INTO project_memberships (public_id, project_id, user_id, role) VALUES (UUID(), ?, ?, 'admin') ON DUPLICATE KEY UPDATE role = 'admin', deleted_at = NULL", [insert.insertId, owner.id], connection);
    const graph = await query("INSERT INTO graphs (public_id, project_id, graph_key, kind, name, settings_json) VALUES (UUID(), ?, 'master', 'master', ?, ?)", [insert.insertId, `${body.name} Master Graph`, JSON.stringify({ viewMode: "master", includeDependencies: true, activityDetailDefaults: { enabledForAllNodes: true, type: "deliveryBreakdown" }, layout: { direction: "horizontal", rowGap: 32 } })], connection);
    const initialNodePublicId = randomUUID();
    await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, position_x, position_y, metadata_json)
       VALUES (?, ?, 'project-start', 'master', ?, 'PROJECT START', 180, 320, ?)`,
      [initialNodePublicId, graph.insertId, body.name, JSON.stringify({ description: "Initial project node", detailView: { enabled: true, type: "deliveryBreakdown", activityId: "project-start" } })], connection
    );
    await audit(connection, req, { clientId: access.id, projectId: insert.insertId, action: "project.created", entityType: "project", entityPublicId: publicId, after: body });
    return { id: publicId, ...body, ownerUserId: owner.public_id, ownerName: owner.display_name, status: "active", version: 1, initialNodeId: initialNodePublicId };
  });
  res.status(201).json(result);
}));

router.get("/projects/:projectId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  res.json({ id: access.public_id, clientId: access.client_public_id, projectKey: access.project_key, name: access.name, description: access.description, ownerUserId: access.owner_public_id, ownerName: access.owner_name, status: access.status, version: access.version, role: access.project_role || "admin" });
}));

router.patch("/projects/:projectId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const body = validate(z.object({
    name: z.string().trim().min(2).max(180).optional(), description: z.string().trim().max(10000).nullable().optional(),
    ownerUserId: z.string().uuid().optional(), status: z.enum(["active", "archived"]).optional()
  }).refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== access.version) throw conflict("Project was changed by another user.", { version: access.version });
  await transaction(async (connection) => {
    const owner = body.ownerUserId ? await resolveProjectOwner(access.client_id, body.ownerUserId, req.user.id, connection) : null;
    await query("UPDATE projects SET name = COALESCE(?, name), description = ?, owner_user_id = COALESCE(?, owner_user_id), status = COALESCE(?, status), version = version + 1 WHERE id = ?", [body.name ?? null, body.description === undefined ? access.description : body.description, owner?.id || null, body.status ?? null, access.id], connection);
    if (owner) await query("INSERT INTO project_memberships (public_id, project_id, user_id, role) VALUES (UUID(), ?, ?, 'admin') ON DUPLICATE KEY UPDATE role = 'admin', deleted_at = NULL", [access.id, owner.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "project.updated", entityType: "project", entityPublicId: access.public_id, before: access, after: body });
  });
  res.json(await one("SELECT p.public_id AS id, p.project_key AS projectKey, p.name, p.description, p.status, p.version, u.public_id AS ownerUserId, u.display_name AS ownerName FROM projects p LEFT JOIN users u ON u.id = p.owner_user_id WHERE p.id = ?", [access.id]));
}));

router.delete("/projects/:projectId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  await transaction(async (connection) => {
    await query("UPDATE projects SET status = 'archived', deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [access.id], connection);
    await query("UPDATE sessions SET active_project_id = NULL WHERE active_project_id = ?", [access.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "project.deleted", entityType: "project", entityPublicId: access.public_id, before: access });
  });
  res.status(204).end();
}));

router.get("/projects/:projectId/members", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const rows = await query(
    `SELECT pm.public_id AS id, u.public_id AS userId, u.display_name AS displayName, u.email, u.job_title AS jobTitle,
            u.department, u.timezone, u.locale, u.avatar_url AS avatarUrl, pm.role, pm.version
     FROM project_memberships pm JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = ? AND pm.deleted_at IS NULL AND u.deleted_at IS NULL ORDER BY u.display_name`,
    [access.id]
  );
  res.json({ data: rows });
}));

router.post("/projects/:projectId/members", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const body = validate(z.object({ userId: z.string().uuid(), role: projectRoles }), req.body);
  const user = await one(
    `SELECT u.id, u.public_id, u.display_name, u.email FROM users u JOIN client_memberships cm ON cm.user_id = u.id
     WHERE u.public_id = ? AND cm.client_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL AND u.deleted_at IS NULL`,
    [body.userId, access.client_id]
  );
  if (!user) throw notFound("Client member not found.");
  await transaction(async (connection) => {
    await query(
      `INSERT INTO project_memberships (public_id, project_id, user_id, role) VALUES (UUID(), ?, ?, ?)
       ON DUPLICATE KEY UPDATE role = VALUES(role), version = version + 1, deleted_at = NULL`,
      [access.id, user.id, body.role], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "project_membership.assigned", entityType: "user", entityPublicId: user.public_id, after: body });
  });
  const membership = await one("SELECT public_id AS id, role, version FROM project_memberships WHERE project_id = ? AND user_id = ?", [access.id, user.id]);
  res.status(201).json({ ...membership, userId: user.public_id, displayName: user.display_name, email: user.email });
}));

router.patch("/projects/:projectId/members/:membershipId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const body = validate(z.object({ role: projectRoles }), req.body);
  const membership = await one("SELECT * FROM project_memberships WHERE public_id = ? AND project_id = ? AND deleted_at IS NULL", [req.params.membershipId, access.id]);
  if (!membership) throw notFound("Project membership not found.");
  const expected = requestedVersion(req);
  if (expected && expected !== membership.version) throw conflict("Membership was changed by another user.", { version: membership.version });
  await transaction(async (connection) => {
    await query("UPDATE project_memberships SET role = ?, version = version + 1 WHERE id = ?", [body.role, membership.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "project_membership.updated", entityType: "project_membership", entityPublicId: membership.public_id, before: membership, after: body });
  });
  res.json(await one("SELECT public_id AS id, role, version FROM project_memberships WHERE id = ?", [membership.id]));
}));

router.delete("/projects/:projectId/members/:membershipId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const membership = await one("SELECT * FROM project_memberships WHERE public_id = ? AND project_id = ? AND deleted_at IS NULL", [req.params.membershipId, access.id]);
  if (!membership) throw notFound("Project membership not found.");
  await transaction(async (connection) => {
    await query("UPDATE project_memberships SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [membership.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "project_membership.deleted", entityType: "project_membership", entityPublicId: membership.public_id, before: membership });
  });
  res.status(204).end();
}));

export default router;
