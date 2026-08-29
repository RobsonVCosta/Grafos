import test from "node:test";
import assert from "node:assert/strict";
import { replaceOutgoingEdge } from "../js/EdgePolicy.js";

test("a new connection replaces every outgoing edge from the same source", () => {
  const edges = [
    { id: "edge-a-b", source: "a", target: "b", type: "dependency" },
    { id: "edge-a-c", source: "a", target: "c", type: "feedback" },
    { id: "edge-d-b", source: "d", target: "b", type: "dependency" }
  ];
  const candidate = { id: "edge-a-e", source: "a", target: "e", type: "approved" };

  const result = replaceOutgoingEdge(edges, candidate);

  assert.equal(result.changed, true);
  assert.deepEqual(result.replacedEdges.map(({ id }) => id), ["edge-a-b", "edge-a-c"]);
  assert.deepEqual(result.edges.map(({ id }) => id), ["edge-d-b", "edge-a-e"]);
});

test("different sources can keep multiple incoming edges on the same target", () => {
  const edges = [
    { id: "edge-a-target", source: "a", target: "target" },
    { id: "edge-b-target", source: "b", target: "target" }
  ];

  const result = replaceOutgoingEdge(edges, { id: "edge-c-target", source: "c", target: "target" });

  assert.equal(result.changed, true);
  assert.deepEqual(result.edges.map(({ id }) => id), ["edge-a-target", "edge-b-target", "edge-c-target"]);
  assert.equal(result.edges.filter(({ target }) => target === "target").length, 3);
});

test("reconnecting the same source and target is a no-op", () => {
  const edge = { id: "edge-a-b", source: "a", target: "b" };
  const edges = [edge];

  const result = replaceOutgoingEdge(edges, { id: "another-id", source: "a", target: "b" });

  assert.equal(result.changed, false);
  assert.equal(result.edge, edge);
  assert.equal(result.edges, edges);
  assert.deepEqual(result.replacedEdges, []);
});
