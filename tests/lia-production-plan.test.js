import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { buildLiaProductionPlan } from "../server/lia-production-plan.js";
import { activityGraphData } from "../js/DeliveryData.js";
import { GraphValidator } from "../js/GraphValidator.js";

const sourcePath = path.resolve(process.env.LIA_SOURCE_DIR || "/home/robson/Workspace/Lia", "Lista_de_Cenas_LIA_Reescrita.md");
let source = null;
try { source = await fs.readFile(sourcePath, "utf8"); } catch {}

test("the Lia plan preserves all canonical scenes and sequences", { skip: !source }, () => {
  const plan = buildLiaProductionPlan(source);
  assert.equal(plan.sequences.length, 8);
  assert.deepEqual(plan.sequences.map(({ number }) => number), Array.from({ length: 8 }, (_, index) => index + 1));
  assert.equal(plan.scenes.length, 70);
  assert.deepEqual(plan.scenes.map(({ number }) => number), Array.from({ length: 70 }, (_, index) => index + 1));
  assert.deepEqual(
    Array.from({ length: 8 }, (_, index) => plan.scenes.filter(({ sequence }) => sequence === index + 1).length),
    [9, 8, 11, 10, 7, 7, 11, 7]
  );
  assert.equal(new Set(plan.scenes.map(({ id }) => id)).size, 70);
});

test("the Lia production graph covers every workstream, Taste gate and scene detail", { skip: !source }, () => {
  const plan = buildLiaProductionPlan(source);
  assert.deepEqual(
    { users: plan.account.users.length, phases: plan.phases.length, disciplines: plan.disciplines.length, masterNodes: plan.master.nodes.length, masterEdges: plan.master.edges.length },
    { users: 10, phases: 5, disciplines: 9, masterNodes: 23, masterEdges: 34 }
  );
  assert.equal(plan.activities.length, 88);
  assert.equal(plan.activities.reduce((total, activity) => total + activity.tasks.length, 0), 1008);
  assert.equal(plan.activities.reduce((total, activity) => total + activity.nodes.length, 0), 1853);
  assert.equal(plan.activities.reduce((total, activity) => total + activity.edges.length, 0), 2685);
  assert.equal(new Set(plan.activities.map(({ key }) => key)).size, plan.activities.length);

  const activities = new Map(plan.activities.map((activity) => [activity.key, activity]));
  const executiveEmail = plan.account.users[0].email;
  assert.equal(activities.get("project-start").ownerEmail, executiveEmail);
  assert.equal(activities.get("final-delivery").ownerEmail, executiveEmail);
  assert.deepEqual(
    ["charter-scope", "budget-capacity", "rights-ai-policy", "delivery-credits-legal", "delivery-packages"].map((taskId) =>
      plan.activities.flatMap(({ tasks }) => tasks).find(({ id }) => id === taskId)?.assigneeEmail
    ),
    Array(5).fill(executiveEmail)
  );
  plan.master.nodes.forEach((node) => {
    if (["branch", "milestone", "taste"].includes(node.type)) assert.equal(node.detailView, undefined);
    else assert.ok(activities.has(node.detailView.activityId), `Missing detail for ${node.id}`);
  });
  assert.ok(plan.master.nodes.filter(({ id }) => id.startsWith("sequence-")).every(({ type }) => type === "task"));
  assert.equal(plan.master.nodes.find(({ id }) => id === "final-delivery").type, "task");
  const release = plan.master.nodes.find(({ id }) => id === "release-lia");
  assert.equal(release.type, "milestone");
  assert.equal(release.label, "RELEASE — LIA 1.0");
  assert.equal(release.detailView, undefined);
  plan.scenes.forEach((scene) => {
    const detail = activities.get(scene.id);
    assert.equal(detail.sourceGraphKey, `activity:sequence-${scene.sequence}`);
    assert.equal(detail.tasks.length, 12);
    assert.deepEqual(new Set(detail.tasks.map(({ disciplineId }) => disciplineId)), new Set(plan.disciplines.map(({ id }) => id)));
    assert.equal(detail.tasks.filter(({ disciplineId }) => disciplineId === "ltx").length, 3);
    assert.ok(detail.tasks.every(({ description, assigneeEmail }) => description.length > 80 && assigneeEmail));
    assert.ok(detail.tasks.some(({ disciplineId, metadata }) => disciplineId === "ltx" && metadata.platform === "LTX"));
  });

  const expectedPhases = {
    "project-start": "development", "production-management": "development", "story-canon": "development",
    "visual-development": "preproduction", "character-system": "preproduction", "ltx-pipeline": "preproduction",
    "post-editing": "postproduction", "post-vfx": "postproduction", "post-sound": "postproduction",
    "final-delivery": "delivery"
  };
  for (const activity of plan.activities) {
    const expected = activity.key.startsWith("sequence-") || activity.key.startsWith("scene-")
      ? "ltx-production"
      : expectedPhases[activity.key];
    assert.ok(expected, `Missing expected phase for ${activity.key}`);
    assert.ok(activity.nodes.every(({ phaseId }) => phaseId === expected), `${activity.key} has a node in the wrong production phase`);
  }
});

test("task nodes have one outgoing Taste edge inside every Lia detail", { skip: !source }, () => {
  const plan = buildLiaProductionPlan(source);
  for (const activity of plan.activities) {
    for (const node of activity.nodes.filter(({ type }) => type === "task")) {
      const outgoing = activity.edges.filter(({ source }) => source === node.id);
      assert.equal(outgoing.length, 1, `${activity.key}/${node.id} must have one outgoing edge`);
      assert.equal(outgoing[0].target, activity.primaryTasteId);
    }
  }
});

test("every Lia activity remains visible in the delivery breakdown phase", { skip: !source }, () => {
  const plan = buildLiaProductionPlan(source);
  for (const activity of plan.activities) {
    const detail = activityGraphData(activity, { project: plan.account.project, disciplines: plan.disciplines });
    const validation = new GraphValidator().validate(detail);
    assert.equal(validation.valid, true, `${activity.key} failed detail validation: ${validation.errors.join("; ")}`);
    assert.equal(validation.data.nodes.length, activity.nodes.length, `${activity.key} lost nodes while entering its detail.`);
    assert.ok(validation.data.nodes.every(({ phaseId }) => phaseId === "delivery"));
  }
});
