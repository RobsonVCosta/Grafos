import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { asyncHandler, conflict, notFound } from "../errors.js";
import { one, query, transaction } from "../db.js";
import { projectAccess } from "../access.js";
import { audit } from "../audit.js";
import { requestedVersion, validate } from "../validation.js";
import { parseJson } from "../aggregate.js";

const router = Router();
const nullableText = (max) => z.string().max(max).nullable().optional();
const metadata = z.record(z.unknown()).default({});

const sequenceSchema = z.object({
  sequenceKey: z.string().trim().min(1).max(190), number: z.number().int().positive(), title: z.string().trim().min(1).max(500),
  synopsis: nullableText(20000), status: z.string().trim().min(1).max(40).default("planned"), positionOrder: z.number().int().min(0).default(0),
  activityId: z.string().uuid().nullable().optional(), metadata
});
const sceneSchema = z.object({
  sceneKey: z.string().trim().min(1).max(190), number: z.number().int().positive(), title: z.string().trim().min(1).max(500),
  slugline: nullableText(500), description: nullableText(30000), dramaticFunction: nullableText(20000),
  estimatedDurationSeconds: z.number().nonnegative().max(86400).nullable().optional(), status: z.string().trim().min(1).max(40).default("planned"),
  positionOrder: z.number().int().min(0).default(0), activityId: z.string().uuid().nullable().optional(), metadata
});
const shotSchema = z.object({
  shotKey: z.string().trim().min(1).max(190), number: z.string().trim().min(1).max(50), title: z.string().trim().min(1).max(500),
  description: nullableText(30000), shotType: nullableText(80), camera: nullableText(180), lens: nullableText(100),
  estimatedDurationSeconds: z.number().nonnegative().max(86400).nullable().optional(), status: z.string().trim().min(1).max(40).default("planned"),
  positionOrder: z.number().int().min(0).default(0), taskId: z.string().uuid().nullable().optional(), metadata
});
const takeSchema = z.object({
  takeNumber: z.number().int().positive(), ltxTakeId: nullableText(190), model: nullableText(190), seed: nullableText(190), prompt: nullableText(50000),
  references: z.array(z.string().max(500)).max(200).default([]), durationSeconds: z.number().nonnegative().max(86400).nullable().optional(),
  status: z.string().trim().min(1).max(40).default("planned"), evidenceId: z.string().uuid().nullable().optional(), metadata
});

const patchSchema = (schema) => schema.partial().refine((value) => Object.keys(value).length > 0, "At least one field is required.");
const json = (value) => JSON.stringify(value || {});

async function productionAccess(req, table, publicId, minimum = "viewer", connection = null) {
  const row = await one(
    `SELECT entity.*, p.public_id AS project_public_id, p.client_id
     FROM ${table} entity JOIN projects p ON p.id = entity.project_id
     WHERE entity.public_id = ? AND entity.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [publicId], connection
  );
  if (!row) throw notFound("Production resource not found.");
  const access = await projectAccess(req, row.project_public_id, minimum, connection);
  return { row, access };
}

async function linkedActivity(projectId, publicId, connection = null) {
  if (publicId === null || publicId === undefined) return null;
  const row = await one("SELECT id FROM activities WHERE public_id = ? AND project_id = ? AND deleted_at IS NULL", [publicId, projectId], connection);
  if (!row) throw notFound("Linked activity not found.");
  return row;
}

async function linkedTask(projectId, publicId, connection = null) {
  if (publicId === null || publicId === undefined) return null;
  const row = await one(
    `SELECT t.id FROM tasks t JOIN activities a ON a.id = t.activity_id
     WHERE t.public_id = ? AND a.project_id = ? AND t.deleted_at IS NULL AND a.deleted_at IS NULL`,
    [publicId, projectId], connection
  );
  if (!row) throw notFound("Linked task not found.");
  return row;
}

async function linkedEvidence(projectId, publicId, connection = null) {
  if (publicId === null || publicId === undefined) return null;
  const row = await one("SELECT id FROM evidence WHERE public_id = ? AND project_id = ? AND deleted_at IS NULL", [publicId, projectId], connection);
  if (!row) throw notFound("Linked evidence not found.");
  return row;
}

const sequenceSelect = `SELECT ps.public_id AS id, ps.sequence_key AS sequenceKey, ps.sequence_number AS number, ps.title, ps.synopsis,
  ps.status, ps.position_order AS positionOrder, ps.metadata_json AS metadata, ps.version, a.public_id AS activityId,
  (SELECT COUNT(*) FROM production_scenes scene WHERE scene.sequence_id = ps.id AND scene.deleted_at IS NULL) AS sceneCount
  FROM production_sequences ps LEFT JOIN activities a ON a.id = ps.activity_id AND a.deleted_at IS NULL`;
const sceneSelect = `SELECT scene.public_id AS id, sequence_row.public_id AS sequenceId, scene.scene_key AS sceneKey,
  scene.scene_number AS number, scene.title, scene.slugline, scene.description, scene.dramatic_function AS dramaticFunction,
  scene.estimated_duration_seconds AS estimatedDurationSeconds, scene.status, scene.position_order AS positionOrder,
  scene.metadata_json AS metadata, scene.version, a.public_id AS activityId,
  (SELECT COUNT(*) FROM production_shots shot WHERE shot.scene_id = scene.id AND shot.deleted_at IS NULL) AS shotCount
  FROM production_scenes scene JOIN production_sequences sequence_row ON sequence_row.id = scene.sequence_id
  LEFT JOIN activities a ON a.id = scene.activity_id AND a.deleted_at IS NULL`;
const shotSelect = `SELECT shot.public_id AS id, scene.public_id AS sceneId, shot.shot_key AS shotKey, shot.shot_number AS number,
  shot.title, shot.description, shot.shot_type AS shotType, shot.camera, shot.lens,
  shot.estimated_duration_seconds AS estimatedDurationSeconds, shot.status, shot.position_order AS positionOrder,
  shot.metadata_json AS metadata, shot.version, task.public_id AS taskId,
  (SELECT COUNT(*) FROM production_takes take_row WHERE take_row.shot_id = shot.id AND take_row.deleted_at IS NULL) AS takeCount
  FROM production_shots shot JOIN production_scenes scene ON scene.id = shot.scene_id
  LEFT JOIN tasks task ON task.id = shot.task_id AND task.deleted_at IS NULL`;
const takeSelect = `SELECT take_row.public_id AS id, shot.public_id AS shotId, take_row.take_number AS takeNumber,
  take_row.ltx_take_id AS ltxTakeId, take_row.model_name AS model, take_row.seed_value AS seed, take_row.prompt_text AS prompt,
  take_row.references_json AS \`references\`, take_row.duration_seconds AS durationSeconds, take_row.status,
  take_row.metadata_json AS metadata, take_row.version, evidence.public_id AS evidenceId
  FROM production_takes take_row JOIN production_shots shot ON shot.id = take_row.shot_id
  LEFT JOIN evidence ON evidence.id = take_row.media_evidence_id AND evidence.deleted_at IS NULL`;

const normalize = (row) => ({
  ...row,
  ...(row.number != null && typeof row.number !== "string" ? { number: Number(row.number) } : {}),
  ...(row.sceneCount != null ? { sceneCount: Number(row.sceneCount) } : {}),
  ...(row.shotCount != null ? { shotCount: Number(row.shotCount) } : {}),
  ...(row.takeCount != null ? { takeCount: Number(row.takeCount) } : {}),
  ...(row.estimatedDurationSeconds != null ? { estimatedDurationSeconds: Number(row.estimatedDurationSeconds) } : {}),
  ...(row.durationSeconds != null ? { durationSeconds: Number(row.durationSeconds) } : {}),
  metadata: parseJson(row.metadata),
  ...(Object.hasOwn(row, "references") ? { references: parseJson(row.references, []) } : {})
});

router.get("/projects/:projectId/production", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "viewer");
  const sequences = await query(`${sequenceSelect} WHERE ps.project_id = ? AND ps.deleted_at IS NULL ORDER BY ps.position_order, ps.sequence_number`, [access.id]);
  const counts = await one(
    `SELECT
      (SELECT COUNT(*) FROM production_sequences WHERE project_id = ? AND deleted_at IS NULL) AS sequences,
      (SELECT COUNT(*) FROM production_scenes WHERE project_id = ? AND deleted_at IS NULL) AS scenes,
      (SELECT COUNT(*) FROM production_shots WHERE project_id = ? AND deleted_at IS NULL) AS shots,
      (SELECT COUNT(*) FROM production_takes WHERE project_id = ? AND deleted_at IS NULL) AS takes`,
    [access.id, access.id, access.id, access.id]
  );
  res.json({ counts: Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Number(value)])), sequences: sequences.map(normalize) });
}));

router.get("/projects/:projectId/sequences", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "viewer");
  const rows = await query(`${sequenceSelect} WHERE ps.project_id = ? AND ps.deleted_at IS NULL ORDER BY ps.position_order, ps.sequence_number`, [access.id]);
  res.json({ data: rows.map(normalize) });
}));

router.post("/projects/:projectId/sequences", asyncHandler(async (req, res) => {
  const access = await projectAccess(req, req.params.projectId, "editor");
  const body = validate(sequenceSchema, req.body);
  const publicId = randomUUID();
  await transaction(async (connection) => {
    const activity = await linkedActivity(access.id, body.activityId, connection);
    await query(
      `INSERT INTO production_sequences (public_id, project_id, activity_id, sequence_key, sequence_number, title, synopsis, status, position_order, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId, access.id, activity?.id || null, body.sequenceKey, body.number, body.title, body.synopsis ?? null, body.status, body.positionOrder, json(body.metadata)], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_sequence.created", entityType: "production_sequence", entityPublicId: publicId, after: body });
  });
  const row = await one(`${sequenceSelect} WHERE ps.public_id = ?`, [publicId]);
  res.status(201).json(normalize(row));
}));

router.get("/sequences/:sequenceId", asyncHandler(async (req, res) => {
  await productionAccess(req, "production_sequences", req.params.sequenceId);
  res.json(normalize(await one(`${sequenceSelect} WHERE ps.public_id = ?`, [req.params.sequenceId])));
}));

router.patch("/sequences/:sequenceId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_sequences", req.params.sequenceId, "editor");
  const body = validate(patchSchema(sequenceSchema), req.body);
  const expected = requestedVersion(req); if (expected && expected !== row.version) throw conflict("Sequence was changed by another user.", { version: row.version });
  await transaction(async (connection) => {
    const activity = body.activityId === undefined ? { id: row.activity_id } : await linkedActivity(access.id, body.activityId, connection);
    await query(
      `UPDATE production_sequences SET activity_id = ?, sequence_key = ?, sequence_number = ?, title = ?, synopsis = ?, status = ?, position_order = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [activity?.id || null, body.sequenceKey ?? row.sequence_key, body.number ?? row.sequence_number, body.title ?? row.title,
        body.synopsis === undefined ? row.synopsis : body.synopsis, body.status ?? row.status, body.positionOrder ?? row.position_order,
        json(body.metadata ?? parseJson(row.metadata_json)), row.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_sequence.updated", entityType: "production_sequence", entityPublicId: row.public_id, before: row, after: body });
  });
  res.json(normalize(await one(`${sequenceSelect} WHERE ps.id = ?`, [row.id])));
}));

router.delete("/sequences/:sequenceId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_sequences", req.params.sequenceId, "editor");
  if (await one("SELECT id FROM production_scenes WHERE sequence_id = ? AND deleted_at IS NULL LIMIT 1", [row.id])) throw conflict("Delete or move the scenes before deleting this sequence.");
  await transaction(async (connection) => {
    await query("UPDATE production_sequences SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [row.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_sequence.deleted", entityType: "production_sequence", entityPublicId: row.public_id, before: row });
  });
  res.status(204).end();
}));

router.get("/sequences/:sequenceId/scenes", asyncHandler(async (req, res) => {
  const { row } = await productionAccess(req, "production_sequences", req.params.sequenceId);
  const rows = await query(`${sceneSelect} WHERE scene.sequence_id = ? AND scene.deleted_at IS NULL ORDER BY scene.position_order, scene.scene_number`, [row.id]);
  res.json({ data: rows.map(normalize) });
}));

router.post("/sequences/:sequenceId/scenes", asyncHandler(async (req, res) => {
  const { row: sequence, access } = await productionAccess(req, "production_sequences", req.params.sequenceId, "editor");
  const body = validate(sceneSchema, req.body); const publicId = randomUUID();
  await transaction(async (connection) => {
    const activity = await linkedActivity(access.id, body.activityId, connection);
    await query(
      `INSERT INTO production_scenes (public_id, project_id, sequence_id, activity_id, scene_key, scene_number, title, slugline, description, dramatic_function, estimated_duration_seconds, status, position_order, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId, access.id, sequence.id, activity?.id || null, body.sceneKey, body.number, body.title, body.slugline ?? null, body.description ?? null,
        body.dramaticFunction ?? null, body.estimatedDurationSeconds ?? null, body.status, body.positionOrder, json(body.metadata)], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_scene.created", entityType: "production_scene", entityPublicId: publicId, after: body });
  });
  res.status(201).json(normalize(await one(`${sceneSelect} WHERE scene.public_id = ?`, [publicId])));
}));

router.get("/scenes/:sceneId", asyncHandler(async (req, res) => {
  await productionAccess(req, "production_scenes", req.params.sceneId);
  res.json(normalize(await one(`${sceneSelect} WHERE scene.public_id = ?`, [req.params.sceneId])));
}));

router.patch("/scenes/:sceneId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_scenes", req.params.sceneId, "editor");
  const body = validate(patchSchema(sceneSchema.extend({ sequenceId: z.string().uuid().optional() })), req.body);
  const expected = requestedVersion(req); if (expected && expected !== row.version) throw conflict("Scene was changed by another user.", { version: row.version });
  await transaction(async (connection) => {
    const activity = body.activityId === undefined ? { id: row.activity_id } : await linkedActivity(access.id, body.activityId, connection);
    let sequenceId = row.sequence_id;
    if (body.sequenceId) {
      const target = await one("SELECT id FROM production_sequences WHERE public_id = ? AND project_id = ? AND deleted_at IS NULL", [body.sequenceId, access.id], connection);
      if (!target) throw notFound("Target sequence not found."); sequenceId = target.id;
    }
    await query(
      `UPDATE production_scenes SET sequence_id = ?, activity_id = ?, scene_key = ?, scene_number = ?, title = ?, slugline = ?, description = ?, dramatic_function = ?, estimated_duration_seconds = ?, status = ?, position_order = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [sequenceId, activity?.id || null, body.sceneKey ?? row.scene_key, body.number ?? row.scene_number, body.title ?? row.title,
        body.slugline === undefined ? row.slugline : body.slugline, body.description === undefined ? row.description : body.description,
        body.dramaticFunction === undefined ? row.dramatic_function : body.dramaticFunction,
        body.estimatedDurationSeconds === undefined ? row.estimated_duration_seconds : body.estimatedDurationSeconds,
        body.status ?? row.status, body.positionOrder ?? row.position_order, json(body.metadata ?? parseJson(row.metadata_json)), row.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_scene.updated", entityType: "production_scene", entityPublicId: row.public_id, before: row, after: body });
  });
  res.json(normalize(await one(`${sceneSelect} WHERE scene.id = ?`, [row.id])));
}));

router.delete("/scenes/:sceneId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_scenes", req.params.sceneId, "editor");
  if (await one("SELECT id FROM production_shots WHERE scene_id = ? AND deleted_at IS NULL LIMIT 1", [row.id])) throw conflict("Delete the shots before deleting this scene.");
  await transaction(async (connection) => {
    await query("UPDATE production_scenes SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [row.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_scene.deleted", entityType: "production_scene", entityPublicId: row.public_id, before: row });
  });
  res.status(204).end();
}));

router.get("/scenes/:sceneId/shots", asyncHandler(async (req, res) => {
  const { row } = await productionAccess(req, "production_scenes", req.params.sceneId);
  const rows = await query(`${shotSelect} WHERE shot.scene_id = ? AND shot.deleted_at IS NULL ORDER BY shot.position_order, shot.shot_number`, [row.id]);
  res.json({ data: rows.map(normalize) });
}));

router.post("/scenes/:sceneId/shots", asyncHandler(async (req, res) => {
  const { row: scene, access } = await productionAccess(req, "production_scenes", req.params.sceneId, "editor");
  const body = validate(shotSchema, req.body); const publicId = randomUUID();
  await transaction(async (connection) => {
    const task = await linkedTask(access.id, body.taskId, connection);
    await query(
      `INSERT INTO production_shots (public_id, project_id, scene_id, task_id, shot_key, shot_number, title, description, shot_type, camera, lens, estimated_duration_seconds, status, position_order, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId, access.id, scene.id, task?.id || null, body.shotKey, body.number, body.title, body.description ?? null, body.shotType ?? null,
        body.camera ?? null, body.lens ?? null, body.estimatedDurationSeconds ?? null, body.status, body.positionOrder, json(body.metadata)], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_shot.created", entityType: "production_shot", entityPublicId: publicId, after: body });
  });
  res.status(201).json(normalize(await one(`${shotSelect} WHERE shot.public_id = ?`, [publicId])));
}));

router.get("/shots/:shotId", asyncHandler(async (req, res) => {
  await productionAccess(req, "production_shots", req.params.shotId);
  res.json(normalize(await one(`${shotSelect} WHERE shot.public_id = ?`, [req.params.shotId])));
}));

router.patch("/shots/:shotId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_shots", req.params.shotId, "editor");
  const body = validate(patchSchema(shotSchema), req.body);
  const expected = requestedVersion(req); if (expected && expected !== row.version) throw conflict("Shot was changed by another user.", { version: row.version });
  await transaction(async (connection) => {
    const task = body.taskId === undefined ? { id: row.task_id } : await linkedTask(access.id, body.taskId, connection);
    await query(
      `UPDATE production_shots SET task_id = ?, shot_key = ?, shot_number = ?, title = ?, description = ?, shot_type = ?, camera = ?, lens = ?, estimated_duration_seconds = ?, status = ?, position_order = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [task?.id || null, body.shotKey ?? row.shot_key, body.number ?? row.shot_number, body.title ?? row.title,
        body.description === undefined ? row.description : body.description, body.shotType === undefined ? row.shot_type : body.shotType,
        body.camera === undefined ? row.camera : body.camera, body.lens === undefined ? row.lens : body.lens,
        body.estimatedDurationSeconds === undefined ? row.estimated_duration_seconds : body.estimatedDurationSeconds,
        body.status ?? row.status, body.positionOrder ?? row.position_order, json(body.metadata ?? parseJson(row.metadata_json)), row.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_shot.updated", entityType: "production_shot", entityPublicId: row.public_id, before: row, after: body });
  });
  res.json(normalize(await one(`${shotSelect} WHERE shot.id = ?`, [row.id])));
}));

router.delete("/shots/:shotId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_shots", req.params.shotId, "editor");
  if (await one("SELECT id FROM production_takes WHERE shot_id = ? AND deleted_at IS NULL LIMIT 1", [row.id])) throw conflict("Delete the takes before deleting this shot.");
  await transaction(async (connection) => {
    await query("UPDATE production_shots SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [row.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_shot.deleted", entityType: "production_shot", entityPublicId: row.public_id, before: row });
  });
  res.status(204).end();
}));

router.get("/shots/:shotId/takes", asyncHandler(async (req, res) => {
  const { row } = await productionAccess(req, "production_shots", req.params.shotId);
  const rows = await query(`${takeSelect} WHERE take_row.shot_id = ? AND take_row.deleted_at IS NULL ORDER BY take_row.take_number`, [row.id]);
  res.json({ data: rows.map(normalize) });
}));

router.post("/shots/:shotId/takes", asyncHandler(async (req, res) => {
  const { row: shot, access } = await productionAccess(req, "production_shots", req.params.shotId, "editor");
  const body = validate(takeSchema, req.body); const publicId = randomUUID();
  await transaction(async (connection) => {
    const evidence = await linkedEvidence(access.id, body.evidenceId, connection);
    await query(
      `INSERT INTO production_takes (public_id, project_id, shot_id, media_evidence_id, take_number, ltx_take_id, model_name, seed_value, prompt_text, references_json, duration_seconds, status, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId, access.id, shot.id, evidence?.id || null, body.takeNumber, body.ltxTakeId ?? null, body.model ?? null, body.seed ?? null,
        body.prompt ?? null, json(body.references), body.durationSeconds ?? null, body.status, json(body.metadata)], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_take.created", entityType: "production_take", entityPublicId: publicId, after: body });
  });
  res.status(201).json(normalize(await one(`${takeSelect} WHERE take_row.public_id = ?`, [publicId])));
}));

router.get("/takes/:takeId", asyncHandler(async (req, res) => {
  await productionAccess(req, "production_takes", req.params.takeId);
  res.json(normalize(await one(`${takeSelect} WHERE take_row.public_id = ?`, [req.params.takeId])));
}));

router.patch("/takes/:takeId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_takes", req.params.takeId, "editor");
  const body = validate(patchSchema(takeSchema), req.body);
  const expected = requestedVersion(req); if (expected && expected !== row.version) throw conflict("Take was changed by another user.", { version: row.version });
  await transaction(async (connection) => {
    const evidence = body.evidenceId === undefined ? { id: row.media_evidence_id } : await linkedEvidence(access.id, body.evidenceId, connection);
    await query(
      `UPDATE production_takes SET media_evidence_id = ?, take_number = ?, ltx_take_id = ?, model_name = ?, seed_value = ?, prompt_text = ?, references_json = ?, duration_seconds = ?, status = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [evidence?.id || null, body.takeNumber ?? row.take_number, body.ltxTakeId === undefined ? row.ltx_take_id : body.ltxTakeId,
        body.model === undefined ? row.model_name : body.model, body.seed === undefined ? row.seed_value : body.seed,
        body.prompt === undefined ? row.prompt_text : body.prompt, json(body.references ?? parseJson(row.references_json, [])),
        body.durationSeconds === undefined ? row.duration_seconds : body.durationSeconds, body.status ?? row.status,
        json(body.metadata ?? parseJson(row.metadata_json)), row.id], connection
    );
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_take.updated", entityType: "production_take", entityPublicId: row.public_id, before: row, after: body });
  });
  res.json(normalize(await one(`${takeSelect} WHERE take_row.id = ?`, [row.id])));
}));

router.delete("/takes/:takeId", asyncHandler(async (req, res) => {
  const { row, access } = await productionAccess(req, "production_takes", req.params.takeId, "editor");
  await transaction(async (connection) => {
    await query("UPDATE production_takes SET deleted_at = UTC_TIMESTAMP(3), version = version + 1 WHERE id = ?", [row.id], connection);
    await audit(connection, req, { clientId: access.client_id, projectId: access.id, action: "production_take.deleted", entityType: "production_take", entityPublicId: row.public_id, before: row });
  });
  res.status(204).end();
}));

export default router;
