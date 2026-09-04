import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ensureTaskActivityDetail, taskActivityDetail } from "../js/TaskActivityData.js";

const project = JSON.parse(await readFile(new URL("../data/project-graph.json", import.meta.url), "utf8"));
const activity = project.activityDetails["2d-gameplay-poc"];

test("a task exposes its assignee, evidence, comments and activity history", () => {
  const task = activity.nodes.find(({ id }) => id === "task-core-loop");
  const detail = taskActivityDetail(activity, task, project);

  assert.equal(detail.assignee.name, "Alex R.");
  assert.equal(detail.assignee.role, "Game Designer");
  assert.deepEqual(detail.assignees, []);
  assert.equal(detail.dueDate, "May 16");
  assert.equal(detail.priority, "High");
  assert.equal(detail.estimate, "2 days");
  assert.equal(detail.evidence.length, 3);
  assert.equal(detail.comments.length, 2);
  assert.equal(detail.activityLog.length, 1);
});

test("task details preserve editable assignee records", () => {
  const localActivity = structuredClone(activity);
  const task = localActivity.nodes.find(({ id }) => id === "task-core-loop");
  localActivity.taskDetails[task.id].assignees = [
    { id: "user-alex", assignmentId: "assignment-alex", name: "Alex Reed", role: "Contributor", avatarUrl: "/avatars/alex.jpg" }
  ];

  const detail = taskActivityDetail(localActivity, task, project);
  assert.equal(detail.assignee.name, "Alex Reed");
  assert.equal(detail.assignee.avatarUrl, "/avatars/alex.jpg");
  assert.deepEqual(detail.assignees, [
    { id: "user-alex", assignmentId: "assignment-alex", name: "Alex Reed", role: "Contributor", avatarUrl: "/avatars/alex.jpg" }
  ]);
});

test("tasks without stored content inherit assignment data from their delivery group", () => {
  const task = activity.nodes.find(({ id }) => id === "task-player-feel");
  const detail = taskActivityDetail(activity, task, project);

  assert.equal(detail.assignee.name, "Maya Cole");
  assert.equal(detail.assignee.role, "Game Designer");
  assert.equal(detail.dueDate, "May 16");
  assert.deepEqual(detail.evidence, []);
  assert.deepEqual(detail.comments, []);
});

test("task details can be materialized before adding comments or evidence", () => {
  const localActivity = structuredClone(activity);
  const task = localActivity.nodes.find(({ id }) => id === "task-ui-feedback");
  const stored = ensureTaskActivityDetail(localActivity, task, project);

  assert.equal(stored.assignee.name, "Priya Shah");
  assert.equal(stored.dueDate, "May 17");
  assert.deepEqual(stored.comments, []);
  assert.equal(localActivity.taskDetails[task.id], stored);
});

test("task details expose the complete schedule and preserve it when materialized", () => {
  const localActivity = structuredClone(activity);
  const task = localActivity.nodes.find(({ id }) => id === "task-ui-feedback");
  localActivity.taskDetails[task.id] = {
    ...localActivity.taskDetails[task.id],
    startDate: "2026-08-01",
    dueDate: "2026-08-31",
    projectedCompletionDate: "2026-08-28",
    actualCompletionDate: "2026-08-27"
  };

  const detail = taskActivityDetail(localActivity, task, project);
  const stored = ensureTaskActivityDetail(localActivity, task, project);

  assert.deepEqual(
    [detail.startDate, detail.dueDate, detail.projectedCompletionDate, detail.actualCompletionDate],
    ["2026-08-01", "2026-08-31", "2026-08-28", "2026-08-27"]
  );
  assert.equal(stored.actualCompletionDate, "2026-08-27");
});
