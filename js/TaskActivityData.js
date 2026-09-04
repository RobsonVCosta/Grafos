const ROLE_BY_DISCIPLINE = {
  "game-design": "Game Designer",
  tech: "Technical Designer",
  "visual-design": "Visual Designer",
  sound: "Sound Designer",
  "product-architect": "Product Architect"
};

export function taskActivityDetail(activity, task, projectData) {
  if (!task) return null;
  const group = (activity?.deliveryGroups || []).find(({ taskIds }) => taskIds?.includes(task.id));
  const discipline = (projectData?.disciplines || []).find(({ id }) => id === task.disciplineId);
  const stored = activity?.taskDetails?.[task.id] || {};
  const assignees = stored.assignees?.length
    ? structuredClone(stored.assignees)
    : stored.assignee?.id
      ? [structuredClone(stored.assignee)]
      : [];
  const primaryAssignee = assignees[0] || stored.assignee || group?.owner || null;
  return {
    taskId: task.id,
    description: stored.description || task.description || "No description has been added for this activity yet.",
    assignee: {
      name: primaryAssignee?.name || "Unassigned",
      role: primaryAssignee?.role || ROLE_BY_DISCIPLINE[task.disciplineId] || discipline?.label || "Contributor",
      avatarUrl: primaryAssignee?.avatarUrl || null
    },
    assignees,
    startDate: stored.startDate || null,
    dueDate: stored.dueDate || stored.dueDateLabel || group?.dueDate || "—",
    dueDateLabel: stored.dueDateLabel || group?.dueDate || null,
    projectedCompletionDate: stored.projectedCompletionDate || null,
    actualCompletionDate: stored.actualCompletionDate || null,
    priority: stored.priority || task.metadata?.priority || "Normal",
    estimate: stored.estimate || task.metadata?.estimate || "Not estimated",
    discipline: stored.discipline || discipline?.label || "Unassigned",
    evidence: structuredClone(stored.evidence || []),
    comments: structuredClone(stored.comments || []),
    activityLog: structuredClone(stored.activityLog || [])
  };
}

export function ensureTaskActivityDetail(activity, task, projectData) {
  activity.taskDetails ||= {};
  if (!activity.taskDetails[task.id]) {
    const detail = taskActivityDetail(activity, task, projectData);
    activity.taskDetails[task.id] = {
      description: detail.description,
      assignee: detail.assignee,
      assignees: detail.assignees,
      startDate: detail.startDate,
      dueDate: detail.dueDate,
      dueDateLabel: detail.dueDateLabel,
      projectedCompletionDate: detail.projectedCompletionDate,
      actualCompletionDate: detail.actualCompletionDate,
      priority: detail.priority,
      estimate: detail.estimate,
      discipline: detail.discipline,
      evidence: detail.evidence,
      comments: detail.comments,
      activityLog: detail.activityLog
    };
  }
  return activity.taskDetails[task.id];
}

export { ROLE_BY_DISCIPLINE };
