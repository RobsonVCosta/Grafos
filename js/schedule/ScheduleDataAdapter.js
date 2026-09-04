import { addDays, maxDate, minDate, toDateOnly } from "./DateUtils.js";

const STATUS_ALIASES = Object.freeze({
  in_progress: "inProgress",
  inprogress: "inProgress",
  complete: "done",
  completed: "done",
  canceled: "cancelled"
});

const DEFAULT_DISCIPLINE = Object.freeze({
  id: "unassigned",
  label: "Unassigned",
  color: "#667085",
  softColor: "#f2f4f7",
  icon: "user"
});

function normalizeStatus(value) {
  const status = String(value || "todo");
  return STATUS_ALIASES[status.toLowerCase()] || status;
}

function softColor(color) {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(color || ""));
  if (!match) return "#f5f7fa";
  const channels = match.slice(1).map((value) => Number.parseInt(value, 16));
  return `rgb(${channels.map((value) => Math.round(value * .09 + 255 * .91)).join(", ")})`;
}

function estimateDays(detail, templateTask) {
  const explicit = Number(detail?.plannedEffort || templateTask?.plannedEffort);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);
  const parsed = Number.parseInt(String(detail?.estimate || "").match(/\d+/)?.[0] || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 2;
}

function dateOrNull(value) {
  try { return value ? toDateOnly(value) : null; } catch { return null; }
}

function fallbackToday() {
  return new Date().toISOString().slice(0, 10);
}

function taskTemplateMaps(template) {
  const users = new Map((template?.users || []).map((user) => [user.id, user]));
  const tasks = new Map((template?.tasks || []).map((task) => [task.id, task]));
  const avatars = new Map();
  (template?.tasks || []).forEach((task) => {
    avatars.set(task.id, (task.assigneeIds || []).map((id) => users.get(id)?.avatarUrl).filter(Boolean));
  });
  return { tasks, avatars };
}

function groupDefinitions(activity, taskNodes, template) {
  const knownTaskIds = new Set(taskNodes.map(({ id }) => id));
  const groups = (activity?.deliveryGroups || []).map((group) => ({
    id: group.id,
    type: "workPackage",
    label: group.label,
    disciplineId: group.disciplineId || "unassigned",
    primaryAssigneeId: group.owner?.id || null,
    taskIds: (group.taskIds || []).filter((id) => knownTaskIds.has(id))
  })).filter(({ taskIds }) => taskIds.length);
  const assigned = new Set(groups.flatMap(({ taskIds }) => taskIds));
  const templatePackages = new Map((template?.workPackages || []).map((item) => [item.id, item]));
  const templateTaskPackages = new Map((template?.tasks || []).map((task) => [task.id, task.workPackageId]));
  const generated = new Map();
  taskNodes.filter(({ id }) => !assigned.has(id)).forEach((node) => {
    const templatePackageId = templateTaskPackages.get(node.id);
    const packageId = node.workPackageId || templatePackageId || `package-${node.disciplineId || "unassigned"}`;
    const definition = templatePackages.get(packageId);
    const current = generated.get(packageId) || {
      id: packageId,
      type: "workPackage",
      label: definition?.label || node.workPackageLabel || node.disciplineId || "Unassigned work",
      disciplineId: node.disciplineId || definition?.disciplineId || "unassigned",
      primaryAssigneeId: null,
      taskIds: []
    };
    current.taskIds.push(node.id);
    generated.set(packageId, current);
  });
  return [...groups, ...generated.values()];
}

function resolveDiscipline(node, detail, packageByTask, projectDisciplines) {
  if (node.disciplineId) return node.disciplineId;
  const packageDiscipline = packageByTask.get(node.id)?.disciplineId;
  if (packageDiscipline) return packageDiscipline;
  const normalizedLabel = String(detail?.discipline || "").trim().toLowerCase();
  return projectDisciplines.find(({ label }) => label.toLowerCase() === normalizedLabel)?.id || "unassigned";
}

function buildUsers(taskNodes, taskDetails, templateAvatars, projectMembers = []) {
  const users = new Map(projectMembers.map((member) => [member.userId || member.id, {
    id: member.userId || member.id,
    name: member.displayName || member.name || member.email || "Unnamed member",
    role: member.jobTitle || "Contributor",
    workspaceRole: member.role || null,
    avatarUrl: member.avatarUrl || null
  }]));
  const assigneeIdsByTask = new Map();
  const assignmentIdsByTask = new Map();
  taskNodes.forEach((node) => {
    const detail = taskDetails[node.id] || {};
    const assignees = detail.assignees?.length ? detail.assignees : detail.assignee?.id ? [detail.assignee] : [];
    const ids = assignees.length ? [] : [...new Set(node.assigneeIds || [])];
    const assignments = {};
    assignees.forEach((person, index) => {
      const id = person.id || `${node.id}-assignee-${index}`;
      ids.push(id);
      if (person.assignmentId) assignments[id] = person.assignmentId;
      if (!users.has(id)) users.set(id, {
        id,
        name: person.name || "Unassigned",
        role: person.role || person.jobTitle || "Contributor",
        avatarUrl: person.avatarUrl || templateAvatars.get(node.id)?.[index] || null
      });
    });
    assigneeIdsByTask.set(node.id, ids);
    assignmentIdsByTask.set(node.id, assignments);
  });
  return { users: [...users.values()], assigneeIdsByTask, assignmentIdsByTask };
}

function buildTaskEdges(sourceEdges, taskIds, tasteId) {
  return (sourceEdges || []).filter((edge) => taskIds.has(edge.source) && (taskIds.has(edge.target) || edge.target === tasteId)).map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: edge.target === tasteId ? "taste" : edge.type || "dependency",
    critical: Boolean(edge.critical || edge.blocksTaste || edge.type === "blocked"),
    blocked: Boolean(edge.blocked || edge.blocksTaste || edge.type === "blocked")
  }));
}

function fillMissingDates(tasks, edges, viewStart) {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const groupCursor = new Map();
  tasks.forEach((task, index) => {
    if (!task.startDate) {
      const predecessorEnds = edges.filter(({ target }) => target === task.id).map(({ source }) => taskMap.get(source)?.endDate).filter(Boolean);
      const predecessorEnd = maxDate(predecessorEnds);
      const cursor = groupCursor.get(task.workPackageId);
      task.startDate = predecessorEnd ? toDateOnly(addDays(predecessorEnd, 1)) : cursor || toDateOnly(addDays(viewStart, index % 3));
      task.scheduleInferred = true;
    }
    if (!task.endDate) {
      task.endDate = toDateOnly(addDays(task.startDate, Math.max(0, task.plannedEffort - 1)));
      task.scheduleInferred = true;
    }
    groupCursor.set(task.workPackageId, toDateOnly(addDays(task.endDate, 1)));
  });
  return tasks;
}

export function buildScheduleData({ projectData, activity = null, template = null, projectMembers = [], todayDate = fallbackToday() }) {
  if (!projectData?.project || !Array.isArray(projectData.nodes)) throw new TypeError("Project graph data is required.");
  const sourceNodes = activity?.nodes || projectData.nodes;
  const sourceEdges = activity?.edges || projectData.edges || [];
  const taskNodes = sourceNodes.filter(({ type }) => type === "task");
  const taskDetails = activity?.taskDetails || {};
  const { tasks: templateTasks, avatars: templateAvatars } = taskTemplateMaps(template);
  const workPackages = groupDefinitions(activity, taskNodes, template);
  const packageByTask = new Map(workPackages.flatMap((group) => group.taskIds.map((id) => [id, group])));
  const projectDisciplines = (projectData.disciplines || []).map((discipline) => ({
    id: discipline.id,
    label: discipline.label,
    color: discipline.color || "#667085",
    softColor: discipline.softColor || softColor(discipline.color),
    icon: discipline.icon || "user"
  }));
  const taskDisciplineIds = new Set(taskNodes.map((node) => resolveDiscipline(node, taskDetails[node.id], packageByTask, projectDisciplines)));
  const disciplines = projectDisciplines.filter(({ id }) => taskDisciplineIds.has(id));
  if (taskDisciplineIds.has("unassigned") || !disciplines.length) disciplines.push({ ...DEFAULT_DISCIPLINE });
  const { users, assigneeIdsByTask, assignmentIdsByTask } = buildUsers(taskNodes, taskDetails, templateAvatars, projectMembers);
  const tasteNode = sourceNodes.find(({ id }) => id === activity?.primaryTasteId) || sourceNodes.find(({ type }) => type === "taste") || null;
  const tasteId = tasteNode?.id || `taste-${activity?.id || projectData.project.id}`;
  const taskIds = new Set(taskNodes.map(({ id }) => id));
  const edges = buildTaskEdges(sourceEdges, taskIds, tasteId);
  const templateViewStart = activity && template?.activityId === activity.id ? template.viewStart : null;
  const explicitStarts = taskNodes.map((node) => taskDetails[node.id]?.startDate || node.startDate || templateTasks.get(node.id)?.startDate).filter(Boolean);
  const viewStart = dateOrNull(minDate([...explicitStarts, templateViewStart, todayDate])) || toDateOnly(todayDate);
  const tasks = taskNodes.map((node) => {
    const detail = taskDetails[node.id] || {};
    const sample = templateTasks.get(node.id) || {};
    const plannedEffort = estimateDays(detail, sample);
    const startDate = dateOrNull(detail.startDate || node.startDate || sample.startDate);
    const endDate = dateOrNull(detail.dueDate || node.dueDate || node.endDate || sample.endDate);
    const forecastEndDate = dateOrNull(detail.projectedCompletionDate || node.projectedCompletionDate || node.forecastEndDate || sample.forecastEndDate);
    const workPackage = packageByTask.get(node.id);
    const critical = Boolean(node.critical || edges.some((edge) => edge.source === node.id && edge.critical));
    return {
      id: node.id,
      _publicId: detail._publicId || node._taskPublicId || null,
      _version: detail._version || node._taskVersion || null,
      _graphNodePublicId: node._publicId || null,
      _graphNodeVersion: node._version || null,
      type: "task",
      label: node.label,
      disciplineId: resolveDiscipline(node, detail, packageByTask, projectDisciplines),
      workPackageId: workPackage?.id || `package-${node.disciplineId || "unassigned"}`,
      status: normalizeStatus(node.status),
      progress: Number(node.progress || 0),
      startDate,
      endDate,
      ...(forecastEndDate ? { forecastEndDate } : {}),
      plannedEffort,
      assigneeIds: assigneeIdsByTask.get(node.id) || [],
      assigneeAssignmentIds: assignmentIdsByTask.get(node.id) || {},
      critical,
      tasteId,
      description: detail.description || node.description || "No description has been added yet.",
      blockerReason: detail.blockerReason || node.blockerReason || (normalizeStatus(node.status) === "blocked" ? "Blocked in the project graph." : null),
      comments: (detail.comments || []).map((comment) => comment.text || String(comment)),
      evidence: (detail.evidence || []).map((item) => item.title || String(item)),
      scheduleInferred: !detail.startDate && !node.startDate
    };
  });
  fillMissingDates(tasks, edges, viewStart);
  workPackages.forEach((group) => {
    const firstAssignee = group.taskIds.flatMap((id) => assigneeIdsByTask.get(id) || [])[0];
    group.primaryAssigneeId ||= firstAssignee || null;
  });
  const taskEnd = maxDate(tasks.map(({ forecastEndDate, endDate }) => forecastEndDate || endDate));
  const sampleTaste = activity && template?.activityId === activity.id ? template.tastes?.[0] : null;
  const plannedDate = dateOrNull(tasteNode?.plannedDate || tasteNode?.targetDate || sampleTaste?.plannedDate) || toDateOnly(addDays(taskEnd || viewStart, 1));
  const forecastDate = dateOrNull(tasteNode?.forecastDate || tasteNode?.projectedCompletionDate || sampleTaste?.forecastDate) || plannedDate;
  const configuredViewEnd = activity && template?.activityId === activity.id ? template.viewEnd : null;
  const minimumViewEnd = toDateOnly(addDays(viewStart, 54));
  const viewEnd = dateOrNull(maxDate([configuredViewEnd, forecastDate, minimumViewEnd])) || minimumViewEnd;
  return {
    id: `schedule-${activity?.id || projectData.project.id}`,
    activityId: activity?.id || null,
    dataSource: "project-api",
    title: `${activity?.title || projectData.project.name} — EXECUTION TIMELINE`.toUpperCase(),
    description: activity?.description || projectData.project.description || "Dependency-aware project schedule",
    viewStart,
    viewEnd,
    todayDate: dateOrNull(todayDate) || viewStart,
    explorationSummary: {
      explored: tasks.length,
      rejected: tasks.filter(({ status }) => status === "rejected").length,
      adjusted: tasks.filter(({ status }) => status === "inProgress").length,
      selected: activity ? 1 : 0,
      confidence: activity?.confidence || "Live"
    },
    disciplines,
    users,
    workPackages,
    tasks,
    edges,
    tastes: [{
      id: tasteId,
      type: "taste",
      label: tasteNode?.label || "Project gate",
      description: tasteNode?.subtitle || "Project review",
      plannedDate,
      forecastDate,
      status: tasteNode?.tasteStatus || tasteNode?.status || "notStarted"
    }],
    constraints: {
      dependenciesHonored: projectData.constraints?.dependenciesHonored !== false,
      availabilityConflicts: Number(projectData.constraints?.availabilityConflicts || 0)
    }
  };
}

export function scheduleActivityIdFromHash(hash) {
  const query = String(hash || "").split("?")[1] || "";
  return new URLSearchParams(query).get("activity");
}
