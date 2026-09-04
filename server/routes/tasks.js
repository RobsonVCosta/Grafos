import { Router } from "express";
import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { z } from "zod";
import { asyncHandler, badRequest, conflict, forbidden, notFound } from "../errors.js";
import { one, query, transaction } from "../db.js";
import { projectAccess } from "../access.js";
import { audit } from "../audit.js";
import { config } from "../config.js";
import { pagination, requestedVersion, validate } from "../validation.js";

const router = Router();
const allowedMime = /^(image\/|video\/|audio\/|text\/|application\/(pdf|zip|json|octet-stream|vnd\.openxmlformats-officedocument))/;
const optionalDate = z.string().date().nullable().optional();

function dateOnly(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function validateSchedule({ startDate, dueDate, projectedCompletionDate, actualCompletionDate }) {
  if (!startDate) return;
  if (dueDate && dueDate < startDate) throw badRequest("Due date cannot be before the start date.");
  if (projectedCompletionDate && projectedCompletionDate < startDate) throw badRequest("Projected completion date cannot be before the start date.");
  if (actualCompletionDate && actualCompletionDate < startDate) throw badRequest("Actual completion date cannot be before the start date.");
}

async function taskAccess(req, taskIdentifier, minimum = "viewer", connection = null) {
  const task = await one(
    `SELECT t.*, a.public_id AS activity_public_id, a.activity_key, a.project_id,
            p.public_id AS project_public_id, p.client_id, n.node_key, n.label, n.status, n.progress
     FROM tasks t JOIN activities a ON a.id = t.activity_id JOIN projects p ON p.id = a.project_id JOIN graph_nodes n ON n.id = t.graph_node_id
     WHERE (t.public_id = ? OR t.task_key = ?) AND t.deleted_at IS NULL AND a.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [taskIdentifier, taskIdentifier], connection
  );
  if (!task) throw notFound("Task not found.");
  const access = await projectAccess(req, task.project_public_id, minimum, connection);
  return { task, access };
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

async function resolveParentTask(projectId, currentTaskId, parentPublicId, connection = null) {
  if (parentPublicId === null) return null;
  const parent = await one(
    `SELECT t.id, t.public_id, t.parent_task_id FROM tasks t JOIN activities a ON a.id = t.activity_id
     WHERE t.public_id = ? AND a.project_id = ? AND t.deleted_at IS NULL AND a.deleted_at IS NULL`,
    [parentPublicId, projectId], connection
  );
  if (!parent) throw notFound("Parent task not found.");
  if (currentTaskId && parent.id === currentTaskId) throw badRequest("A task cannot be its own parent.");
  let cursor = parent;
  const visited = new Set();
  while (cursor?.parent_task_id) {
    if (cursor.parent_task_id === currentTaskId) throw badRequest("Task hierarchy cannot contain a cycle.");
    if (visited.has(cursor.parent_task_id)) throw conflict("The existing task hierarchy already contains a cycle.");
    visited.add(cursor.parent_task_id);
    cursor = await one("SELECT id, parent_task_id FROM tasks WHERE id = ? AND deleted_at IS NULL", [cursor.parent_task_id], connection);
  }
  return parent;
}

router.get("/activities/:activityId/tasks", asyncHandler(async (req, res) => {
  const { activity } = await activityAccess(req, req.params.activityId);
  const rows = await query(
    `SELECT t.public_id AS id, t.task_key AS taskKey, parent.public_id AS parentTaskId, parent.task_key AS parentTaskKey,
            t.position_order AS positionOrder, n.label, n.status, n.progress, n.discipline_key AS disciplineId,
            n.position_x AS positionX, n.position_y AS positionY, dg.public_id AS deliveryGroupId,
            t.description, t.start_date AS startDate, t.due_date AS dueDate, t.due_date_label AS dueDateLabel,
            t.projected_completion_date AS projectedCompletionDate, t.actual_completion_date AS actualCompletionDate, t.priority,
            t.estimate_label AS estimate, t.discipline_label AS discipline, t.version
     FROM tasks t JOIN graph_nodes n ON n.id = t.graph_node_id
     LEFT JOIN tasks parent ON parent.id = t.parent_task_id AND parent.deleted_at IS NULL
     LEFT JOIN delivery_groups dg ON dg.id = t.delivery_group_id AND dg.deleted_at IS NULL
     WHERE t.activity_id = ? AND t.deleted_at IS NULL AND n.deleted_at IS NULL ORDER BY t.id`,
    [activity.id]
  );
  res.json({ data: rows.map((row) => ({
    ...row,
    startDate: dateOnly(row.startDate),
    dueDate: dateOnly(row.dueDate),
    projectedCompletionDate: dateOnly(row.projectedCompletionDate),
    actualCompletionDate: dateOnly(row.actualCompletionDate),
    position: row.positionX == null ? null : { x: Number(row.positionX), y: Number(row.positionY) }
  })) });
}));

router.get("/projects/:projectId/contributors", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId);
  const rows = await query(
    `SELECT u.public_id AS userId, u.display_name AS displayName, u.email, u.job_title AS jobTitle,
            u.avatar_url AS avatarUrl, COALESCE(u.job_title, 'Contributor') AS role
     FROM users u
     WHERE u.deleted_at IS NULL AND (
       EXISTS (
         SELECT 1 FROM client_memberships cm
         WHERE cm.user_id = u.id AND cm.client_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL
       ) OR EXISTS (
         SELECT 1 FROM task_assignees previous_assignment
         JOIN tasks previous_task ON previous_task.id = previous_assignment.task_id
         JOIN activities previous_activity ON previous_activity.id = previous_task.activity_id
         WHERE previous_assignment.user_id = u.id AND previous_activity.project_id = ?
           AND previous_task.deleted_at IS NULL AND previous_activity.deleted_at IS NULL
       )
     )
     ORDER BY u.display_name`,
    [access.client_id, access.id]
  );
  res.json({ data: rows });
}));

router.post("/activities/:activityId/tasks", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "editor");
  const body = validate(z.object({
    taskKey: z.string().trim().min(1).max(190), label: z.string().trim().min(1).max(500), status: z.string().max(40).default("todo"),
    progress: z.number().int().min(0).max(100).default(0), disciplineId: z.string().max(120).nullable().optional(),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).default({ x: 480, y: 320 }),
    deliveryGroupId: z.string().max(190).nullable().optional(), description: z.string().max(20000).nullable().optional(),
    parentTaskId: z.string().uuid().nullable().optional(), positionOrder: z.number().int().min(0).default(0),
    startDate: optionalDate, dueDate: optionalDate, dueDateLabel: z.string().max(100).nullable().optional(),
    projectedCompletionDate: optionalDate, actualCompletionDate: optionalDate, priority: z.string().max(40).default("Normal"),
    estimate: z.string().max(100).nullable().optional(), discipline: z.string().max(180).nullable().optional(), metadata: z.record(z.unknown()).default({})
  }), req.body);
  validateSchedule(body);
  let group = null;
  if (body.deliveryGroupId) {
    group = await one("SELECT id FROM delivery_groups WHERE activity_id = ? AND (public_id = ? OR group_key = ?) AND deleted_at IS NULL", [activity.id, body.deliveryGroupId, body.deliveryGroupId]);
    if (!group) throw notFound("Delivery group not found.");
  }
  const result = await transaction(async (connection) => {
    if (await one("SELECT id FROM graph_nodes WHERE graph_id = ? AND node_key = ? AND deleted_at IS NULL", [activity.detail_graph_id, body.taskKey], connection)) throw conflict("Task key already exists in this activity.");
    const parent = body.parentTaskId === undefined
      ? (activity.source_task_id ? { id: activity.source_task_id } : null)
      : await resolveParentTask(access.id, null, body.parentTaskId, connection);
    const nodePublicId = randomUUID();
    const nodeInsert = await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, status, discipline_key, position_x, position_y, progress, metadata_json)
       VALUES (?, ?, ?, 'task', ?, ?, ?, ?, ?, ?, ?)`,
      [nodePublicId, activity.detail_graph_id, body.taskKey, body.label, body.status, body.disciplineId ?? null, body.position.x, body.position.y, body.progress, JSON.stringify(body.metadata)], connection
    );
    const taskPublicId = randomUUID();
    await query(
      `INSERT INTO tasks (public_id, activity_id, parent_task_id, graph_node_id, delivery_group_id, task_key, position_order, description,
                          start_date, due_date, due_date_label, projected_completion_date, actual_completion_date,
                          priority, estimate_label, discipline_label, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [taskPublicId, activity.id, parent?.id ?? null, nodeInsert.insertId, group?.id ?? null, body.taskKey, body.positionOrder, body.description ?? null,
        body.startDate ?? null, body.dueDate ?? null, body.dueDateLabel ?? null, body.projectedCompletionDate ?? null, body.actualCompletionDate ?? null,
        body.priority, body.estimate ?? null, body.discipline ?? null, JSON.stringify(body.metadata)], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.created", entityType: "task", entityPublicId: taskPublicId, after: body });
    return { id: taskPublicId, nodeId: nodePublicId, ...body, version: 1 };
  });
  res.status(201).json(result);
}));

router.get("/tasks/:taskId", asyncHandler(async (req, res) => {
  const { task } = await taskAccess(req, req.params.taskId);
  const assignees = await query(
    `SELECT ta.public_id AS id, u.public_id AS userId, u.display_name AS displayName, u.email, ta.role_label AS role
     FROM task_assignees ta JOIN users u ON u.id = ta.user_id WHERE ta.task_id = ? AND ta.deleted_at IS NULL ORDER BY u.display_name`,
    [task.id]
  );
  const parent = task.parent_task_id ? await one("SELECT public_id AS id, task_key AS taskKey FROM tasks WHERE id = ? AND deleted_at IS NULL", [task.parent_task_id]) : null;
  res.json({
    id: task.public_id, taskKey: task.task_key, parentTaskId: parent?.id || null, parentTaskKey: parent?.taskKey || null,
    positionOrder: task.position_order, label: task.label, status: task.status, progress: task.progress, description: task.description,
    startDate: dateOnly(task.start_date), dueDate: dateOnly(task.due_date), dueDateLabel: task.due_date_label,
    projectedCompletionDate: dateOnly(task.projected_completion_date), actualCompletionDate: dateOnly(task.actual_completion_date),
    priority: task.priority, estimate: task.estimate_label, discipline: task.discipline_label, assignees, version: task.version
  });
}));

router.patch("/tasks/:taskId", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "editor");
  const body = validate(z.object({
    description: z.string().max(20000).nullable().optional(), startDate: optionalDate, dueDate: optionalDate,
    dueDateLabel: z.string().max(100).nullable().optional(), projectedCompletionDate: optionalDate, actualCompletionDate: optionalDate,
    priority: z.string().max(40).optional(), estimate: z.string().max(100).nullable().optional(), discipline: z.string().max(180).nullable().optional(),
    status: z.string().max(40).optional(), progress: z.number().int().min(0).max(100).optional(),
    parentTaskId: z.string().uuid().nullable().optional(), positionOrder: z.number().int().min(0).optional()
  }), req.body);
  const expected = requestedVersion(req);
  if (expected && expected !== task.version) throw conflict("Task was changed by another user.", { version: task.version });
  const schedule = {
    startDate: body.startDate === undefined ? dateOnly(task.start_date) : body.startDate,
    dueDate: body.dueDate === undefined ? dateOnly(task.due_date) : body.dueDate,
    projectedCompletionDate: body.projectedCompletionDate === undefined ? dateOnly(task.projected_completion_date) : body.projectedCompletionDate,
    actualCompletionDate: body.actualCompletionDate === undefined ? dateOnly(task.actual_completion_date) : body.actualCompletionDate
  };
  validateSchedule(schedule);
  await transaction(async (connection) => {
    const parent = body.parentTaskId === undefined
      ? { id: task.parent_task_id }
      : await resolveParentTask(access.id, task.id, body.parentTaskId, connection);
    await query(
      `UPDATE tasks SET parent_task_id = ?, position_order = COALESCE(?, position_order), description = ?,
                        start_date = ?, due_date = ?, due_date_label = ?, projected_completion_date = ?, actual_completion_date = ?,
                        priority = COALESCE(?, priority), estimate_label = ?, discipline_label = ?, version = version + 1 WHERE id = ?`,
      [parent?.id || null, body.positionOrder ?? null, body.description === undefined ? task.description : body.description,
        schedule.startDate, schedule.dueDate, body.dueDateLabel === undefined ? task.due_date_label : body.dueDateLabel,
        schedule.projectedCompletionDate, schedule.actualCompletionDate,
        body.priority ?? null, body.estimate === undefined ? task.estimate_label : body.estimate,
        body.discipline === undefined ? task.discipline_label : body.discipline, task.id], connection
    );
    if (body.status != null || body.progress != null) {
      await query("UPDATE graph_nodes SET status = COALESCE(?, status), progress = COALESCE(?, progress), version = version + 1 WHERE id = ?", [body.status ?? null, body.progress ?? null, task.graph_node_id], connection);
    }
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.updated", entityType: "task", entityPublicId: task.public_id, before: task, after: body });
  });
  res.json({ id: task.public_id, taskKey: task.task_key, ...body, ...schedule, version: task.version + 1 });
}));

router.delete("/tasks/:taskId", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "editor");
  if (await one("SELECT id FROM tasks WHERE parent_task_id = ? AND deleted_at IS NULL LIMIT 1", [task.id])) throw conflict("Move or delete the subtasks before deleting this task.");
  if (await one("SELECT id FROM activities WHERE source_task_id = ? AND deleted_at IS NULL LIMIT 1", [task.id])) throw conflict("Delete the task activity detail before deleting its source task.");
  await transaction(async (connection) => {
    await query("UPDATE tasks SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [task.id], connection);
    await query("UPDATE graph_nodes SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [task.graph_node_id], connection);
    await query("UPDATE graph_edges SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE source_node_id = ? OR target_node_id = ?", [task.graph_node_id, task.graph_node_id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.deleted", entityType: "task", entityPublicId: task.public_id, before: task });
  });
  res.status(204).end();
}));

router.get("/tasks/:taskId/assignees", asyncHandler(async (req, res) => {
  const { task } = await taskAccess(req, req.params.taskId);
  const rows = await query(
    `SELECT ta.public_id AS id, u.public_id AS userId, u.display_name AS displayName, u.email, ta.role_label AS role
     FROM task_assignees ta JOIN users u ON u.id = ta.user_id WHERE ta.task_id = ? AND ta.deleted_at IS NULL ORDER BY u.display_name`,
    [task.id]
  );
  res.json({ data: rows });
}));

router.post("/tasks/:taskId/assignees", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "editor");
  const body = validate(z.object({ userId: z.string().uuid(), role: z.string().trim().max(180).nullable().optional() }), req.body);
  const user = await one(
    `SELECT u.* FROM users u
     WHERE u.public_id = ? AND u.deleted_at IS NULL AND (
       EXISTS (
         SELECT 1 FROM client_memberships cm
         WHERE cm.user_id = u.id AND cm.client_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL
       ) OR EXISTS (
         SELECT 1 FROM task_assignees previous_assignment
         JOIN tasks previous_task ON previous_task.id = previous_assignment.task_id
         JOIN activities previous_activity ON previous_activity.id = previous_task.activity_id
         WHERE previous_assignment.user_id = u.id AND previous_activity.project_id = ?
           AND previous_task.deleted_at IS NULL AND previous_activity.deleted_at IS NULL
       )
     )`,
    [body.userId, access.client_id, task.project_id]
  );
  if (!user) throw notFound("Project contributor not found.");
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query(
      `INSERT INTO task_assignees (public_id, task_id, user_id, role_label) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE role_label = VALUES(role_label), deleted_at = NULL`,
      [publicId, task.id, user.id, body.role || null], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.assignee_added", entityType: "task", entityPublicId: task.public_id, after: { userId: user.public_id, role: body.role } });
  });
  const stored = await one("SELECT public_id AS id, role_label AS role FROM task_assignees WHERE task_id = ? AND user_id = ?", [task.id, user.id]);
  res.status(201).json({ ...stored, userId: user.public_id, displayName: user.display_name, email: user.email });
}));

router.delete("/tasks/:taskId/assignees/:assigneeId", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "editor");
  const assignee = await one("SELECT * FROM task_assignees WHERE public_id = ? AND task_id = ? AND deleted_at IS NULL", [req.params.assigneeId, task.id]);
  if (!assignee) throw notFound("Assignee not found.");
  await transaction(async (connection) => {
    await query("UPDATE task_assignees SET deleted_at = UTC_TIMESTAMP(3) WHERE id = ?", [assignee.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.assignee_removed", entityType: "task", entityPublicId: task.public_id, before: { userId: assignee.user_id } });
  });
  res.status(204).end();
}));

router.get("/tasks/:taskId/comments", asyncHandler(async (req, res) => {
  const { task } = await taskAccess(req, req.params.taskId);
  const page = validate(pagination, req.query);
  const rows = await query(
    `SELECT c.public_id AS id, COALESCE(u.display_name, c.author_name, 'Unknown') AS author, c.body AS text, c.version, c.created_at AS createdAt, c.id AS rowCursor
     FROM comments c LEFT JOIN users u ON u.id = c.author_user_id
     WHERE c.task_id = ? AND c.deleted_at IS NULL AND (? IS NULL OR c.id < ?) ORDER BY c.id DESC LIMIT ?`,
    [task.id, page.cursor ?? null, page.cursor ?? null, page.limit]
  );
  res.json({ data: rows, nextCursor: rows.length === page.limit ? rows.at(-1).rowCursor : null });
}));

router.post("/tasks/:taskId/comments", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "commenter");
  const body = validate(z.object({ text: z.string().trim().min(1).max(10000) }), req.body);
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query("INSERT INTO comments (public_id, client_id, project_id, activity_id, task_id, author_user_id, author_name, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [publicId, access.client_id, access.id, task.activity_id, task.id, req.user.id, req.user.displayName, body.text], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.comment_added", entityType: "task", entityPublicId: task.public_id, after: body });
  });
  res.status(201).json({ id: publicId, author: req.user.displayName, text: body.text, time: "Now", version: 1 });
}));

router.patch("/tasks/:taskId/comments/:commentId", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "commenter");
  const body = validate(z.object({ text: z.string().trim().min(1).max(10000) }), req.body);
  const comment = await one("SELECT * FROM comments WHERE public_id = ? AND task_id = ? AND deleted_at IS NULL", [req.params.commentId, task.id]);
  if (!comment) throw notFound("Comment not found.");
  if (comment.author_user_id !== req.user.id && req.user.systemRole !== "superadmin") throw forbidden("Only the comment author can edit it.");
  const expected = requestedVersion(req);
  if (expected && expected !== comment.version) throw conflict("Comment was changed by another user.", { version: comment.version });
  await transaction(async (connection) => {
    await query("UPDATE comments SET body = ?, version = version + 1 WHERE id = ?", [body.text, comment.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.comment_updated", entityType: "comment", entityPublicId: comment.public_id, before: comment, after: body });
  });
  res.json({ id: comment.public_id, text: body.text, version: comment.version + 1 });
}));

router.delete("/tasks/:taskId/comments/:commentId", asyncHandler(async (req, res) => {
  const { task, access } = await taskAccess(req, req.params.taskId, "commenter");
  const comment = await one("SELECT * FROM comments WHERE public_id = ? AND task_id = ? AND deleted_at IS NULL", [req.params.commentId, task.id]);
  if (!comment) throw notFound("Comment not found.");
  const elevated = req.user.systemRole === "superadmin" || ["owner", "admin"].includes(access.client_role) || access.project_role === "admin";
  if (comment.author_user_id !== req.user.id && !elevated) throw forbidden("Only the comment author or an administrator can delete it.");
  await transaction(async (connection) => {
    await query("UPDATE comments SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [comment.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.comment_deleted", entityType: "comment", entityPublicId: comment.public_id, before: comment });
  });
  res.status(204).end();
}));

router.get("/activities/:activityId/comments", asyncHandler(async (req, res) => {
  const { activity } = await activityAccess(req, req.params.activityId);
  const rows = await query(
    `SELECT c.public_id AS id, COALESCE(u.display_name, c.author_name, 'Unknown') AS author, c.body AS text, c.version, c.created_at AS createdAt
     FROM comments c LEFT JOIN users u ON u.id = c.author_user_id WHERE c.activity_id = ? AND c.task_id IS NULL AND c.deleted_at IS NULL ORDER BY c.id DESC`,
    [activity.id]
  );
  res.json({ data: rows });
}));

router.post("/activities/:activityId/comments", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "commenter");
  const body = validate(z.object({ text: z.string().trim().min(1).max(10000) }), req.body);
  const publicId = randomUUID();
  await transaction(async (connection) => {
    await query("INSERT INTO comments (public_id, client_id, project_id, activity_id, author_user_id, author_name, body) VALUES (?, ?, ?, ?, ?, ?, ?)", [publicId, access.client_id, access.id, activity.id, req.user.id, req.user.displayName, body.text], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "activity.comment_added", entityType: "comment", entityPublicId: publicId, after: body });
  });
  res.status(201).json({ id: publicId, author: req.user.displayName, text: body.text, time: "Now", version: 1 });
}));

router.patch("/activities/:activityId/comments/:commentId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "commenter");
  const body = validate(z.object({ text: z.string().trim().min(1).max(10000) }), req.body);
  const comment = await one("SELECT * FROM comments WHERE public_id = ? AND activity_id = ? AND task_id IS NULL AND deleted_at IS NULL", [req.params.commentId, activity.id]);
  if (!comment) throw notFound("Comment not found.");
  if (comment.author_user_id !== req.user.id && req.user.systemRole !== "superadmin") throw forbidden("Only the comment author can edit it.");
  const expected = requestedVersion(req);
  if (expected && expected !== comment.version) throw conflict("Comment was changed by another user.", { version: comment.version });
  await transaction(async (connection) => {
    await query("UPDATE comments SET body = ?, version = version + 1 WHERE id = ?", [body.text, comment.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "activity.comment_updated", entityType: "comment", entityPublicId: comment.public_id, before: comment, after: body });
  });
  res.json({ id: comment.public_id, text: body.text, version: comment.version + 1 });
}));

router.delete("/activities/:activityId/comments/:commentId", asyncHandler(async (req, res) => {
  const { activity, access } = await activityAccess(req, req.params.activityId, "commenter");
  const comment = await one("SELECT * FROM comments WHERE public_id = ? AND activity_id = ? AND task_id IS NULL AND deleted_at IS NULL", [req.params.commentId, activity.id]);
  if (!comment) throw notFound("Comment not found.");
  const elevated = req.user.systemRole === "superadmin" || ["owner", "admin"].includes(access.client_role) || access.project_role === "admin";
  if (comment.author_user_id !== req.user.id && !elevated) throw forbidden("Only the comment author or an administrator can delete it.");
  await transaction(async (connection) => {
    await query("UPDATE comments SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [comment.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "activity.comment_deleted", entityType: "comment", entityPublicId: comment.public_id, before: comment });
  });
  res.status(204).end();
}));

async function prepareUpload(req, _res, next) {
  try {
    const { task, access } = await taskAccess(req, req.params.taskId, "commenter");
    req.taskContext = { task, access };
    req.uploadDirectory = path.join(config.uploadDir, String(access.client_id), String(access.id));
    await fs.mkdir(req.uploadDirectory, { recursive: true, mode: 0o750 });
    next();
  } catch (error) { next(error); }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, callback) => callback(null, req.uploadDirectory),
    filename: (_req, file, callback) => callback(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase().slice(0, 16)}`)
  }),
  limits: { fileSize: config.uploadMaxBytes, files: 10 },
  fileFilter: (_req, file, callback) => allowedMime.test(file.mimetype) ? callback(null, true) : callback(badRequest(`Unsupported evidence type: ${file.mimetype}`))
});

router.post("/tasks/:taskId/evidence", prepareUpload, upload.array("files", 10), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw badRequest("At least one evidence file is required.");
  const { task, access } = req.taskContext;
  const created = [];
  try {
    await transaction(async (connection) => {
      for (const file of req.files) {
        const data = await fs.readFile(file.path);
        const digest = createHash("sha256").update(data).digest("hex");
        const publicId = randomUUID();
        const storageKey = path.relative(config.uploadDir, file.path);
        await query(
          `INSERT INTO evidence (public_id, client_id, project_id, task_id, uploaded_by_user_id, storage_key, original_name, mime_type, size_bytes, sha256, evidence_type, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available')`,
          [publicId, access.client_id, access.id, task.id, req.user.id, storageKey, file.originalname, file.mimetype, file.size, digest, file.mimetype.startsWith("video/") ? "video" : file.mimetype === "application/pdf" ? "pdf" : file.mimetype.startsWith("image/") ? "image" : "file"], connection
        );
        await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.evidence_added", entityType: "task", entityPublicId: task.public_id, after: { evidenceId: publicId, name: file.originalname, size: file.size, sha256: digest } });
        created.push({ id: publicId, title: file.originalname, type: file.mimetype, size: file.size, sha256: digest, href: `/api/v1/evidence/${publicId}/download`, version: 1 });
      }
    });
  } catch (error) {
    await Promise.all(req.files.map((file) => fs.unlink(file.path).catch(() => {})));
    throw error;
  }
  res.status(201).json({ data: created });
}));

router.get("/tasks/:taskId/evidence", asyncHandler(async (req, res) => {
  const { task } = await taskAccess(req, req.params.taskId);
  const rows = await query("SELECT public_id AS id, original_name AS title, mime_type AS mimeType, size_bytes AS size, sha256, evidence_type AS type, status, version, created_at AS createdAt FROM evidence WHERE task_id = ? AND deleted_at IS NULL AND status <> 'deleted' ORDER BY id DESC", [task.id]);
  res.json({ data: rows.map((row) => ({ ...row, href: `/api/v1/evidence/${row.id}/download` })) });
}));

router.get("/evidence/:evidenceId/download", asyncHandler(async (req, res) => {
  const evidence = await one(
    `SELECT e.*, t.public_id AS task_public_id FROM evidence e JOIN tasks t ON t.id = e.task_id
     WHERE e.public_id = ? AND e.deleted_at IS NULL AND e.status <> 'deleted'`,
    [req.params.evidenceId]
  );
  if (!evidence) throw notFound("Evidence not found.");
  await taskAccess(req, evidence.task_public_id);
  if (evidence.external_url && !evidence.storage_key) return res.redirect(302, evidence.external_url);
  if (!evidence.storage_key) throw notFound("This imported evidence has metadata only.");
  const absolute = path.resolve(config.uploadDir, evidence.storage_key);
  if (!absolute.startsWith(`${config.uploadDir}${path.sep}`)) throw badRequest("Invalid evidence path.");
  await fs.access(absolute).catch(() => { throw notFound("Evidence file not found."); });
  res.download(absolute, evidence.original_name);
}));

router.delete("/evidence/:evidenceId", asyncHandler(async (req, res) => {
  const evidence = await one("SELECT e.*, t.public_id AS task_public_id FROM evidence e JOIN tasks t ON t.id = e.task_id WHERE e.public_id = ? AND e.deleted_at IS NULL", [req.params.evidenceId]);
  if (!evidence) throw notFound("Evidence not found.");
  const { access } = await taskAccess(req, evidence.task_public_id, "commenter");
  const elevated = req.user.systemRole === "superadmin" || evidence.uploaded_by_user_id === req.user.id || ["owner", "admin"].includes(access.client_role) || access.project_role === "admin";
  if (!elevated) throw forbidden("Only the uploader or an administrator can delete evidence.");
  await transaction(async (connection) => {
    await query("UPDATE evidence SET status = 'deleted', deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [evidence.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "task.evidence_deleted", entityType: "evidence", entityPublicId: evidence.public_id, before: evidence });
  });
  res.status(204).end();
}));

router.get("/clients/:clientId/audit-events", asyncHandler(async (req, res) => {
  const client = await one("SELECT id FROM clients WHERE public_id = ? AND deleted_at IS NULL", [req.params.clientId]);
  if (!client) throw notFound("Client not found.");
  const membership = await one("SELECT role FROM client_memberships WHERE client_id = ? AND user_id = ? AND status = 'active' AND deleted_at IS NULL", [client.id, req.user.id]);
  if (req.user.systemRole !== "superadmin" && !["owner", "admin"].includes(membership?.role)) throw forbidden();
  const page = validate(pagination.extend({ projectId: z.string().uuid().optional(), entityType: z.string().max(120).optional(), action: z.string().max(120).optional() }), req.query);
  const rows = await query(
    `SELECT ae.public_id AS id, ae.action, ae.entity_type AS entityType, ae.entity_public_id AS entityId,
            ae.before_json AS beforeState, ae.after_json AS afterState, ae.request_id AS requestId, ae.created_at AS createdAt,
            u.public_id AS actorId, COALESCE(u.display_name, 'System') AS actor, p.public_id AS projectId, ae.id AS rowCursor
     FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_user_id LEFT JOIN projects p ON p.id = ae.project_id
     WHERE ae.client_id = ? AND (? IS NULL OR p.public_id = ?) AND (? IS NULL OR ae.entity_type = ?) AND (? IS NULL OR ae.action = ?)
       AND (? IS NULL OR ae.id < ?) ORDER BY ae.id DESC LIMIT ?`,
    [client.id, page.projectId ?? null, page.projectId ?? null, page.entityType ?? null, page.entityType ?? null, page.action ?? null, page.action ?? null, page.cursor ?? null, page.cursor ?? null, page.limit]
  );
  res.json({ data: rows, nextCursor: rows.length === page.limit ? rows.at(-1).rowCursor : null });
}));

export default router;
