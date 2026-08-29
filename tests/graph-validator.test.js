import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GraphValidator } from "../js/GraphValidator.js";
import { GraphLayout } from "../js/GraphLayout.js";

const demo = JSON.parse(await readFile(new URL("../data/project-graph.json", import.meta.url), "utf8"));

test("the demonstration JSON is valid", () => {
  const result = new GraphValidator().validate(demo);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.data.nodes.length, 44);
  assert.equal(result.data.edges.length, 64);
});

test("invalid edges are reported and removed without stopping the graph", () => {
  const invalid = structuredClone(demo);
  invalid.edges.push({ id: "broken", source: "missing", target: "taste-2d", type: "dependency" });
  const result = new GraphValidator().validate(invalid);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(" "), /origem inexistente/);
  assert.equal(result.data.edges.some(({ id }) => id === "broken"), false);
});

test("invalid task status falls back to todo", () => {
  const invalid = structuredClone(demo);
  invalid.nodes.find(({ id }) => id === "task-2d-gameplay").status = "unknown";
  const result = new GraphValidator().validate(invalid);
  assert.equal(result.data.nodes.find(({ id }) => id === "task-2d-gameplay").status, "todo");
});

test("automatic layout is deterministic and preserves explicit positions", () => {
  const data = structuredClone(demo);
  const explicit = data.nodes.find(({ id }) => id === "define-direction").position;
  delete data.nodes.find(({ id }) => id === "task-2d-gameplay").position;
  const layout = new GraphLayout();
  const first = layout.apply(data);
  const second = layout.apply(data);
  assert.deepEqual(first.nodes.find(({ id }) => id === "task-2d-gameplay").position, second.nodes.find(({ id }) => id === "task-2d-gameplay").position);
  assert.deepEqual(first.nodes.find(({ id }) => id === "define-direction").position, explicit);
});
