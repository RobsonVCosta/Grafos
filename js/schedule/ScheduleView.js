import { GraphViewport } from "../GraphViewport.js";
import { Minimap } from "../Minimap.js";
import { iconElement } from "../icons.js";
import { aggregateDependencies, aggregateWorkPackages, filterTasks, visibleAvatarGroup } from "./ScheduleAggregator.js";
import { addDays, dateToPosition, formatDateRange, formatDayHeader, formatWeekHeader, toDateOnly } from "./DateUtils.js";
import { buildScheduleLayout, SCHEDULE_LAYOUT, tasteLayout } from "./ScheduleLayout.js";
import { calculateScheduleMetrics } from "./ScheduleMetrics.js";
import { rescheduleByDays } from "./ScheduleRescheduler.js";
import { ScheduleState } from "./ScheduleState.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const STATUS_LABELS = Object.freeze({
  todo: "To do",
  done: "Done",
  inProgress: "In progress",
  blocked: "Blocked",
  cancelled: "Cancelled",
  rejected: "Rejected"
});

function element(ownerDocument, tag, className = "", text = null) {
  const node = ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(ownerDocument, label, className, action = null) {
  const node = element(ownerDocument, "button", className);
  node.type = "button";
  node.setAttribute("aria-label", label);
  if (action) node.dataset.action = action;
  return node;
}

function svgElement(ownerDocument, name, attributes = {}) {
  const node = ownerDocument.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function percentage(value) {
  return `${Math.max(0, Math.min(100, Number(value) || 0))}%`;
}

export class ScheduleView {
  constructor({ container, data, onTaskReschedule = null, onTaskAssigneeChange = null }) {
    this.container = container;
    this.data = structuredClone(data);
    this.ownerDocument = container.ownerDocument || document;
    this.state = new ScheduleState({
      viewStart: data.viewStart,
      viewEnd: toDateOnly(addDays(data.viewStart, 13))
    });
    this.userMap = new Map(this.data.users.map((user) => [user.id, user]));
    this.disciplineMap = new Map(this.data.disciplines.map((discipline) => [discipline.id, discipline]));
    this.packageCache = aggregateWorkPackages(this.data.tasks, this.data.workPackages);
    this.packageMap = new Map(this.packageCache.map((item) => [item.id, item]));
    this.abortController = new AbortController();
    this.elements = {};
    this.timeline = null;
    this.viewportController = null;
    this.minimap = null;
    this.lastRenderReason = "initial";
    this.semanticZoomPending = false;
    this.onTaskReschedule = onTaskReschedule;
    this.onTaskAssigneeChange = onTaskAssigneeChange;
    this.taskDrag = null;
    this.suppressTaskClickUntil = 0;
    this.announceTimer = null;
    this.assigneeSavingTaskId = null;
  }

  render() {
    const shell = element(this.ownerDocument, "section", "schedule-view");
    shell.setAttribute("aria-label", `Schedule for ${this.data.title}`);
    shell.dataset.source = this.data.dataSource || "json";
    const main = element(this.ownerDocument, "main", "schedule-main");
    const panel = element(this.ownerDocument, "aside", "schedule-side-panel");
    panel.setAttribute("aria-live", "polite");
    const tooltip = element(this.ownerDocument, "div", "schedule-tooltip");
    tooltip.id = `schedule-tooltip-${this.data.id}`;
    tooltip.role = "tooltip";
    tooltip.hidden = true;
    const announcer = element(this.ownerDocument, "div", "schedule-toast");
    announcer.setAttribute("aria-live", "polite");
    announcer.hidden = true;
    shell.append(main, panel, tooltip, announcer);
    this.container.replaceChildren(shell);
    this.elements = { shell, main, panel, tooltip, announcer };
    this.#bind();
    this.refresh({ fit: true });
    return this;
  }

  setScale(scale) {
    const previous = this.state.snapshot();
    const next = this.state.setScale(scale);
    if (scale === "week") {
      const selectedTask = this.data.tasks.find(({ id }) => id === previous.selectedItemId);
      next.selectedItemId = selectedTask?.workPackageId || (this.packageMap.has(previous.selectedItemId) ? previous.selectedItemId : null);
      next.viewStart = this.data.viewStart;
      next.viewEnd = this.data.viewEnd;
    } else {
      const selectedPackage = this.packageMap.get(previous.selectedItemId);
      const selectedTaskId = selectedPackage ? this.#preferredTaskId(selectedPackage) : previous.selectedItemId;
      next.selectedItemId = this.data.tasks.some(({ id }) => id === selectedTaskId) ? selectedTaskId : null;
      const focusStart = selectedPackage?.startDate || this.data.viewStart;
      next.viewStart = focusStart;
      next.viewEnd = toDateOnly(addDays(focusStart, 13));
    }
    this.state.update(next, "scale-range");
    this.lastRenderReason = "scale";
    this.refresh({ fit: true });
    this.elements.shell.dispatchEvent(new CustomEvent("schedule:scale-change", {
      bubbles: true,
      detail: { scale: next.scale, detail: next.detail }
    }));
    return this;
  }

  setDetail(detail) {
    if (detail === "tasks") return this.setScale("day");
    if (detail === "summary") return this.setScale("week");
    this.state.setDetail(detail);
    this.refresh({ fit: false });
    return this;
  }

  selectItem(itemId, { focus = false } = {}) {
    const snapshot = this.state.snapshot();
    let resolvedId = itemId;
    if (snapshot.scale === "week") {
      const task = this.data.tasks.find(({ id }) => id === itemId);
      resolvedId = task?.workPackageId || itemId;
    }
    const collection = snapshot.scale === "day" ? this.data.tasks : this.packageCache;
    const item = collection.find(({ id }) => id === resolvedId) || null;
    this.state.update({ selectedItemId: item?.id || null }, "selection");
    this.#applySelection();
    this.#renderPanel();
    if (focus && item) {
      const node = this.timeline?.layout.nodes.get(item.id);
      if (node) this.viewportController?.centerAt(node.x + node.width / 2, node.y + node.height / 2);
    }
    if (item) {
      this.elements.shell.dispatchEvent(new CustomEvent("schedule:item-select", {
        bubbles: true,
        detail: { item: structuredClone(item), scale: snapshot.scale }
      }));
    }
    return item;
  }

  focusDateRange(startDate, endDate) {
    this.state.update({ viewStart: toDateOnly(startDate), viewEnd: toDateOnly(endDate) }, "range");
    this.refresh({ fit: true });
    return this;
  }

  fitView() {
    if (!this.timeline || !this.viewportController) return this;
    const rect = this.elements.viewport.getBoundingClientRect();
    const { worldWidth, worldHeight } = this.timeline.layout;
    const scale = Math.max(.35, Math.min(1, (rect.width - 2) / worldWidth, (rect.height - 2) / worldHeight));
    this.viewportController.setTransform(0, 0, scale);
    return this;
  }

  setFilters(filters) {
    this.state.update({ filters }, "filters");
    this.refresh({ fit: false });
    return this;
  }

  async rescheduleTask(itemId, startDate) {
    const task = this.data.tasks.find(({ id }) => id === itemId);
    if (!task) throw new RangeError(`Unknown schedule task: ${itemId}`);
    const deltaDays = Math.round((new Date(`${startDate}T00:00:00Z`) - new Date(`${task.startDate}T00:00:00Z`)) / 86_400_000);
    return this.#commitTaskReschedule(task, rescheduleByDays({
      task,
      deltaDays,
      tasks: this.data.tasks,
      edges: this.data.edges,
      viewStart: this.state.snapshot().viewStart,
      viewEnd: this.state.snapshot().viewEnd
    }));
  }

  async assignTask(itemId, userId) {
    const task = this.data.tasks.find(({ id }) => id === itemId);
    const user = this.userMap.get(userId);
    if (!task) throw new RangeError(`Unknown schedule task: ${itemId}`);
    if (!user) throw new RangeError(`Unknown project member: ${userId}`);
    if (task.assigneeIds?.includes(userId)) return { saved: false, unchanged: true };
    return this.#commitTaskAssigneeChange(task, user, "add");
  }

  async unassignTask(itemId, userId) {
    const task = this.data.tasks.find(({ id }) => id === itemId);
    const user = this.userMap.get(userId);
    if (!task) throw new RangeError(`Unknown schedule task: ${itemId}`);
    if (!user) throw new RangeError(`Unknown project member: ${userId}`);
    if (!task.assigneeIds?.includes(userId)) return { saved: false, unchanged: true };
    return this.#commitTaskAssigneeChange(task, user, "remove");
  }

  togglePanel(force) {
    const collapsed = force ?? !this.elements.shell.classList.contains("is-panel-collapsed");
    this.elements.shell.classList.toggle("is-panel-collapsed", collapsed);
    requestAnimationFrame(() => this.fitView());
    return this;
  }

  refresh({ fit = false } = {}) {
    const snapshot = this.state.snapshot();
    this.#renderMain(snapshot);
    this.#renderPanel();
    if (fit) requestAnimationFrame(() => requestAnimationFrame(() => this.fitView()));
    return this;
  }

  destroy(removeChildren = true) {
    this.abortController.abort();
    this.viewportController?.destroy();
    this.viewportController = null;
    this.minimap = null;
    clearTimeout(this.announceTimer);
    if (removeChildren) this.container.replaceChildren();
  }

  #renderMain(snapshot) {
    this.viewportController?.destroy();
    this.viewportController = null;
    this.minimap = null;
    this.elements.main.replaceChildren();

    const exploration = this.#createExplorationSummary();
    const heading = this.#createHeading(snapshot);
    const viewport = element(this.ownerDocument, "div", "schedule-viewport");
    viewport.tabIndex = 0;
    viewport.setAttribute("aria-label", "Schedule timeline. Drag the background to pan and use the zoom controls to change scale.");
    const world = element(this.ownerDocument, "div", "schedule-world");
    viewport.append(world);
    const controls = this.#createBottomControls(snapshot);
    const legend = this.#createLegend();
    this.elements.main.append(exploration, heading.wrapper, viewport, controls.bar, legend);
    this.elements.viewport = viewport;
    this.elements.world = world;
    this.elements.minimapHost = controls.minimapHost;
    this.elements.scaleSelect = heading.scaleSelect;
    this.elements.detailSelect = heading.detailSelect;
    this.elements.headingSubtitle = heading.subtitle;
    this.#renderTimeline(snapshot);
  }

  #createExplorationSummary() {
    const summary = this.data.explorationSummary || {};
    const row = element(this.ownerDocument, "div", "schedule-exploration");
    [
      ["architect", summary.explored, "hypotheses explored", "blue"],
      [null, summary.rejected, "rejected", "neutral"],
      ["comment", summary.adjusted, "adjusted", "orange"],
      ["check", summary.selected, "selected", "green"]
    ].forEach(([iconName, value, label, tone]) => {
      const item = element(this.ownerDocument, "span", `schedule-exploration__item schedule-exploration__item--${tone}`);
      if (iconName) item.append(iconElement(iconName, "", this.ownerDocument));
      else item.append(element(this.ownerDocument, "span", "schedule-exploration__ring"));
      item.append(this.ownerDocument.createTextNode(`${value ?? 0} ${label}`));
      row.append(item);
    });
    const confidence = element(this.ownerDocument, "span", "schedule-confidence");
    confidence.append(this.ownerDocument.createTextNode("Confidence: "), element(this.ownerDocument, "strong", "", summary.confidence || "—"));
    row.append(confidence);
    return row;
  }

  #createHeading(snapshot) {
    const wrapper = element(this.ownerDocument, "header", "schedule-heading");
    const copy = element(this.ownerDocument, "div", "schedule-heading__copy");
    const title = element(this.ownerDocument, "h1", "", this.data.title);
    const subtitleText = snapshot.scale === "week"
      ? `${this.data.tasks.length} activities grouped into ${this.packageCache.length} work packages · Weekly summary`
      : `${this.data.description} · ${formatDateRange(snapshot.viewStart, snapshot.viewEnd, "en-US", { includeYear: true })}`;
    const subtitle = element(this.ownerDocument, "p", "", subtitleText);
    copy.append(title, subtitle);

    const actions = element(this.ownerDocument, "div", "schedule-heading__actions");
    const autoSchedule = button(this.ownerDocument, "Auto-schedule", "schedule-outline-button", "auto-schedule");
    autoSchedule.append(iconElement("sparkles", "", this.ownerDocument), this.ownerDocument.createTextNode("Auto-schedule"));
    const baseline = button(this.ownerDocument, "Save baseline", "schedule-outline-button", "baseline");
    baseline.append(iconElement("bookmark", "", this.ownerDocument), this.ownerDocument.createTextNode("Baseline"));
    const scaleSelect = this.#createLabeledSelect("Scale", "scale", [["day", "DAY"], ["week", "WEEK"]], snapshot.scale);
    const detailSelect = this.#createLabeledSelect("Detail", "detail", [["tasks", "TASKS"], ["summary", "SUMMARY"]], snapshot.detail);
    const more = button(this.ownerDocument, "More schedule options", "schedule-more-button", "more");
    more.append(iconElement("more", "", this.ownerDocument));
    actions.append(autoSchedule, baseline, scaleSelect.wrapper, detailSelect.wrapper, more);
    if (snapshot.scale === "week") {
      const hint = button(this.ownerDocument, "Zoom in for task detail", "schedule-drill-hint", "drill-selected");
      hint.append(iconElement("fit", "", this.ownerDocument), this.ownerDocument.createTextNode("Zoom in for task detail"));
      actions.append(hint);
    }
    wrapper.append(copy, actions);
    return { wrapper, subtitle, scaleSelect: scaleSelect.select, detailSelect: detailSelect.select };
  }

  #createLabeledSelect(label, stateKey, options, value) {
    const wrapper = element(this.ownerDocument, "label", "schedule-select");
    wrapper.append(element(this.ownerDocument, "span", "", `${label}:`));
    const select = element(this.ownerDocument, "select");
    select.dataset.scheduleState = stateKey;
    select.setAttribute("aria-label", `${label} da agenda`);
    options.forEach(([optionValue, optionLabel]) => {
      const option = element(this.ownerDocument, "option", "", optionLabel);
      option.value = optionValue;
      option.selected = optionValue === value;
      select.append(option);
    });
    wrapper.append(select);
    return { wrapper, select };
  }

  #createBottomControls(snapshot) {
    const bar = element(this.ownerDocument, "div", "schedule-controls");
    const left = element(this.ownerDocument, "div", "schedule-controls__left");
    const pan = button(this.ownerDocument, "Pan timeline", "schedule-tool-button", "pan");
    pan.append(iconElement("hand", "", this.ownerDocument));
    const zoomOut = button(this.ownerDocument, "Zoom out", "schedule-tool-button", "zoom-out");
    zoomOut.append(iconElement("minus", "", this.ownerDocument));
    const zoomIn = button(this.ownerDocument, "Zoom in", "schedule-tool-button", "zoom-in");
    zoomIn.append(iconElement("plus", "", this.ownerDocument));
    const fit = button(this.ownerDocument, "Fit schedule", "schedule-tool-button schedule-tool-button--text", "fit");
    fit.textContent = "Fit";
    const filters = button(this.ownerDocument, "Schedule filters", "schedule-filter-button", "toggle-filters");
    filters.append(iconElement("filter", "", this.ownerDocument), this.ownerDocument.createTextNode("Filters"));
    const discipline = this.#createLabeledSelect("Discipline", "discipline-filter", [["all", "All"], ...this.data.disciplines.map(({ id, label }) => [id, label])], snapshot.filters.disciplineId);
    const status = this.#createLabeledSelect("Status", "status-filter", [["all", "All"], ...Object.entries(STATUS_LABELS).map(([id, label]) => [id, label])], snapshot.filters.status);
    discipline.wrapper.classList.add("schedule-select--filter");
    status.wrapper.classList.add("schedule-select--filter");
    const dependencies = this.#createToggle("Show dependencies", "show-dependencies", snapshot.showDependencies);
    const critical = this.#createToggle("Critical path", "show-critical", snapshot.showCriticalPath);
    left.append(pan, zoomOut, zoomIn, fit, filters, discipline.wrapper, status.wrapper, dependencies, critical);
    const mode = element(this.ownerDocument, "div", "schedule-display-mode");
    mode.append(element(this.ownerDocument, "span", "is-active", "Dependencies"), element(this.ownerDocument, "span", "", "Capacity"));
    const minimapHost = element(this.ownerDocument, "div", "schedule-minimap graph-minimap");
    const right = element(this.ownerDocument, "div", "schedule-controls__right");
    right.append(mode, minimapHost);
    bar.append(left, right);
    return { bar, minimapHost };
  }

  #createToggle(label, action, checked) {
    const wrapper = element(this.ownerDocument, "label", "schedule-toggle");
    const input = element(this.ownerDocument, "input");
    input.type = "checkbox";
    input.checked = checked;
    input.dataset.action = action;
    wrapper.append(input, element(this.ownerDocument, "span", "", label));
    return wrapper;
  }

  #createLegend() {
    const legend = element(this.ownerDocument, "div", "schedule-legend");
    Object.entries(STATUS_LABELS).forEach(([status, label]) => {
      if (status === "cancelled") return;
      const item = element(this.ownerDocument, "span", "schedule-legend__item");
      const indicator = element(this.ownerDocument, "span", "schedule-legend__indicator");
      indicator.dataset.status = status;
      item.append(indicator, this.ownerDocument.createTextNode(label));
      legend.append(item);
    });
    [
      ["ready", "Ready to test"],
      ["partial", "Partial"],
      ["not-started", "Not started"]
    ].forEach(([tone, label]) => {
      const item = element(this.ownerDocument, "span", "schedule-legend__item");
      const checkpoint = element(this.ownerDocument, "span", `schedule-legend__checkpoint schedule-legend__checkpoint--${tone}`);
      checkpoint.append(iconElement("forkKnife", "", this.ownerDocument));
      item.append(checkpoint, this.ownerDocument.createTextNode(label));
      legend.append(item);
    });
    const selected = element(this.ownerDocument, "span", "schedule-legend__item");
    selected.append(element(this.ownerDocument, "span", "schedule-legend__selected"), this.ownerDocument.createTextNode("Selected"));
    legend.append(selected);
    return legend;
  }

  #renderTimeline(snapshot) {
    const visibleTasks = filterTasks(this.data.tasks, snapshot.filters);
    const items = snapshot.scale === "day" ? visibleTasks : aggregateWorkPackages(visibleTasks, this.data.workPackages).filter(({ totalActivities }) => totalActivities > 0);
    const layout = buildScheduleLayout({
      items,
      disciplines: this.data.disciplines,
      viewStart: snapshot.viewStart,
      viewEnd: snapshot.viewEnd,
      scale: snapshot.scale
    });
    const taste = this.data.tastes[0];
    const tasteNodes = tasteLayout(taste, layout);
    const visibleTaskIds = new Set(visibleTasks.map(({ id }) => id));
    const filteredEdges = this.data.edges.filter((edge) => visibleTaskIds.has(edge.source) && (visibleTaskIds.has(edge.target) || edge.target === taste.id));
    const edges = snapshot.scale === "day" ? filteredEdges : aggregateDependencies(visibleTasks, items, filteredEdges);
    this.timeline = { visibleTasks, items, layout, tasteNodes, edges };

    this.elements.world.style.width = `${layout.worldWidth}px`;
    this.elements.world.style.height = `${layout.worldHeight}px`;
    this.elements.world.replaceChildren();
    this.#renderGrid(layout, snapshot);
    this.#renderDependencies(edges, layout, tasteNodes, snapshot);
    items.forEach((item) => this.elements.world.append(snapshot.scale === "day" ? this.#createTaskBar(item, layout.nodes.get(item.id)) : this.#createPackageBar(item, layout.nodes.get(item.id))));
    this.#renderTasteNodes(taste, tasteNodes, layout);
    this.#applySelection();

    this.viewportController = new GraphViewport({
      viewport: this.elements.viewport,
      world: this.elements.world,
      width: layout.worldWidth,
      height: layout.worldHeight,
      editable: false,
      nodeSelector: ".schedule-item",
      onChange: (transform) => {
        this.state.update({ transform: { scale: transform.scale, translateX: transform.x, translateY: transform.y } }, "transform");
        this.minimap?.updateViewport(transform);
        this.#maybeSemanticDrillDown(transform.scale);
      }
    });
    if (snapshot.transform) {
      this.viewportController.setTransform(snapshot.transform.translateX, snapshot.transform.translateY, snapshot.transform.scale);
    }
    this.#renderMinimap(items, edges, layout, tasteNodes);
  }

  #renderGrid(layout, snapshot) {
    const header = element(this.ownerDocument, "div", "schedule-time-header");
    header.style.width = `${layout.worldWidth}px`;
    header.style.height = `${layout.preset.headerHeight}px`;
    const corner = element(this.ownerDocument, "div", "schedule-time-header__corner");
    corner.style.width = `${SCHEDULE_LAYOUT.labelWidth}px`;
    corner.append(iconElement("chevron", "", this.ownerDocument), iconElement("chevron", "", this.ownerDocument));
    header.append(corner);
    layout.units.forEach((unit) => {
      const cell = element(this.ownerDocument, "div", "schedule-time-header__cell");
      cell.dataset.date = unit.startDate;
      cell.style.left = `${SCHEDULE_LAYOUT.labelWidth + unit.index * layout.preset.unitWidth}px`;
      cell.style.width = `${layout.preset.unitWidth}px`;
      if (snapshot.scale === "day") {
        const value = formatDayHeader(unit.startDate);
        if (value.isWeekend) cell.classList.add("is-weekend");
        cell.append(element(this.ownerDocument, "strong", "", value.weekday), element(this.ownerDocument, "span", "", value.day));
      } else {
        const value = formatWeekHeader(unit.startDate, unit.endDate, unit.index);
        cell.append(element(this.ownerDocument, "strong", "", value.title), element(this.ownerDocument, "span", "", value.range));
      }
      header.append(cell);
      const gridLine = element(this.ownerDocument, "span", "schedule-grid-line");
      gridLine.style.left = `${SCHEDULE_LAYOUT.labelWidth + unit.index * layout.preset.unitWidth}px`;
      gridLine.style.top = `${layout.preset.headerHeight}px`;
      gridLine.style.height = `${layout.worldHeight - layout.preset.headerHeight}px`;
      this.elements.world.append(gridLine);
      if (snapshot.scale === "day" && formatDayHeader(unit.startDate).isWeekend) {
        const weekend = element(this.ownerDocument, "span", "schedule-weekend-column");
        weekend.style.left = `${SCHEDULE_LAYOUT.labelWidth + unit.index * layout.preset.unitWidth}px`;
        weekend.style.top = `${layout.preset.headerHeight}px`;
        weekend.style.width = `${layout.preset.unitWidth}px`;
        weekend.style.height = `${layout.worldHeight - layout.preset.headerHeight}px`;
        this.elements.world.append(weekend);
      }
    });
    this.elements.world.append(header);

    this.data.disciplines.forEach((discipline, index) => {
      const lane = element(this.ownerDocument, "section", "schedule-lane");
      lane.style.setProperty("--discipline-color", discipline.color);
      lane.style.top = `${layout.lanes[index].y}px`;
      lane.style.width = `${layout.worldWidth}px`;
      lane.style.height = `${layout.lanes[index].height}px`;
      lane.dataset.disciplineId = discipline.id;
      const label = element(this.ownerDocument, "div", "schedule-lane__label");
      label.style.width = `${SCHEDULE_LAYOUT.labelWidth}px`;
      const icon = element(this.ownerDocument, "span", "schedule-lane__icon");
      icon.append(iconElement(discipline.icon, "", this.ownerDocument));
      label.append(icon, element(this.ownerDocument, "strong", "", discipline.label));
      lane.append(label);
      this.elements.world.append(lane);
    });

    const todayPosition = SCHEDULE_LAYOUT.labelWidth + dateToPosition(this.data.todayDate, layout.view, snapshot.scale);
    if (todayPosition >= SCHEDULE_LAYOUT.labelWidth && todayPosition <= layout.worldWidth) {
      const today = element(this.ownerDocument, "div", "schedule-today");
      today.style.left = `${todayPosition}px`;
      today.style.top = `${layout.preset.headerHeight - 3}px`;
      today.style.height = `${layout.worldHeight - layout.preset.headerHeight + 3}px`;
      const label = element(this.ownerDocument, "span", "", `TODAY · ${formatDayHeader(this.data.todayDate).day}`);
      today.append(label);
      this.elements.world.append(today);
    }
  }

  #renderDependencies(edges, layout, tasteNodes, snapshot) {
    const svg = svgElement(this.ownerDocument, "svg", {
      class: "schedule-dependencies",
      viewBox: `0 0 ${layout.worldWidth} ${layout.worldHeight}`,
      width: layout.worldWidth,
      height: layout.worldHeight,
      "aria-hidden": "true"
    });
    const defs = svgElement(this.ownerDocument, "defs");
    [
      ["schedule-arrow", "#9aabc4"],
      ["schedule-arrow-critical", "#155eef"],
      ["schedule-arrow-blocked", "#e52f27"]
    ].forEach(([id, color]) => {
      const marker = svgElement(this.ownerDocument, "marker", { id, viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "5", markerHeight: "5", orient: "auto-start-reverse" });
      marker.append(svgElement(this.ownerDocument, "path", { d: "M 0 0 L 10 5 L 0 10 z", fill: color, stroke: "none" }));
      defs.append(marker);
    });
    svg.append(defs);
    edges.forEach((edge) => {
      const source = layout.nodes.get(edge.source);
      const target = edge.target === this.data.tastes[0].id
        ? (edge.blocked ? tasteNodes.forecast : tasteNodes.planned)
        : layout.nodes.get(edge.target);
      if (!source || !target) return;
      const startX = source.x + source.width;
      const startY = source.y + source.height / 2;
      const endX = target.x - 8;
      const endY = target.y;
      const distance = Math.max(32, Math.abs(endX - startX) * .45);
      const direction = endX >= startX ? 1 : -1;
      const path = svgElement(this.ownerDocument, "path", {
        d: `M ${startX} ${startY} C ${startX + distance * direction} ${startY}, ${endX - distance * direction} ${endY}, ${endX} ${endY}`,
        class: "schedule-dependency",
        "data-edge-id": edge.id,
        "data-source": edge.source,
        "data-target": edge.target,
        "marker-end": `url(#${edge.blocked ? "schedule-arrow-blocked" : edge.critical && snapshot.showCriticalPath ? "schedule-arrow-critical" : "schedule-arrow"})`
      });
      path.classList.toggle("is-critical", Boolean(edge.critical && snapshot.showCriticalPath));
      path.classList.toggle("is-blocked", Boolean(edge.blocked));
      svg.append(path);
    });
    svg.toggleAttribute("hidden", !snapshot.showDependencies);
    this.elements.world.append(svg);
    this.elements.dependencyLayer = svg;
  }

  #createStatusIndicator(status) {
    const indicator = element(this.ownerDocument, "span", "schedule-status-indicator");
    indicator.dataset.status = status;
    indicator.setAttribute("aria-hidden", "true");
    if (status === "done") indicator.append(iconElement("check", "", this.ownerDocument));
    if (status === "blocked" || status === "rejected") indicator.append(iconElement("close", "", this.ownerDocument));
    return indicator;
  }

  #createTaskBar(task, position) {
    const discipline = this.disciplineMap.get(task.disciplineId);
    const assignee = this.userMap.get(task.assigneeIds?.[0]);
    const node = button(this.ownerDocument, `${task.label}, ${STATUS_LABELS[task.status]}, ${task.plannedEffort} days. Drag horizontally or press Shift and an arrow key to change its dates.`, "schedule-item schedule-task");
    node.dataset.itemId = task.id;
    node.dataset.status = task.status;
    node.dataset.disciplineId = task.disciplineId;
    node.dataset.tooltip = `${task.label} · ${STATUS_LABELS[task.status]} · ${formatDateRange(task.startDate, task.endDate)}`;
    node.setAttribute("aria-describedby", this.elements.tooltip.id);
    node.style.setProperty("--discipline-color", discipline.color);
    node.style.setProperty("--discipline-soft", discipline.softColor);
    Object.assign(node.style, { left: `${position.x}px`, top: `${position.y}px`, width: `${position.width}px`, height: `${position.height}px` });
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      if (performance.now() < this.suppressTaskClickUntil) return;
      this.selectItem(task.id);
    }, { signal: this.abortController.signal });
    const label = element(this.ownerDocument, "span", "schedule-task__label", task.label);
    const duration = element(this.ownerDocument, "span", "schedule-task__duration", `${task.plannedEffort || 1}d`);
    node.append(this.#createStatusIndicator(task.status), label, duration);
    if (assignee?.avatarUrl) node.append(this.#createAvatar(assignee, "schedule-task__avatar"));
    if (task.status === "blocked") node.append(element(this.ownerDocument, "span", "schedule-task__blocked-label", "BLOCKED"));
    return node;
  }

  #beginTaskDrag(event) {
    const node = event.target.closest(".schedule-task");
    const snapshot = this.state.snapshot();
    if (!node || snapshot.scale !== "day" || event.button !== 0 || this.taskDrag) return;
    const task = this.data.tasks.find(({ id }) => id === node.dataset.itemId);
    const position = this.timeline?.layout.nodes.get(task?.id);
    if (!task || !position) return;
    event.preventDefault();
    event.stopPropagation();
    this.elements.tooltip.hidden = true;
    this.selectItem(task.id);
    this.taskDrag = {
      pointerId: event.pointerId,
      task,
      node,
      startClientX: event.clientX,
      originalLeft: position.x,
      moved: false,
      candidate: { valid: true, startDate: task.startDate, endDate: task.endDate, deltaDays: 0 }
    };
    node.classList.add("is-dragging");
    this.elements.shell.classList.add("is-task-dragging");
    try { node.setPointerCapture(event.pointerId); } catch {}
  }

  #moveTaskDrag(event) {
    const drag = this.taskDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const scale = this.viewportController?.state.scale || 1;
    const deltaDays = Math.round((event.clientX - drag.startClientX) / (scale * SCHEDULE_LAYOUT.day.unitWidth));
    drag.moved ||= Math.abs(event.clientX - drag.startClientX) > 4;
    if (!drag.moved) return;
    const snapshot = this.state.snapshot();
    const candidate = rescheduleByDays({
      task: drag.task,
      deltaDays,
      tasks: this.data.tasks,
      edges: this.data.edges,
      viewStart: snapshot.viewStart,
      viewEnd: snapshot.viewEnd
    });
    drag.candidate = candidate;
    drag.node.style.left = `${drag.originalLeft + candidate.deltaDays * SCHEDULE_LAYOUT.day.unitWidth}px`;
    drag.node.classList.toggle("is-drop-invalid", !candidate.valid);
    drag.node.dataset.tooltip = candidate.valid
      ? `Move to ${formatDateRange(candidate.startDate, candidate.endDate)}`
      : candidate.reason;
    this.#highlightDropDate(candidate.startDate, !candidate.valid);
  }

  async #endTaskDrag(event, cancelled = false) {
    const drag = this.taskDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    this.taskDrag = null;
    drag.node.classList.remove("is-dragging", "is-drop-invalid");
    this.elements.shell.classList.remove("is-task-dragging");
    this.#highlightDropDate(null);
    try { drag.node.releasePointerCapture(event.pointerId); } catch {}
    if (cancelled || !drag.moved || drag.candidate.deltaDays === 0) {
      drag.node.style.left = `${drag.originalLeft}px`;
      return;
    }
    this.suppressTaskClickUntil = performance.now() + 220;
    if (!drag.candidate.valid) {
      drag.node.style.left = `${drag.originalLeft}px`;
      this.#announce(drag.candidate.reason, "error");
      return;
    }
    await this.#commitTaskReschedule(drag.task, drag.candidate);
  }

  #highlightDropDate(startDate, invalid = false) {
    this.elements.world.querySelectorAll(".schedule-time-header__cell").forEach((cell) => {
      cell.classList.toggle("is-drop-target", Boolean(startDate) && cell.dataset.date === startDate);
      cell.classList.toggle("is-drop-invalid", Boolean(startDate) && invalid && cell.dataset.date === startDate);
    });
  }

  async #commitTaskReschedule(task, candidate) {
    if (!candidate.valid) {
      this.#announce(candidate.reason, "error");
      return { saved: false, reason: candidate.reason };
    }
    if (candidate.startDate === task.startDate && candidate.endDate === task.endDate) return { saved: false, unchanged: true };
    const previous = { startDate: task.startDate, endDate: task.endDate, scheduleInferred: task.scheduleInferred, version: task._version };
    Object.assign(task, { startDate: candidate.startDate, endDate: candidate.endDate, scheduleInferred: false });
    this.#rebuildPackageCache();
    this.refresh({ fit: false });
    this.selectItem(task.id);
    this.#announce(`Saving ${task.label}…`);
    try {
      const response = await this.onTaskReschedule?.({ task: structuredClone(task), startDate: task.startDate, endDate: task.endDate, previous });
      if (response?.version) task._version = response.version;
      if (response?.graphVersion) task._graphNodeVersion = response.graphVersion;
      this.#announce(`${task.label} moved to ${formatDateRange(task.startDate, task.endDate)}.`, "success");
      this.elements.shell.dispatchEvent(new CustomEvent("schedule:task-rescheduled", {
        bubbles: true,
        detail: { task: structuredClone(task), previous }
      }));
      return { saved: true, task: structuredClone(task) };
    } catch (error) {
      Object.assign(task, { startDate: previous.startDate, endDate: previous.endDate, scheduleInferred: previous.scheduleInferred, _version: previous.version });
      this.#rebuildPackageCache();
      this.refresh({ fit: false });
      this.selectItem(task.id);
      this.#announce(`Could not move ${task.label}: ${error.message}`, "error");
      return { saved: false, error };
    }
  }

  #rebuildPackageCache() {
    this.packageCache = aggregateWorkPackages(this.data.tasks, this.data.workPackages);
    this.packageMap = new Map(this.packageCache.map((item) => [item.id, item]));
  }

  #announce(message, tone = "progress") {
    clearTimeout(this.announceTimer);
    const announcer = this.elements.announcer;
    announcer.textContent = message;
    announcer.dataset.tone = tone;
    announcer.hidden = false;
    this.announceTimer = setTimeout(() => { announcer.hidden = true; }, tone === "progress" ? 2800 : 4200);
  }

  async #commitTaskAssigneeChange(task, user, action) {
    if (this.assigneeSavingTaskId) return { saved: false, pending: true };
    const previousIds = [...(task.assigneeIds || [])];
    const previousAssignments = { ...(task.assigneeAssignmentIds || {}) };
    const nextAssigneeIds = action === "add"
      ? [...previousIds, user.id]
      : previousIds.filter((id) => id !== user.id);
    const assignmentId = previousAssignments[user.id] || null;
    this.assigneeSavingTaskId = task.id;
    task.assigneeIds = nextAssigneeIds;
    task.assigneeAssignmentIds = { ...previousAssignments };
    if (action === "remove") delete task.assigneeAssignmentIds[user.id];
    this.#rebuildPackageCache();
    this.refresh({ fit: false });
    this.selectItem(task.id);
    this.#announce(`${action === "add" ? "Assigning" : "Removing"} ${user.name}…`);
    try {
      const response = await this.onTaskAssigneeChange?.({
        task: structuredClone(task),
        user: structuredClone(user),
        action,
        assignmentId,
        nextAssigneeIds: [...nextAssigneeIds]
      });
      if (action === "add" && response?.assignmentId) task.assigneeAssignmentIds[user.id] = response.assignmentId;
      if (response?.graphVersion) task._graphNodeVersion = response.graphVersion;
      this.assigneeSavingTaskId = null;
      this.#rebuildPackageCache();
      this.refresh({ fit: false });
      this.selectItem(task.id);
      this.#announce(`${user.name} ${action === "add" ? "assigned to" : "removed from"} ${task.label}.`, "success");
      this.elements.shell.dispatchEvent(new CustomEvent("schedule:assignee-change", {
        bubbles: true,
        detail: { task: structuredClone(task), user: structuredClone(user), action }
      }));
      return { saved: true, task: structuredClone(task) };
    } catch (error) {
      task.assigneeIds = previousIds;
      task.assigneeAssignmentIds = previousAssignments;
      this.assigneeSavingTaskId = null;
      this.#rebuildPackageCache();
      this.refresh({ fit: false });
      this.selectItem(task.id);
      this.#announce(`Could not update Assigned to: ${error.message}`, "error");
      return { saved: false, error };
    }
  }

  #createPackageBar(workPackage, position) {
    const discipline = this.disciplineMap.get(workPackage.disciplineId);
    const packageUsers = workPackage.assigneeIds.map((id) => this.userMap.get(id)).filter(Boolean);
    const node = button(this.ownerDocument, `${workPackage.label}, ${STATUS_LABELS[workPackage.status]}, ${workPackage.totalActivities} activities, ${workPackage.progress}% complete`, "schedule-item schedule-package");
    node.dataset.itemId = workPackage.id;
    node.dataset.status = workPackage.status;
    node.dataset.disciplineId = workPackage.disciplineId;
    node.dataset.tooltip = `${workPackage.label} · ${workPackage.totalActivities} activities · ${workPackage.progress}% complete`;
    node.setAttribute("aria-describedby", this.elements.tooltip.id);
    node.style.setProperty("--discipline-color", discipline.color);
    node.style.setProperty("--discipline-soft", discipline.softColor);
    Object.assign(node.style, { left: `${position.x}px`, top: `${position.y}px`, width: `${position.width}px`, height: `${position.height}px` });
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      this.selectItem(workPackage.id);
    }, { signal: this.abortController.signal });
    const copy = element(this.ownerDocument, "span", "schedule-package__copy");
    copy.append(element(this.ownerDocument, "strong", "", workPackage.label.toUpperCase()), element(this.ownerDocument, "small", "", `${workPackage.totalActivities} activities · ${workPackage.completedActivities}/${workPackage.totalActivities} complete`));
    const avatarGroup = this.#createAvatarGroup(packageUsers);
    const progress = element(this.ownerDocument, "span", "schedule-package__progress");
    progress.append(element(this.ownerDocument, "strong", "", percentage(workPackage.progress)));
    const track = element(this.ownerDocument, "span", "schedule-package__track");
    const fill = element(this.ownerDocument, "span", "schedule-package__fill");
    fill.style.width = percentage(workPackage.progress);
    track.append(fill);
    progress.append(track);
    node.append(this.#createStatusIndicator(workPackage.status), copy, avatarGroup, progress);
    if (workPackage.blockerCount) node.append(element(this.ownerDocument, "span", "schedule-package__blocker", `${workPackage.blockerCount} BLOCKER`));
    return node;
  }

  #createAvatar(user, className = "") {
    const avatar = element(this.ownerDocument, "img", `schedule-avatar ${className}`.trim());
    avatar.src = user.avatarUrl;
    avatar.alt = user.name;
    avatar.title = `${user.name} · ${user.role}`;
    avatar.dataset.tooltip = `${user.name} · ${user.role}`;
    return avatar;
  }

  #createAvatarGroup(users) {
    const group = element(this.ownerDocument, "span", "schedule-avatar-group");
    group.setAttribute("aria-label", `Participants: ${users.map(({ name }) => name).join(", ")}`);
    const { visible, overflow } = visibleAvatarGroup(users.filter(({ avatarUrl }) => avatarUrl));
    visible.forEach((user) => group.append(this.#createAvatar(user)));
    if (overflow) group.append(element(this.ownerDocument, "span", "schedule-avatar-group__overflow", `+${overflow}`));
    return group;
  }

  #renderTasteNodes(taste, positions, layout) {
    const plannedLine = element(this.ownerDocument, "span", "schedule-taste-line");
    Object.assign(plannedLine.style, { left: `${positions.planned.x}px`, top: `${layout.preset.headerHeight}px`, height: `${layout.worldHeight - layout.preset.headerHeight}px` });
    const planned = element(this.ownerDocument, "div", "schedule-taste schedule-taste--planned");
    Object.assign(planned.style, { left: `${positions.planned.x}px`, top: `${positions.planned.y}px` });
    const plannedIcon = element(this.ownerDocument, "span", "schedule-taste__icon");
    plannedIcon.append(iconElement("forkKnife", "", this.ownerDocument));
    planned.append(plannedIcon, element(this.ownerDocument, "strong", "", taste.label.toUpperCase()), element(this.ownerDocument, "span", "", `${taste.description} · ${formatDayHeader(taste.plannedDate).day}`));
    this.elements.world.append(plannedLine, planned);
    if (taste.forecastDate <= taste.plannedDate) return;
    const forecast = button(this.ownerDocument, `${taste.label} forecast ${formatDayHeader(taste.forecastDate).day}`, "schedule-taste schedule-taste--forecast", "forecast");
    Object.assign(forecast.style, { left: `${positions.forecast.x}px`, top: `${positions.forecast.y}px` });
    const forecastIcon = element(this.ownerDocument, "span", "schedule-taste__icon");
    forecastIcon.append(iconElement("calendar", "", this.ownerDocument));
    forecast.append(forecastIcon, element(this.ownerDocument, "strong", "", `${taste.label.toUpperCase()} FORECAST`), element(this.ownerDocument, "span", "", formatDayHeader(taste.forecastDate).day));
    this.elements.world.append(forecast);
  }

  #renderMinimap(items, edges, layout, tasteNodes) {
    this.elements.minimapHost.replaceChildren();
    const taste = this.data.tastes[0];
    const nodes = items.map((item) => {
      const position = layout.nodes.get(item.id);
      return { ...item, position: { x: position.x, y: position.y }, width: position.width, height: position.height };
    });
    nodes.push({ id: taste.id, type: "taste", status: taste.status, position: { x: tasteNodes.planned.x, y: tasteNodes.planned.y } });
    const visibleIds = new Set(nodes.map(({ id }) => id));
    this.minimap = new Minimap(this.elements.minimapHost, layout.worldWidth, layout.worldHeight, (x, y) => this.viewportController?.centerAt(x, y));
    this.minimap.render(nodes, edges, visibleIds);
    if (this.viewportController) {
      const rect = this.elements.viewport.getBoundingClientRect();
      this.minimap.updateViewport({ ...this.viewportController.state, viewportWidth: rect.width, viewportHeight: rect.height });
    }
  }

  #renderPanel() {
    const snapshot = this.state.snapshot();
    const selected = snapshot.scale === "day"
      ? this.data.tasks.find(({ id }) => id === snapshot.selectedItemId)
      : this.packageCache.find(({ id }) => id === snapshot.selectedItemId);
    this.elements.panel.replaceChildren(selected ? this.#createItemPanel(selected, snapshot.scale) : this.#createHealthPanel(snapshot));
  }

  #createPanelHeader(title, backLabel = null) {
    const header = element(this.ownerDocument, "header", "schedule-panel__header");
    const copy = element(this.ownerDocument, "div", "schedule-panel__title");
    if (backLabel) {
      const back = button(this.ownerDocument, backLabel, "schedule-panel__back", "panel-health");
      back.append(iconElement("chevron", "", this.ownerDocument));
      copy.append(back);
    }
    copy.append(element(this.ownerDocument, "h2", "", title));
    const actions = element(this.ownerDocument, "div", "schedule-panel__actions");
    const more = button(this.ownerDocument, "More panel options", "schedule-panel__icon-button", "panel-more");
    more.append(iconElement("more", "", this.ownerDocument));
    const close = button(this.ownerDocument, "Close side panel", "schedule-panel__icon-button", "panel-close");
    close.append(iconElement("close", "", this.ownerDocument));
    actions.append(more, close);
    header.append(copy, actions);
    return header;
  }

  #createHealthPanel(snapshot) {
    const metrics = calculateScheduleMetrics(this.data, filterTasks(this.data.tasks, snapshot.filters));
    const content = element(this.ownerDocument, "div", "schedule-health");
    content.append(this.#createPanelHeader("Schedule health"));
    const overview = element(this.ownerDocument, "dl", "schedule-health__overview");
    const rows = snapshot.scale === "day"
      ? [["Planned", metrics.plannedRange], ["Forecast", metrics.forecastRange, true], ["Parallel workstreams", metrics.parallelWorkstreams], ["Serialized handoffs", metrics.serializedHandoffs]]
      : [["Planned", metrics.plannedRange], ["Forecast", metrics.forecastRange, true], ["Work packages", metrics.workPackageCount], ["Activities grouped", metrics.activityCount], ["Parallel workstreams", metrics.parallelWorkstreams]];
    rows.forEach(([label, value, risk]) => {
      const row = element(this.ownerDocument, "div", "schedule-health__row");
      row.append(element(this.ownerDocument, "dt", "", label), element(this.ownerDocument, "dd", risk && metrics.delayDays ? "is-risk" : "", String(value)));
      overview.append(row);
    });
    content.append(overview);
    const constraints = element(this.ownerDocument, "section", "schedule-health__constraints");
    constraints.append(element(this.ownerDocument, "h3", "", "Scheduling constraints"));
    constraints.append(
      this.#createConstraint("link", "Dependencies", metrics.dependenciesHonored ? "All predecessor links honored" : "Dependency conflict detected"),
      this.#createConstraint("user", snapshot.scale === "day" ? "Assignee availability" : "Team availability", metrics.availabilityConflicts ? `${metrics.availabilityConflicts} over-commitments detected` : "No over-commitments detected"),
      this.#createConstraint("forkKnife", "Taste gate", `${metrics.taste.label.toUpperCase()} on ${formatDayHeader(metrics.taste.plannedDate).day} (planned)`)
    );
    content.append(constraints);
    if (metrics.blocker && metrics.delayDays) {
      const risk = element(this.ownerDocument, "section", "schedule-health__risk");
      const icon = element(this.ownerDocument, "span", "schedule-health__risk-icon");
      icon.append(iconElement("alert", "", this.ownerDocument));
      const copy = element(this.ownerDocument, "div", "");
      const riskSubject = snapshot.scale === "week" ? metrics.blockerPackage?.label : metrics.blocker.label;
      const delayValue = snapshot.scale === "week" ? metrics.delayWeeks : metrics.delayDays;
      const delayUnit = snapshot.scale === "week" ? `week${delayValue === 1 ? "" : "s"}` : `day${delayValue === 1 ? "" : "s"}`;
      copy.append(element(this.ownerDocument, "strong", "", `${riskSubject} may delay ${metrics.taste.label} by ${delayValue} ${delayUnit}`));
      copy.append(element(this.ownerDocument, "p", "", snapshot.scale === "week"
        ? `${metrics.blocker.label} is the blocked activity inside this work package.`
        : `${metrics.blocker.label} is blocked and extends past the planned gate.`));
      risk.append(icon, copy);
      content.append(risk);
    }
    const action = button(this.ownerDocument, snapshot.scale === "week" ? "Inspect blocker" : "Resolve schedule", "schedule-panel__primary", "health-primary");
    action.append(this.ownerDocument.createTextNode(snapshot.scale === "week" ? "Inspect blocker" : "Resolve schedule"), iconElement("chevron", "", this.ownerDocument));
    content.append(action);
    return content;
  }

  #createConstraint(iconName, label, value) {
    const item = element(this.ownerDocument, "div", "schedule-constraint");
    const icon = element(this.ownerDocument, "span", "schedule-constraint__icon");
    icon.append(iconElement(iconName, "", this.ownerDocument));
    const copy = element(this.ownerDocument, "div", "");
    copy.append(element(this.ownerDocument, "strong", "", label), element(this.ownerDocument, "span", "", value));
    item.append(icon, copy);
    return item;
  }

  #createItemPanel(item, scale) {
    const isPackage = scale === "week";
    const content = element(this.ownerDocument, "div", "schedule-detail-panel");
    content.append(this.#createPanelHeader(isPackage ? "Work package" : "Activity details", "Back to schedule health"));
    const discipline = this.disciplineMap.get(item.disciplineId);
    const identity = element(this.ownerDocument, "section", "schedule-detail-panel__identity");
    identity.style.setProperty("--discipline-color", discipline.color);
    identity.append(this.#createStatusIndicator(item.status));
    const copy = element(this.ownerDocument, "div", "");
    copy.append(element(this.ownerDocument, "h3", "", item.label), element(this.ownerDocument, "p", "", `${discipline.label} · ${STATUS_LABELS[item.status]}`));
    identity.append(copy);
    content.append(identity);
    if (isPackage) content.append(this.#createPackageDetail(item));
    else content.append(this.#createTaskDetail(item));
    return content;
  }

  #createTaskDetail(task) {
    const fragment = this.ownerDocument.createDocumentFragment();
    const assignees = (task.assigneeIds || []).map((id) => this.userMap.get(id)).filter(Boolean);
    const available = this.data.users.filter(({ id }) => !task.assigneeIds?.includes(id));
    const people = element(this.ownerDocument, "section", "schedule-detail-section schedule-assignees");
    const peopleHeader = element(this.ownerDocument, "div", "schedule-assignees__header");
    peopleHeader.append(element(this.ownerDocument, "h4", "", "Assigned to"), element(this.ownerDocument, "span", "", String(assignees.length)));
    people.append(peopleHeader);
    if (!assignees.length) people.append(element(this.ownerDocument, "p", "schedule-assignees__empty", "No one assigned yet."));
    assignees.forEach((user) => {
      const row = element(this.ownerDocument, "div", "schedule-person-row");
      const copy = element(this.ownerDocument, "div", "");
      copy.append(element(this.ownerDocument, "strong", "", user.name), element(this.ownerDocument, "span", "", user.role));
      const remove = button(this.ownerDocument, `Remove ${user.name} from ${task.label}`, "schedule-assignee-remove", "remove-assignee");
      remove.dataset.taskId = task.id;
      remove.dataset.userId = user.id;
      remove.append(iconElement("close", "", this.ownerDocument));
      remove.disabled = this.assigneeSavingTaskId === task.id;
      row.append(this.#createPersonVisual(user), copy, remove);
      people.append(row);
    });
    const add = element(this.ownerDocument, "label", "schedule-assignee-add");
    add.append(element(this.ownerDocument, "span", "", "Add contributor"));
    const select = element(this.ownerDocument, "select");
    select.setAttribute("aria-label", `Add contributor to ${task.label}`);
    select.dataset.action = "add-assignee";
    select.dataset.taskId = task.id;
    const placeholder = element(this.ownerDocument, "option", "", available.length ? "Select a contributor…" : "All contributors assigned");
    placeholder.value = "";
    select.append(placeholder);
    available.forEach((user) => {
      const option = element(this.ownerDocument, "option", "", `${user.name} · ${user.role}`);
      option.value = user.id;
      select.append(option);
    });
    select.disabled = !available.length || this.assigneeSavingTaskId === task.id;
    add.append(select);
    people.append(add);
    fragment.append(people, this.#createProgressSection(task.progress));
    const dates = element(this.ownerDocument, "section", "schedule-detail-section");
    dates.append(element(this.ownerDocument, "h4", "", "Schedule"));
    const grid = element(this.ownerDocument, "dl", "schedule-detail-dates");
    [["Start", task.startDate], ["Due", task.endDate], ["Forecast", task.forecastEndDate || task.endDate], ["Effort", `${task.plannedEffort || 1} days`]].forEach(([label, value]) => {
      const row = element(this.ownerDocument, "div", "");
      row.append(element(this.ownerDocument, "dt", "", label), element(this.ownerDocument, "dd", "", value));
      grid.append(row);
    });
    dates.append(grid);
    fragment.append(dates, this.#createTextSection("Description", task.description));
    if (task.blockerReason) fragment.append(this.#createTextSection("Blocker", task.blockerReason, "is-risk"));
    fragment.append(this.#createListSection("Comments", task.comments), this.#createListSection("Evidence", task.evidence));
    return fragment;
  }

  #createPersonVisual(user) {
    if (user.avatarUrl) return this.#createAvatar(user);
    const visual = element(this.ownerDocument, "span", "schedule-person-placeholder");
    visual.setAttribute("aria-hidden", "true");
    visual.append(iconElement("user", "", this.ownerDocument));
    return visual;
  }

  #createPackageDetail(workPackage) {
    const fragment = this.ownerDocument.createDocumentFragment();
    const users = workPackage.assigneeIds.map((id) => this.userMap.get(id)).filter(Boolean);
    const people = element(this.ownerDocument, "section", "schedule-detail-section");
    people.append(element(this.ownerDocument, "h4", "", "Participants"), this.#createAvatarGroup(users));
    fragment.append(people, this.#createProgressSection(workPackage.progress));
    const tasks = element(this.ownerDocument, "section", "schedule-detail-section");
    tasks.append(element(this.ownerDocument, "h4", "", `Activities (${workPackage.totalActivities})`));
    workPackage.taskIds.map((id) => this.data.tasks.find((task) => task.id === id)).filter(Boolean).forEach((task) => {
      const row = button(this.ownerDocument, `Open ${task.label} in daily view`, "schedule-package-task", "package-task");
      row.dataset.taskId = task.id;
      row.append(this.#createStatusIndicator(task.status), element(this.ownerDocument, "span", "", task.label), element(this.ownerDocument, "strong", "", percentage(task.progress)));
      tasks.append(row);
    });
    fragment.append(tasks);
    const drill = button(this.ownerDocument, "Drill down to daily tasks", "schedule-panel__secondary", "drill-selected");
    drill.append(iconElement("fit", "", this.ownerDocument), this.ownerDocument.createTextNode("Open daily tasks"));
    fragment.append(drill);
    return fragment;
  }

  #createProgressSection(progress) {
    const section = element(this.ownerDocument, "section", "schedule-detail-section");
    section.append(element(this.ownerDocument, "h4", "", "Progress"));
    const value = element(this.ownerDocument, "strong", "schedule-detail-progress__value", percentage(progress));
    const track = element(this.ownerDocument, "span", "schedule-detail-progress__track");
    const fill = element(this.ownerDocument, "span", "schedule-detail-progress__fill");
    fill.style.width = percentage(progress);
    track.append(fill);
    section.append(value, track);
    return section;
  }

  #createTextSection(title, text, className = "") {
    const section = element(this.ownerDocument, "section", `schedule-detail-section ${className}`.trim());
    section.append(element(this.ownerDocument, "h4", "", title), element(this.ownerDocument, "p", "", text || "—"));
    return section;
  }

  #createListSection(title, items = []) {
    const section = element(this.ownerDocument, "section", "schedule-detail-section");
    section.append(element(this.ownerDocument, "h4", "", title));
    const list = element(this.ownerDocument, "ul", "schedule-detail-list");
    (items.length ? items : ["Nothing added yet."]).forEach((item) => list.append(element(this.ownerDocument, "li", "", item)));
    section.append(list);
    return section;
  }

  #applySelection() {
    if (!this.timeline) return;
    const selectedId = this.state.snapshot().selectedItemId;
    const relatedIds = new Set([selectedId]);
    this.timeline.edges.forEach((edge) => {
      if (edge.source === selectedId || edge.target === selectedId) {
        relatedIds.add(edge.source);
        relatedIds.add(edge.target);
      }
    });
    this.elements.world.querySelectorAll(".schedule-item").forEach((node) => {
      const selected = node.dataset.itemId === selectedId;
      node.classList.toggle("is-selected", selected);
      node.classList.toggle("is-related", Boolean(selectedId) && relatedIds.has(node.dataset.itemId) && !selected);
      node.classList.toggle("is-dimmed", Boolean(selectedId) && !relatedIds.has(node.dataset.itemId));
      node.setAttribute("aria-pressed", String(selected));
    });
    this.elements.world.querySelectorAll(".schedule-dependency").forEach((path) => {
      const related = !selectedId || path.dataset.source === selectedId || path.dataset.target === selectedId;
      path.classList.toggle("is-dimmed", Boolean(selectedId) && !related);
      path.classList.toggle("is-related", Boolean(selectedId) && related);
    });
  }

  #maybeSemanticDrillDown(scale) {
    const snapshot = this.state.snapshot();
    if (snapshot.scale !== "week" || scale < 1.85 || !this.packageMap.has(snapshot.selectedItemId) || this.semanticZoomPending) return;
    this.semanticZoomPending = true;
    requestAnimationFrame(() => {
      this.semanticZoomPending = false;
      this.#drillDown(snapshot.selectedItemId);
    });
  }

  #drillDown(packageId) {
    const workPackage = this.packageMap.get(packageId);
    if (!workPackage) return;
    this.elements.shell.dispatchEvent(new CustomEvent("schedule:drill-down", {
      bubbles: true,
      detail: { workPackageId: workPackage.id, startDate: workPackage.startDate, endDate: workPackage.endDate }
    }));
    this.setScale("day");
  }

  #preferredTaskId(workPackage) {
    const tasks = workPackage.taskIds.map((id) => this.data.tasks.find((task) => task.id === id)).filter(Boolean);
    return tasks.find(({ status }) => status === "blocked")?.id || tasks[0]?.id || null;
  }

  #bind() {
    const { signal } = this.abortController;
    this.elements.shell.addEventListener("pointerdown", (event) => this.#beginTaskDrag(event), { signal });
    this.elements.shell.addEventListener("pointermove", (event) => this.#moveTaskDrag(event), { signal });
    this.elements.shell.addEventListener("pointerup", (event) => { void this.#endTaskDrag(event); }, { signal });
    this.elements.shell.addEventListener("pointercancel", (event) => { void this.#endTaskDrag(event, true); }, { signal });
    this.elements.shell.addEventListener("change", (event) => {
      const key = event.target.dataset.scheduleState;
      if (key === "scale") this.setScale(event.target.value);
      if (key === "detail") this.setDetail(event.target.value);
      if (key === "discipline-filter") this.setFilters({ disciplineId: event.target.value });
      if (key === "status-filter") this.setFilters({ status: event.target.value });
      const action = event.target.dataset.action;
      if (action === "show-dependencies") {
        this.state.update({ showDependencies: event.target.checked }, "dependencies");
        this.elements.dependencyLayer.toggleAttribute("hidden", !event.target.checked);
      }
      if (action === "show-critical") {
        this.state.update({ showCriticalPath: event.target.checked }, "critical");
        this.refresh({ fit: false });
      }
      if (action === "add-assignee" && event.target.value) {
        void this.assignTask(event.target.dataset.taskId, event.target.value);
      }
    }, { signal });
    this.elements.shell.addEventListener("click", (event) => {
      const item = event.target.closest(".schedule-item");
      if (item) {
        if (item.classList.contains("schedule-task") && performance.now() < this.suppressTaskClickUntil) return;
        return void this.selectItem(item.dataset.itemId);
      }
      const actionNode = event.target.closest("[data-action]");
      const action = actionNode?.dataset.action;
      if (!action) return;
      if (action === "remove-assignee") {
        void this.unassignTask(actionNode.dataset.taskId, actionNode.dataset.userId);
        return;
      }
      if (action === "zoom-in") this.viewportController?.zoomBy(1.18);
      if (action === "zoom-out") this.viewportController?.zoomBy(.84);
      if (action === "fit") this.fitView();
      if (action === "panel-close") this.togglePanel(true);
      if (action === "panel-health") {
        this.state.update({ selectedItemId: null }, "selection");
        this.#applySelection();
        this.#renderPanel();
      }
      if (action === "health-primary") {
        const current = this.state.snapshot();
        const metrics = calculateScheduleMetrics(this.data, filterTasks(this.data.tasks, current.filters));
        this.selectItem(current.scale === "week" ? metrics.blockerPackage?.id : metrics.blocker?.id, { focus: true });
      }
      if (action === "drill-selected") {
        const snapshot = this.state.snapshot();
        const packageId = this.packageMap.has(snapshot.selectedItemId) ? snapshot.selectedItemId : this.packageCache[0]?.id;
        if (packageId) this.#drillDown(packageId);
      }
      if (action === "package-task") {
        const taskId = actionNode.dataset.taskId;
        const task = this.data.tasks.find(({ id }) => id === taskId);
        if (task) {
          this.state.update({ selectedItemId: task.id }, "selection");
          this.setScale("day");
          this.selectItem(task.id, { focus: true });
        }
      }
      if (action === "forecast") this.#renderPanel();
      if (action === "auto-schedule" || action === "baseline") {
        actionNode.classList.add("is-confirmed");
        const original = actionNode.textContent;
        actionNode.textContent = action === "baseline" ? "Baseline saved" : "Schedule optimized";
        setTimeout(() => { actionNode.textContent = original; actionNode.classList.remove("is-confirmed"); }, 1600);
      }
    }, { signal });
    this.elements.shell.addEventListener("keydown", (event) => {
      const current = event.target.closest(".schedule-item");
      if (current?.classList.contains("schedule-task") && event.shiftKey && ["ArrowLeft", "ArrowRight"].includes(event.key) && this.state.snapshot().scale === "day") {
        event.preventDefault();
        const task = this.data.tasks.find(({ id }) => id === current.dataset.itemId);
        if (task) void this.rescheduleTask(task.id, toDateOnly(addDays(task.startDate, event.key === "ArrowLeft" ? -1 : 1)));
        return;
      }
      if (!current || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const items = [...this.elements.world.querySelectorAll(".schedule-item:not(.is-dimmed)")];
      const index = items.indexOf(current);
      const direction = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1;
      items[(index + direction + items.length) % items.length]?.focus();
    }, { signal });
    const showTooltip = (target) => {
      const source = target.closest?.("[data-tooltip]");
      if (!source) return;
      const rect = source.getBoundingClientRect();
      this.elements.tooltip.textContent = source.dataset.tooltip;
      this.elements.tooltip.hidden = false;
      this.elements.tooltip.style.left = `${Math.min(window.innerWidth - 270, Math.max(8, rect.left))}px`;
      this.elements.tooltip.style.top = `${Math.min(window.innerHeight - 50, rect.bottom + 7)}px`;
    };
    this.elements.shell.addEventListener("pointerover", (event) => showTooltip(event.target), { signal });
    this.elements.shell.addEventListener("focusin", (event) => showTooltip(event.target), { signal });
    this.elements.shell.addEventListener("pointerout", (event) => { if (!event.relatedTarget?.closest?.("[data-tooltip]")) this.elements.tooltip.hidden = true; }, { signal });
    this.elements.shell.addEventListener("focusout", () => { this.elements.tooltip.hidden = true; }, { signal });
  }
}
