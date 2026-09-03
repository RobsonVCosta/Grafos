import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { clientAccess, projectAccess } from "../access.js";
import { audit } from "../audit.js";
import { one, query, transaction } from "../db.js";
import { conflict, forbidden, notFound, asyncHandler } from "../errors.js";
import { requestedVersion, validate } from "../validation.js";

const router = Router();
const text = (max) => z.string().trim().max(max).nullable().optional();
const filterCriteria = z.object({
  status: z.string().max(40).default("all"),
  showCancelled: z.boolean().default(true),
  disciplineId: z.string().max(120).nullable().optional(),
  priority: z.string().max(40).nullable().optional(),
  owner: z.string().max(180).nullable().optional(),
  query: z.string().max(200).nullable().optional(),
  dateField: z.enum(["startDate", "dueDate", "projectedCompletionDate", "actualCompletionDate"]).default("dueDate"),
  dateFrom: z.string().date().nullable().optional(),
  dateTo: z.string().date().nullable().optional()
});

async function clientUser(clientId, userPublicId, connection = null) {
  const user = await one(
    `SELECT u.* FROM users u JOIN client_memberships membership ON membership.user_id = u.id
     WHERE u.public_id = ? AND membership.client_id = ? AND membership.status = 'active'
       AND membership.deleted_at IS NULL AND u.deleted_at IS NULL`,
    [userPublicId, clientId], connection
  );
  if (!user) throw notFound("Member not found.");
  return user;
}

async function teamAccess(req, teamId, minimum = "viewer", connection = null) {
  const team = await one("SELECT * FROM teams WHERE public_id = ? AND deleted_at IS NULL", [teamId], connection);
  if (!team) throw notFound("Team not found.");
  const client = await one("SELECT public_id FROM clients WHERE id = ?", [team.client_id], connection);
  const access = await clientAccess(req, client.public_id, minimum, connection);
  return { team, access };
}

router.get("/clients/:clientId/members/:userId/profile", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId);
  const user = await clientUser(access.id, req.params.userId);
  res.json({ id: user.public_id, email: user.email, displayName: user.display_name, jobTitle: user.job_title, department: user.department, timezone: user.timezone, locale: user.locale, bio: user.bio, avatarUrl: user.avatar_url, version: user.version });
}));

router.patch("/clients/:clientId/members/:userId/profile", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId);
  const user = await clientUser(access.id, req.params.userId);
  const canEdit = req.user.id === user.id || req.user.systemRole === "superadmin" || ["owner", "admin"].includes(access.client_role);
  if (!canEdit) throw forbidden("Only the member or a client administrator can edit this profile.");
  const body = validate(z.object({
    displayName: z.string().trim().min(2).max(160).optional(), jobTitle: text(180), department: text(180),
    timezone: z.string().trim().min(1).max(80).optional(), locale: z.string().trim().min(2).max(20).optional(), bio: text(5000), avatarUrl: z.string().url().max(1500).nullable().optional()
  }).refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== user.version) throw conflict("Profile was changed by another user.", { version: user.version });
  await transaction(async (connection) => {
    await query(
      `UPDATE users SET display_name = COALESCE(?, display_name), job_title = ?, department = ?, timezone = COALESCE(?, timezone),
                        locale = COALESCE(?, locale), bio = ?, avatar_url = ?, version = version + 1 WHERE id = ?`,
      [body.displayName ?? null, body.jobTitle === undefined ? user.job_title : body.jobTitle, body.department === undefined ? user.department : body.department,
        body.timezone ?? null, body.locale ?? null, body.bio === undefined ? user.bio : body.bio, body.avatarUrl === undefined ? user.avatar_url : body.avatarUrl, user.id], connection
    );
    await audit(connection, req, { clientId: access.id, action: "user.profile_updated", entityType: "user", entityPublicId: user.public_id, before: user, after: body });
  });
  const updated = await clientUser(access.id, user.public_id);
  res.json({ id: updated.public_id, email: updated.email, displayName: updated.display_name, jobTitle: updated.job_title, department: updated.department, timezone: updated.timezone, locale: updated.locale, bio: updated.bio, avatarUrl: updated.avatar_url, version: updated.version });
}));

router.get("/clients/:clientId/teams", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId);
  const teams = await query(
    `SELECT team.public_id AS id, team.name, team.description, lead.public_id AS leadUserId, lead.display_name AS leadName, team.version
     FROM teams team LEFT JOIN users lead ON lead.id = team.lead_user_id
     WHERE team.client_id = ? AND team.deleted_at IS NULL ORDER BY team.name`, [access.id]
  );
  for (const team of teams) team.members = await query(
    `SELECT membership.public_id AS id, user.public_id AS userId, user.display_name AS displayName, user.email, membership.role, membership.version
     FROM team_memberships membership JOIN users user ON user.id = membership.user_id
     JOIN teams team ON team.id = membership.team_id
     WHERE team.public_id = ? AND membership.deleted_at IS NULL AND user.deleted_at IS NULL ORDER BY user.display_name`, [team.id]
  );
  res.json({ data: teams });
}));

router.post("/clients/:clientId/teams", asyncHandler(async (req, res) => {
  const access = await clientAccess(req, req.params.clientId, "admin");
  const body = validate(z.object({ name: z.string().trim().min(2).max(180), description: text(5000), leadUserId: z.string().uuid().nullable().optional() }), req.body);
  const lead = body.leadUserId ? await clientUser(access.id, body.leadUserId) : null;
  const publicId = randomUUID();
  await transaction(async (connection) => {
    const inserted = await query("INSERT INTO teams (public_id, client_id, name, description, lead_user_id) VALUES (?, ?, ?, ?, ?)", [publicId, access.id, body.name, body.description ?? null, lead?.id || null], connection);
    if (lead) await query("INSERT INTO team_memberships (public_id, team_id, user_id, role) VALUES (UUID(), ?, ?, 'lead')", [inserted.insertId, lead.id], connection);
    await audit(connection, req, { clientId: access.id, action: "team.created", entityType: "team", entityPublicId: publicId, after: body });
  });
  res.status(201).json({ id: publicId, ...body, leadName: lead?.display_name || null, members: lead ? [{ userId: lead.public_id, displayName: lead.display_name, role: "lead" }] : [], version: 1 });
}));

router.patch("/clients/:clientId/teams/:teamId", asyncHandler(async (req, res) => {
  const { team, access } = await teamAccess(req, req.params.teamId, "admin");
  if (access.public_id !== req.params.clientId) throw notFound("Team not found.");
  const body = validate(z.object({ name: z.string().trim().min(2).max(180).optional(), description: text(5000), leadUserId: z.string().uuid().nullable().optional() }).refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== team.version) throw conflict("Team was changed by another user.", { version: team.version });
  const lead = body.leadUserId ? await clientUser(access.id, body.leadUserId) : null;
  await transaction(async (connection) => {
    const leadId = body.leadUserId === undefined ? team.lead_user_id : lead?.id || null;
    await query("UPDATE teams SET name = COALESCE(?, name), description = ?, lead_user_id = ?, version = version + 1 WHERE id = ?", [body.name ?? null, body.description === undefined ? team.description : body.description, leadId, team.id], connection);
    if (body.leadUserId !== undefined) {
      await query("UPDATE team_memberships SET role = 'member', version = version + 1 WHERE team_id = ? AND role = 'lead' AND deleted_at IS NULL", [team.id], connection);
      if (lead) await query("INSERT INTO team_memberships (public_id, team_id, user_id, role) VALUES (UUID(), ?, ?, 'lead') ON DUPLICATE KEY UPDATE role = 'lead', deleted_at = NULL, version = version + 1", [team.id, lead.id], connection);
    }
    await audit(connection, req, { clientId: access.id, action: "team.updated", entityType: "team", entityPublicId: team.public_id, before: team, after: body });
  });
  res.json({ id: team.public_id, ...body, version: team.version + 1 });
}));

router.delete("/clients/:clientId/teams/:teamId", asyncHandler(async (req, res) => {
  const { team, access } = await teamAccess(req, req.params.teamId, "admin");
  if (access.public_id !== req.params.clientId) throw notFound("Team not found.");
  await transaction(async (connection) => {
    await query("UPDATE teams SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [team.id], connection);
    await query("UPDATE team_memberships SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE team_id = ? AND deleted_at IS NULL", [team.id], connection);
    await audit(connection, req, { clientId: access.id, action: "team.deleted", entityType: "team", entityPublicId: team.public_id, before: team });
  });
  res.status(204).end();
}));

router.post("/clients/:clientId/teams/:teamId/members", asyncHandler(async (req, res) => {
  const { team, access } = await teamAccess(req, req.params.teamId, "admin");
  if (access.public_id !== req.params.clientId) throw notFound("Team not found.");
  const body = validate(z.object({ userId: z.string().uuid(), role: z.enum(["lead", "member"]).default("member") }), req.body);
  const user = await clientUser(access.id, body.userId);
  await transaction(async (connection) => {
    if (body.role === "lead") await query("UPDATE team_memberships SET role = 'member', version = version + 1 WHERE team_id = ? AND role = 'lead' AND deleted_at IS NULL", [team.id], connection);
    await query("INSERT INTO team_memberships (public_id, team_id, user_id, role) VALUES (UUID(), ?, ?, ?) ON DUPLICATE KEY UPDATE role = VALUES(role), deleted_at = NULL, version = version + 1", [team.id, user.id, body.role], connection);
    if (body.role === "lead") await query("UPDATE teams SET lead_user_id = ?, version = version + 1 WHERE id = ?", [user.id, team.id], connection);
    await audit(connection, req, { clientId: access.id, action: "team.member_added", entityType: "team", entityPublicId: team.public_id, after: body });
  });
  res.status(201).json({ userId: user.public_id, displayName: user.display_name, email: user.email, role: body.role });
}));

router.delete("/clients/:clientId/teams/:teamId/members/:userId", asyncHandler(async (req, res) => {
  const { team, access } = await teamAccess(req, req.params.teamId, "admin");
  if (access.public_id !== req.params.clientId) throw notFound("Team not found.");
  const user = await clientUser(access.id, req.params.userId);
  await transaction(async (connection) => {
    await query("UPDATE team_memberships SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE team_id = ? AND user_id = ? AND deleted_at IS NULL", [team.id, user.id], connection);
    if (team.lead_user_id === user.id) await query("UPDATE teams SET lead_user_id = NULL, version = version + 1 WHERE id = ?", [team.id], connection);
    await audit(connection, req, { clientId: access.id, action: "team.member_removed", entityType: "team", entityPublicId: team.public_id, before: { userId: user.public_id } });
  });
  res.status(204).end();
}));

router.get("/projects/:projectId/saved-filters", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const rows = await query("SELECT public_id AS id, name, criteria_json AS criteria, version FROM saved_filters WHERE project_id = ? AND user_id = ? AND deleted_at IS NULL ORDER BY name", [access.id, req.user.id]);
  res.json({ data: rows.map((row) => ({ ...row, criteria: typeof row.criteria === "string" ? JSON.parse(row.criteria) : row.criteria })) });
}));

router.post("/projects/:projectId/saved-filters", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const body = validate(z.object({ name: z.string().trim().min(1).max(120), criteria: filterCriteria }), req.body);
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query("INSERT INTO saved_filters (public_id, project_id, user_id, name, criteria_json) VALUES (?, ?, ?, ?, ?)", [publicId, access.id, req.user.id, body.name, JSON.stringify(body.criteria)], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "saved_filter.created", entityType: "saved_filter", entityPublicId: publicId, after: body });
  });
  res.status(201).json({ id: publicId, ...body, version: 1 });
}));

router.patch("/projects/:projectId/saved-filters/:filterId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const filter = await one("SELECT * FROM saved_filters WHERE public_id = ? AND project_id = ? AND user_id = ? AND deleted_at IS NULL", [req.params.filterId, access.id, req.user.id]);
  if (!filter) throw notFound("Saved filter not found.");
  const body = validate(z.object({ name: z.string().trim().min(1).max(120).optional(), criteria: filterCriteria.optional() }).refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== filter.version) throw conflict("Saved filter was changed by another user.", { version: filter.version });
  await transaction(async (connection) => {
    await query("UPDATE saved_filters SET name = COALESCE(?, name), criteria_json = COALESCE(?, criteria_json), version = version + 1 WHERE id = ?", [body.name ?? null, body.criteria ? JSON.stringify(body.criteria) : null, filter.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "saved_filter.updated", entityType: "saved_filter", entityPublicId: filter.public_id, before: filter, after: body });
  });
  res.json({ id: filter.public_id, ...body, version: filter.version + 1 });
}));

router.delete("/projects/:projectId/saved-filters/:filterId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const filter = await one("SELECT * FROM saved_filters WHERE public_id = ? AND project_id = ? AND user_id = ? AND deleted_at IS NULL", [req.params.filterId, access.id, req.user.id]);
  if (!filter) throw notFound("Saved filter not found.");
  await transaction(async (connection) => {
    await query("UPDATE saved_filters SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [filter.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "saved_filter.deleted", entityType: "saved_filter", entityPublicId: filter.public_id, before: filter });
  });
  res.status(204).end();
}));

router.get("/projects/:projectId/search", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const { q, limit } = validate(z.object({ q: z.string().trim().min(2).max(200), limit: z.coerce.number().int().min(1).max(100).default(30) }), req.query);
  const term = `%${q}%`;
  const rows = await query(
    `(SELECT 'node' AS type, node.public_id AS id, node.label AS title, COALESCE(node.subtitle, graph.name) AS subtitle,
             node.node_key AS nodeId, COALESCE(detail_activity.activity_key, source_activity.activity_key) AS activityId, node.updated_at AS updatedAt
      FROM graph_nodes node JOIN graphs graph ON graph.id = node.graph_id
      LEFT JOIN activities detail_activity ON detail_activity.detail_graph_id = graph.id AND detail_activity.deleted_at IS NULL
      LEFT JOIN activities source_activity ON source_activity.source_node_id = node.id AND source_activity.deleted_at IS NULL
      WHERE graph.project_id = ? AND graph.deleted_at IS NULL AND node.deleted_at IS NULL AND (node.label LIKE ? OR node.subtitle LIKE ?))
     UNION ALL
     (SELECT 'activity', activity.public_id, activity.title, COALESCE(activity.subtitle, activity.description), NULL, activity.activity_key, activity.updated_at
      FROM activities activity WHERE activity.project_id = ? AND activity.deleted_at IS NULL AND (activity.title LIKE ? OR activity.description LIKE ?))
     UNION ALL
     (SELECT 'comment', comment.public_id, LEFT(comment.body, 180), COALESCE(user.display_name, comment.author_name, 'Comment'), node.node_key, activity.activity_key, comment.updated_at
      FROM comments comment LEFT JOIN users user ON user.id = comment.author_user_id
      LEFT JOIN tasks task ON task.id = comment.task_id LEFT JOIN graph_nodes node ON node.id = task.graph_node_id
      LEFT JOIN activities activity ON activity.id = COALESCE(comment.activity_id, task.activity_id)
      WHERE comment.project_id = ? AND comment.deleted_at IS NULL AND comment.body LIKE ?)
     UNION ALL
     (SELECT 'evidence', evidence.public_id, evidence.original_name, COALESCE(evidence.mime_type, evidence.evidence_type), node.node_key, activity.activity_key, evidence.updated_at
      FROM evidence evidence JOIN tasks task ON task.id = evidence.task_id JOIN graph_nodes node ON node.id = task.graph_node_id JOIN activities activity ON activity.id = task.activity_id
      WHERE evidence.project_id = ? AND evidence.deleted_at IS NULL AND evidence.status <> 'deleted' AND evidence.original_name LIKE ?)
     ORDER BY updatedAt DESC LIMIT ?`,
    [access.id, term, term, access.id, term, term, access.id, term, access.id, term, limit]
  );
  res.json({ data: rows, query: q });
}));

export default router;
