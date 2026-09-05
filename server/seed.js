import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { one, query, transaction } from "./db.js";
import { hashPassword } from "./security.js";

const json = (value) => value == null ? null : JSON.stringify(value);
const omit = (object, keys) => Object.fromEntries(Object.entries(object || {}).filter(([key]) => !keys.includes(key)));
const SEEDED_AVATAR_BY_NAME = {
  "Maya Cole": "/assets/avatars/ana.jpg",
  "Alex Reed": "/assets/avatars/diego.jpg",
  "Priya Shah": "/assets/avatars/giulia.jpg",
  "Lena Park": "/assets/avatars/joao.jpg",
  "Alex R.": "/assets/avatars/bruno.jpg"
};
const SEEDED_STAKEHOLDERS = [
  { name: "Helena Duarte", email: "helena.duarte@stakeholder.graphflow.local", jobTitle: "Executive Producer", avatarUrl: "/assets/avatars/camila.jpg" },
  { name: "Rafael Torres", email: "rafael.torres@stakeholder.graphflow.local", jobTitle: "Publishing Director", avatarUrl: "/assets/avatars/felipe.jpg" },
  { name: "Beatriz Lima", email: "beatriz.lima@stakeholder.graphflow.local", jobTitle: "Creative Stakeholder", avatarUrl: "/assets/avatars/ines.jpg" }
];

async function upsertUser(connection, { email, name, password = null, systemRole = "user", status = password ? "active" : "invited", mustChange = false }) {
  let user = await one("SELECT * FROM users WHERE email = ?", [email], connection);
  if (!user) {
    const result = await query(
      `INSERT INTO users (public_id, email, display_name, password_hash, system_role, status, must_change_password)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), email, name, password ? await hashPassword(password) : null, systemRole, status, mustChange], connection
    );
    user = await one("SELECT * FROM users WHERE id = ?", [result.insertId], connection);
  } else if (password && systemRole === "superadmin") {
    await query("UPDATE users SET display_name = ?, system_role = 'superadmin', status = 'active' WHERE id = ?", [name, user.id], connection);
    user = await one("SELECT * FROM users WHERE id = ?", [user.id], connection);
  }
  return user;
}

async function personUser(connection, name) {
  const slug = String(name || "contributor").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "") || "contributor";
  const user = await upsertUser(connection, { email: `${slug}@seed.graphflow.local`, name: name || "Contributor" });
  const avatarUrl = SEEDED_AVATAR_BY_NAME[name];
  if (avatarUrl && !user.avatar_url) {
    await query("UPDATE users SET avatar_url = ? WHERE id = ? AND avatar_url IS NULL", [avatarUrl, user.id], connection);
    return { ...user, avatar_url: avatarUrl };
  }
  return user;
}

async function seedStakeholderUsers(connection, client, project) {
  const password = process.env.STAKEHOLDER_PASSWORD || "";
  const passwordHash = password ? await hashPassword(password) : null;
  const stakeholders = [];
  for (const profile of SEEDED_STAKEHOLDERS) {
    let user = await one("SELECT * FROM users WHERE email = ?", [profile.email], connection);
    if (!user) {
      const inserted = await query(
        `INSERT INTO users (public_id, email, display_name, password_hash, system_role, status, must_change_password, job_title, avatar_url)
         VALUES (?, ?, ?, ?, 'user', ?, ?, ?, ?)`,
        [randomUUID(), profile.email, profile.name, passwordHash, passwordHash ? "active" : "invited", Boolean(passwordHash), profile.jobTitle, profile.avatarUrl], connection
      );
      user = await one("SELECT * FROM users WHERE id = ?", [inserted.insertId], connection);
    } else {
      await query(
        `UPDATE users SET display_name = ?, job_title = ?, avatar_url = COALESCE(avatar_url, ?),
           password_hash = COALESCE(?, password_hash), status = IF(? IS NULL, status, 'active'),
           must_change_password = IF(? IS NULL, must_change_password, TRUE), deleted_at = NULL
         WHERE id = ?`,
        [profile.name, profile.jobTitle, profile.avatarUrl, passwordHash, passwordHash, passwordHash, user.id], connection
      );
    }
    await query(
      `INSERT INTO client_memberships (public_id, client_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, 'viewer', 'active', UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE role = 'viewer', status = 'active', deleted_at = NULL`,
      [randomUUID(), client.id, user.id], connection
    );
    await query(
      `INSERT INTO project_memberships (public_id, project_id, user_id, role)
       VALUES (?, ?, ?, 'stakeholder')
       ON DUPLICATE KEY UPDATE role = 'stakeholder', deleted_at = NULL`,
      [randomUUID(), project.id, user.id], connection
    );
    stakeholders.push(profile.email);
  }
  return stakeholders;
}

async function insertGraph(connection, projectId, key, kind, name, settings, nodes, edges) {
  await query(
    `INSERT INTO graphs (public_id, project_id, graph_key, kind, name, settings_json)
     VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), settings_json = VALUES(settings_json), deleted_at = NULL`,
    [randomUUID(), projectId, key, kind, name, json(settings)], connection
  );
  const graph = await one("SELECT * FROM graphs WHERE project_id = ? AND graph_key = ?", [projectId, key], connection);
  const nodeIds = new Map();
  for (const node of nodes || []) {
    const metadata = omit(node, ["id", "type", "label", "subtitle", "status", "phaseId", "disciplineId", "position", "progress"]);
    await query(
      `INSERT INTO graph_nodes (public_id, graph_id, node_key, node_type, label, subtitle, status, phase_key, discipline_key, position_x, position_y, progress, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE node_type = VALUES(node_type), label = VALUES(label), subtitle = VALUES(subtitle), status = VALUES(status),
         phase_key = VALUES(phase_key), discipline_key = VALUES(discipline_key), position_x = VALUES(position_x), position_y = VALUES(position_y),
         progress = VALUES(progress), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
      [randomUUID(), graph.id, node.id, node.type, node.label || "Untitled", node.subtitle || null, node.status || null, node.phaseId || null,
        node.disciplineId || null, node.position?.x ?? null, node.position?.y ?? null, node.progress ?? null, json(metadata)], connection
    );
    const stored = await one("SELECT id, public_id FROM graph_nodes WHERE graph_id = ? AND node_key = ?", [graph.id, node.id], connection);
    nodeIds.set(node.id, stored);
  }
  for (const edge of edges || []) {
    const source = nodeIds.get(edge.source);
    const target = nodeIds.get(edge.target);
    if (!source || !target) continue;
    const metadata = omit(edge, ["id", "source", "target", "type", "animated", "blocksTaste", "routeOffset"]);
    await query(
      `INSERT INTO graph_edges (public_id, graph_id, edge_key, source_node_id, target_node_id, edge_type, animated, blocks_taste, route_offset_x, route_offset_y, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE source_node_id = VALUES(source_node_id), target_node_id = VALUES(target_node_id), edge_type = VALUES(edge_type),
         animated = VALUES(animated), blocks_taste = VALUES(blocks_taste), route_offset_x = VALUES(route_offset_x), route_offset_y = VALUES(route_offset_y),
         metadata_json = VALUES(metadata_json), deleted_at = NULL`,
      [randomUUID(), graph.id, edge.id, source.id, target.id, edge.type || "dependency", Boolean(edge.animated), Boolean(edge.blocksTaste),
        edge.routeOffset?.x ?? null, edge.routeOffset?.y ?? null, json(metadata)], connection
    );
  }
  return { graph, nodeIds };
}

export async function seedProjectGraph() {
  if (!config.bootstrap.email || !config.bootstrap.password) {
    throw new Error("BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD are required for db:seed.");
  }
  const source = JSON.parse(await fs.readFile(new URL("../data/project-graph.json", import.meta.url), "utf8"));
  return transaction(async (connection) => {
    const admin = await upsertUser(connection, {
      email: config.bootstrap.email,
      name: config.bootstrap.name,
      password: config.bootstrap.password,
      systemRole: "superadmin",
      status: "active",
      mustChange: true
    });
    const existingClient = await one("SELECT * FROM clients WHERE slug = 'pocket-heroes-studio'", [], connection);
    const existingProject = existingClient
      ? await one("SELECT * FROM projects WHERE client_id = ? AND project_key = ?", [existingClient.id, source.project.id], connection)
      : null;
    if (existingProject) {
      const stakeholderEmails = await seedStakeholderUsers(connection, existingClient, existingProject);
      const description = source.project.description || "Project graph imported from data/project-graph.json.";
      await query(
        `UPDATE projects
         SET description = ?, owner_user_id = ?, version = version + 1
         WHERE id = ? AND (NOT (description <=> ?) OR NOT (owner_user_id <=> ?))`,
        [description, admin.id, existingProject.id, description, admin.id], connection
      );
      return { clientPublicId: existingClient.public_id, projectPublicId: existingProject.public_id, adminEmail: admin.email, stakeholderEmails, alreadyImported: true };
    }
    await query(
      `INSERT INTO clients (public_id, slug, name, status, settings_json, created_by_user_id)
       VALUES (?, 'pocket-heroes-studio', 'Pocket Heroes Studio', 'active', ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), deleted_at = NULL`,
      [randomUUID(), json({ importedFrom: "data/project-graph.json" }), admin.id], connection
    );
    const client = await one("SELECT * FROM clients WHERE slug = 'pocket-heroes-studio'", [], connection);
    await query(
      `INSERT INTO client_memberships (public_id, client_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, 'owner', 'active', UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE role = 'owner', status = 'active', deleted_at = NULL`,
      [randomUUID(), client.id, admin.id], connection
    );
    await query(
      `INSERT INTO projects (public_id, client_id, project_key, name, description, owner_user_id, status, settings_json)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), owner_user_id = VALUES(owner_user_id), settings_json = VALUES(settings_json), deleted_at = NULL`,
      [randomUUID(), client.id, source.project.id, source.project.name,
        source.project.description || "Project graph imported from data/project-graph.json.", admin.id,
        json({ sourceVersion: 1 })], connection
    );
    const project = await one("SELECT * FROM projects WHERE client_id = ? AND project_key = ?", [client.id, source.project.id], connection);
    await query(
      `INSERT INTO project_memberships (public_id, project_id, user_id, role)
       VALUES (?, ?, ?, 'admin') ON DUPLICATE KEY UPDATE role = 'admin', deleted_at = NULL`,
      [randomUUID(), project.id, admin.id], connection
    );
    const stakeholderEmails = await seedStakeholderUsers(connection, client, project);
    for (const [index, phase] of source.phases.entries()) {
      await query(
        `INSERT INTO phases (public_id, project_id, phase_key, label, start_percent, end_percent, color, text_color, position_order, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label), start_percent = VALUES(start_percent), end_percent = VALUES(end_percent), color = VALUES(color), text_color = VALUES(text_color), position_order = VALUES(position_order), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
        [randomUUID(), project.id, phase.id, phase.label, phase.start, phase.end, phase.color || null, phase.textColor || null, index, json(omit(phase, ["id", "label", "start", "end", "color", "textColor"]))], connection
      );
    }
    for (const [index, discipline] of source.disciplines.entries()) {
      await query(
        `INSERT INTO disciplines (public_id, project_id, discipline_key, label, icon, color, position_order, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label), icon = VALUES(icon), color = VALUES(color), position_order = VALUES(position_order), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
        [randomUUID(), project.id, discipline.id, discipline.label, discipline.icon || null, discipline.color || null, index, json(omit(discipline, ["id", "label", "icon", "color"]))], connection
      );
    }
    const masterSettings = omit(source, ["project", "phases", "disciplines", "nodes", "edges", "activityDetails"]);
    const master = await insertGraph(connection, project.id, "master", "master", `${source.project.name} Master Graph`, masterSettings, source.nodes, source.edges);

    for (const activity of Object.values(source.activityDetails || {})) {
      const detail = await insertGraph(connection, project.id, `activity:${activity.id}`, "activity", activity.title, { viewMode: "deliveryBreakdown" }, activity.nodes, activity.edges);
      const sourceNode = source.nodes.find((node) => node.detailView?.activityId === activity.id || node.id === activity.sourceNodeId);
      const sourceStored = sourceNode ? master.nodeIds.get(sourceNode.id) : null;
      const primaryTaste = detail.nodeIds.get(activity.primaryTasteId);
      const owner = await personUser(connection, activity.owner?.name || "Product Architect");
      const metadata = omit(activity, ["id", "title", "subtitle", "description", "type", "status", "owner", "primaryTasteId", "tasteCheckpoints", "deliveryGroups", "taskDetails", "nodes", "edges", "comments", "activityLog"]);
      metadata.owner = activity.owner || null;
      await query(
        `INSERT INTO activities (public_id, project_id, activity_key, source_node_id, detail_graph_id, title, subtitle, description, activity_type, status, owner_user_id, primary_taste_node_id, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE source_node_id = VALUES(source_node_id), detail_graph_id = VALUES(detail_graph_id), title = VALUES(title), subtitle = VALUES(subtitle),
           description = VALUES(description), activity_type = VALUES(activity_type), status = VALUES(status), owner_user_id = VALUES(owner_user_id),
           primary_taste_node_id = VALUES(primary_taste_node_id), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
        [randomUUID(), project.id, activity.id, sourceStored?.id || null, detail.graph.id, activity.title, activity.subtitle || null, activity.description || null,
          activity.type || "masterActivity", activity.status || "todo", owner.id, primaryTaste?.id || null, json(metadata)], connection
      );
      const storedActivity = await one("SELECT * FROM activities WHERE project_id = ? AND activity_key = ?", [project.id, activity.id], connection);
      for (const [index, checkpoint] of (activity.tasteCheckpoints || []).entries()) {
        await query(
          `INSERT INTO taste_checkpoints (public_id, activity_id, checkpoint_key, label, status, position_order, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE label = VALUES(label), status = VALUES(status), position_order = VALUES(position_order), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
          [randomUUID(), storedActivity.id, checkpoint.id, checkpoint.label, checkpoint.status, index, json(omit(checkpoint, ["id", "label", "status"]))], connection
        );
      }
      const groups = new Map();
      for (const [index, group] of (activity.deliveryGroups || []).entries()) {
        const groupOwner = await personUser(connection, group.owner?.name || group.label);
        const assignment = detail.nodeIds.get(group.assignmentId);
        await query(
          `INSERT INTO delivery_groups (public_id, activity_id, group_key, label, discipline_key, assignment_node_id, owner_user_id, owner_name, due_date_label, position_order, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE label = VALUES(label), discipline_key = VALUES(discipline_key), assignment_node_id = VALUES(assignment_node_id), owner_user_id = VALUES(owner_user_id), owner_name = VALUES(owner_name), due_date_label = VALUES(due_date_label), position_order = VALUES(position_order), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
          [randomUUID(), storedActivity.id, group.id, group.label, group.disciplineId || null, assignment?.id || null, groupOwner.id, group.owner?.name || null, group.dueDate || null, index,
            json(omit(group, ["id", "label", "disciplineId", "assignmentId", "owner", "dueDate", "taskIds"]))], connection
        );
        const storedGroup = await one("SELECT * FROM delivery_groups WHERE activity_id = ? AND group_key = ?", [storedActivity.id, group.id], connection);
        groups.set(group.id, { ...storedGroup, taskIds: group.taskIds || [] });
      }
      for (const node of activity.nodes.filter(({ type }) => type === "task")) {
        const group = [...groups.values()].find((candidate) => candidate.taskIds.includes(node.id));
        const taskDetail = activity.taskDetails?.[node.id] || {};
        await query(
          `INSERT INTO tasks (public_id, activity_id, graph_node_id, delivery_group_id, task_key, description, due_date_label, priority, estimate_label, discipline_label, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE graph_node_id = VALUES(graph_node_id), delivery_group_id = VALUES(delivery_group_id), description = VALUES(description), due_date_label = VALUES(due_date_label), priority = VALUES(priority), estimate_label = VALUES(estimate_label), discipline_label = VALUES(discipline_label), metadata_json = VALUES(metadata_json), deleted_at = NULL`,
          [randomUUID(), storedActivity.id, detail.nodeIds.get(node.id).id, group?.id || null, node.id, taskDetail.description || node.description || null,
            taskDetail.dueDate || group?.due_date_label || null, taskDetail.priority || node.metadata?.priority || "Normal", taskDetail.estimate || null,
            taskDetail.discipline || null, json(omit(taskDetail, ["description", "dueDate", "priority", "estimate", "discipline", "assignee", "evidence", "comments", "activityLog"]))], connection
        );
        const task = await one("SELECT * FROM tasks WHERE activity_id = ? AND task_key = ?", [storedActivity.id, node.id], connection);
        const assigneeName = taskDetail.assignee?.name || group?.owner_name;
        if (assigneeName) {
          const assignee = await personUser(connection, assigneeName);
          await query(
            `INSERT INTO task_assignees (public_id, task_id, user_id, role_label) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE role_label = VALUES(role_label), deleted_at = NULL`,
            [randomUUID(), task.id, assignee.id, taskDetail.assignee?.role || null], connection
          );
        }
        for (const comment of taskDetail.comments || []) {
          await query(
            `INSERT IGNORE INTO comments (public_id, client_id, project_id, activity_id, task_id, author_name, body, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [comment.id || randomUUID(), client.id, project.id, storedActivity.id, task.id, comment.author || null, comment.text, json({ time: comment.time })], connection
          );
        }
        for (const item of taskDetail.evidence || []) {
          await query(
            `INSERT IGNORE INTO evidence (public_id, client_id, project_id, task_id, original_name, external_url, evidence_type, status, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'metadata_only', ?)`,
            [item.id || randomUUID(), client.id, project.id, task.id, item.title, item.href && item.href !== "#" ? item.href : null, item.type || "file", json(item)], connection
          );
        }
      }
      for (const comment of activity.comments || []) {
        await query(
          `INSERT IGNORE INTO comments (public_id, client_id, project_id, activity_id, author_name, body, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [comment.id || randomUUID(), client.id, project.id, storedActivity.id, comment.author || null, comment.text, json({ time: comment.time })], connection
        );
      }
      for (const log of activity.activityLog || []) {
        await query(
          `INSERT IGNORE INTO audit_events (public_id, client_id, project_id, action, entity_type, entity_public_id, after_json)
           VALUES (?, ?, ?, ?, 'activity', ?, ?)`,
          [log.id || randomUUID(), client.id, project.id, log.action, activity.id, json({ actor: log.actor, time: log.time })], connection
        );
      }
    }
    return { clientPublicId: client.public_id, projectPublicId: project.public_id, adminEmail: admin.email, stakeholderEmails };
  });
}
