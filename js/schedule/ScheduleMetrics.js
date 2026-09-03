import { aggregateWorkPackages } from "./ScheduleAggregator.js";
import { differenceInDays, formatDateRange, maxDate, minDate, toDateOnly } from "./DateUtils.js";

export function calculateScheduleMetrics(data, tasks = data.tasks) {
  const packages = aggregateWorkPackages(tasks, data.workPackages);
  const taste = data.tastes[0] || null;
  const plannedStart = minDate(tasks.map(({ startDate }) => startDate));
  const blocker = [...tasks]
    .filter(({ status }) => status === "blocked")
    .sort((a, b) => String(b.forecastEndDate || b.endDate).localeCompare(String(a.forecastEndDate || a.endDate)))[0] || null;
  const forecastCandidates = [taste?.forecastDate, ...tasks.map(({ forecastEndDate }) => forecastEndDate)].filter(Boolean);
  const forecastEnd = maxDate(forecastCandidates) || (taste ? new Date(`${taste.plannedDate}T00:00:00Z`) : null);
  const plannedEnd = taste?.plannedDate || toDateOnly(maxDate(tasks.map(({ endDate }) => endDate)));
  const delayDays = taste && forecastEnd ? Math.max(0, differenceInDays(taste.plannedDate, forecastEnd)) : 0;
  const blockerPackage = blocker ? packages.find(({ id }) => id === blocker.workPackageId) || null : null;
  const serializedEdges = data.edges.filter(({ critical, blocked, type }) => critical === true && !(blocked === true && type === "taste"));
  return {
    plannedStart: plannedStart ? toDateOnly(plannedStart) : null,
    plannedEnd,
    forecastEnd: forecastEnd ? toDateOnly(forecastEnd) : plannedEnd,
    plannedRange: plannedStart && plannedEnd ? formatDateRange(plannedStart, plannedEnd) : "—",
    forecastRange: plannedStart && forecastEnd ? formatDateRange(plannedStart, forecastEnd) : "—",
    delayDays,
    delayWeeks: Math.max(0, Math.ceil(delayDays / 7)),
    parallelWorkstreams: new Set(tasks.map(({ disciplineId }) => disciplineId)).size,
    serializedHandoffs: serializedEdges.length,
    workPackageCount: packages.length,
    activityCount: tasks.length,
    blocker,
    blockerPackage,
    taste,
    packages,
    dependenciesHonored: data.constraints?.dependenciesHonored !== false,
    availabilityConflicts: Number(data.constraints?.availabilityConflicts || 0)
  };
}
