import { query, one } from "./db.js";
import { notFound } from "./errors.js";

export function parseJson(value, fallback = {}) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function number(value) {
  return value == null ? null : Number(value);
}

function dateOnly(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

async function graphData(graphId, connection = null) {
  const graph = await one("SELECT * FROM graphs WHERE id = ? AND deleted_at IS NULL", [graphId], connection);
  if (!graph) throw notFound("Graph not found.");
  const nodes = await query(
    `SELECT n.*, t.public_id AS task_public_id, t.version AS task_version,
            t.start_date AS task_start_date, t.due_date AS task_due_date,
            t.projected_completion_date AS task_projected_completion_date,
            t.actual_completion_date AS task_actual_completion_date
     FROM graph_nodes n
     LEFT JOIN tasks t ON t.graph_node_id = n.id AND t.deleted_at IS NULL
     WHERE n.graph_id = ? AND n.deleted_at IS NULL ORDER BY n.id`,
    [graphId], connection
  );
  const edges = await query(
    `SELECT e.*, s.node_key AS source_key, t.node_key AS target_key
     FROM graph_edges e JOIN graph_nodes s ON s.id = e.source_node_id JOIN graph_nodes t ON t.id = e.target_node_id
     WHERE e.graph_id = ? AND e.deleted_at IS NULL ORDER BY e.id`,
    [graphId], connection
  );
  const tasteReviews = await query(
    `SELECT tr.graph_node_id, tr.public_id AS id, tr.decision, tr.comment, tr.created_at AS createdAt,
            u.public_id AS authorId, u.display_name AS authorName, u.avatar_url AS authorAvatarUrl
     FROM taste_reviews tr
     JOIN graph_nodes n ON n.id = tr.graph_node_id
     JOIN users u ON u.id = tr.author_user_id
     WHERE n.graph_id = ? AND n.deleted_at IS NULL
     ORDER BY tr.created_at DESC, tr.id DESC`,
    [graphId], connection
  );
  const reviewsByNode = new Map();
  tasteReviews.forEach((review) => {
    const reviews = reviewsByNode.get(review.graph_node_id) || [];
    reviews.push({
      id: review.id,
      decision: review.decision,
      comment: review.comment,
      createdAt: review.createdAt,
      authorId: review.authorId,
      authorName: review.authorName,
      authorAvatarUrl: review.authorAvatarUrl || null
    });
    reviewsByNode.set(review.graph_node_id, reviews);
  });
  return {
    graph,
    nodes: nodes.map((row) => ({
      ...parseJson(row.metadata_json),
      id: row.node_key,
      type: row.node_type,
      label: row.label,
      ...(row.subtitle ? { subtitle: row.subtitle } : {}),
      ...(row.status ? { status: row.status } : {}),
      ...(row.phase_key ? { phaseId: row.phase_key } : {}),
      ...(row.discipline_key ? { disciplineId: row.discipline_key } : {}),
      ...(row.position_x != null && row.position_y != null ? { position: { x: number(row.position_x), y: number(row.position_y) } } : {}),
      ...(row.progress != null ? { progress: Number(row.progress) } : {}),
      _tasteReviews: reviewsByNode.get(row.id) || [],
      ...(row.task_public_id ? {
        _taskPublicId: row.task_public_id,
        _taskVersion: row.task_version,
        startDate: dateOnly(row.task_start_date),
        dueDate: dateOnly(row.task_due_date),
        projectedCompletionDate: dateOnly(row.task_projected_completion_date),
        actualCompletionDate: dateOnly(row.task_actual_completion_date)
      } : {}),
      _publicId: row.public_id,
      _version: row.version
    })),
    edges: edges.map((row) => ({
      ...parseJson(row.metadata_json),
      id: row.edge_key,
      source: row.source_key,
      target: row.target_key,
      type: row.edge_type,
      ...(row.animated ? { animated: true } : {}),
      ...(row.blocks_taste ? { blocksTaste: true } : {}),
      ...(row.route_offset_x != null && row.route_offset_y != null ? { routeOffset: { x: number(row.route_offset_x), y: number(row.route_offset_y) } } : {}),
      _publicId: row.public_id,
      _version: row.version
    }))
  };
}

const metadataTime = (row) => parseJson(row.metadata_json).time || new Date(row.created_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

async function activityHierarchy(activity, connection = null) {
  const ancestors = [];
  let parentId = activity.parent_activity_id;
  const visited = new Set([activity.id]);
  while (parentId && ancestors.length < 32) {
    if (visited.has(parentId)) break;
    visited.add(parentId);
    const parent = await one(
      "SELECT id, public_id, activity_key, title, parent_activity_id FROM activities WHERE id = ? AND deleted_at IS NULL",
      [parentId], connection
    );
    if (!parent) break;
    ancestors.unshift({ id: parent.activity_key, publicId: parent.public_id, title: parent.title });
    parentId = parent.parent_activity_id;
  }
  return {
    parentActivityId: ancestors.at(-1)?.id || null,
    sourceTaskId: activity.source_task_public_id || null,
    sourceTaskKey: activity.source_task_key || null,
    depth: ancestors.length,
    ancestors
  };
}

export async function activityData(activity, project, connection = null) {
  const detail = await graphData(activity.detail_graph_id, connection);
  const checkpoints = await query("SELECT * FROM taste_checkpoints WHERE activity_id = ? AND deleted_at IS NULL ORDER BY position_order, id", [activity.id], connection);
  const groups = await query(
    `SELECT dg.*, assignment.node_key AS assignment_key, u.public_id AS owner_public_id
     FROM delivery_groups dg
     LEFT JOIN graph_nodes assignment ON assignment.id = dg.assignment_node_id
     LEFT JOIN users u ON u.id = dg.owner_user_id
     WHERE dg.activity_id = ? AND dg.deleted_at IS NULL ORDER BY dg.position_order, dg.id`,
    [activity.id], connection
  );
  const tasks = await query(
    `SELECT t.*, n.node_key, parent.public_id AS parent_task_public_id, parent.task_key AS parent_task_key,
            (SELECT COUNT(*) FROM tasks child WHERE child.parent_task_id = t.id AND child.deleted_at IS NULL) AS subtask_count
     FROM tasks t JOIN graph_nodes n ON n.id = t.graph_node_id
     LEFT JOIN tasks parent ON parent.id = t.parent_task_id AND parent.deleted_at IS NULL
     WHERE t.activity_id = ? AND t.deleted_at IS NULL ORDER BY t.id`,
    [activity.id], connection
  );
  const taskDetails = {};
  for (const task of tasks) {
    const assignees = await query(
      `SELECT ta.public_id AS assignment_public_id, u.public_id, u.display_name, u.job_title, u.avatar_url, ta.role_label FROM task_assignees ta JOIN users u ON u.id = ta.user_id
       WHERE ta.task_id = ? AND ta.deleted_at IS NULL AND u.deleted_at IS NULL ORDER BY ta.id`,
      [task.id], connection
    );
    const comments = await query("SELECT * FROM comments WHERE task_id = ? AND deleted_at IS NULL ORDER BY created_at", [task.id], connection);
    const evidence = await query("SELECT * FROM evidence WHERE task_id = ? AND deleted_at IS NULL AND status <> 'deleted' ORDER BY created_at", [task.id], connection);
    const logs = await query(
      `SELECT ae.*, u.display_name AS actor_name FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_user_id
       WHERE ae.project_id = ? AND ae.entity_type = 'task' AND ae.entity_public_id IN (?, ?) ORDER BY ae.created_at DESC LIMIT 50`,
      [project.id, task.public_id, task.node_key], connection
    );
    const firstAssignee = assignees[0];
    taskDetails[task.node_key] = {
      ...parseJson(task.metadata_json),
      _publicId: task.public_id,
      _version: task.version,
      parentTaskId: task.parent_task_public_id || null,
      parentTaskKey: task.parent_task_key || null,
      subtaskCount: Number(task.subtask_count || 0),
      positionOrder: Number(task.position_order || 0),
      description: task.description || "No description has been added for this activity yet.",
      assignee: firstAssignee ? { id: firstAssignee.public_id, name: firstAssignee.display_name, role: firstAssignee.role_label || firstAssignee.job_title || "Contributor", avatarUrl: firstAssignee.avatar_url || null } : { name: "Unassigned", role: "Contributor", avatarUrl: null },
      assignees: assignees.map((row) => ({ id: row.public_id, assignmentId: row.assignment_public_id, name: row.display_name, role: row.role_label || row.job_title || "Contributor", avatarUrl: row.avatar_url || null })),
      startDate: dateOnly(task.start_date),
      dueDate: dateOnly(task.due_date),
      dueDateLabel: task.due_date_label || null,
      projectedCompletionDate: dateOnly(task.projected_completion_date),
      actualCompletionDate: dateOnly(task.actual_completion_date),
      priority: task.priority,
      estimate: task.estimate_label || "Not estimated",
      discipline: task.discipline_label || "Unassigned",
      evidence: evidence.map((row) => {
        const metadata = parseJson(row.metadata_json);
        return {
          ...metadata,
          id: row.public_id,
          title: row.original_name,
          type: row.evidence_type,
          format: metadata.format || row.mime_type?.split("/").at(-1)?.toUpperCase() || "FILE",
          size: metadata.size || (row.size_bytes == null ? "—" : `${Math.max(1, Math.round(Number(row.size_bytes) / 1024))} KB`),
          date: metadata.date || metadataTime(row),
          href: `/api/v1/evidence/${row.public_id}/download`,
          _version: row.version
        };
      }),
      comments: comments.map((row) => ({
        ...parseJson(row.metadata_json), id: row.public_id, author: row.author_name || "Unknown", time: metadataTime(row), text: row.body, _version: row.version
      })),
      activityLog: logs.map((row) => {
        const after = parseJson(row.after_json);
        return { id: row.public_id, actor: row.actor_name || after.actor || "System", action: row.action, time: after.time || metadataTime(row) };
      })
    };
  }
  const activityComments = await query("SELECT * FROM comments WHERE activity_id = ? AND task_id IS NULL AND deleted_at IS NULL ORDER BY created_at", [activity.id], connection);
  const activityLogs = await query(
    `SELECT ae.*, u.display_name AS actor_name FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_user_id
     WHERE ae.project_id = ? AND ae.entity_type = 'activity' AND ae.entity_public_id IN (?, ?) ORDER BY ae.created_at DESC LIMIT 50`,
    [project.id, activity.public_id, activity.activity_key], connection
  );
  const owner = activity.owner_name ? { id: activity.owner_public_id, name: activity.owner_name } : parseJson(activity.metadata_json).owner;
  const hierarchy = await activityHierarchy(activity, connection);
  return {
    ...parseJson(activity.metadata_json),
    id: activity.activity_key,
    title: activity.title,
    ...(activity.subtitle ? { subtitle: activity.subtitle } : {}),
    ...(activity.description ? { description: activity.description } : {}),
    type: activity.activity_type,
    status: activity.status,
    parentActivityId: hierarchy.parentActivityId,
    sourceTaskId: hierarchy.sourceTaskId,
    sourceTaskKey: hierarchy.sourceTaskKey,
    hierarchy,
    owner: owner || { name: "Unassigned" },
    primaryTasteId: activity.primary_taste_key || null,
    tasteCheckpoints: checkpoints.map((row) => ({ ...parseJson(row.metadata_json), id: row.checkpoint_key, label: row.label, status: row.status, _publicId: row.public_id, _version: row.version })),
    deliveryGroups: groups.map((row) => ({
      ...parseJson(row.metadata_json),
      id: row.group_key,
      label: row.label,
      disciplineId: row.discipline_key,
      assignmentId: row.assignment_key || null,
      taskIds: tasks.filter((task) => task.delivery_group_id === row.id).map((task) => task.node_key),
      owner: { id: row.owner_public_id || undefined, name: row.owner_name || "Unassigned" },
      dueDate: row.due_date_label || "—",
      _publicId: row.public_id,
      _version: row.version
    })),
    taskDetails,
    nodes: detail.nodes,
    edges: detail.edges,
    comments: activityComments.map((row) => ({ ...parseJson(row.metadata_json), id: row.public_id, author: row.author_name || "Unknown", text: row.body, time: metadataTime(row), _version: row.version })),
    activityLog: activityLogs.map((row) => {
      const after = parseJson(row.after_json);
      return { id: row.public_id, actor: row.actor_name || after.actor || "System", action: row.action, time: after.time || metadataTime(row) };
    }),
    _publicId: activity.public_id,
    _graphId: detail.graph.public_id,
    _version: activity.version
  };
}

export async function activityDetail(projectId, identifier, connection = null) {
  const project = await one(
    "SELECT p.*, c.public_id AS client_public_id, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ? AND p.deleted_at IS NULL AND c.deleted_at IS NULL",
    [projectId], connection
  );
  if (!project) throw notFound("Project not found.");
  const internalIdentifier = typeof identifier === "number" || /^\d+$/.test(String(identifier));
  const identifierClause = internalIdentifier ? "a.id = ?" : "(a.public_id = ? OR a.activity_key = ?)";
  const identifierParameters = internalIdentifier ? [Number(identifier)] : [identifier, identifier];
  const activity = await one(
    `SELECT a.*, u.public_id AS owner_public_id, u.display_name AS owner_name,
            taste.node_key AS primary_taste_key, source_task.public_id AS source_task_public_id, source_task.task_key AS source_task_key
     FROM activities a
     LEFT JOIN users u ON u.id = a.owner_user_id
     LEFT JOIN graph_nodes taste ON taste.id = a.primary_taste_node_id
     LEFT JOIN tasks source_task ON source_task.id = a.source_task_id
     WHERE a.project_id = ? AND ${identifierClause} AND a.deleted_at IS NULL`,
    [projectId, ...identifierParameters], connection
  );
  if (!activity) throw notFound("Activity detail not found.");
  return activityData(activity, project, connection);
}

export async function projectAggregate(projectId, connection = null) {
  const project = await one(
    `SELECT p.*, c.public_id AS client_public_id, c.name AS client_name,
            owner.public_id AS owner_public_id, owner.display_name AS owner_name
     FROM projects p JOIN clients c ON c.id = p.client_id
     LEFT JOIN users owner ON owner.id = p.owner_user_id AND owner.deleted_at IS NULL
     WHERE p.id = ? AND p.deleted_at IS NULL AND c.deleted_at IS NULL`,
    [projectId], connection
  );
  if (!project) throw notFound("Project not found.");
  const phases = await query("SELECT * FROM phases WHERE project_id = ? AND deleted_at IS NULL ORDER BY position_order, id", [project.id], connection);
  const disciplines = await query("SELECT * FROM disciplines WHERE project_id = ? AND deleted_at IS NULL ORDER BY position_order, id", [project.id], connection);
  const masterGraph = await one("SELECT * FROM graphs WHERE project_id = ? AND kind = 'master' AND deleted_at IS NULL ORDER BY id LIMIT 1", [project.id], connection);
  if (!masterGraph) throw notFound("Master graph not found.");
  const master = await graphData(masterGraph.id, connection);
  const activities = await query(
    `SELECT a.*, u.public_id AS owner_public_id, u.display_name AS owner_name, taste.node_key AS primary_taste_key,
            parent.activity_key AS parent_activity_key, source_task.public_id AS source_task_public_id, source_task.task_key AS source_task_key,
            COALESCE(stats.task_count, 0) AS task_count, COALESCE(stats.completed_count, 0) AS completed_count,
            COALESCE(stats.progress_percent, 0) AS progress_percent
     FROM activities a
     LEFT JOIN users u ON u.id = a.owner_user_id
     LEFT JOIN graph_nodes taste ON taste.id = a.primary_taste_node_id
     LEFT JOIN activities parent ON parent.id = a.parent_activity_id AND parent.deleted_at IS NULL
     LEFT JOIN tasks source_task ON source_task.id = a.source_task_id AND source_task.deleted_at IS NULL
     LEFT JOIN (
       SELECT t.activity_id, COUNT(*) AS task_count,
              SUM(CASE WHEN n.progress = 100 OR n.status = 'done' THEN 1 ELSE 0 END) AS completed_count,
              ROUND(AVG(COALESCE(n.progress, 0))) AS progress_percent
       FROM tasks t JOIN graph_nodes n ON n.id = t.graph_node_id
       WHERE t.deleted_at IS NULL AND n.deleted_at IS NULL GROUP BY t.activity_id
     ) stats ON stats.activity_id = a.id
     WHERE a.project_id = ? AND a.deleted_at IS NULL ORDER BY a.id`,
    [project.id], connection
  );
  const activityIndex = Object.fromEntries(activities.map((activity) => [activity.activity_key, {
    id: activity.activity_key,
    publicId: activity.public_id,
    title: activity.title,
    subtitle: activity.subtitle,
    description: activity.description,
    type: activity.activity_type,
    status: activity.status,
    owner: activity.owner_name ? { id: activity.owner_public_id, name: activity.owner_name } : parseJson(activity.metadata_json).owner || { name: "Unassigned" },
    parentActivityId: activity.parent_activity_key || null,
    sourceTaskId: activity.source_task_public_id || null,
    sourceTaskKey: activity.source_task_key || null,
    taskCount: Number(activity.task_count),
    completedCount: Number(activity.completed_count),
    progress: Number(activity.progress_percent),
    _publicId: activity.public_id,
    _version: activity.version
  }]));
  const productionCounts = await one(
    `SELECT
       (SELECT COUNT(*) FROM production_sequences WHERE project_id = ? AND deleted_at IS NULL) AS sequences,
       (SELECT COUNT(*) FROM production_scenes WHERE project_id = ? AND deleted_at IS NULL) AS scenes,
       (SELECT COUNT(*) FROM production_shots WHERE project_id = ? AND deleted_at IS NULL) AS shots,
       (SELECT COUNT(*) FROM production_takes WHERE project_id = ? AND deleted_at IS NULL) AS takes`,
    [project.id, project.id, project.id, project.id], connection
  );
  const productionSequences = await query(
    `SELECT ps.public_id AS id, ps.sequence_key AS sequenceKey, ps.sequence_number AS number, ps.title, ps.status,
            COUNT(scene.id) AS sceneCount
     FROM production_sequences ps LEFT JOIN production_scenes scene ON scene.sequence_id = ps.id AND scene.deleted_at IS NULL
     WHERE ps.project_id = ? AND ps.deleted_at IS NULL
     GROUP BY ps.id ORDER BY ps.position_order, ps.sequence_number`,
    [project.id], connection
  );
  const settings = parseJson(master.graph.settings_json);
  return {
    project: { id: project.project_key, publicId: project.public_id, clientId: project.client_public_id, name: project.name, description: project.description, ownerUserId: project.owner_public_id, ownerName: project.owner_name, version: project.version },
    ...settings,
    phases: phases.map((row) => ({ ...parseJson(row.metadata_json), id: row.phase_key, label: row.label, start: number(row.start_percent), end: number(row.end_percent), color: row.color, textColor: row.text_color, _publicId: row.public_id, _version: row.version })),
    disciplines: disciplines.map((row) => ({ ...parseJson(row.metadata_json), id: row.discipline_key, label: row.label, icon: row.icon, color: row.color, _publicId: row.public_id, _version: row.version })),
    nodes: master.nodes,
    edges: master.edges,
    activityDetails: {},
    activityIndex,
    production: {
      counts: Object.fromEntries(Object.entries(productionCounts || {}).map(([key, value]) => [key, Number(value)])),
      sequences: productionSequences.map((row) => ({ ...row, number: Number(row.number), sceneCount: Number(row.sceneCount) }))
    },
    _graphId: master.graph.public_id,
    _version: master.graph.version
  };
}
