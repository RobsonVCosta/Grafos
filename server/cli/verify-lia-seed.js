import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { activityDetail, parseJson, projectAggregate } from "../aggregate.js";
import { config } from "../config.js";
import { closePool, one, query } from "../db.js";
import { liaAccount } from "../lia-production-plan.js";

try {
  const client = await one(
    "SELECT id, public_id, slug, name FROM clients WHERE slug = ? AND deleted_at IS NULL",
    [liaAccount.client.slug]
  );
  assert.ok(client, "Aurora Synthetic Pictures was not found.");
  const project = await one(
    "SELECT id, public_id, project_key, name FROM projects WHERE client_id = ? AND project_key = ? AND deleted_at IS NULL",
    [client.id, liaAccount.project.key]
  );
  assert.ok(project, "The Lia feature-film project was not found.");

  const memberships = await query(
    `SELECT u.email, cm.role AS clientRole, pm.role AS projectRole
     FROM users u
     JOIN client_memberships cm ON cm.user_id = u.id AND cm.client_id = ? AND cm.deleted_at IS NULL
     JOIN project_memberships pm ON pm.user_id = u.id AND pm.project_id = ? AND pm.deleted_at IS NULL
     WHERE u.deleted_at IS NULL ORDER BY u.email`,
    [client.id, project.id]
  );
  assert.equal(memberships.length, liaAccount.users.length);
  for (const expectedUser of liaAccount.users) {
    const membership = memberships.find(({ email }) => email === expectedUser.email);
    assert.equal(membership?.clientRole, expectedUser.clientRole, `${expectedUser.email} has the wrong client role.`);
    assert.equal(membership?.projectRole, expectedUser.projectRole, `${expectedUser.email} has the wrong project role.`);
  }

  const overviewStartedAt = performance.now();
  const graph = await projectAggregate(project.id);
  const overviewLoadMs = Math.round(performance.now() - overviewStartedAt);
  assert.deepEqual(graph.activityDetails, {}, "The project aggregate must not eagerly embed activity details.");
  assert.deepEqual({
    phases: graph.phases.length,
    disciplines: graph.disciplines.length,
    masterNodes: graph.nodes.length,
    masterEdges: graph.edges.length,
    activities: Object.keys(graph.activityIndex).length
  }, { phases: 5, disciplines: 9, masterNodes: 23, masterEdges: 34, activities: 88 });

  const masterTastes = graph.nodes.filter(({ type }) => type === "taste");
  assert.equal(masterTastes.length, 4);
  assert.ok(masterTastes.every(({ detailView }) => detailView == null), "Taste nodes must remain decision gates.");
  for (const node of graph.nodes.filter(({ detailView }) => detailView?.enabled)) {
    assert.ok(graph.activityIndex[node.detailView.activityId], `Missing activity summary for ${node.id}.`);
  }

  const detailsStartedAt = performance.now();
  const summaries = Object.values(graph.activityIndex);
  const details = [];
  for (let offset = 0; offset < summaries.length; offset += 8) {
    details.push(...await Promise.all(summaries.slice(offset, offset + 8).map((summary) => activityDetail(project.id, summary.publicId))));
  }
  const detailsLoadMs = Math.round(performance.now() - detailsStartedAt);
  const activityDetails = Object.fromEntries(details.map((activity) => [activity.id, activity]));
  const counts = {
    phases: graph.phases.length,
    disciplines: graph.disciplines.length,
    masterNodes: graph.nodes.length,
    masterEdges: graph.edges.length,
    activities: details.length,
    tasks: details.reduce((total, activity) => total + Object.keys(activity.taskDetails).length, 0),
    detailNodes: details.reduce((total, activity) => total + activity.nodes.length, 0),
    detailEdges: details.reduce((total, activity) => total + activity.edges.length, 0)
  };
  assert.deepEqual(counts, {
    phases: 5, disciplines: 9, masterNodes: 23, masterEdges: 34,
    activities: 88, tasks: 1008, detailNodes: 1853, detailEdges: 2685
  });

  const sceneIds = Array.from({ length: 70 }, (_, index) => `scene-${String(index + 1).padStart(2, "0")}`);
  const sequenceSceneCounts = [];
  for (let sequenceNumber = 1; sequenceNumber <= 8; sequenceNumber += 1) {
    const sequenceDetail = activityDetails[`sequence-${sequenceNumber}`];
    assert.ok(sequenceDetail, `Sequence ${sequenceNumber} detail was not returned.`);
    assert.equal(sequenceDetail.hierarchy.depth, 0);
    sequenceSceneCounts.push(Object.keys(sequenceDetail.taskDetails).filter((key) => /^scene-\d+$/.test(key)).length);
  }
  assert.deepEqual(sequenceSceneCounts, [9, 8, 11, 10, 7, 7, 11, 7]);

  for (const sceneId of sceneIds) {
    const sceneDetail = activityDetails[sceneId];
    assert.ok(sceneDetail, `${sceneId} detail was not returned.`);
    assert.equal(Object.keys(sceneDetail.taskDetails).length, 12, `${sceneId} must contain twelve production tasks.`);
    assert.equal(sceneDetail.nodes.filter(({ type }) => type === "task").length, 12);
    assert.equal(sceneDetail.nodes.filter(({ type }) => type === "taste").length, 1);
    assert.equal(sceneDetail.hierarchy.depth, 1);
    assert.match(sceneDetail.parentActivityId || "", /^sequence-\d+$/);
    assert.equal(sceneDetail.sourceTaskId, activityDetails[sceneDetail.parentActivityId].taskDetails[sceneId]._publicId);
    assert.ok(Object.values(sceneDetail.taskDetails).every(({ parentTaskId }) => parentTaskId === sceneDetail.sourceTaskId));
    assert.ok(Object.values(sceneDetail.taskDetails).every(({ description, assignee }) => description?.length > 30 && assignee?.name !== "Unassigned"));
    assert.ok(Object.values(sceneDetail.taskDetails).some(({ platform, requiredManifest }) =>
      platform === "LTX" && ["scene", "shot", "take", "model", "seed", "references", "prompt", "duration", "decision"].every((key) => requiredManifest?.includes(key))
    ), `${sceneId} is missing the structured LTX generation manifest.`);
  }

  const expectedActivityPhases = {
    "project-start": "development", "production-management": "development", "story-canon": "development",
    "visual-development": "preproduction", "character-system": "preproduction", "ltx-pipeline": "preproduction",
    "post-editing": "postproduction", "post-vfx": "postproduction", "post-sound": "postproduction", "final-delivery": "delivery"
  };
  for (const activity of details) {
    const expectedPhase = /^(?:sequence|scene)-/.test(activity.id) ? "ltx-production" : expectedActivityPhases[activity.id];
    assert.ok(expectedPhase, `No production phase expectation exists for ${activity.id}.`);
    assert.ok(activity.nodes.every(({ phaseId }) => phaseId === expectedPhase), `${activity.id} contains nodes in the wrong production phase.`);
    for (const taskNode of activity.nodes.filter(({ type }) => type === "task")) {
      const outgoing = activity.edges.filter(({ source }) => source === taskNode.id);
      assert.equal(outgoing.length, 1, `${activity.id}/${taskNode.id} must have exactly one outgoing edge.`);
      assert.equal(outgoing[0].target, activity.primaryTasteId);
    }
  }

  const productionCounts = await one(
    `SELECT
      (SELECT COUNT(*) FROM production_sequences WHERE project_id = ? AND deleted_at IS NULL) AS sequences,
      (SELECT COUNT(*) FROM production_scenes WHERE project_id = ? AND deleted_at IS NULL) AS scenes,
      (SELECT COUNT(*) FROM production_shots WHERE project_id = ? AND deleted_at IS NULL) AS shots,
      (SELECT COUNT(*) FROM production_takes WHERE project_id = ? AND deleted_at IS NULL) AS takes`,
    [project.id, project.id, project.id, project.id]
  );
  const production = Object.fromEntries(Object.entries(productionCounts).map(([key, value]) => [key, Number(value)]));
  assert.deepEqual(production, { sequences: 8, scenes: 70, shots: 210, takes: 210 });

  const sequenceRows = await query(
    `SELECT sequence.id, sequence.sequence_number,
            COUNT(scene.id) AS sceneCount
     FROM production_sequences sequence
     LEFT JOIN production_scenes scene ON scene.sequence_id = sequence.id AND scene.deleted_at IS NULL
     WHERE sequence.project_id = ? AND sequence.deleted_at IS NULL
     GROUP BY sequence.id ORDER BY sequence.sequence_number`, [project.id]
  );
  assert.deepEqual(sequenceRows.map(({ sceneCount }) => Number(sceneCount)), [9, 8, 11, 10, 7, 7, 11, 7]);
  const firstScene = await one("SELECT * FROM production_scenes WHERE sequence_id = ? AND deleted_at IS NULL ORDER BY scene_number LIMIT 1", [sequenceRows[0].id]);
  const firstSceneShots = await query("SELECT * FROM production_shots WHERE scene_id = ? AND deleted_at IS NULL ORDER BY position_order", [firstScene.id]);
  assert.equal(firstSceneShots.length, 3);
  for (const shot of firstSceneShots) {
    assert.ok(shot.task_id);
    const takes = await query("SELECT * FROM production_takes WHERE shot_id = ? AND deleted_at IS NULL ORDER BY take_number", [shot.id]);
    assert.equal(takes.length, 1);
    assert.ok(takes[0].prompt_text?.length > 80);
    assert.equal(parseJson(takes[0].references_json, []).length, 3);
  }

  const evidenceCount = await one("SELECT COUNT(*) AS value FROM evidence WHERE project_id = ? AND deleted_at IS NULL", [project.id]);
  assert.equal(Number(evidenceCount.value), 7);
  const evidence = await one("SELECT original_name, storage_key, sha256, size_bytes FROM evidence WHERE project_id = ? AND deleted_at IS NULL ORDER BY id LIMIT 1", [project.id]);
  const evidencePath = path.resolve(config.uploadDir, evidence.storage_key);
  assert.ok(evidencePath.startsWith(`${config.uploadDir}${path.sep}`));
  const evidenceBytes = await fs.readFile(evidencePath);
  assert.equal(evidenceBytes.byteLength, Number(evidence.size_bytes));
  assert.equal(createHash("sha256").update(evidenceBytes).digest("hex"), evidence.sha256);

  const activeContributors = await one(
    `SELECT COUNT(DISTINCT contributor.user_id) AS value FROM (
       SELECT a.owner_user_id AS user_id FROM activities a WHERE a.project_id = ? AND a.owner_user_id IS NOT NULL AND a.deleted_at IS NULL
       UNION
       SELECT ta.user_id FROM task_assignees ta JOIN tasks t ON t.id = ta.task_id JOIN activities a ON a.id = t.activity_id
       WHERE a.project_id = ? AND ta.deleted_at IS NULL AND t.deleted_at IS NULL AND a.deleted_at IS NULL
     ) contributor`, [project.id, project.id]
  );
  assert.equal(Number(activeContributors.value), 10);

  console.log(JSON.stringify({
    ready: true,
    account: client.name,
    project: project.name,
    owner: liaAccount.users[0].email,
    members: memberships.length,
    canonicalScenes: sceneIds.length,
    masterTastes: masterTastes.length,
    activityTastes: details.length,
    activeContributors: Number(activeContributors.value),
    counts,
    production,
    loading: { overviewMs: overviewLoadMs, allDetailsMs: detailsLoadMs },
    evidence: { title: evidence.original_name, bytes: evidenceBytes.byteLength },
    tenantIsolation: "covered by integration tests"
  }, null, 2));
} finally {
  await closePool();
}
