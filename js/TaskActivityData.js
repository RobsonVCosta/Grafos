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
  return {
    taskId: task.id,
    description: stored.description || task.description || "No description has been added for this activity yet.",
    assignee: {
      name: stored.assignee?.name || group?.owner?.name || "Unassigned",
      role: stored.assignee?.role || ROLE_BY_DISCIPLINE[task.disciplineId] || discipline?.label || "Contributor"
    },
    dueDate: stored.dueDate || group?.dueDate || "—",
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
      dueDate: detail.dueDate,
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
