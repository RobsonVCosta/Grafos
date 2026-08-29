const TASK_PROGRESS = {
  todo: 0,
  done: 100,
  inProgress: 0,
  blocked: 0,
  cancelled: 0
};

function clampPercent(value) {
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function taskProgress(node) {
  return Number.isFinite(node?.progress)
    ? clampPercent(node.progress)
    : TASK_PROGRESS[node?.status] ?? 0;
}

export function decorateNodeProgress(data) {
  const showDeliveryProgress = data?.viewMode === "deliveryBreakdown";
  (data?.nodes || []).forEach((node) => {
    if (showDeliveryProgress && node.type === "task") node.nodeProgress = { percent: taskProgress(node) };
    else delete node.nodeProgress;
  });
  return data;
}

export { TASK_PROGRESS };
