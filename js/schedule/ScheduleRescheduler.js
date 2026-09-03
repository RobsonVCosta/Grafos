import { addDays, differenceInDays, maxDate, minDate, toDateOnly } from "./DateUtils.js";

function taskById(tasks, id) {
  return tasks.find((task) => task.id === id) || null;
}

export function taskDurationDays(task) {
  return Math.max(1, differenceInDays(task.startDate, task.endDate) + 1);
}

export function rescheduleByDays({ task, deltaDays, tasks, edges, viewStart, viewEnd }) {
  if (!task?.startDate || !task?.endDate) throw new TypeError("A scheduled task with start and end dates is required.");
  const duration = taskDurationDays(task);
  const earliestVisible = toDateOnly(viewStart);
  const latestVisible = toDateOnly(addDays(viewEnd, -(duration - 1)));
  let startDate = toDateOnly(addDays(task.startDate, Math.round(Number(deltaDays) || 0)));
  if (startDate < earliestVisible) startDate = earliestVisible;
  if (startDate > latestVisible) startDate = latestVisible;
  const endDate = toDateOnly(addDays(startDate, duration - 1));

  const predecessors = (edges || [])
    .filter((edge) => edge.target === task.id)
    .map((edge) => taskById(tasks, edge.source))
    .filter(Boolean);
  const successors = (edges || [])
    .filter((edge) => edge.source === task.id)
    .map((edge) => taskById(tasks, edge.target))
    .filter(Boolean);
  const predecessorEnd = maxDate(predecessors.map((item) => item.endDate));
  const successorStart = minDate(successors.map((item) => item.startDate));

  if (predecessorEnd && startDate <= toDateOnly(predecessorEnd)) {
    return { valid: false, startDate, endDate, deltaDays: differenceInDays(task.startDate, startDate), reason: `Move after ${predecessors.find((item) => item.endDate === toDateOnly(predecessorEnd))?.label || "its predecessor"}.` };
  }
  if (successorStart && endDate >= toDateOnly(successorStart)) {
    return { valid: false, startDate, endDate, deltaDays: differenceInDays(task.startDate, startDate), reason: `Move before ${successors.find((item) => item.startDate === toDateOnly(successorStart))?.label || "its successor"}.` };
  }
  return {
    valid: true,
    startDate,
    endDate,
    deltaDays: differenceInDays(task.startDate, startDate)
  };
}
