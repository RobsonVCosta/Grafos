import test from "node:test";
import assert from "node:assert/strict";
import { layoutBranchTaskGroups, resolveBranchLayout } from "../js/BranchLayout.js";

function fixture(taskCount, layout = {}) {
  const branch = { id: "branch", type: "branch", position: { x: 100, y: 200 } };
  const tasks = Array.from({ length: taskCount }, (_, index) => ({
    id: `task-${index}`,
    type: "task",
    position: { x: 140, y: 10 + index * 4 }
  }));
  return {
    data: {
      layout,
      edges: tasks.map((task, index) => ({ id: `edge-${index}`, source: branch.id, target: task.id }))
    },
    nodes: [branch, ...tasks]
  };
}

for (const taskCount of [3, 5, 7]) {
  test(`branch layout distributes ${taskCount} tasks symmetrically`, () => {
    const { data, nodes } = fixture(taskCount, { rowGap: 30, branchToTaskGap: 70 });
    layoutBranchTaskGroups(data, nodes);
    const tasks = nodes.slice(1);
    assert.deepEqual(tasks.map(({ position }) => position.x), Array(taskCount).fill(170));
    assert.deepEqual(tasks.slice(1).map((task, index) => task.position.y - tasks[index].position.y), Array(taskCount - 1).fill(30));
    assert.equal((tasks[0].position.y + tasks.at(-1).position.y) / 2, 200);
  });
}

test("invalid layout values fall back without affecting valid overrides", () => {
  const layout = resolveBranchLayout({ rowGap: -1, branchToTaskGap: 74, labelToEdgeGap: Number.NaN });
  assert.equal(layout.rowGap, 26);
  assert.equal(layout.branchToTaskGap, 74);
  assert.equal(layout.labelToEdgeGap, 10);
});
