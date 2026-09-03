import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { config } from "./config.js";
import { one, query, transaction } from "./db.js";
import { hashPassword } from "./security.js";
import { buildLiaProductionPlan } from "./lia-production-plan.js";

const json = (value) => value == null ? null : JSON.stringify(value);
const sourceDir = path.resolve(process.env.LIA_SOURCE_DIR || "/home/robson/Workspace/Lia");
const scenesFile = "Lista_de_Cenas_LIA_Reescrita.md";
const liaSeedVersion = 4;

function metadataWithout(value, fields) {
  return Object.fromEntries(Object.entries(value || {}).filter(([key]) => !fields.includes(key)));
}

function parseObject(value) {
  if (value == null) return {};
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return {}; }
}

function expectedActivityPhase(activityKey) {
  if (/^(?:sequence|scene)-/.test(activityKey)) return "ltx-production";
  return {
    "project-start": "development", "production-management": "development", "story-canon": "development",
    "visual-development": "preproduction", "character-system": "preproduction", "ltx-pipeline": "preproduction",
    "post-editing": "postproduction", "post-vfx": "postproduction", "post-sound": "postproduction",
    "final-delivery": "delivery"
  }[activityKey] || null;
}

async function backfillLiaHierarchy(connection, projectId) {
  await query(
    `UPDATE activities child
     JOIN graph_nodes source_node ON source_node.id = child.source_node_id
     JOIN graphs source_graph ON source_graph.id = source_node.graph_id
     JOIN activities parent ON parent.detail_graph_id = source_graph.id AND parent.project_id = child.project_id AND parent.deleted_at IS NULL
     LEFT JOIN tasks source_task ON source_task.graph_node_id = source_node.id AND source_task.deleted_at IS NULL
     SET child.parent_activity_id = parent.id, child.source_task_id = source_task.id
     WHERE child.project_id = ? AND child.deleted_at IS NULL`,
    [projectId], connection
  );
  await query(
    `UPDATE tasks task JOIN activities activity ON activity.id = task.activity_id
     SET task.parent_task_id = activity.source_task_id
     WHERE activity.project_id = ? AND activity.source_task_id IS NOT NULL AND task.deleted_at IS NULL`,
    [projectId], connection
  );
}

function sceneShotDefinitions(scene) {
  return [
    { suffix: "01", number: `${scene.number}.1`, title: `Estabelecimento — ${scene.title}`, type: "establishing", camera: "Plano geral controlado", lens: "24–35mm", duration: 5, description: `Estabelecer ${scene.slugline}, geografia, tempo, personagens presentes e estado visual antes da ação da cena ${scene.number}.` },
    { suffix: "02", number: `${scene.number}.2`, title: `Ação dramática — ${scene.title}`, type: "coverage", camera: "Plano médio com cobertura de ação", lens: "35–50mm", duration: 7, description: `Cobrir a ação canônica da cena ${scene.number}: ${scene.description}` },
    { suffix: "03", number: `${scene.number}.3`, title: `Reação e função — ${scene.title}`, type: "reaction", camera: "Close/reação ou insert de payoff", lens: "50–85mm", duration: 5, description: `Registrar a reação, detalhe ou transição que materializa a função dramática: ${scene.function}` }
  ];
}

async function ensureLiaProductionDomain(connection, project, plan) {
  const sequences = new Map();
  for (const sequence of plan.sequences) {
    const activity = await one("SELECT id FROM activities WHERE project_id = ? AND activity_key = ? AND deleted_at IS NULL", [project.id, `sequence-${sequence.number}`], connection);
    await query(
      `INSERT INTO production_sequences (public_id, project_id, activity_id, sequence_key, sequence_number, title, synopsis, status, position_order, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)
       ON DUPLICATE KEY UPDATE activity_id = VALUES(activity_id), title = VALUES(title), synopsis = VALUES(synopsis), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
      [randomUUID(), project.id, activity?.id || null, `sequence-${sequence.number}`, sequence.number, sequence.title, sequence.movement, sequence.number - 1,
        json({ source: "Lista_de_Cenas_LIA_Reescrita.md", platform: "LTX" })], connection
    );
    sequences.set(sequence.number, await one("SELECT * FROM production_sequences WHERE project_id = ? AND sequence_key = ?", [project.id, `sequence-${sequence.number}`], connection));
  }
  for (const scene of plan.scenes) {
    const sequence = sequences.get(scene.sequence);
    const activity = await one("SELECT id FROM activities WHERE project_id = ? AND activity_key = ? AND deleted_at IS NULL", [project.id, scene.id], connection);
    await query(
      `INSERT INTO production_scenes (public_id, project_id, sequence_id, activity_id, scene_key, scene_number, title, slugline, description, dramatic_function, status, position_order, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)
       ON DUPLICATE KEY UPDATE sequence_id = VALUES(sequence_id), activity_id = VALUES(activity_id), title = VALUES(title), slugline = VALUES(slugline),
         description = VALUES(description), dramatic_function = VALUES(dramatic_function), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
      [randomUUID(), project.id, sequence.id, activity?.id || null, scene.id, scene.number, scene.title, scene.slugline, scene.description, scene.function, scene.number - 1,
        json({ canonical: true, source: "Lista_de_Cenas_LIA_Reescrita.md" })], connection
    );
    const storedScene = await one("SELECT * FROM production_scenes WHERE project_id = ? AND scene_key = ?", [project.id, scene.id], connection);
    const ltxTask = await one(
      `SELECT task.id FROM tasks task JOIN activities activity ON activity.id = task.activity_id
       WHERE activity.project_id = ? AND task.task_key = ? AND task.deleted_at IS NULL`,
      [project.id, `${scene.id}-ltx-generation`], connection
    );
    for (const [position, shot] of sceneShotDefinitions(scene).entries()) {
      const shotKey = `${scene.id}-shot-${shot.suffix}`;
      await query(
        `INSERT INTO production_shots (public_id, project_id, scene_id, task_id, shot_key, shot_number, title, description, shot_type, camera, lens, estimated_duration_seconds, status, position_order, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?)
         ON DUPLICATE KEY UPDATE task_id = VALUES(task_id), title = VALUES(title), description = VALUES(description), shot_type = VALUES(shot_type), camera = VALUES(camera),
           lens = VALUES(lens), estimated_duration_seconds = VALUES(estimated_duration_seconds), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
        [randomUUID(), project.id, storedScene.id, ltxTask?.id || null, shotKey, shot.number, shot.title, shot.description, shot.type, shot.camera, shot.lens, shot.duration,
          position, json({ platform: "LTX", sceneNumber: scene.number, coverageRole: shot.type })], connection
      );
      const storedShot = await one("SELECT * FROM production_shots WHERE scene_id = ? AND shot_key = ?", [storedScene.id, shotKey], connection);
      await query(
        `INSERT INTO production_takes (public_id, project_id, shot_id, take_number, prompt_text, references_json, duration_seconds, status, metadata_json)
         VALUES (?, ?, ?, 1, ?, ?, ?, 'planned', ?)
         ON DUPLICATE KEY UPDATE prompt_text = VALUES(prompt_text), references_json = VALUES(references_json), duration_seconds = VALUES(duration_seconds), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
        [randomUUID(), project.id, storedShot.id,
          `${shot.description} Preservar as referências aprovadas de personagem, ambiente e props. ${scene.slugline}.`,
          json([`scene:${scene.id}`, `environment:${scene.slugline}`, "visual-bible:approved"]), shot.duration,
          json({ platform: "LTX", scene: scene.id, shot: shotKey, manifestStatus: "planned" })], connection
      );
    }
  }
}

async function upgradeExistingLiaProduction(connection, client, project, plan) {
  const settings = parseObject(project.settings_json);
  const executive = await one("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", [plan.account.users[0].email], connection);
  if (!executive) throw new Error("The Lia executive producer account is missing.");
  await query(
    `UPDATE projects
     SET description = ?, owner_user_id = ?, version = version + 1
     WHERE id = ? AND (NOT (description <=> ?) OR NOT (owner_user_id <=> ?))`,
    [plan.account.project.description, executive.id, project.id, plan.account.project.description, executive.id], connection
  );
  if (Number(settings.liaProductionSeedVersion || 0) >= liaSeedVersion) return false;

  await query(
    "UPDATE activities SET owner_user_id = ?, version = version + 1 WHERE project_id = ? AND activity_key IN ('project-start', 'final-delivery') AND owner_user_id <> ? AND deleted_at IS NULL",
    [executive.id, project.id, executive.id], connection
  );
  const executiveTaskKeys = ["charter-scope", "budget-capacity", "rights-ai-policy", "delivery-credits-legal", "delivery-packages"];
  const executiveTasks = await query(
    `SELECT t.id FROM tasks t JOIN activities a ON a.id = t.activity_id
     WHERE a.project_id = ? AND t.task_key IN (${executiveTaskKeys.map(() => "?").join(",")})
       AND t.deleted_at IS NULL AND a.deleted_at IS NULL`,
    [project.id, ...executiveTaskKeys], connection
  );
  for (const task of executiveTasks) {
    const assignment = await one("SELECT id FROM task_assignees WHERE task_id = ? AND user_id = ? AND deleted_at IS NULL", [task.id, executive.id], connection);
    if (!assignment) {
      await query(
        "INSERT INTO task_assignees (public_id, task_id, user_id, role_label) VALUES (?, ?, ?, 'Executive approval')",
        [randomUUID(), task.id, executive.id], connection
      );
    }
  }

  const activities = await query("SELECT activity_key, detail_graph_id FROM activities WHERE project_id = ? AND deleted_at IS NULL", [project.id], connection);
  for (const activity of activities) {
    const phaseId = expectedActivityPhase(activity.activity_key);
    if (phaseId) await query("UPDATE graph_nodes SET phase_key = ?, version = version + 1 WHERE graph_id = ? AND (phase_key IS NULL OR phase_key <> ?) AND deleted_at IS NULL", [phaseId, activity.detail_graph_id, phaseId], connection);
  }

  await syncExistingProductionPlan(connection, project, plan);
  await backfillLiaHierarchy(connection, project.id);
  await ensureLiaProductionDomain(connection, project, plan);

  settings.liaProductionSeedVersion = liaSeedVersion;
  await query("UPDATE projects SET settings_json = ?, version = version + 1 WHERE id = ?", [json(settings), project.id], connection);
  await query(
    `INSERT INTO audit_events (public_id, client_id, project_id, actor_user_id, action, entity_type, entity_public_id, after_json)
     VALUES (?, ?, ?, ?, 'lia.production_seed_upgraded', 'project', ?, ?)`,
    [randomUUID(), client.id, project.id, executive.id, project.public_id, json({
      version: liaSeedVersion,
      executiveAssignments: executiveTaskKeys,
      productionDomain: { sequences: plan.sequences.length, scenes: plan.scenes.length, shots: plan.scenes.length * 3, takes: plan.scenes.length * 3 }
    })], connection
  );
  return true;
}

async function upsertLiaUser(connection, member, password) {
  let user = await one("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", [member.email], connection);
  if (!user) {
    const inserted = await query(
      `INSERT INTO users (public_id, email, display_name, password_hash, system_role, status, must_change_password)
       VALUES (?, ?, ?, ?, 'user', 'active', TRUE)`,
      [randomUUID(), member.email, member.name, await hashPassword(password)], connection
    );
    user = await one("SELECT * FROM users WHERE id = ?", [inserted.insertId], connection);
  }
  return user;
}

async function insertGraph(connection, projectId, definition) {
  const inserted = await query(
    "INSERT INTO graphs (public_id, project_id, graph_key, kind, name, settings_json) VALUES (?, ?, ?, ?, ?, ?)",
    [randomUUID(), projectId, definition.graphKey, definition.kind, definition.name, json(definition.settings || {})], connection
  );
  const graph = await one("SELECT * FROM graphs WHERE id = ?", [inserted.insertId], connection);
  const nodes = new Map();
  for (const node of definition.nodes) {
    const nodeMetadata = metadataWithout(node, ["id", "type", "label", "subtitle", "status", "phaseId", "disciplineId", "position", "progress"]);
    const result = await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, status, phase_key, discipline_key, position_x, position_y, progress, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), graph.id, node.id, node.type, node.label, node.subtitle || null, node.status || null, node.phaseId || null,
        node.disciplineId || null, node.position?.x ?? null, node.position?.y ?? null, node.progress ?? null, json(nodeMetadata)], connection
    );
    nodes.set(node.id, await one("SELECT * FROM graph_nodes WHERE id = ?", [result.insertId], connection));
  }
  for (const edge of definition.edges) {
    const edgeMetadata = metadataWithout(edge, ["id", "source", "target", "type", "animated", "blocksTaste", "routeOffset"]);
    await query(
      `INSERT INTO graph_edges (public_id, graph_id, edge_key, source_node_id, target_node_id, edge_type, animated, blocks_taste, route_offset_x, route_offset_y, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), graph.id, edge.id, nodes.get(edge.source).id, nodes.get(edge.target).id, edge.type || "dependency", Boolean(edge.animated),
        Boolean(edge.blocksTaste), edge.routeOffset?.x ?? null, edge.routeOffset?.y ?? null, json(edgeMetadata)], connection
    );
  }
  return { ...graph, nodes };
}

async function syncGraphDefinition(connection, projectId, definition) {
  const graph = await one(
    "SELECT * FROM graphs WHERE project_id = ? AND graph_key = ? AND deleted_at IS NULL",
    [projectId, definition.graphKey], connection
  );
  if (!graph) throw new Error(`Missing Lia graph ${definition.graphKey} during upgrade.`);
  await query(
    "UPDATE graphs SET name = ?, settings_json = ?, version = version + 1 WHERE id = ?",
    [definition.name, json(definition.settings || parseObject(graph.settings_json)), graph.id], connection
  );

  for (const node of definition.nodes) {
    const metadata = metadataWithout(node, ["id", "type", "label", "subtitle", "status", "phaseId", "disciplineId", "position", "progress"]);
    await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, status, phase_key, discipline_key, position_x, position_y, progress, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE node_type = VALUES(node_type), label = VALUES(label), subtitle = VALUES(subtitle), status = VALUES(status),
         phase_key = VALUES(phase_key), discipline_key = VALUES(discipline_key), position_x = VALUES(position_x), position_y = VALUES(position_y),
         progress = VALUES(progress), metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
      [randomUUID(), graph.id, node.id, node.type, node.label, node.subtitle || null, node.status || null, node.phaseId || null,
        node.disciplineId || null, node.position?.x ?? null, node.position?.y ?? null, node.progress ?? null, json(metadata)], connection
    );
  }
  const storedNodes = await query("SELECT * FROM graph_nodes WHERE graph_id = ? AND deleted_at IS NULL", [graph.id], connection);
  const nodes = new Map(storedNodes.map((node) => [node.node_key, node]));

  for (const edge of definition.edges) {
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) throw new Error(`Missing endpoint for Lia edge ${definition.graphKey}/${edge.id}.`);
    const metadata = metadataWithout(edge, ["id", "source", "target", "type", "animated", "blocksTaste", "routeOffset"]);
    await query(
      `INSERT INTO graph_edges (public_id, graph_id, edge_key, source_node_id, target_node_id, edge_type, animated, blocks_taste, route_offset_x, route_offset_y, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE source_node_id = VALUES(source_node_id), target_node_id = VALUES(target_node_id), edge_type = VALUES(edge_type),
         animated = VALUES(animated), blocks_taste = VALUES(blocks_taste), route_offset_x = VALUES(route_offset_x),
         route_offset_y = VALUES(route_offset_y), metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
      [randomUUID(), graph.id, edge.id, source.id, target.id, edge.type || "dependency", Boolean(edge.animated), Boolean(edge.blocksTaste),
        edge.routeOffset?.x ?? null, edge.routeOffset?.y ?? null, json(metadata)], connection
    );
  }
  return { ...graph, nodes };
}

async function syncExistingProductionPlan(connection, project, plan) {
  const userRows = await query(
    `SELECT u.* FROM users u
     JOIN project_memberships pm ON pm.user_id = u.id
     WHERE pm.project_id = ? AND pm.deleted_at IS NULL AND u.deleted_at IS NULL`,
    [project.id], connection
  );
  const users = new Map(userRows.map((user) => [user.email, user]));
  const owner = users.get(plan.account.users[0].email);
  if (!owner) throw new Error("The Lia owner is missing during production-plan upgrade.");

  const graphs = new Map();
  graphs.set("master", await syncGraphDefinition(connection, project.id, { ...plan.master, kind: "master" }));
  for (const activity of plan.activities) {
    graphs.set(activity.graphKey, await syncGraphDefinition(connection, project.id, {
      graphKey: activity.graphKey,
      name: `${activity.title} Detail`,
      settings: { viewMode: "deliveryBreakdown" },
      nodes: activity.nodes,
      edges: activity.edges
    }));
  }

  for (const activity of plan.activities) {
    const storedActivity = await one(
      "SELECT * FROM activities WHERE project_id = ? AND activity_key = ? AND deleted_at IS NULL",
      [project.id, activity.key], connection
    );
    if (!storedActivity) throw new Error(`Missing Lia activity ${activity.key} during upgrade.`);
    const sourceGraph = graphs.get(activity.sourceGraphKey);
    const detailGraph = graphs.get(activity.graphKey);
    const sourceNode = sourceGraph?.nodes.get(activity.sourceNodeKey);
    const primaryTaste = detailGraph?.nodes.get(activity.primaryTasteId);
    const activityOwner = users.get(activity.ownerEmail) || owner;
    if (!sourceNode || !primaryTaste) throw new Error(`Missing Lia activity nodes for ${activity.key} during upgrade.`);
    await query(
      `UPDATE activities SET source_node_id = ?, detail_graph_id = ?, title = ?, description = ?, activity_type = ?, status = ?,
       owner_user_id = ?, primary_taste_node_id = ?, metadata_json = ?, version = version + 1 WHERE id = ?`,
      [sourceNode.id, detailGraph.id, activity.title, activity.description, sourceNode.node_type === "task" ? "taskActivity" : activity.type,
        activity.status, activityOwner.id, primaryTaste.id,
        json({ sourceNodeId: activity.sourceNodeKey, sourceGraphId: sourceGraph.public_id, owner: { id: activityOwner.public_id, name: activityOwner.display_name }, platform: "LTX" }),
        storedActivity.id], connection
    );

    for (const checkpoint of activity.checkpoints) {
      await query(
        `INSERT INTO taste_checkpoints (public_id, activity_id, checkpoint_key, label, status, position_order, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label), status = VALUES(status), position_order = VALUES(position_order),
           metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
        [randomUUID(), storedActivity.id, checkpoint.id, checkpoint.label, checkpoint.status, checkpoint.order,
          json({ acceptance: "Director and discipline owners approve the gate." })], connection
      );
    }

    const groups = new Map();
    for (const deliveryGroup of activity.deliveryGroups) {
      const groupOwner = users.get(deliveryGroup.ownerEmail) || owner;
      const assignment = detailGraph.nodes.get(deliveryGroup.assignmentId);
      await query(
        `INSERT INTO delivery_groups (public_id, activity_id, group_key, label, discipline_key, assignment_node_id, owner_user_id, owner_name, due_date_label, position_order, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label), discipline_key = VALUES(discipline_key), assignment_node_id = VALUES(assignment_node_id),
           owner_user_id = VALUES(owner_user_id), owner_name = VALUES(owner_name), due_date_label = VALUES(due_date_label),
           position_order = VALUES(position_order), metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
        [randomUUID(), storedActivity.id, deliveryGroup.id, deliveryGroup.label, deliveryGroup.disciplineId, assignment.id, groupOwner.id,
          groupOwner.display_name, deliveryGroup.dueDate, deliveryGroup.order, json({ platform: "LTX" })], connection
      );
      groups.set(deliveryGroup.id, await one(
        "SELECT * FROM delivery_groups WHERE activity_id = ? AND group_key = ? AND deleted_at IS NULL",
        [storedActivity.id, deliveryGroup.id], connection
      ));
    }

    for (const item of activity.tasks) {
      const groupDefinition = activity.deliveryGroups.find(({ taskIds }) => taskIds.includes(item.id));
      const storedGroup = groups.get(groupDefinition.id);
      const node = detailGraph.nodes.get(item.id);
      const assignee = users.get(item.assigneeEmail) || owner;
      await query(
        `INSERT INTO tasks (public_id, activity_id, graph_node_id, delivery_group_id, task_key, description, due_date_label, priority, estimate_label, discipline_label, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, 'Planejado', ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE graph_node_id = VALUES(graph_node_id), delivery_group_id = VALUES(delivery_group_id), description = VALUES(description),
           due_date_label = VALUES(due_date_label), priority = VALUES(priority), estimate_label = VALUES(estimate_label),
           discipline_label = VALUES(discipline_label), metadata_json = VALUES(metadata_json), deleted_at = NULL, version = version + 1`,
        [randomUUID(), storedActivity.id, node.id, storedGroup.id, item.id, item.description, item.priority, item.estimate,
          plan.disciplines.find(({ id }) => id === item.disciplineId)?.label || item.disciplineId,
          json({ ...item.metadata, sourceFiles: item.evidenceFiles, platform: item.disciplineId === "ltx" ? "LTX" : undefined })], connection
      );
      const storedTask = await one(
        "SELECT * FROM tasks WHERE activity_id = ? AND task_key = ? AND deleted_at IS NULL",
        [storedActivity.id, item.id], connection
      );
      await query("UPDATE task_assignees SET deleted_at = UTC_TIMESTAMP(3) WHERE task_id = ? AND deleted_at IS NULL", [storedTask.id], connection);
      await query(
        `INSERT INTO task_assignees (public_id, task_id, user_id, role_label)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE role_label = VALUES(role_label), deleted_at = NULL`,
        [randomUUID(), storedTask.id, assignee.id, item.assigneeRole || assignee.display_name], connection
      );
    }
  }
}

function mimeType(fileName) {
  if (fileName.endsWith(".md")) return "text/markdown";
  if (fileName.endsWith(".fountain")) return "text/plain";
  if (fileName.endsWith(".odt")) return "application/vnd.oasis.opendocument.text";
  return "application/octet-stream";
}

async function attachEvidence(connection, { client, project, task, user, fileName, copiedFiles }) {
  const source = path.resolve(sourceDir, fileName);
  if (!source.startsWith(`${sourceDir}${path.sep}`)) throw new Error(`Invalid Lia evidence path: ${fileName}`);
  const data = await fs.readFile(source);
  const publicId = randomUUID();
  const storageKey = path.join(String(client.id), String(project.id), `${publicId}${path.extname(fileName).toLowerCase()}`);
  const destination = path.resolve(config.uploadDir, storageKey);
  if (!destination.startsWith(`${config.uploadDir}${path.sep}`)) throw new Error(`Invalid upload destination for ${fileName}`);
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o750 });
  await fs.writeFile(destination, data, { mode: 0o640 });
  copiedFiles.push(destination);
  await query(
    `INSERT INTO evidence (public_id, client_id, project_id, task_id, uploaded_by_user_id, storage_key, original_name, mime_type, size_bytes, sha256, evidence_type, status, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'file', 'available', ?)`,
    [publicId, client.id, project.id, task.id, user.id, storageKey, fileName, mimeType(fileName), data.byteLength,
      createHash("sha256").update(data).digest("hex"), json({ importedFrom: source, canonicalSource: true })], connection
  );
}

async function currentCounts(connection, projectId) {
  const [graphs, nodes, edges, activities, tasks, checkpoints, groups, evidence, sequences, scenes, shots, takes] = await Promise.all([
    one("SELECT COUNT(*) AS value FROM graphs WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM graph_nodes n JOIN graphs g ON g.id = n.graph_id WHERE g.project_id = ? AND n.deleted_at IS NULL AND g.deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM graph_edges e JOIN graphs g ON g.id = e.graph_id WHERE g.project_id = ? AND e.deleted_at IS NULL AND g.deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM activities WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM tasks t JOIN activities a ON a.id = t.activity_id WHERE a.project_id = ? AND t.deleted_at IS NULL AND a.deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM taste_checkpoints tc JOIN activities a ON a.id = tc.activity_id WHERE a.project_id = ? AND tc.deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM delivery_groups dg JOIN activities a ON a.id = dg.activity_id WHERE a.project_id = ? AND dg.deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM evidence WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM production_sequences WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM production_scenes WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM production_shots WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection),
    one("SELECT COUNT(*) AS value FROM production_takes WHERE project_id = ? AND deleted_at IS NULL", [projectId], connection)
  ]);
  return Object.fromEntries(Object.entries({ graphs, nodes, edges, activities, tasks, checkpoints, groups, evidence, sequences, scenes, shots, takes })
    .map(([key, row]) => [key, Number(row.value)]));
}

export async function seedLiaProduction({ ownerPassword, teamPassword }) {
  if (!ownerPassword || ownerPassword.length < 12) throw new Error("LIA_OWNER_PASSWORD must contain at least 12 characters.");
  if (!teamPassword || teamPassword.length < 12) throw new Error("LIA_TEAM_PASSWORD must contain at least 12 characters.");
  const sceneMarkdown = await fs.readFile(path.join(sourceDir, scenesFile), "utf8");
  const plan = buildLiaProductionPlan(sceneMarkdown);
  const copiedFiles = [];
  try {
    return await transaction(async (connection) => {
      const existingClient = await one("SELECT * FROM clients WHERE slug = ? AND deleted_at IS NULL", [plan.account.client.slug], connection);
      const existingProject = existingClient
        ? await one("SELECT * FROM projects WHERE client_id = ? AND project_key = ? AND deleted_at IS NULL", [existingClient.id, plan.account.project.key], connection)
        : null;
      if (existingProject) {
        const upgraded = await upgradeExistingLiaProduction(connection, existingClient, existingProject, plan);
        return {
          alreadyImported: true,
          upgraded,
          clientId: existingClient.public_id,
          projectId: existingProject.public_id,
          counts: await currentCounts(connection, existingProject.id),
          ownerEmail: plan.account.users[0].email,
          teamEmails: plan.account.users.slice(1).map(({ email }) => email)
        };
      }

      const users = new Map();
      for (const [index, member] of plan.account.users.entries()) {
        users.set(member.email, await upsertLiaUser(connection, member, index === 0 ? ownerPassword : teamPassword));
      }
      const owner = users.get(plan.account.users[0].email);
      const clientInsert = await query(
        "INSERT INTO clients (public_id, slug, name, status, settings_json, created_by_user_id) VALUES (?, ?, ?, 'active', ?, ?)",
        [randomUUID(), plan.account.client.slug, plan.account.client.name, json(plan.account.client.settings), owner.id], connection
      );
      const client = await one("SELECT * FROM clients WHERE id = ?", [clientInsert.insertId], connection);
      const projectInsert = await query(
        "INSERT INTO projects (public_id, client_id, project_key, name, description, owner_user_id, status, settings_json) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)",
        [randomUUID(), client.id, plan.account.project.key, plan.account.project.name,
          plan.account.project.description, owner.id,
          json({ ...plan.account.project.settings, liaProductionSeedVersion: liaSeedVersion })], connection
      );
      const project = await one("SELECT * FROM projects WHERE id = ?", [projectInsert.insertId], connection);

      for (const member of plan.account.users) {
        const user = users.get(member.email);
        await query(
          `INSERT INTO client_memberships (public_id, client_id, user_id, role, status, joined_at)
           VALUES (?, ?, ?, ?, 'active', UTC_TIMESTAMP(3))`,
          [randomUUID(), client.id, user.id, member.clientRole], connection
        );
        await query(
          "INSERT INTO project_memberships (public_id, project_id, user_id, role) VALUES (?, ?, ?, ?)",
          [randomUUID(), project.id, user.id, member.projectRole], connection
        );
      }

      for (const [index, phase] of plan.phases.entries()) {
        await query(
          `INSERT INTO phases (public_id, project_id, phase_key, label, start_percent, end_percent, color, text_color, position_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), project.id, phase.id, phase.label, phase.start, phase.end, phase.color, phase.textColor, index], connection
        );
      }
      for (const [index, discipline] of plan.disciplines.entries()) {
        await query(
          `INSERT INTO disciplines (public_id, project_id, discipline_key, label, icon, color, position_order)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), project.id, discipline.id, discipline.label, discipline.icon, discipline.color, index], connection
        );
      }

      const graphs = new Map();
      graphs.set("master", await insertGraph(connection, project.id, { ...plan.master, kind: "master" }));
      for (const activity of plan.activities) {
        graphs.set(activity.graphKey, await insertGraph(connection, project.id, {
          graphKey: activity.graphKey, kind: "activity", name: `${activity.title} Detail`, settings: { viewMode: "deliveryBreakdown" },
          nodes: activity.nodes, edges: activity.edges
        }));
      }

      const activities = new Map();
      for (const activity of plan.activities) {
        const sourceGraph = graphs.get(activity.sourceGraphKey);
        const detailGraph = graphs.get(activity.graphKey);
        const sourceNode = sourceGraph?.nodes.get(activity.sourceNodeKey);
        const primaryTaste = detailGraph.nodes.get(activity.primaryTasteId);
        if (!sourceNode) throw new Error(`Missing source ${activity.sourceGraphKey}/${activity.sourceNodeKey} for ${activity.key}.`);
        const ownerUser = users.get(activity.ownerEmail) || owner;
        const inserted = await query(
          `INSERT INTO activities (public_id, project_id, activity_key, source_node_id, detail_graph_id, title, subtitle, description, activity_type, status, owner_user_id, primary_taste_node_id, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [randomUUID(), project.id, activity.key, sourceNode.id, detailGraph.id, activity.title, "Lia production activity", activity.description,
            sourceNode.node_type === "task" ? "taskActivity" : activity.type, activity.status, ownerUser.id, primaryTaste.id,
            json({ sourceNodeId: activity.sourceNodeKey, sourceGraphId: sourceGraph.public_id, owner: { id: ownerUser.public_id, name: ownerUser.display_name }, platform: "LTX" })], connection
        );
        activities.set(activity.key, await one("SELECT * FROM activities WHERE id = ?", [inserted.insertId], connection));
      }

      for (const activity of plan.activities) {
        const storedActivity = activities.get(activity.key);
        const detailGraph = graphs.get(activity.graphKey);
        for (const checkpoint of activity.checkpoints) {
          await query(
            `INSERT INTO taste_checkpoints (public_id, activity_id, checkpoint_key, label, status, position_order, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [randomUUID(), storedActivity.id, checkpoint.id, checkpoint.label, checkpoint.status, checkpoint.order, json({ acceptance: "Director and discipline owners approve the gate." })], connection
          );
        }
        const groups = new Map();
        for (const deliveryGroup of activity.deliveryGroups) {
          const groupOwner = users.get(deliveryGroup.ownerEmail) || owner;
          const assignment = detailGraph.nodes.get(deliveryGroup.assignmentId);
          const inserted = await query(
            `INSERT INTO delivery_groups (public_id, activity_id, group_key, label, discipline_key, assignment_node_id, owner_user_id, owner_name, due_date_label, position_order, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [randomUUID(), storedActivity.id, deliveryGroup.id, deliveryGroup.label, deliveryGroup.disciplineId, assignment.id, groupOwner.id,
              groupOwner.display_name, deliveryGroup.dueDate, deliveryGroup.order, json({ platform: "LTX" })], connection
          );
          groups.set(deliveryGroup.id, await one("SELECT * FROM delivery_groups WHERE id = ?", [inserted.insertId], connection));
        }
        for (const item of activity.tasks) {
          const groupDefinition = activity.deliveryGroups.find(({ taskIds }) => taskIds.includes(item.id));
          const storedGroup = groups.get(groupDefinition.id);
          const node = detailGraph.nodes.get(item.id);
          const assignee = users.get(item.assigneeEmail) || owner;
          const inserted = await query(
            `INSERT INTO tasks (public_id, activity_id, graph_node_id, delivery_group_id, task_key, description, due_date_label, priority, estimate_label, discipline_label, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, 'Planejado', ?, ?, ?, ?)`,
            [randomUUID(), storedActivity.id, node.id, storedGroup.id, item.id, item.description, item.priority, item.estimate,
              plan.disciplines.find(({ id }) => id === item.disciplineId)?.label || item.disciplineId,
              json({ ...item.metadata, sourceFiles: item.evidenceFiles, platform: item.disciplineId === "ltx" ? "LTX" : undefined })], connection
          );
          const storedTask = await one("SELECT * FROM tasks WHERE id = ?", [inserted.insertId], connection);
          await query(
            "INSERT INTO task_assignees (public_id, task_id, user_id, role_label) VALUES (?, ?, ?, ?)",
            [randomUUID(), storedTask.id, assignee.id, item.assigneeRole || assignee.display_name], connection
          );
          for (const fileName of item.evidenceFiles) {
            await attachEvidence(connection, { client, project, task: storedTask, user: assignee, fileName, copiedFiles });
          }
        }
        await query(
          `INSERT INTO audit_events (public_id, client_id, project_id, actor_user_id, action, entity_type, entity_public_id, after_json)
           VALUES (?, ?, ?, ?, 'lia.activity_planned', 'activity', ?, ?)`,
          [randomUUID(), client.id, project.id, owner.id, storedActivity.public_id, json({ title: activity.title, taskCount: activity.tasks.length, platform: "LTX" })], connection
        );
      }
      await backfillLiaHierarchy(connection, project.id);
      await ensureLiaProductionDomain(connection, project, plan);
      await query(
        `INSERT INTO audit_events (public_id, client_id, project_id, actor_user_id, action, entity_type, entity_public_id, after_json)
         VALUES (?, ?, ?, ?, 'lia.production_seeded', 'project', ?, ?)`,
        [randomUUID(), client.id, project.id, owner.id, project.public_id, json({
          sourceDir,
          scenes: plan.scenes.length,
          activities: plan.activities.length,
          productionDomain: { sequences: plan.sequences.length, scenes: plan.scenes.length, shots: plan.scenes.length * 3, takes: plan.scenes.length * 3 }
        })], connection
      );

      return {
        alreadyImported: false,
        clientId: client.public_id,
        projectId: project.public_id,
        ownerEmail: plan.account.users[0].email,
        teamEmails: plan.account.users.slice(1).map(({ email }) => email),
        counts: await currentCounts(connection, project.id)
      };
    });
  } catch (error) {
    await Promise.all(copiedFiles.map((file) => fs.unlink(file).catch(() => {})));
    throw error;
  }
}
