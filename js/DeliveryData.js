const INCOMPLETE_STATUSES = new Set(["todo", "inProgress", "blocked"]);

export function deliveryTasks(activity) {
  return (activity?.nodes || []).filter(({ type }) => type === "task");
}

export function deliverySummary(activity) {
  const tasks = deliveryTasks(activity);
  const completed = tasks.filter(({ status }) => status === "done").length;
  const total = tasks.length;
  return {
    completed,
    total,
    remaining: total - completed,
    percent: total ? Math.round((completed / total) * 100) : 0,
    disciplineCount: new Set(tasks.map(({ disciplineId }) => disciplineId).filter(Boolean)).size
  };
}

export function deliveryGroups(activity) {
  const nodeMap = new Map((activity?.nodes || []).map((node) => [node.id, node]));
  return (activity?.deliveryGroups || []).map((group) => {
    const tasks = (group.taskIds || []).map((id) => nodeMap.get(id)).filter(Boolean);
    const completed = tasks.filter(({ status }) => status === "done").length;
    const pending = tasks.find(({ status }) => INCOMPLETE_STATUSES.has(status)) || null;
    return { ...group, tasks, completed, total: tasks.length, pending };
  });
}

export function blockingDeliveries(activity) {
  const nodeMap = new Map((activity?.nodes || []).map((node) => [node.id, node]));
  return (activity?.edges || [])
    .filter((edge) => edge.target === activity.primaryTasteId && edge.blocksTaste === true)
    .map((edge) => nodeMap.get(edge.source))
    .filter((node) => node?.type === "task" && node.status !== "done" && node.status !== "cancelled");
}

export function activityGraphData(activity, projectData) {
  const disciplines = projectData.disciplines || [];
  const disciplineIds = new Set(disciplines.map(({ id }) => id));
  const nodes = (activity.nodes || []).map((node) => {
    const detail = activity.taskDetails?.[node.id] || {};
    const normalized = {
      ...node,
      phaseId: "delivery",
      ...(node.type === "task" ? { filterData: {
        priority: detail.priority || node.metadata?.priority,
        owner: detail.assignee || node.metadata?.owner,
        description: detail.description,
        startDate: detail.startDate,
        dueDate: detail.dueDate,
        projectedCompletionDate: detail.projectedCompletionDate,
        actualCompletionDate: detail.actualCompletionDate
      } } : {})
    };
    if (normalized.disciplineId && !disciplineIds.has(normalized.disciplineId)) delete normalized.disciplineId;
    return normalized;
  });
  const preferredDiscipline = nodes.find(({ type, disciplineId }) => type === "master" && disciplineId)?.disciplineId;
  return {
    project: projectData.project,
    viewMode: "deliveryBreakdown",
    includeDependencies: true,
    editable: projectData.editable !== false,
    tastePhaseEditable: false,
    tasteReviewable: projectData.tasteReviewable === true,
    _graphId: activity._graphId,
    activeDisciplineId: disciplineIds.has(preferredDiscipline) ? preferredDiscipline : disciplines[0]?.id || null,
    layout: projectData.layout,
    phases: [{ id: "delivery", label: "CROSS-DISCIPLINE DELIVERY", start: 0, end: 100, color: "#f8fbff", textColor: "#41628f" }],
    disciplines,
    savedFilters: projectData.savedFilters || [],
    nodes,
    edges: activity.edges
  };
}
