import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  aggregateDependencies,
  aggregateWorkPackages,
  calculatePackageProgress,
  filterTasks,
  uniqueAssigneeIds,
  visibleAvatarGroup
} from "../js/schedule/ScheduleAggregator.js";
import {
  dateToPosition,
  differenceInDays,
  formatWeekHeader,
  getEndOfWeek,
  getStartOfWeek,
  parseDateOnly,
  toDateOnly
} from "../js/schedule/DateUtils.js";
import { calculateScheduleMetrics } from "../js/schedule/ScheduleMetrics.js";
import { buildScheduleLayout } from "../js/schedule/ScheduleLayout.js";
import { detailForScale, ScheduleState } from "../js/schedule/ScheduleState.js";
import { buildScheduleData, scheduleActivityIdFromHash } from "../js/schedule/ScheduleDataAdapter.js";
import { rescheduleByDays } from "../js/schedule/ScheduleRescheduler.js";

const data = JSON.parse(await readFile(new URL("../data/schedule.json", import.meta.url), "utf8"));

test("day scale keeps the twelve source tasks individual", () => {
  assert.equal(detailForScale("day"), "tasks");
  assert.equal(data.tasks.length, 12);
  assert.equal(new Set(data.tasks.map(({ id }) => id)).size, 12);
});

test("week scale groups tasks into four work packages without duplication", () => {
  const packages = aggregateWorkPackages(data.tasks, data.workPackages);
  assert.equal(detailForScale("week"), "summary");
  assert.equal(packages.length, 4);
  assert.equal(packages.reduce((sum, item) => sum + item.taskIds.length, 0), 12);
  assert.equal(new Set(packages.flatMap(({ taskIds }) => taskIds)).size, 12);
});

test("package participants are deduplicated and preserve the primary assignee", () => {
  const tasks = [
    { assigneeIds: ["b", "a"] },
    { assigneeIds: ["a", "c"] }
  ];
  assert.deepEqual(uniqueAssigneeIds(tasks, "a"), ["a", "b", "c"]);
});

test("avatar groups expose +N overflow after four participants", () => {
  const result = visibleAvatarGroup([1, 2, 3, 4, 5, 6]);
  assert.deepEqual(result.visible, [1, 2, 3, 4]);
  assert.equal(result.overflow, 2);
});

test("package progress is weighted by planned effort", () => {
  assert.equal(calculatePackageProgress([
    { plannedEffort: 1, progress: 100 },
    { plannedEffort: 3, progress: 0 }
  ]), 25);
});

test("package period uses its earliest start and latest end", () => {
  const packages = aggregateWorkPackages(data.tasks, data.workPackages);
  const gameplay = packages.find(({ id }) => id === "gameplay-foundation");
  assert.equal(gameplay.startDate, "2026-09-01");
  assert.equal(gameplay.endDate, "2026-09-06");
});

test("an internal blocker promotes the package status", () => {
  const audio = aggregateWorkPackages(data.tasks, data.workPackages).find(({ id }) => id === "audio-experience");
  assert.equal(audio.status, "blocked");
  assert.equal(audio.blockerCount, 1);
});

test("weekly aggregation hides internal dependencies", () => {
  const packages = aggregateWorkPackages(data.tasks, data.workPackages);
  const edges = aggregateDependencies(data.tasks, packages, data.edges);
  assert(!edges.some(({ underlyingEdgeIds }) => underlyingEdgeIds.includes("edge-core-player")));
});

test("external package dependencies are deduplicated", () => {
  const tasks = [
    { id: "a1", workPackageId: "a" }, { id: "a2", workPackageId: "a" },
    { id: "b1", workPackageId: "b" }, { id: "b2", workPackageId: "b" }
  ];
  const packages = [{ id: "a" }, { id: "b" }];
  const edges = aggregateDependencies(tasks, packages, [
    { id: "1", source: "a1", target: "b1" },
    { id: "2", source: "a2", target: "b2" }
  ]);
  assert.equal(edges.length, 1);
  assert.deepEqual(edges[0].underlyingEdgeIds, ["1", "2"]);
});

test("critical path survives dependency aggregation", () => {
  const packages = aggregateWorkPackages(data.tasks, data.workPackages);
  const edges = aggregateDependencies(data.tasks, packages, data.edges);
  assert(edges.some((edge) => edge.target === "taste-2d" && edge.critical));
});

test("status and discipline filters compose", () => {
  const tasks = filterTasks(data.tasks, { status: "done", disciplineId: "tech" });
  assert.deepEqual(tasks.map(({ id }) => id), ["task-mobile-performance"]);
});

test("scale changes preserve filters and do not mutate JSON", () => {
  const before = JSON.stringify(data);
  const state = new ScheduleState({ filters: { status: "blocked" } });
  state.setScale("week");
  assert.equal(state.snapshot().detail, "summary");
  assert.equal(state.snapshot().filters.status, "blocked");
  assert.equal(JSON.stringify(data), before);
});

test("date-only parsing stays stable across timezone offsets", () => {
  const date = parseDateOnly("2026-09-01");
  assert.equal(date.toISOString(), "2026-09-01T00:00:00.000Z");
  assert.equal(toDateOnly(date), "2026-09-01");
  assert.equal(differenceInDays("2026-09-01", "2026-09-14"), 13);
});

test("week boundaries and headers are calculated dynamically", () => {
  assert.equal(toDateOnly(getStartOfWeek("2026-09-02")), "2026-08-31");
  assert.equal(toDateOnly(getEndOfWeek("2026-09-02")), "2026-09-06");
  assert.deepEqual(formatWeekHeader("2026-08-31", "2026-09-06", 0), { title: "WEEK 1", range: "AUG 31–SEP 6" });
});

test("date positions use day and week units instead of fixed coordinates", () => {
  const view = { startDate: "2026-08-31", endDate: "2026-09-14", unitWidth: 140 };
  assert.equal(dateToPosition("2026-09-07", view, "week"), 140);
  assert.equal(dateToPosition("2026-09-07", { ...view, unitWidth: 20 }, "day"), 140);
});

test("Taste forecast and adaptive health metrics remain derived from data", () => {
  const metrics = calculateScheduleMetrics(data);
  assert.equal(metrics.taste.id, "taste-2d");
  assert.equal(metrics.forecastEnd, "2026-09-14");
  assert.equal(metrics.delayDays, 3);
  assert.equal(metrics.delayWeeks, 1);
  assert.equal(metrics.workPackageCount, 4);
  assert.equal(metrics.activityCount, 12);
  assert.equal(metrics.blocker.id, "task-music-mood");
  assert.equal(metrics.blockerPackage.id, "audio-experience");
  assert.equal(metrics.serializedHandoffs, 5);
});

test("schedule adapter uses live project nodes and edges instead of duplicating the demo tasks", () => {
  const projectData = {
    project: { id: "project-live", name: "Live Project" },
    disciplines: [{ id: "design", label: "Design", color: "#155eef", icon: "brush" }],
    nodes: [
      { id: "task-live", _publicId: "graph-node-public", _version: 4, type: "task", label: "Persisted task", disciplineId: "design", status: "inProgress", progress: 42, assigneeIds: ["member-1"] },
      { id: "taste-live", type: "taste", label: "Persisted gate", tasteStatus: "ready" }
    ],
    edges: [{ id: "edge-live", source: "task-live", target: "taste-live", type: "blocked", blocksTaste: true }]
  };
  const result = buildScheduleData({
    projectData,
    projectMembers: [
      { userId: "member-1", displayName: "Ada", jobTitle: "Designer", avatarUrl: null },
      { userId: "member-2", displayName: "Lin", role: "member", avatarUrl: null }
    ],
    todayDate: "2026-09-02"
  });
  assert.deepEqual(result.tasks.map(({ id }) => id), ["task-live"]);
  assert.equal(result.tasks[0].label, "Persisted task");
  assert.equal(result.tasks[0].progress, 42);
  assert.equal(result.edges[0].id, "edge-live");
  assert.equal(result.edges[0].blocked, true);
  assert.equal(result.dataSource, "project-api");
  assert.equal(result.tasks[0].scheduleInferred, true);
  assert.deepEqual(result.tasks[0].assigneeIds, ["member-1"]);
  assert.equal(result.users.find(({ id }) => id === "member-1").name, "Ada");
  assert.equal(result.users.find(({ id }) => id === "member-2").role, "Contributor");
  assert.equal(result.tasks[0]._graphNodePublicId, "graph-node-public");
});

test("schedule adapter keeps task-assignment records for later removal", () => {
  const projectData = {
    project: { id: "project-live", name: "Live Project" },
    disciplines: [{ id: "design", label: "Design", color: "#155eef" }],
    nodes: [{ id: "task-live", type: "task", label: "Task", disciplineId: "design" }],
    edges: []
  };
  const activity = {
    id: "activity-live",
    nodes: projectData.nodes,
    edges: [],
    taskDetails: {
      "task-live": { assignees: [{ id: "member-1", assignmentId: "assignment-1", name: "Ada" }] }
    },
    deliveryGroups: []
  };
  const result = buildScheduleData({ projectData, activity, todayDate: "2026-09-02" });
  assert.deepEqual(result.tasks[0].assigneeAssignmentIds, { "member-1": "assignment-1" });
});

test("schedule route preserves the selected activity context", () => {
  assert.equal(scheduleActivityIdFromHash("#/schedule?activity=2d-gameplay-poc"), "2d-gameplay-poc");
  assert.equal(scheduleActivityIdFromHash("#/schedule"), null);
});

test("drag rescheduling preserves duration and snaps to whole dates", () => {
  const task = { id: "task-a", label: "Task A", startDate: "2026-09-02", endDate: "2026-09-04" };
  const result = rescheduleByDays({
    task,
    deltaDays: 3.4,
    tasks: [task],
    edges: [],
    viewStart: "2026-09-01",
    viewEnd: "2026-09-14"
  });
  assert.deepEqual(result, { valid: true, startDate: "2026-09-05", endDate: "2026-09-07", deltaDays: 3 });
});

test("drag rescheduling rejects predecessor and successor overlap", () => {
  const predecessor = { id: "before", label: "Before", startDate: "2026-09-01", endDate: "2026-09-03" };
  const task = { id: "task", label: "Task", startDate: "2026-09-04", endDate: "2026-09-05" };
  const successor = { id: "after", label: "After", startDate: "2026-09-07", endDate: "2026-09-08" };
  const common = {
    task,
    tasks: [predecessor, task, successor],
    edges: [{ source: "before", target: "task" }, { source: "task", target: "after" }],
    viewStart: "2026-09-01",
    viewEnd: "2026-09-14"
  };
  assert.equal(rescheduleByDays({ ...common, deltaDays: -1 }).valid, false);
  assert.equal(rescheduleByDays({ ...common, deltaDays: 2 }).valid, false);
  assert.equal(rescheduleByDays({ ...common, deltaDays: 1 }).valid, true);
});

test("large day schedules allocate additional rows without collapsing into cards", () => {
  const tasks = Array.from({ length: 200 }, (_, index) => ({
    id: `task-${index}`,
    disciplineId: "tech",
    startDate: "2026-09-01",
    endDate: "2026-09-02"
  }));
  const layout = buildScheduleLayout({
    items: tasks,
    disciplines: [{ id: "tech" }],
    viewStart: "2026-09-01",
    viewEnd: "2026-09-14",
    scale: "day"
  });
  assert.equal(new Set([...layout.nodes.values()].map(({ y }) => y)).size, 200);
  assert(layout.worldHeight > 8_000);
});
