import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { asyncHandler, badRequest, conflict, forbidden, notFound } from "../errors.js";
import { one, query, transaction } from "../db.js";
import { projectAccess } from "../access.js";
import { activityDetail, projectAggregate, parseJson } from "../aggregate.js";
import { audit } from "../audit.js";
import { requestedVersion, validate } from "../validation.js";

const router = Router();
const nodeTypes = z.enum(["master", "branch", "task", "taste", "milestone", "areaAssignment"]);
const nodeSchema = z.object({
  id: z.string().trim().min(1).max(190), type: nodeTypes, label: z.string().trim().min(1).max(500), subtitle: z.string().max(500).nullable().optional(),
  status: z.string().max(40).nullable().optional(), phaseId: z.string().max(120).nullable().optional(), disciplineId: z.string().max(120).nullable().optional(),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(), progress: z.number().int().min(0).max(100).nullable().optional()
}).passthrough();
const edgeRoutePointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
const edgeSchema = z.object({
  id: z.string().trim().min(1).max(190), source: z.string().min(1).max(190), target: z.string().min(1).max(190), type: z.string().max(40).default("dependency"),
  animated: z.boolean().optional(), blocksTaste: z.boolean().optional(), routeOffset: edgeRoutePointSchema.nullable().optional(),
  routePoints: z.object({ source: edgeRoutePointSchema, target: edgeRoutePointSchema }).nullable().optional()
}).passthrough();
const graphSchema = z.object({
  graphKey: z.string().trim().min(1).max(160),
  kind: z.enum(["master", "activity"]),
  name: z.string().trim().min(1).max(200),
  settings: z.record(z.unknown()).default({})
});
const tasteReviewSchema = z.object({
  decision: z.enum(["approved", "continue", "adjustments", "rejected"]),
  comment: z.string().trim().min(1, "Add a comment for this decision.").max(4000)
});

const clean = (value) => Object.fromEntries(Object.entries(value || {}).filter(([key]) => !key.startsWith("_") && !["id", "type", "label", "subtitle", "status", "phaseId", "disciplineId", "position", "progress"].includes(key)));
const cleanEdge = (value) => Object.fromEntries(Object.entries(value || {}).filter(([key]) => !key.startsWith("_") && !["id", "source", "target", "type", "animated", "blocksTaste", "routeOffset"].includes(key)));

async function graphAccess(req, graphPublicId, minimum = "viewer", connection = null) {
  const graph = await one(
    `SELECT g.*, p.public_id AS project_public_id, p.client_id FROM graphs g JOIN projects p ON p.id = g.project_id
     WHERE g.public_id = ? AND g.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [graphPublicId], connection
  );
  if (!graph) throw notFound("Graph not found.");
  const access = await projectAccess(req, graph.project_public_id, minimum, connection);
  return { graph, access };
}

function canEditGraph(req, access) {
  return req.user.systemRole === "superadmin"
    || ["owner", "admin"].includes(access.client_role)
    || ["admin", "editor"].includes(access.project_role);
}

function canEditTastePhase(req, access) {
  return canEditGraph(req, access) || access.project_role === "stakeholder";
}

function canReviewTaste(req, access) {
  return canEditGraph(req, access) || access.project_role === "stakeholder";
}

async function findNode(graphId, nodeKey, connection = null, lock = false) {
  return one(`SELECT * FROM graph_nodes WHERE graph_id = ? AND (node_key = ? OR public_id = ?) AND deleted_at IS NULL${lock ? " FOR UPDATE" : ""}`, [graphId, nodeKey, nodeKey], connection);
}

async function findEdge(graphId, edgeKey, connection = null, lock = false) {
  return one(`SELECT * FROM graph_edges WHERE graph_id = ? AND (edge_key = ? OR public_id = ?) AND deleted_at IS NULL${lock ? " FOR UPDATE" : ""}`, [graphId, edgeKey, edgeKey], connection);
}

async function activityAccess(req, identifier, minimum = "viewer", connection = null) {
  const activity = await one(
    `SELECT a.*, p.public_id AS project_public_id, p.client_id FROM activities a JOIN projects p ON p.id = a.project_id
     WHERE (a.public_id = ? OR a.activity_key = ?) AND a.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [identifier, identifier], connection
  );
  if (!activity) throw notFound("Activity not found.");
  const access = await projectAccess(req, activity.project_public_id, minimum, connection);
  return { activity, access };
}

async function resolveActivityParent(projectId, currentActivityId, identifier, connection) {
  if (identifier === null) return null;
  const parent = await one(
    "SELECT id, public_id, activity_key, parent_activity_id FROM activities WHERE project_id = ? AND (public_id = ? OR activity_key = ?) AND deleted_at IS NULL FOR UPDATE",
    [projectId, identifier, identifier], connection
  );
  if (!parent) throw notFound("Parent activity not found.");
  if (parent.id === currentActivityId) throw badRequest("An activity cannot be its own parent.");
  let cursor = parent;
  const visited = new Set();
  while (cursor?.parent_activity_id) {
    if (cursor.parent_activity_id === currentActivityId) throw badRequest("Activity hierarchy cannot contain a cycle.");
    if (visited.has(cursor.parent_activity_id)) throw conflict("The existing activity hierarchy already contains a cycle.");
    visited.add(cursor.parent_activity_id);
    cursor = await one("SELECT id, parent_activity_id FROM activities WHERE id = ? AND deleted_at IS NULL", [cursor.parent_activity_id], connection);
  }
  return parent;
}

async function syncActivityNode(connection, graph, storedNode, input) {
  if (graph.kind !== "activity") return;
  const activity = await one("SELECT * FROM activities WHERE detail_graph_id = ? AND deleted_at IS NULL", [graph.id], connection);
  if (!activity) return;
  const requiresGroup = ["task", "areaAssignment"].includes(input.type);
  const groupKey = `group-${input.disciplineId || "unassigned"}`;
  let group = null;
  if (requiresGroup) group = await one("SELECT * FROM delivery_groups WHERE activity_id = ? AND group_key = ? AND deleted_at IS NULL", [activity.id, groupKey], connection);
  if (!group && input.disciplineId) group = await one("SELECT * FROM delivery_groups WHERE activity_id = ? AND discipline_key = ? AND deleted_at IS NULL", [activity.id, input.disciplineId], connection);
  if (!group && requiresGroup) {
    await query(
      `INSERT INTO delivery_groups (public_id, activity_id, group_key, label, discipline_key, assignment_node_id, owner_name)
       VALUES (UUID(), ?, ?, ?, ?, ?, 'Unassigned')
       ON DUPLICATE KEY UPDATE label = VALUES(label), discipline_key = VALUES(discipline_key), deleted_at = NULL, version = version + 1`,
      [activity.id, groupKey, input.disciplineId || "Unassigned", input.disciplineId || null, input.type === "areaAssignment" ? storedNode.id : null], connection
    );
    group = await one("SELECT * FROM delivery_groups WHERE activity_id = ? AND group_key = ? AND deleted_at IS NULL", [activity.id, groupKey], connection);
  }
  if (group && input.type === "areaAssignment") {
    await query("UPDATE delivery_groups SET assignment_node_id = ?, version = version + 1 WHERE id = ?", [storedNode.id, group.id], connection);
  }
  if (input.type === "task") {
    await query(
      `INSERT INTO tasks (public_id, activity_id, parent_task_id, graph_node_id, delivery_group_id, task_key, description, priority)
       VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE graph_node_id = VALUES(graph_node_id), delivery_group_id = VALUES(delivery_group_id), deleted_at = NULL`,
      [activity.id, activity.source_task_id || null, storedNode.id, group?.id || null, input.id, input.description || null, input.metadata?.priority || "Normal"], connection
    );
  }
}

router.get("/projects/:projectId/graphs", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "viewer");
  const rows = await query(
    `SELECT public_id AS id, graph_key AS graphKey, kind, name, settings_json AS settings, version,
            created_at AS createdAt, updated_at AS updatedAt
     FROM graphs WHERE project_id = ? AND deleted_at IS NULL ORDER BY kind, name`,
    [access.id]
  );
  res.json({ data: rows.map((row) => ({ ...row, settings: parseJson(row.settings) })) });
}));

router.post("/projects/:projectId/graphs", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const body = validate(graphSchema, req.body);
  if (body.kind === "master" && await one("SELECT id FROM graphs WHERE project_id = ? AND kind = 'master' AND deleted_at IS NULL", [access.id])) {
    throw conflict("This project already has a master graph.");
  }
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query("INSERT INTO graphs (public_id, project_id, graph_key, kind, name, settings_json) VALUES (?, ?, ?, ?, ?, ?)", [publicId, access.id, body.graphKey, body.kind, body.name, JSON.stringify(body.settings)], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph.created", entityType: "graph", entityPublicId: publicId, after: body });
  });
  res.status(201).json({ id: publicId, ...body, version: 1 });
}));

router.get("/graphs/:graphId", asyncHandler(async (req, res) => {
  const { graph } = await graphAccess(req, req.params.graphId, "viewer");
  res.json({ id: graph.public_id, graphKey: graph.graph_key, kind: graph.kind, name: graph.name, settings: parseJson(graph.settings_json), version: graph.version });
}));

router.patch("/graphs/:graphId", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "admin");
  const body = validate(graphSchema.pick({ name: true, settings: true }).partial().refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== graph.version) throw conflict("Graph was changed by another user.", { version: graph.version });
  const settings = body.settings == null ? parseJson(graph.settings_json) : body.settings;
  await transaction(async (connection) => {
    await query("UPDATE graphs SET name = COALESCE(?, name), settings_json = ?, version = version + 1 WHERE id = ?", [body.name ?? null, JSON.stringify(settings), graph.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph.updated", entityType: "graph", entityPublicId: graph.public_id, before: graph, after: body });
  });
  res.json({ id: graph.public_id, graphKey: graph.graph_key, kind: graph.kind, name: body.name ?? graph.name, settings, version: graph.version + 1 });
}));

router.delete("/graphs/:graphId", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "admin");
  if (graph.kind === "master") throw conflict("The active master graph cannot be deleted.");
  await transaction(async (connection) => {
    await query("UPDATE activities SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE detail_graph_id = ? AND deleted_at IS NULL", [graph.id], connection);
    await query("UPDATE graphs SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [graph.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph.deleted", entityType: "graph", entityPublicId: graph.public_id, before: graph });
  });
  res.status(204).end();
}));

router.get("/projects/:projectId/graph", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "viewer");
  res.json(await projectAggregate(access.id));
}));

router.get("/projects/:projectId/activities", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "viewer");
  const rows = await query(
    `SELECT a.public_id AS id, a.activity_key AS activityKey, a.title, a.subtitle, a.status, a.version,
            parent.activity_key AS parentActivityId, source_task.task_key AS sourceTaskId
     FROM activities a
     LEFT JOIN activities parent ON parent.id = a.parent_activity_id AND parent.deleted_at IS NULL
     LEFT JOIN tasks source_task ON source_task.id = a.source_task_id AND source_task.deleted_at IS NULL
     WHERE a.project_id = ? AND a.deleted_at IS NULL ORDER BY a.title`, [access.id]
  );
  res.json({ data: rows });
}));

router.get("/activities/:activityId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "viewer");
  res.json(await activityDetail(access.id, activity.id));
}));

router.post("/projects/:projectId/activities/ensure", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "editor");
  const body = validate(z.object({
    sourceNodeId: z.string().min(1).max(190),
    sourceGraphId: z.string().min(1).max(190).optional()
  }), req.body);
  let ensuredActivityId = null;
  let ensuredActivityInternalId = null;
  let created = false;
  await transaction(async (connection) => {
    let sourceGraph;
    if (body.sourceGraphId) {
      sourceGraph = await one(
        "SELECT * FROM graphs WHERE project_id = ? AND (public_id = ? OR graph_key = ?) AND deleted_at IS NULL",
        [access.id, body.sourceGraphId, body.sourceGraphId], connection
      );
    } else {
      sourceGraph = await one("SELECT * FROM graphs WHERE project_id = ? AND kind = 'master' AND deleted_at IS NULL", [access.id], connection);
    }
    if (!sourceGraph) throw notFound("Source graph not found.");
    const sourceNode = await findNode(sourceGraph.id, body.sourceNodeId, connection, true);
    if (!sourceNode) throw notFound("Source node not found.");
    if (sourceNode.node_type === "taste") {
      throw badRequest("Taste nodes are decision gates and do not have activity details.");
    }
    const sourceMeta = parseJson(sourceNode.metadata_json);
    const activityKey = sourceMeta.detailView?.activityId
      || (sourceGraph.kind === "master" ? sourceNode.node_key : `task-${sourceNode.public_id}`);
    ensuredActivityId = activityKey;
    const existing = await one(
      "SELECT id, activity_key FROM activities WHERE project_id = ? AND (activity_key = ? OR source_node_id = ?) AND deleted_at IS NULL",
      [access.id, activityKey, sourceNode.id], connection
    );
    if (existing) {
      ensuredActivityId = existing.activity_key;
      ensuredActivityInternalId = existing.id;
      if (!sourceMeta.detailView?.enabled || sourceMeta.detailView.activityId !== ensuredActivityId) {
        sourceMeta.detailView = { enabled: true, type: "deliveryBreakdown", activityId: ensuredActivityId };
        await query("UPDATE graph_nodes SET metadata_json = ?, version = version + 1 WHERE id = ?", [JSON.stringify(sourceMeta), sourceNode.id], connection);
      }
      return;
    }
    const graphPublicId = randomUUID();
    const graphInsert = await query("INSERT INTO graphs (public_id, project_id, graph_key, kind, name, settings_json) VALUES (?, ?, ?, 'activity', ?, ?)", [graphPublicId, access.id, `activity:${activityKey}`, `${sourceNode.label} Detail`, JSON.stringify({ viewMode: "deliveryBreakdown" })], connection);
    const disciplineRow = await one(
      `SELECT discipline_key FROM disciplines
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY (discipline_key = ?) DESC, position_order, id LIMIT 1`,
      [access.id, sourceNode.discipline_key], connection
    );
    const discipline = disciplineRow?.discipline_key || null;
    const entryKey = sourceGraph.kind === "master" ? `activity-entry-${sourceNode.node_key}` : `activity-entry-${sourceNode.public_id}`;
    const entrySubtitle = sourceNode.node_type === "task" ? "TASK ENTRYPOINT" : "ACTIVITY ENTRYPOINT";
    const entryInsert = await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, discipline_key, phase_key, position_x, position_y, metadata_json)
       VALUES (UUID(), ?, ?, 'master', ?, ?, ?, 'delivery', 180, 330, ?)`,
      [graphInsert.insertId, entryKey, sourceNode.label, entrySubtitle, discipline, JSON.stringify({ description: sourceNode.subtitle || "Add the first connected delivery" })], connection
    );
    const activityPublicId = randomUUID();
    const parentActivity = sourceGraph.kind === "activity"
      ? await one("SELECT id FROM activities WHERE detail_graph_id = ? AND project_id = ? AND deleted_at IS NULL", [sourceGraph.id, access.id], connection)
      : null;
    const sourceTask = sourceNode.node_type === "task"
      ? await one("SELECT id FROM tasks WHERE graph_node_id = ? AND deleted_at IS NULL", [sourceNode.id], connection)
      : null;
    const activityInsert = await query(
      `INSERT INTO activities (public_id, project_id, parent_activity_id, activity_key, source_node_id, source_task_id, detail_graph_id, title, subtitle, description, activity_type, status, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [activityPublicId, access.id, parentActivity?.id || null, activityKey, sourceNode.id, sourceTask?.id || null, graphInsert.insertId, sourceNode.label, sourceNode.subtitle || "Activity entrypoint",
        "Start building this activity detail from its entrypoint.", sourceNode.node_type === "task" ? "taskActivity" : "masterActivity",
        sourceNode.status || "todo", JSON.stringify({ sourceNodeId: sourceNode.node_key, sourceGraphId: sourceGraph.public_id, owner: { name: "Unassigned" } })], connection
    );
    ensuredActivityInternalId = activityInsert.insertId;
    sourceMeta.detailView = { enabled: true, type: "deliveryBreakdown", activityId: activityKey };
    await query("UPDATE graph_nodes SET metadata_json = ?, version = version + 1 WHERE id = ?", [JSON.stringify(sourceMeta), sourceNode.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "activity.created", entityType: "activity", entityPublicId: activityPublicId, after: { activityKey, sourceNodeId: sourceNode.node_key, entryNodeId: entryInsert.insertId } });
    created = true;
  });
  res.status(created ? 201 : 200).json({
    created,
    ensuredActivityId,
    activity: await activityDetail(access.id, ensuredActivityInternalId || ensuredActivityId)
  });
}));

router.patch("/activities/:activityId", asyncHandler(async (req, res) => {
  const activity = await one("SELECT a.*, p.public_id AS project_public_id, p.client_id FROM activities a JOIN projects p ON p.id = a.project_id WHERE (a.public_id = ? OR a.activity_key = ?) AND a.deleted_at IS NULL", [req.params.activityId, req.params.activityId]);
  if (!activity) throw notFound("Activity not found.");
  const access = await projectAccess(req, activity.project_public_id, "editor");
  const body = validate(z.object({
    title: z.string().trim().min(1).max(500).optional(), subtitle: z.string().max(500).nullable().optional(),
    description: z.string().max(10000).nullable().optional(), status: z.string().max(40).optional(),
    primaryTasteId: z.string().max(190).nullable().optional(), parentActivityId: z.string().max(190).nullable().optional()
  }).passthrough(), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== activity.version) throw conflict("Activity was changed by another user.", { version: activity.version });
  let taste = null;
  if (body.primaryTasteId) taste = await findNode(activity.detail_graph_id, body.primaryTasteId);
  await transaction(async (connection) => {
    const parent = body.parentActivityId === undefined
      ? { id: activity.parent_activity_id }
      : await resolveActivityParent(access.id, activity.id, body.parentActivityId, connection);
    const metadata = { ...parseJson(activity.metadata_json), ...Object.fromEntries(Object.entries(body).filter(([key]) => !["title", "subtitle", "description", "status", "primaryTasteId", "parentActivityId", "version", "_version"].includes(key))) };
    await query(
      "UPDATE activities SET parent_activity_id = ?, title = COALESCE(?, title), subtitle = ?, description = ?, status = COALESCE(?, status), primary_taste_node_id = ?, metadata_json = ?, version = version + 1 WHERE id = ?",
      [parent?.id || null, body.title ?? null, body.subtitle ?? activity.subtitle, body.description ?? activity.description, body.status ?? null, body.primaryTasteId === null ? null : taste?.id || activity.primary_taste_node_id, JSON.stringify(metadata), activity.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "activity.updated", entityType: "activity", entityPublicId: activity.public_id, before: activity, after: body });
  });
  res.json(await activityDetail(access.id, activity.id));
}));

router.delete("/activities/:activityId", asyncHandler(async (req, res) => {
  const activity = await one("SELECT a.*, p.public_id AS project_public_id, p.client_id FROM activities a JOIN projects p ON p.id = a.project_id WHERE (a.public_id = ? OR a.activity_key = ?) AND a.deleted_at IS NULL", [req.params.activityId, req.params.activityId]);
  if (!activity) throw notFound("Activity not found.");
  const access = await projectAccess(req, activity.project_public_id, "editor");
  if (await one("SELECT id FROM activities WHERE parent_activity_id = ? AND deleted_at IS NULL LIMIT 1", [activity.id])) {
    throw conflict("Move or delete the child activities before deleting this activity.");
  }
  await transaction(async (connection) => {
    await query("UPDATE activities SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [activity.id], connection);
    await query("UPDATE graphs SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [activity.detail_graph_id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "activity.deleted", entityType: "activity", entityPublicId: activity.public_id, before: activity });
  });
  res.status(204).end();
}));

const checkpointSchema = z.object({
  id: z.string().trim().min(1).max(190), label: z.string().trim().min(1).max(300),
  status: z.string().trim().min(1).max(40), order: z.number().int().min(0).default(0), metadata: z.record(z.unknown()).default({})
});

router.get("/activities/:activityId/checkpoints", asyncHandler(async (req, res) => {
  const { activity } = await activityAccess(req, req.params.activityId);
  const rows = await query(
    `SELECT public_id AS publicId, checkpoint_key AS id, label, status, position_order AS \`order\`, metadata_json AS metadata, version
     FROM taste_checkpoints WHERE activity_id = ? AND deleted_at IS NULL ORDER BY position_order, id`, [activity.id]
  );
  res.json({ data: rows.map((row) => ({ ...row, metadata: parseJson(row.metadata) })) });
}));

router.post("/activities/:activityId/checkpoints", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const body = validate(checkpointSchema, req.body);
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query("INSERT INTO taste_checkpoints (public_id, activity_id, checkpoint_key, label, status, position_order, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?)", [publicId, activity.id, body.id, body.label, body.status, body.order, JSON.stringify(body.metadata)], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "checkpoint.created", entityType: "taste_checkpoint", entityPublicId: publicId, after: body });
  });
  res.status(201).json({ publicId, ...body, version: 1 });
}));

router.patch("/activities/:activityId/checkpoints/:checkpointId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const current = await one("SELECT * FROM taste_checkpoints WHERE activity_id = ? AND (public_id = ? OR checkpoint_key = ?) AND deleted_at IS NULL", [activity.id, req.params.checkpointId, req.params.checkpointId]);
  if (!current) throw notFound("Checkpoint not found.");
  const body = validate(checkpointSchema.omit({ id: true }).partial().refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== current.version) throw conflict("Checkpoint was changed by another user.", { version: current.version });
  const metadata = body.metadata ?? parseJson(current.metadata_json);
  await transaction(async (connection) => {
    await query("UPDATE taste_checkpoints SET label = COALESCE(?, label), status = COALESCE(?, status), position_order = COALESCE(?, position_order), metadata_json = ?, version = version + 1 WHERE id = ?", [body.label ?? null, body.status ?? null, body.order ?? null, JSON.stringify(metadata), current.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "checkpoint.updated", entityType: "taste_checkpoint", entityPublicId: current.public_id, before: current, after: body });
  });
  res.json({ publicId: current.public_id, id: current.checkpoint_key, label: body.label ?? current.label, status: body.status ?? current.status, order: body.order ?? current.position_order, metadata, version: current.version + 1 });
}));

router.delete("/activities/:activityId/checkpoints/:checkpointId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const current = await one("SELECT * FROM taste_checkpoints WHERE activity_id = ? AND (public_id = ? OR checkpoint_key = ?) AND deleted_at IS NULL", [activity.id, req.params.checkpointId, req.params.checkpointId]);
  if (!current) throw notFound("Checkpoint not found.");
  await transaction(async (connection) => {
    await query("UPDATE taste_checkpoints SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [current.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "checkpoint.deleted", entityType: "taste_checkpoint", entityPublicId: current.public_id, before: current });
  });
  res.status(204).end();
}));

const deliveryGroupSchema = z.object({
  id: z.string().trim().min(1).max(190), label: z.string().trim().min(1).max(300), disciplineId: z.string().max(120).nullable().optional(),
  ownerUserId: z.string().uuid().nullable().optional(), ownerName: z.string().max(180).nullable().optional(), dueDate: z.string().max(100).nullable().optional(),
  order: z.number().int().min(0).default(0), metadata: z.record(z.unknown()).default({})
});

async function deliveryGroupOwner(access, ownerUserId, connection = null) {
  if (!ownerUserId) return null;
  const owner = await one(
    `SELECT u.id FROM users u JOIN client_memberships cm ON cm.user_id = u.id
     WHERE u.public_id = ? AND cm.client_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL AND u.deleted_at IS NULL`,
    [ownerUserId, access.client_id], connection
  );
  if (!owner) throw notFound("Client member not found.");
  return owner;
}

router.get("/activities/:activityId/delivery-groups", asyncHandler(async (req, res) => {
  const { activity } = await activityAccess(req, req.params.activityId);
  const rows = await query(
    `SELECT dg.public_id AS publicId, dg.group_key AS id, dg.label, dg.discipline_key AS disciplineId,
            u.public_id AS ownerUserId, dg.owner_name AS ownerName, dg.due_date_label AS dueDate,
            dg.position_order AS \`order\`, dg.metadata_json AS metadata, dg.version
     FROM delivery_groups dg LEFT JOIN users u ON u.id = dg.owner_user_id
     WHERE dg.activity_id = ? AND dg.deleted_at IS NULL ORDER BY dg.position_order, dg.id`, [activity.id]
  );
  res.json({ data: rows.map((row) => ({ ...row, metadata: parseJson(row.metadata) })) });
}));

router.post("/activities/:activityId/delivery-groups", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const body = validate(deliveryGroupSchema, req.body);
  const owner = await deliveryGroupOwner(access, body.ownerUserId);
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query(
      "INSERT INTO delivery_groups (public_id, activity_id, group_key, label, discipline_key, owner_user_id, owner_name, due_date_label, position_order, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [publicId, activity.id, body.id, body.label, body.disciplineId ?? null, owner?.id ?? null, body.ownerName ?? null, body.dueDate ?? null, body.order, JSON.stringify(body.metadata)], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "delivery_group.created", entityType: "delivery_group", entityPublicId: publicId, after: body });
  });
  res.status(201).json({ publicId, ...body, version: 1 });
}));

router.patch("/activities/:activityId/delivery-groups/:groupId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const current = await one("SELECT * FROM delivery_groups WHERE activity_id = ? AND (public_id = ? OR group_key = ?) AND deleted_at IS NULL", [activity.id, req.params.groupId, req.params.groupId]);
  if (!current) throw notFound("Delivery group not found.");
  const body = validate(deliveryGroupSchema.omit({ id: true }).partial().refine((value) => Object.keys(value).length > 0), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== current.version) throw conflict("Delivery group was changed by another user.", { version: current.version });
  const owner = body.ownerUserId === undefined ? { id: current.owner_user_id } : await deliveryGroupOwner(access, body.ownerUserId);
  const metadata = body.metadata ?? parseJson(current.metadata_json);
  await transaction(async (connection) => {
    await query(
      `UPDATE delivery_groups SET label = COALESCE(?, label), discipline_key = ?, owner_user_id = ?, owner_name = ?, due_date_label = ?,
              position_order = COALESCE(?, position_order), metadata_json = ?, version = version + 1 WHERE id = ?`,
      [body.label ?? null, body.disciplineId === undefined ? current.discipline_key : body.disciplineId, owner?.id ?? null,
        body.ownerName === undefined ? current.owner_name : body.ownerName, body.dueDate === undefined ? current.due_date_label : body.dueDate,
        body.order ?? null, JSON.stringify(metadata), current.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "delivery_group.updated", entityType: "delivery_group", entityPublicId: current.public_id, before: current, after: body });
  });
  res.json({ publicId: current.public_id, id: current.group_key, ...body, metadata, version: current.version + 1 });
}));

router.delete("/activities/:activityId/delivery-groups/:groupId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const current = await one("SELECT * FROM delivery_groups WHERE activity_id = ? AND (public_id = ? OR group_key = ?) AND deleted_at IS NULL", [activity.id, req.params.groupId, req.params.groupId]);
  if (!current) throw notFound("Delivery group not found.");
  await transaction(async (connection) => {
    await query("UPDATE tasks SET delivery_group_id = NULL, version = version + 1 WHERE delivery_group_id = ? AND deleted_at IS NULL", [current.id], connection);
    await query("UPDATE delivery_groups SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [current.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "delivery_group.deleted", entityType: "delivery_group", entityPublicId: current.public_id, before: current });
  });
  res.status(204).end();
}));

router.post("/graphs/:graphId/nodes", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const body = validate(nodeSchema, req.body);
  const created = await transaction(async (connection) => {
    const duplicate = await findNode(graph.id, body.id, connection);
    if (duplicate) throw conflict("Node ID already exists in this graph.");
    const publicId = randomUUID();
    const insert = await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, status, phase_key, discipline_key, position_x, position_y, progress, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId, graph.id, body.id, body.type, body.label, body.subtitle || null, body.status || null, body.phaseId || null, body.disciplineId || null, body.position?.x ?? null, body.position?.y ?? null, body.progress ?? null, JSON.stringify(clean(body))], connection
    );
    const stored = await one("SELECT * FROM graph_nodes WHERE id = ?", [insert.insertId], connection);
    await syncActivityNode(connection, graph, stored, body);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_node.created", entityType: "graph_node", entityPublicId: publicId, after: body });
    return { ...body, _publicId: publicId, _version: 1 };
  });
  res.status(201).json(created);
}));

router.patch("/graphs/:graphId/nodes/:nodeId", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "viewer");
  const node = await findNode(graph.id, req.params.nodeId);
  if (!node) throw notFound("Node not found.");
  const body = validate(nodeSchema.partial().omit({ id: true }), req.body);
  const changedFields = Object.keys(body);
  const tastePhaseOnly = node.node_type === "taste"
    && changedFields.length === 1
    && changedFields[0] === "phaseId"
    && typeof body.phaseId === "string"
    && canEditTastePhase(req, access);
  if (!canEditGraph(req, access) && !tastePhaseOnly) throw forbidden("Stakeholders can only change the phase of Taste nodes.");
  const expected = requestedVersion(req);
  if (expected && expected !== node.version) throw conflict("Node was changed by another user.", { version: node.version });
  if (typeof body.phaseId === "string") {
    const phase = await one("SELECT id FROM phases WHERE project_id = ? AND phase_key = ? AND deleted_at IS NULL", [access.id, body.phaseId]);
    if (!phase) throw badRequest("Phase does not belong to this project.");
  }
  const candidate = {
    ...parseJson(node.metadata_json), type: node.node_type, label: node.label, subtitle: node.subtitle, status: node.status, phaseId: node.phase_key,
    disciplineId: node.discipline_key, position: node.position_x == null ? undefined : { x: Number(node.position_x), y: Number(node.position_y) }, progress: node.progress,
    ...body, id: node.node_key
  };
  await transaction(async (connection) => {
    await query(
      `UPDATE graph_nodes SET node_type = ?, label = ?, subtitle = ?, status = ?, phase_key = ?, discipline_key = ?, position_x = ?, position_y = ?, progress = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [candidate.type, candidate.label, candidate.subtitle || null, candidate.status || null, candidate.phaseId || null, candidate.disciplineId || null,
        candidate.position?.x ?? null, candidate.position?.y ?? null, candidate.progress ?? null, JSON.stringify(clean(candidate)), node.id], connection
    );
    if (graph.kind === "activity" && candidate.type === "task") {
      await query("UPDATE tasks SET description = COALESCE(?, description), priority = COALESCE(?, priority), version = version + 1 WHERE graph_node_id = ? AND deleted_at IS NULL", [candidate.description || null, candidate.metadata?.priority || null, node.id], connection);
    }
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: tastePhaseOnly ? "taste.phase_changed" : "graph_node.updated", entityType: "graph_node", entityPublicId: node.public_id, before: node, after: candidate });
  });
  res.json({ ...candidate, _publicId: node.public_id, _version: node.version + 1 });
}));

router.post("/graphs/:graphId/nodes/:nodeId/taste-reviews", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "viewer");
  if (!canReviewTaste(req, access)) throw forbidden("Only project editors and stakeholders can review a Taste.");
  const body = validate(tasteReviewSchema, req.body);
  const result = await transaction(async (connection) => {
    const node = await findNode(graph.id, req.params.nodeId, connection, true);
    if (!node) throw notFound("Node not found.");
    if (node.node_type !== "taste") throw badRequest("Reviews can only be recorded on Taste nodes.");
    const publicId = randomUUID();
    const metadata = parseJson(node.metadata_json);
    const previousDecision = metadata.tasteDecision || null;
    metadata.tasteDecision = body.decision;
    await query(
      "INSERT INTO taste_reviews (public_id, graph_node_id, author_user_id, decision, comment) VALUES (?, ?, ?, ?, ?)",
      [publicId, node.id, req.user.id, body.decision, body.comment], connection
    );
    await query("UPDATE graph_nodes SET metadata_json = ?, version = version + 1 WHERE id = ?", [JSON.stringify(metadata), node.id], connection);
    const review = await one(
      `SELECT tr.public_id AS id, tr.decision, tr.comment, tr.created_at AS createdAt,
              u.public_id AS authorId, u.display_name AS authorName, u.avatar_url AS authorAvatarUrl
       FROM taste_reviews tr JOIN users u ON u.id = tr.author_user_id WHERE tr.public_id = ?`,
      [publicId], connection
    );
    await audit(connection, req, {
      clientId: access.client_id,
      projectId: access.id,
      action: "taste.reviewed",
      entityType: "graph_node",
      entityPublicId: node.public_id,
      before: { tasteDecision: previousDecision },
      after: { decision: body.decision, comment: body.comment, reviewId: publicId }
    });
    return { review, tasteDecision: body.decision, _publicId: node.public_id, _version: node.version + 1 };
  });
  res.status(201).json(result);
}));

router.delete("/graphs/:graphId/nodes/:nodeId", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const node = await findNode(graph.id, req.params.nodeId);
  if (!node) throw notFound("Node not found.");
  await transaction(async (connection) => {
    await query("UPDATE graph_edges SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE graph_id = ? AND (source_node_id = ? OR target_node_id = ?) AND deleted_at IS NULL", [graph.id, node.id, node.id], connection);
    await query("UPDATE graph_nodes SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [node.id], connection);
    if (graph.kind === "activity") {
      await query("UPDATE tasks SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE graph_node_id = ? AND deleted_at IS NULL", [node.id], connection);
      await query("UPDATE delivery_groups SET assignment_node_id = NULL, version = version + 1 WHERE assignment_node_id = ? AND deleted_at IS NULL", [node.id], connection);
    }
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_node.deleted", entityType: "graph_node", entityPublicId: node.public_id, before: node });
  });
  res.status(204).end();
}));

router.patch("/graphs/:graphId/node-positions", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const body = validate(z.object({ nodes: z.array(z.object({ id: z.string().min(1).max(190), x: z.number().finite(), y: z.number().finite(), version: z.number().int().positive().optional() })).min(1).max(200) }), req.body);
  await transaction(async (connection) => {
    for (const position of body.nodes) {
      const node = await findNode(graph.id, position.id, connection, true);
      if (!node) throw notFound(`Node ${position.id} not found.`);
      if (position.version && position.version !== node.version) throw conflict(`Node ${position.id} was changed by another user.`, { version: node.version });
      const metadata = parseJson(node.metadata_json); metadata.layoutLocked = true;
      await query("UPDATE graph_nodes SET position_x = ?, position_y = ?, metadata_json = ?, version = version + 1 WHERE id = ?", [position.x, position.y, JSON.stringify(metadata), node.id], connection);
    }
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_nodes.moved", entityType: "graph", entityPublicId: graph.public_id, after: body });
  });
  res.status(204).end();
}));

async function replaceOutgoing(connection, graph, source) {
  if (source.node_type !== "task") return [];
  const sourceId = source.id;
  const previous = await query("SELECT public_id, edge_key FROM graph_edges WHERE graph_id = ? AND source_node_id = ? AND deleted_at IS NULL FOR UPDATE", [graph.id, sourceId], connection);
  if (previous.length) await query("UPDATE graph_edges SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE graph_id = ? AND source_node_id = ? AND deleted_at IS NULL", [graph.id, sourceId], connection);
  return previous;
}

router.post("/graphs/:graphId/edges", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const body = validate(edgeSchema, req.body);
  const result = await transaction(async (connection) => {
    const source = await findNode(graph.id, body.source, connection, true);
    const target = await findNode(graph.id, body.target, connection, true);
    if (!source || !target) throw badRequest("Edge source and target must belong to the graph.");
    const previous = await replaceOutgoing(connection, graph, source);
    const publicId = randomUUID();
    await query(
      `INSERT INTO graph_edges (public_id, graph_id, edge_key, source_node_id, target_node_id, edge_type, animated, blocks_taste, route_offset_x, route_offset_y, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE source_node_id = VALUES(source_node_id), target_node_id = VALUES(target_node_id), edge_type = VALUES(edge_type), animated = VALUES(animated), blocks_taste = VALUES(blocks_taste), route_offset_x = VALUES(route_offset_x), route_offset_y = VALUES(route_offset_y), metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
      [publicId, graph.id, body.id, source.id, target.id, body.type, Boolean(body.animated), Boolean(body.blocksTaste), body.routeOffset?.x ?? null, body.routeOffset?.y ?? null, JSON.stringify(cleanEdge(body))], connection
    );
    const stored = await findEdge(graph.id, body.id, connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_edge.replaced", entityType: "graph_edge", entityPublicId: stored.public_id, before: previous, after: body });
    return { edge: { ...body, _publicId: stored.public_id, _version: stored.version }, replacedEdges: previous.map(({ edge_key }) => edge_key) };
  });
  res.status(201).json(result);
}));

router.put("/graphs/:graphId/nodes/:nodeId/outgoing-edge", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const body = validate(edgeSchema.omit({ source: true }).extend({ source: z.string().optional() }), { ...req.body, source: req.params.nodeId });
  const result = await transaction(async (connection) => {
    const source = await findNode(graph.id, req.params.nodeId, connection, true);
    const target = await findNode(graph.id, body.target, connection, true);
    if (!source || !target) throw badRequest("Edge source and target must belong to the graph.");
    const previous = await replaceOutgoing(connection, graph, source);
    const publicId = randomUUID();
    await query(
      `INSERT INTO graph_edges (public_id, graph_id, edge_key, source_node_id, target_node_id, edge_type, animated, blocks_taste, route_offset_x, route_offset_y, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE source_node_id = VALUES(source_node_id), target_node_id = VALUES(target_node_id), edge_type = VALUES(edge_type), animated = VALUES(animated), blocks_taste = VALUES(blocks_taste), route_offset_x = VALUES(route_offset_x), route_offset_y = VALUES(route_offset_y), metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
      [publicId, graph.id, body.id, source.id, target.id, body.type, Boolean(body.animated), Boolean(body.blocksTaste), body.routeOffset?.x ?? null, body.routeOffset?.y ?? null, JSON.stringify(cleanEdge(body))], connection
    );
    const stored = await findEdge(graph.id, body.id, connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_edge.replaced", entityType: "graph_edge", entityPublicId: stored.public_id, before: previous, after: body });
    return { edge: { ...body, source: source.node_key, _publicId: stored.public_id, _version: stored.version }, replacedEdges: previous.map(({ edge_key }) => edge_key) };
  });
  res.json(result);
}));

router.patch("/graphs/:graphId/edges/:edgeId", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const edge = await findEdge(graph.id, req.params.edgeId);
  if (!edge) throw notFound("Edge not found.");
  const expected = requestedVersion(req);
  if (expected && expected !== edge.version) throw conflict("Edge was changed by another user.", { version: edge.version });
  const body = validate(edgeSchema.partial().omit({ id: true, source: true, target: true }), req.body);
  const metadata = { ...parseJson(edge.metadata_json), ...cleanEdge(body) };
  await transaction(async (connection) => {
    await query(
      `UPDATE graph_edges SET edge_type = COALESCE(?, edge_type), animated = COALESCE(?, animated), blocks_taste = COALESCE(?, blocks_taste), route_offset_x = ?, route_offset_y = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [body.type ?? null, body.animated ?? null, body.blocksTaste ?? null, body.routeOffset === null ? null : body.routeOffset?.x ?? edge.route_offset_x,
        body.routeOffset === null ? null : body.routeOffset?.y ?? edge.route_offset_y, JSON.stringify(metadata), edge.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_edge.updated", entityType: "graph_edge", entityPublicId: edge.public_id, before: edge, after: body });
  });
  res.json({ id: edge.edge_key, ...body, _publicId: edge.public_id, _version: edge.version + 1 });
}));

router.delete("/graphs/:graphId/edges/:edgeId", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const edge = await findEdge(graph.id, req.params.edgeId);
  if (!edge) throw notFound("Edge not found.");
  await transaction(async (connection) => {
    await query("UPDATE graph_edges SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [edge.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_edge.deleted", entityType: "graph_edge", entityPublicId: edge.public_id, before: edge });
  });
  res.status(204).end();
}));

router.post("/graphs/:graphId/connected-nodes", asyncHandler(async (req, res) => {
  const { graph, access } = await graphAccess(req, req.params.graphId, "editor");
  const body = validate(z.object({ node: nodeSchema, edge: edgeSchema }), req.body);
  if (body.edge.target !== body.node.id) throw badRequest("The edge target must be the new node ID.");
  const result = await transaction(async (connection) => {
    const source = await findNode(graph.id, body.edge.source, connection, true);
    if (!source) throw notFound("Source node not found.");
    if (await findNode(graph.id, body.node.id, connection)) throw conflict("Node ID already exists.");
    const nodePublicId = randomUUID();
    const nodeInsert = await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, status, phase_key, discipline_key, position_x, position_y, progress, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [nodePublicId, graph.id, body.node.id, body.node.type, body.node.label, body.node.subtitle || null, body.node.status || null, body.node.phaseId || null,
        body.node.disciplineId || null, body.node.position?.x ?? null, body.node.position?.y ?? null, body.node.progress ?? null, JSON.stringify(clean(body.node))], connection
    );
    const storedNode = await one("SELECT * FROM graph_nodes WHERE id = ?", [nodeInsert.insertId], connection);
    await syncActivityNode(connection, graph, storedNode, body.node);
    const previous = await replaceOutgoing(connection, graph, source);
    const edgePublicId = randomUUID();
    await query(
      `INSERT INTO graph_edges (public_id, graph_id, edge_key, source_node_id, target_node_id, edge_type, animated, blocks_taste, route_offset_x, route_offset_y, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [edgePublicId, graph.id, body.edge.id, source.id, storedNode.id, body.edge.type, Boolean(body.edge.animated), Boolean(body.edge.blocksTaste), body.edge.routeOffset?.x ?? null, body.edge.routeOffset?.y ?? null, JSON.stringify(cleanEdge(body.edge))], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "graph_node.connected_created", entityType: "graph_node", entityPublicId: nodePublicId, before: previous, after: body });
    return { node: { ...body.node, _publicId: nodePublicId, _version: 1 }, edge: { ...body.edge, _publicId: edgePublicId, _version: 1 }, replacedEdges: previous.map(({ edge_key }) => edge_key) };
  });
  res.status(201).json(result);
}));

const collectionConfig = {
  phases: {
    table: "phases", key: "phase_key", schema: z.object({ id: z.string().min(1).max(120), label: z.string().min(1).max(180), start: z.number().min(0).max(100), end: z.number().min(0).max(100), color: z.string().max(32).nullable().optional(), textColor: z.string().max(32).nullable().optional() }).passthrough(),
    columns: (body) => [body.id, body.label, body.start, body.end, body.color || null, body.textColor || null, JSON.stringify(clean(body))]
  },
  disciplines: {
    table: "disciplines", key: "discipline_key", schema: z.object({ id: z.string().min(1).max(120), label: z.string().min(1).max(180), icon: z.string().max(80).nullable().optional(), color: z.string().max(32).nullable().optional() }).passthrough(),
    columns: (body) => [body.id, body.label, body.icon || null, body.color || null, JSON.stringify(clean(body))]
  }
};

router.post("/projects/:projectId/:collection(phases|disciplines)", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const cfg = collectionConfig[req.params.collection];
  const body = validate(cfg.schema, req.body);
  if (cfg.table === "phases" && body.start >= body.end) throw badRequest("Phase start must be lower than end.");
  const publicId = randomUUID();
  await transaction(async (connection) => {
    if (cfg.table === "phases") {
      await query("INSERT INTO phases (public_id, project_id, phase_key, label, start_percent, end_percent, color, text_color, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [publicId, access.id, ...cfg.columns(body)], connection);
    } else {
      await query("INSERT INTO disciplines (public_id, project_id, discipline_key, label, icon, color, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?)", [publicId, access.id, ...cfg.columns(body)], connection);
    }
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: `${cfg.table.slice(0, -1)}.created`, entityType: cfg.table.slice(0, -1), entityPublicId: publicId, after: body });
  });
  res.status(201).json({ ...body, _publicId: publicId, _version: 1 });
}));

router.patch("/projects/:projectId/:collection(phases|disciplines)/:itemId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const cfg = collectionConfig[req.params.collection];
  const current = await one(`SELECT * FROM ${cfg.table} WHERE project_id = ? AND (${cfg.key} = ? OR public_id = ?) AND deleted_at IS NULL`, [access.id, req.params.itemId, req.params.itemId]);
  if (!current) throw notFound("Resource not found.");
  const expected = requestedVersion(req);
  if (expected && expected !== current.version) throw conflict("Resource was changed by another user.", { version: current.version });
  const body = validate(cfg.schema.partial().omit({ id: true }), req.body);
  await transaction(async (connection) => {
    if (cfg.table === "phases") {
      await query("UPDATE phases SET label = COALESCE(?, label), start_percent = COALESCE(?, start_percent), end_percent = COALESCE(?, end_percent), color = COALESCE(?, color), text_color = COALESCE(?, text_color), version = version + 1 WHERE id = ?", [body.label ?? null, body.start ?? null, body.end ?? null, body.color ?? null, body.textColor ?? null, current.id], connection);
    } else {
      await query("UPDATE disciplines SET label = COALESCE(?, label), icon = COALESCE(?, icon), color = COALESCE(?, color), version = version + 1 WHERE id = ?", [body.label ?? null, body.icon ?? null, body.color ?? null, current.id], connection);
    }
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: `${cfg.table.slice(0, -1)}.updated`, entityType: cfg.table.slice(0, -1), entityPublicId: current.public_id, before: current, after: body });
  });
  res.json({ id: current[cfg.key], ...body, _publicId: current.public_id, _version: current.version + 1 });
}));

router.delete("/projects/:projectId/:collection(phases|disciplines)/:itemId", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "admin");
  const cfg = collectionConfig[req.params.collection];
  const current = await one(`SELECT * FROM ${cfg.table} WHERE project_id = ? AND (${cfg.key} = ? OR public_id = ?) AND deleted_at IS NULL`, [access.id, req.params.itemId, req.params.itemId]);
  if (!current) throw notFound("Resource not found.");
  await transaction(async (connection) => {
    await query(`UPDATE ${cfg.table} SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?`, [current.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: `${cfg.table.slice(0, -1)}.deleted`, entityType: cfg.table.slice(0, -1), entityPublicId: current.public_id, before: current });
  });
  res.status(204).end();
}));

export default router;
