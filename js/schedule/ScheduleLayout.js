import { dateToPosition, durationToWidth, getScaleUnits, scaleViewport } from "./DateUtils.js";

export const SCHEDULE_LAYOUT = Object.freeze({
  day: { unitWidth: 90, laneHeight: 137, headerHeight: 54, barHeight: 34, rowGap: 44, rowOffset: 18 },
  week: { unitWidth: 160, laneHeight: 116, headerHeight: 58, barHeight: 62, rowGap: 0, rowOffset: 27 },
  labelWidth: 86
});

export function buildScheduleLayout({ items, disciplines, viewStart, viewEnd, scale }) {
  const preset = SCHEDULE_LAYOUT[scale];
  const viewport = scaleViewport({ startDate: viewStart, endDate: viewEnd, unitWidth: preset.unitWidth }, scale);
  const units = getScaleUnits(viewport, scale);
  const view = { ...viewport, unitWidth: preset.unitWidth };
  const disciplineIndex = new Map(disciplines.map(({ id }, index) => [id, index]));
  const rowCounts = disciplines.map(() => 1);
  const assignedRows = new Map();
  if (scale === "day") {
    disciplines.forEach((discipline, lane) => {
      const laneItems = items.filter(({ disciplineId }) => disciplineId === discipline.id).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
      const rowEnds = [];
      laneItems.forEach((item) => {
        let row = Number.isInteger(item.row) && item.row >= 0 ? item.row : rowEnds.findIndex((endDate) => endDate < item.startDate);
        if (row < 0) row = rowEnds.length;
        rowEnds[row] = item.endDate;
        assignedRows.set(item.id, row);
      });
      rowCounts[lane] = Math.max(1, rowEnds.length, ...laneItems.map((item) => (assignedRows.get(item.id) || 0) + 1));
    });
  }
  const lanes = [];
  let laneTop = preset.headerHeight;
  disciplines.forEach((discipline, index) => {
    const height = scale === "day"
      ? Math.max(preset.laneHeight, preset.rowOffset + (rowCounts[index] - 1) * preset.rowGap + preset.barHeight + 4)
      : preset.laneHeight;
    lanes.push({ id: discipline.id, index, y: laneTop, height });
    laneTop += height;
  });
  const nodes = new Map();
  items.forEach((item) => {
    const lane = disciplineIndex.get(item.disciplineId) || 0;
    const x = SCHEDULE_LAYOUT.labelWidth + dateToPosition(item.startDate, view, scale) + 7;
    const y = lanes[lane].y + preset.rowOffset + (scale === "day" ? Number(assignedRows.get(item.id) || 0) * preset.rowGap : 0);
    const calculatedWidth = durationToWidth(item.startDate, item.endDate, view, scale);
    nodes.set(item.id, {
      id: item.id,
      x,
      y,
      width: scale === "week" ? Math.max(300, calculatedWidth) : calculatedWidth,
      height: preset.barHeight,
      lane,
      centerX: x,
      centerY: y + preset.barHeight / 2
    });
  });
  const worldWidth = SCHEDULE_LAYOUT.labelWidth + units.length * preset.unitWidth;
  const worldHeight = laneTop;
  return { scale, preset, viewport, view, units, nodes, lanes, worldWidth, worldHeight };
}

export function tasteLayout(taste, layout) {
  const plannedX = SCHEDULE_LAYOUT.labelWidth + dateToPosition(taste.plannedDate, layout.view, layout.scale) + layout.preset.unitWidth / 2;
  const forecastX = SCHEDULE_LAYOUT.labelWidth + dateToPosition(taste.forecastDate, layout.view, layout.scale) + layout.preset.unitWidth / 2;
  const plannedLane = layout.lanes[Math.min(1, layout.lanes.length - 1)];
  const forecastLane = layout.lanes[Math.max(0, layout.lanes.length - 1)];
  const plannedY = plannedLane.y + plannedLane.height * .48;
  const forecastY = forecastLane.y + forecastLane.height * .52;
  return {
    planned: { id: taste.id, x: plannedX, y: plannedY, width: 1, height: 1, centerX: plannedX, centerY: plannedY },
    forecast: { id: `${taste.id}-forecast`, x: forecastX, y: forecastY, width: 1, height: 1, centerX: forecastX, centerY: forecastY }
  };
}
