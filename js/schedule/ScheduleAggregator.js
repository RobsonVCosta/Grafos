import { differenceInDays, maxDate, minDate, toDateOnly } from "./DateUtils.js";

const STATUS_PRIORITY = Object.freeze({ blocked: 6, inProgress: 5, todo: 4, rejected: 3, cancelled: 2, done: 1 });

export function normalizeProgress(value) {
  const progress = Number(value);
  return Number.isFinite(progress) ? Math.min(1, Math.max(0, progress / 100)) : 0;
}

export function getTaskWeight(task) {
  const effort = Number(task?.plannedEffort);
  if (Number.isFinite(effort) && effort > 0) return effort;
  if (task?.startDate && task?.endDate) return Math.max(1, differenceInDays(task.startDate, task.endDate) + 1);
  return 1;
}

export function calculatePackageProgress(tasks) {
  const totalWeight = tasks.reduce((sum, task) => sum + getTaskWeight(task), 0);
  if (!totalWeight) return 0;
  const completedWeight = tasks.reduce((sum, task) => sum + getTaskWeight(task) * normalizeProgress(task.progress), 0);
  return Math.round((completedWeight / totalWeight) * 100);
}

export function aggregateStatus(tasks) {
  return [...tasks].sort((a, b) => (STATUS_PRIORITY[b.status] || 0) - (STATUS_PRIORITY[a.status] || 0))[0]?.status || "todo";
}

export function uniqueAssigneeIds(tasks, primaryAssigneeId = null) {
  const ids = [];
  const seen = new Set();
  const push = (id) => { if (id && !seen.has(id)) { seen.add(id); ids.push(id); } };
  push(primaryAssigneeId);
  tasks.forEach((task) => (task.assigneeIds || []).forEach(push));
  return ids;
}

export function aggregateWorkPackages(tasks, packageDefinitions) {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  return packageDefinitions.map((definition) => {
    const packageTasks = (definition.taskIds || []).map((id) => taskMap.get(id)).filter(Boolean);
    const start = minDate(packageTasks.map(({ startDate }) => startDate));
    const end = maxDate(packageTasks.map(({ endDate }) => endDate));
    return {
      ...structuredClone(definition),
      taskIds: packageTasks.map(({ id }) => id),
      startDate: start ? toDateOnly(start) : null,
      endDate: end ? toDateOnly(end) : null,
      progress: calculatePackageProgress(packageTasks),
      totalActivities: packageTasks.length,
      completedActivities: packageTasks.filter(({ status }) => status === "done").length,
      blockerCount: packageTasks.filter(({ status }) => status === "blocked").length,
      assigneeIds: uniqueAssigneeIds(packageTasks, definition.primaryAssigneeId),
      status: aggregateStatus(packageTasks),
      critical: packageTasks.some(({ critical }) => critical === true)
    };
  });
}

export function aggregateDependencies(tasks, packages, edges) {
  const taskToPackage = new Map(tasks.map((task) => [task.id, task.workPackageId]));
  const packageIds = new Set(packages.map(({ id }) => id));
  const normalized = new Map();
  edges.forEach((edge) => {
    const source = taskToPackage.get(edge.source) || edge.source;
    const target = taskToPackage.get(edge.target) || edge.target;
    if (source === target || (!packageIds.has(source) && taskToPackage.has(edge.source))) return;
    const key = `${source}→${target}`;
    const current = normalized.get(key) || {
      id: `aggregate-${source}-${target}`,
      source,
      target,
      type: edge.type || "dependency",
      critical: false,
      blocked: false,
      underlyingEdgeIds: []
    };
    current.critical ||= edge.critical === true;
    current.blocked ||= edge.blocked === true;
    if (edge.type === "taste") current.type = "taste";
    current.underlyingEdgeIds.push(edge.id);
    normalized.set(key, current);
  });
  return [...normalized.values()];
}

export function filterTasks(tasks, filters = {}) {
  const status = filters.status || "all";
  const disciplineId = filters.disciplineId || "all";
  return tasks.filter((task) => (status === "all" || task.status === status) && (disciplineId === "all" || task.disciplineId === disciplineId));
}

export function visibleAvatarGroup(users, limit = 4) {
  return { visible: users.slice(0, limit), overflow: Math.max(0, users.length - limit) };
}
