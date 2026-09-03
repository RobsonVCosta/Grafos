import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GraphValidator } from "../js/GraphValidator.js";
import { IconRegistry } from "../js/IconRegistry.js";
import { activityGraphData, blockingDeliveries, deliveryGroups, deliverySummary } from "../js/DeliveryData.js";
import { decorateNodeProgress } from "../js/NodeProgress.js";
import { activityIdForNode, canOpenActivityDetail, ensureActivityDetailForNode } from "../js/ActivityDetailFactory.js";

const project = JSON.parse(await readFile(new URL("../data/project-graph.json", import.meta.url), "utf8"));
const activity = project.activityDetails["2d-gameplay-poc"];

test("every home node can resolve to an existing or entrypoint-only activity detail", () => {
  const data = structuredClone(project);
  assert.equal(data.activityDetailDefaults.enabledForAllNodes, true);
  const existingNode = data.nodes.find(({ id }) => id === "task-2d-gameplay");
  assert.equal(activityIdForNode(existingNode), "2d-gameplay-poc");
  assert.equal(ensureActivityDetailForNode(existingNode, data), data.activityDetails["2d-gameplay-poc"]);

  const entryNode = data.nodes.find(({ id }) => id === "task-2d-camera");
  const generated = ensureActivityDetailForNode(entryNode, data);
  assert.equal(generated.id, "task-2d-camera");
  assert.equal(generated.sourceNodeId, entryNode.id);
  assert.equal(generated.nodes.length, 1);
  assert.equal(generated.nodes[0].type, "master");
  assert.equal(entryNode.detailView.enabled, true);
  const generatedGraph = activityGraphData(generated, data);
  assert.equal(generatedGraph.editable, true);
  assert.equal(new GraphValidator().validate(generatedGraph).valid, true);
});

test("the 2D Gameplay POC node links to an activity inside the application", () => {
  const node = project.nodes.find(({ id }) => id === "task-2d-gameplay");
  assert.equal(node.detailView.enabled, true);
  assert.equal(node.detailView.activityId, "2d-gameplay-poc");
  assert.equal("href" in node.detailView, false);
});

test("Taste nodes remain gates while other node types can open an activity detail", () => {
  const taste = project.nodes.find(({ type }) => type === "taste");
  const branch = project.nodes.find(({ type }) => type === "branch");
  const milestone = project.nodes.find(({ type }) => type === "milestone");
  assert.ok(taste);
  assert.ok(branch);
  assert.ok(milestone);
  assert.equal(canOpenActivityDetail(taste, project), false);
  assert.equal(canOpenActivityDetail(branch, project), true);
  assert.equal(canOpenActivityDetail(milestone, project), true);
  assert.equal(canOpenActivityDetail(project.nodes.find(({ id }) => id === "task-2d-camera"), project), true);
});

test("delivery progress is derived from the twelve task nodes", () => {
  assert.deepEqual(deliverySummary(activity), {
    completed: 8,
    total: 12,
    remaining: 4,
    percent: 67,
    disciplineCount: 4
  });
});

test("node progress is restricted to task deliveries in the detail graph", () => {
  const data = structuredClone(project);
  decorateNodeProgress(data);
  assert.equal(data.nodes.every(({ nodeProgress }) => nodeProgress == null), true);

  const detail = activityGraphData(structuredClone(activity), data);
  decorateNodeProgress(detail);
  assert.equal(detail.nodes.filter(({ nodeProgress }) => Number.isFinite(nodeProgress?.percent)).length, 12);
  assert.equal(detail.nodes.filter(({ type, nodeProgress }) => type !== "task" && nodeProgress != null).length, 0);
  assert.deepEqual(detail.nodes.filter(({ type }) => type === "task").map(({ nodeProgress }) => nodeProgress.percent), [
    100, 100, 60, 100, 70, 90, 85, 80, 90, 100, 90, 40
  ]);
});

test("delivery groups derive completion and their first pending task", () => {
  const groups = deliveryGroups(activity);
  assert.equal(groups.length, 4);
  assert.deepEqual(groups.map(({ completed, total }) => [completed, total]), [[2, 3], [2, 3], [2, 3], [2, 3]]);
  assert.deepEqual(groups.map(({ pending }) => pending.label), ["Difficulty Curve", "Physics Tuning", "UI Feedback", "Music Mood"]);
});

test("Taste blockers are derived from marked incoming dependencies and current status", () => {
  assert.deepEqual(blockingDeliveries(activity).map(({ id }) => id), ["task-ui-feedback", "task-music-mood"]);
  const completed = structuredClone(activity);
  completed.nodes.find(({ id }) => id === "task-ui-feedback").status = "done";
  assert.deepEqual(blockingDeliveries(completed).map(({ id }) => id), ["task-music-mood"]);
});

test("the activity graph reuses the graph schema including area assignments", () => {
  const graphData = activityGraphData(activity, project);
  const result = new GraphValidator().validate(graphData);
  assert.equal(result.valid, true);
  assert.equal(graphData.editable, true);
  assert.equal(result.data.nodes.filter(({ type }) => type === "areaAssignment").length, 4);
  assert.equal(result.data.nodes.filter(({ type }) => type === "task").length, 12);
  decorateNodeProgress(result.data);
  assert.equal(result.data.nodes.filter(({ nodeProgress }) => Number.isFinite(nodeProgress?.percent)).length, 12);
  assert.equal(result.data.nodes.find(({ id }) => id === "activity-master-2d").nodeProgress, undefined);
  assert.deepEqual(result.data.nodes.find(({ id }) => id === "task-core-loop").nodeProgress, { percent: 100 });
  assert.deepEqual(result.data.nodes.find(({ id }) => id === "task-ui-feedback").nodeProgress, { percent: 90 });
  result.data.nodes.find(({ id }) => id === "task-ui-feedback").progress = 42;
  decorateNodeProgress(result.data);
  assert.deepEqual(result.data.nodes.find(({ id }) => id === "task-ui-feedback").nodeProgress, { percent: 42 });
});

test("an entrypoint remains visible when a project has no disciplines", () => {
  const detail = activityGraphData({
    nodes: [{ id: "activity-entry-task-fd", type: "master", label: "fd", phaseId: "delivery", disciplineId: "product-architect", position: { x: 180, y: 330 } }],
    edges: []
  }, { project: { name: "ModaMaker Web" }, disciplines: [] });
  assert.equal(detail.activeDisciplineId, null);
  assert.equal(detail.nodes.length, 1);
  assert.equal(detail.nodes[0].disciplineId, undefined);
  assert.equal(new GraphValidator().validate(detail).valid, true);
});

test("custom icons can be registered and removed without replacing built-ins", () => {
  const registry = new IconRegistry();
  const renderer = () => null;
  registry.register("custom-area", renderer);
  assert.equal(registry.has("custom-area"), true);
  assert.equal(registry.unregister("custom-area"), true);
  assert.equal(registry.has("custom-area"), false);
  assert.equal(registry.unregister("gamepad"), false);
  assert.equal(registry.has("gamepad"), true);
});
