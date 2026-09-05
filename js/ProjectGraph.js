import { GraphValidator } from "./GraphValidator.js";
import { GraphLayout } from "./GraphLayout.js";
import { GraphRenderer } from "./GraphRenderer.js";
import { GraphViewport } from "./GraphViewport.js";
import { DisciplineTabs } from "./DisciplineTabs.js";
import { Minimap } from "./Minimap.js";
import { NodeEditor } from "./NodeEditor.js";
import { TasteReviewDialog } from "./TasteReviewDialog.js";
import { replaceOutgoingEdge } from "./EdgePolicy.js";
import { decorateNodeProgress } from "./NodeProgress.js";
import { iconElement, iconRegistry } from "./icons.js";
import { canOpenActivityDetail } from "./ActivityDetailFactory.js";

const WORLD_WIDTH = 1500;
const WORLD_HEIGHT = 660;
const NODE_SNAP = 16;

export class ProjectGraph {
  constructor({ container, data }) {
    if (!(container instanceof HTMLElement)) throw new TypeError("ProjectGraph requires a valid container element.");
    this.container = container;
    this.validator = new GraphValidator();
    this.layout = new GraphLayout({ width: WORLD_WIDTH, height: WORLD_HEIGHT });
    this.originalData = structuredClone(data || {});
    this.state = {
      activeDisciplineId: data?.activeDisciplineId || data?.disciplines?.[0]?.id || null,
      selectedNodeId: null,
      selectedNodeIds: new Set(),
      selectedEdgeId: null,
      status: "all",
      showCancelled: true,
      advancedFilters: { priority: "", owner: "", query: "", dateField: "dueDate", dateFrom: "", dateTo: "" },
      minimap: false,
      legend: false,
      collapsedRail: false
    };
    this.#prepareData(data);
  }

  render() {
    if (this.viewportController) this.destroy(false);
    this.#buildShell();
    this.renderer = new GraphRenderer({
      nodeLayer: this.elements.nodeLayer,
      edgeLayer: this.elements.edgeLayer,
      phaseTrack: this.elements.phaseTrack,
      worldWidth: WORLD_WIDTH
    });
    this.renderer.render(this.data);
    this.disciplineTabs = new DisciplineTabs(
      this.elements.tabs,
      (id) => this.selectDiscipline(id),
      () => this.#toggleRail()
    );
    this.disciplineTabs.render(this.data.disciplines, this.state.activeDisciplineId);
    this.minimap = new Minimap(this.elements.minimap, WORLD_WIDTH, WORLD_HEIGHT, (x, y) => this.viewportController.centerAt(x, y));
    this.viewportController = new GraphViewport({
      viewport: this.elements.viewport,
      world: this.elements.world,
      phaseTrack: this.elements.phaseTrack,
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      editable: this.data.editable !== false,
      onChange: (view) => {
        this.minimap?.updateViewport(view);
        if (this.elements.zoomValue) this.elements.zoomValue.textContent = `${Math.round(view.scale * 100)}%`;
        this.renderer?.scheduleEdges(this.data.edges, this.data.nodes);
      }
    });
    this.nodeEditor = new NodeEditor({
      container: this.elements.shell,
      getData: () => ({ ...this.data, activeDisciplineId: this.state.activeDisciplineId }),
      onUpdate: (nodeId, changes) => {
        if (!this.updateNode(nodeId, changes)) return;
        const node = this.data.nodes.find(({ id }) => id === nodeId);
        this.container.dispatchEvent(new CustomEvent("graph:node-update", { detail: { node: structuredClone(node), changes: structuredClone(changes) } }));
      },
      onCreate: (node, context) => {
        const result = this.#createConnectedNode(node, context);
        if (!result) return;
        const { created, edge, replacedEdges } = result;
        this.selectNode(node.id);
        this.container.dispatchEvent(new CustomEvent("graph:node-create", {
          detail: {
            node: structuredClone(created),
            edge: structuredClone(edge),
            replacedEdges: structuredClone(replacedEdges)
          }
        }));
      }
    });
    this.tasteReviewDialog = new TasteReviewDialog({
      container: this.elements.shell,
      getData: () => ({ ...this.data, activeDisciplineId: this.state.activeDisciplineId }),
      onPhaseUpdate: (nodeId, phaseId) => {
        if (!this.updateNode(nodeId, { phaseId })) return;
        const node = this.data.nodes.find(({ id }) => id === nodeId);
        this.container.dispatchEvent(new CustomEvent("graph:node-update", {
          detail: { node: structuredClone(node), changes: { phaseId } },
          bubbles: true
        }));
      },
      onReview: (nodeId, review) => {
        const node = this.data.nodes.find(({ id }) => id === nodeId);
        if (!node) return;
        this.container.dispatchEvent(new CustomEvent("taste:review-submit", {
          detail: { graphId: this.data._graphId, node: structuredClone(node), ...structuredClone(review) },
          bubbles: true
        }));
      },
      onEditText: (node) => this.nodeEditor.openEdit(node)
    });
    this.#bindEvents();
    this.#applyVisibility();
    this.fitView();
    return this;
  }

  setData(newData) {
    this.originalData = structuredClone(newData);
    this.#prepareData(newData);
    this.state.selectedNodeId = null;
    this.state.selectedNodeIds = new Set();
    this.state.selectedEdgeId = null;
    if (!this.data.disciplines.some(({ id }) => id === this.state.activeDisciplineId)) {
      this.state.activeDisciplineId = this.data.activeDisciplineId || this.data.disciplines[0]?.id || null;
    }
    if (this.renderer) {
      this.renderer.render(this.data);
      this.disciplineTabs.render(this.data.disciplines, this.state.activeDisciplineId);
      this.#applyVisibility();
    }
    return this;
  }

  updateNode(nodeId, changes) {
    const index = this.data.nodes.findIndex(({ id }) => id === nodeId);
    if (index < 0) return false;
    const candidate = { ...this.data.nodes[index], ...structuredClone(changes), id: nodeId };
    const validation = this.validator.validate({ ...this.data, nodes: this.data.nodes.map((node, nodeIndex) => nodeIndex === index ? candidate : node) });
    decorateNodeProgress(validation.data);
    const updated = validation.data.nodes.find(({ id }) => id === nodeId);
    if (!updated) return false;
    this.data = this.layout.apply(validation.data);
    const node = this.data.nodes.find(({ id }) => id === nodeId);
    this.renderer?.render(this.data);
    this.#applyVisibility();
    return true;
  }

  updateNodeStatus(nodeId, status) { return this.updateNode(nodeId, { status }); }

  addNode(node) {
    if (this.data.nodes.some(({ id }) => id === node.id)) return false;
    return this.#commitStructure({ ...this.data, nodes: [...this.data.nodes, structuredClone(node)] });
  }

  removeNode(nodeId) {
    if (!this.data.nodes.some(({ id }) => id === nodeId)) return false;
    if (this.state.selectedNodeId === nodeId) this.state.selectedNodeId = null;
    this.state.selectedNodeIds.delete(nodeId);
    return this.#commitStructure({
      ...this.data,
      nodes: this.data.nodes.filter(({ id }) => id !== nodeId),
      edges: this.data.edges.filter(({ source, target }) => source !== nodeId && target !== nodeId)
    });
  }

  addEdge(edge) {
    return Boolean(this.#addEdgeWithPolicy(edge));
  }

  removeEdge(edgeId) {
    if (!this.data.edges.some(({ id }) => id === edgeId)) return false;
    if (this.state.selectedEdgeId === edgeId) this.state.selectedEdgeId = null;
    return this.#commitStructure({ ...this.data, edges: this.data.edges.filter(({ id }) => id !== edgeId) });
  }

  setActivityDetail(activityId, activity) {
    if (!activityId || !activity) return false;
    this.data.activityDetails ||= {};
    this.originalData.activityDetails ||= {};
    this.data.activityDetails[activityId] = structuredClone(activity);
    this.originalData.activityDetails[activityId] = structuredClone(activity);
    this.refreshNodeProgress();
    return true;
  }

  setSavedFilters(filters = []) {
    this.data.savedFilters = structuredClone(filters);
    this.originalData.savedFilters = structuredClone(filters);
    if (this.filterElements?.saved) {
      const selected = this.filterElements.saved.value;
      this.filterElements.saved.replaceChildren(new Option("Saved filters", ""));
      filters.forEach((filter) => this.filterElements.saved.append(new Option(filter.name, filter.id)));
      if (filters.some(({ id }) => id === selected)) this.filterElements.saved.value = selected;
    }
    return this;
  }

  refreshNodeProgress() {
    decorateNodeProgress(this.data);
    if (this.renderer) {
      this.renderer.render(this.data);
      this.#applyVisibility();
    }
    return this;
  }

  selectNode(nodeId, { additive = false, toggle = false } = {}) {
    if (nodeId != null && !this.data.nodes.some(({ id }) => id === nodeId)) return false;
    const selected = additive || toggle ? new Set(this.state.selectedNodeIds) : new Set();
    if (nodeId) {
      if (toggle && selected.has(nodeId)) selected.delete(nodeId);
      else selected.add(nodeId);
    }
    this.#setSelectedNodes(selected, nodeId);
    if (nodeId) {
      const node = this.data.nodes.find(({ id }) => id === nodeId);
      const nodes = this.data.nodes.filter(({ id }) => selected.has(id));
      this.container.dispatchEvent(new CustomEvent("graph:node-select", { detail: { node: structuredClone(node), nodes: structuredClone(nodes) } }));
    }
    return true;
  }

  selectEdge(edgeId) {
    const edge = this.data.edges.find(({ id }) => id === edgeId);
    if (!edge) return false;
    this.state.selectedNodeId = null;
    this.state.selectedNodeIds = new Set();
    this.state.selectedEdgeId = edgeId;
    this.renderer?.setSelection(new Set(), new Set(), new Set([edgeId]), edgeId);
    this.container.dispatchEvent(new CustomEvent("graph:edge-select", { detail: { edge: structuredClone(edge) } }));
    return true;
  }

  selectDiscipline(disciplineId) {
    const discipline = this.data.disciplines.find(({ id }) => id === disciplineId);
    if (!discipline) return false;
    this.state.activeDisciplineId = disciplineId;
    this.state.selectedNodeId = null;
    this.state.selectedNodeIds = new Set();
    this.state.selectedEdgeId = null;
    this.disciplineTabs?.render(this.data.disciplines, disciplineId);
    this.#applyVisibility();
    if (this.data.viewMode === "deliveryBreakdown") {
      const assignment = this.data.nodes.find((node) => node.type === "areaAssignment" && node.disciplineId === disciplineId);
      if (assignment) {
        this.selectNode(assignment.id);
        this.focusNode(assignment.id);
      }
    } else {
      this.fitView();
    }
    this.container.dispatchEvent(new CustomEvent("graph:discipline-change", { detail: { discipline: structuredClone(discipline) } }));
    return true;
  }

  focusNode(nodeId) {
    const node = this.data.nodes.find(({ id }) => id === nodeId);
    if (!node || !this.viewportController) return false;
    this.viewportController.centerAt(node.position.x, node.position.y);
    this.renderer?.nodeRenderer.get(nodeId)?.focus({ preventScroll: true });
    return true;
  }

  openLayer(disciplineId) {
    const result = this.selectDiscipline(disciplineId);
    if (result) this.container.dispatchEvent(new CustomEvent("activity:open-layer", { detail: { disciplineId } }));
    return result;
  }

  openActivity(activityId, detailView = null, entryNode = null) {
    const activity = this.originalData.activityDetails?.[activityId] || this.data.activityDetails?.[activityId];
    if (!activity && !detailView?.enabled && !entryNode?.detailView?.enabled && !this.data.activityDetailDefaults?.enabledForAllNodes) return false;
    this.container.dispatchEvent(new CustomEvent("activity:open", {
      detail: { activityId, detailView: structuredClone(detailView), node: structuredClone(entryNode) }
    }));
    return true;
  }

  closeActivity(activityId = null) {
    this.container.dispatchEvent(new CustomEvent("activity:close", { detail: { activityId } }));
    return true;
  }

  registerIcon(iconId, renderer) {
    iconRegistry.register(iconId, renderer);
    this.renderer?.render(this.data);
    this.disciplineTabs?.render(this.data.disciplines, this.state.activeDisciplineId);
    this.#applyVisibility();
    return this;
  }

  unregisterIcon(iconId) {
    const removed = iconRegistry.unregister(iconId);
    if (removed) {
      this.renderer?.render(this.data);
      this.disciplineTabs?.render(this.data.disciplines, this.state.activeDisciplineId);
      this.#applyVisibility();
    }
    return removed;
  }

  hasIcon(iconId) { return iconRegistry.has(iconId); }

  fitView() {
    if (!this.viewportController) return;
    const { visibleNodeIds } = this.#visibilitySets();
    this.viewportController.fitView(this.data.nodes.filter(({ id }) => visibleNodeIds.has(id)));
  }

  destroy(clear = true) {
    this.abortController?.abort();
    this.#clearDraftEdge();
    this.nodeEditor?.destroy();
    this.nodeEditor = null;
    this.tasteReviewDialog?.destroy();
    this.tasteReviewDialog = null;
    this.viewportController?.destroy();
    this.viewportController = null;
    if (clear) this.container.replaceChildren();
  }

  #prepareData(input) {
    const validation = this.validator.validate(input);
    this.validationErrors = validation.errors;
    decorateNodeProgress(validation.data);
    this.data = this.layout.apply(validation.data);
  }

  #commitStructure(candidate) {
    const validation = this.validator.validate(candidate);
    this.validationErrors = validation.errors;
    decorateNodeProgress(validation.data);
    this.data = this.layout.apply(validation.data);
    this.renderer?.render(this.data);
    this.#updateStatusCount();
    this.#applyVisibility();
    return true;
  }

  #buildShell() {
    this.container.replaceChildren();
    const shell = this.#element("section", "project-graph");
    shell.setAttribute("aria-label", `Grafo do projeto ${this.data.project?.name || ""}`.trim());
    shell.style.setProperty("--world-width", `${WORLD_WIDTH}px`);
    shell.style.setProperty("--world-height", `${WORLD_HEIGHT}px`);

    const tabs = this.#element("aside", "discipline-tabs");
    const phaseBar = this.#element("header", "phase-bar");
    const phaseTrack = this.#element("div", "phase-bar__track");
    phaseBar.append(phaseTrack);
    const main = this.#element("main", "graph-main");
    const viewport = this.#element("div", "graph-viewport");
    viewport.setAttribute("aria-label", "Canvas interativo do grafo. Arraste o fundo para navegar, arraste um nó para criar uma conexão e use a roda para zoom.");
    const world = this.#element("div", "graph-world");
    const edgeLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    edgeLayer.classList.add("graph-edges");
    edgeLayer.setAttribute("viewBox", `0 0 ${WORLD_WIDTH} ${WORLD_HEIGHT}`);
    edgeLayer.setAttribute("aria-label", "Conexões do grafo");
    const nodeLayer = this.#element("div", "graph-nodes");
    const selectionBox = this.#element("div", "graph-selection-box");
    selectionBox.hidden = true;
    world.append(edgeLayer, nodeLayer);
    viewport.append(world, selectionBox);

    const toolbar = this.#toolbar();
    const minimap = this.#element("div", "graph-minimap");
    minimap.hidden = true;
    minimap.setAttribute("aria-label", "Minimapa do grafo");
    const tooltip = this.#element("div", "graph-tooltip");
    tooltip.hidden = true;
    tooltip.setAttribute("role", "tooltip");
    const popover = this.#legend();
    const filterPopover = this.#filterPopover();
    main.append(viewport, toolbar, minimap, popover, filterPopover, tooltip);
    const statusbar = this.#statusbar();
    shell.append(tabs, phaseBar, main, statusbar);
    this.container.append(shell);
    this.elements = { shell, tabs, phaseBar, phaseTrack, main, viewport, world, edgeLayer, nodeLayer, selectionBox, toolbar, minimap, tooltip, popover, filterPopover, statusbar, ...this.toolbarElements };
  }

  #toolbar() {
    const toolbar = this.#element("div", "graph-toolbar");
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "Controles do grafo");
    const minus = this.#iconButton("minus", "Reduzir zoom", "zoom-out");
    const zoomValue = this.#element("span", "graph-toolbar__zoom");
    zoomValue.textContent = "100%";
    const plus = this.#iconButton("plus", "Aumentar zoom", "zoom-in");
    const fit = this.#iconButton("fit", "Ajustar grafo à tela", "fit");
    fit.classList.add("graph-toolbar__fit");
    fit.append(document.createTextNode(" Fit"));
    const divider = this.#element("span", "graph-toolbar__divider");
    const filters = this.#iconButton("legend", "Abrir filtros avançados", "advanced-filters");
    filters.classList.add("graph-filter-button");
    const filterCount = this.#element("span", "graph-filter-button__count");
    filterCount.hidden = true;
    filters.append(document.createTextNode(" Filters"), filterCount);
    const status = document.createElement("select");
    status.className = "graph-filter";
    status.dataset.action = "status";
    status.setAttribute("aria-label", "Filtrar por status");
    [["all", "Todos os status"], ["done", "Concluídos"], ["todo", "A fazer"], ["inProgress", "Em andamento"], ["blocked", "Bloqueados"], ["cancelled", "Cancelados"]].forEach(([value, label]) => {
      const option = document.createElement("option"); option.value = value; option.textContent = label; status.append(option);
    });
    const cancelledLabel = this.#element("label", "graph-toggle");
    const cancelled = document.createElement("input");
    cancelled.type = "checkbox"; cancelled.checked = true; cancelled.dataset.action = "cancelled";
    cancelledLabel.append(cancelled, document.createTextNode("Cancelados"));
    const mapButton = this.#iconButton("architect", "Mostrar ou esconder minimapa", "minimap");
    const legendButton = this.#iconButton("legend", "Mostrar legenda", "legend");
    toolbar.append(minus, zoomValue, plus, fit, divider, filters, status, cancelledLabel, mapButton, legendButton);
    this.toolbarElements = { zoomValue, statusFilter: status, cancelledToggle: cancelled, filterButton: filters, filterCount };
    return toolbar;
  }

  #filterPopover() {
    const popover = this.#element("section", "graph-filter-popover");
    popover.hidden = true;
    const heading = this.#element("header", "graph-filter-popover__heading");
    const title = this.#element("h3", ""); title.textContent = "Advanced filters";
    heading.append(title, this.#iconButton("close", "Fechar filtros", "filter-close"));
    const body = this.#element("div", "graph-filter-popover__body");
    const field = (label, control) => { const wrapper = this.#element("label", "graph-filter-field"); const caption = this.#element("span", ""); caption.textContent = label; wrapper.append(caption, control); return wrapper; };
    const query = document.createElement("input"); query.type = "search"; query.placeholder = "Text in node"; query.dataset.filterField = "query";
    const priority = document.createElement("select"); priority.dataset.filterField = "priority";
    [["", "All priorities"], ["critical", "Critical"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]].forEach(([value, label]) => priority.append(new Option(label, value)));
    const owner = document.createElement("input"); owner.type = "search"; owner.placeholder = "Owner or assignee"; owner.dataset.filterField = "owner";
    const dateField = document.createElement("select"); dateField.dataset.filterField = "dateField";
    [["startDate", "Start date"], ["dueDate", "Due date"], ["projectedCompletionDate", "Projected completion"], ["actualCompletionDate", "Actual completion"]].forEach(([value, label]) => dateField.append(new Option(label, value)));
    const dateFrom = document.createElement("input"); dateFrom.type = "date"; dateFrom.dataset.filterField = "dateFrom";
    const dateTo = document.createElement("input"); dateTo.type = "date"; dateTo.dataset.filterField = "dateTo";
    body.append(field("Contains", query), field("Priority", priority), field("Owner", owner), field("Date field", dateField), field("From", dateFrom), field("To", dateTo));
    const savedSection = this.#element("div", "graph-filter-saved");
    const saved = document.createElement("select"); saved.setAttribute("aria-label", "Filtros salvos"); saved.dataset.filterSaved = "true"; saved.append(new Option("Saved filters", ""));
    (this.data.savedFilters || []).forEach((filter) => saved.append(new Option(filter.name, filter.id)));
    const savedName = document.createElement("input"); savedName.placeholder = "Filter name"; savedName.maxLength = 120;
    const save = document.createElement("button"); save.type = "button"; save.dataset.action = "filter-save"; save.textContent = "Save";
    const remove = document.createElement("button"); remove.type = "button"; remove.dataset.action = "filter-delete"; remove.textContent = "Delete"; remove.disabled = true;
    const clear = document.createElement("button"); clear.type = "button"; clear.dataset.action = "filter-clear"; clear.textContent = "Clear all";
    savedSection.append(saved, savedName, save, remove, clear);
    popover.append(heading, body, savedSection);
    this.filterElements = { query, priority, owner, dateField, dateFrom, dateTo, saved, savedName, remove };
    return popover;
  }

  #legend() {
    const popover = this.#element("div", "graph-popover");
    popover.hidden = true;
    const title = document.createElement("h3"); title.textContent = "Legenda de status"; popover.append(title);
    [["#28b83d", "Concluído / aprovado"], ["#f79009", "Em andamento / ajustes"], ["#f04438", "Bloqueado / rejeitado"], ["#98a2b3", "Não iniciado / cancelado"], ["#155eef", "Taste pronto"]].forEach(([color, label]) => {
      const row = this.#element("div", "legend-row");
      const mark = this.#element("span", "legend-mark"); mark.style.setProperty("--mark", color);
      row.append(mark, document.createTextNode(label)); popover.append(row);
    });
    return popover;
  }

  #statusbar() {
    const bar = this.#element("footer", "graph-statusbar");
    const count = this.#element("span", "graph-statusbar__count");
    count.textContent = `${this.data.nodes.length} nós · ${this.data.edges.length} conexões`;
    const spacer = this.#element("span", "graph-statusbar__spacer");
    const hint = this.#element("span", "graph-statusbar__hint");
    if (this.data.editable === false && (this.data.tastePhaseEditable === true || this.data.tasteReviewable === true)) {
      hint.textContent = "Clique em um Taste para revisar, comentar ou alterar sua fase · Arraste o fundo para navegar";
    } else {
      hint.append(document.createTextNode("Arraste nó: criar · Linha selecionada: arraste os controles · Arraste linha: mover curva · "), this.#kbd("Ctrl"), document.createTextNode(" + clique/arraste fundo: selecionar · "), this.#kbd("Shift"), document.createTextNode(" + arraste: restringir eixo · "), this.#kbd("R"), document.createTextNode(": restaurar rota · "), this.#kbd("Delete"), document.createTextNode(": apagar"));
    }
    bar.append(count, spacer, hint);
    return bar;
  }

  #bindEvents() {
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.elements.toolbar.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (action === "zoom-in") this.viewportController.zoomBy(1.18);
      if (action === "zoom-out") this.viewportController.zoomBy(1 / 1.18);
      if (action === "fit") this.fitView();
      if (action === "minimap") { this.state.minimap = !this.state.minimap; this.elements.minimap.hidden = !this.state.minimap; }
      if (action === "legend") { this.state.legend = !this.state.legend; this.elements.popover.hidden = !this.state.legend; }
      if (action === "advanced-filters") this.elements.filterPopover.hidden = !this.elements.filterPopover.hidden;
    }, { signal });
    this.elements.statusFilter.addEventListener("change", (event) => { this.state.status = event.target.value; this.selectNode(null); this.#applyVisibility(); }, { signal });
    this.elements.cancelledToggle.addEventListener("change", (event) => { this.state.showCancelled = event.target.checked; this.selectNode(null); this.#applyVisibility(); }, { signal });
    this.elements.filterPopover.addEventListener("input", (event) => {
      const name = event.target.dataset.filterField; if (!name) return;
      this.state.advancedFilters[name] = event.target.value.trim(); this.#applyVisibility();
    }, { signal });
    this.elements.filterPopover.addEventListener("change", (event) => {
      const name = event.target.dataset.filterField;
      if (name) { this.state.advancedFilters[name] = event.target.value; this.#applyVisibility(); return; }
      if (event.target.dataset.filterSaved) this.#applySavedFilter(event.target.value);
    }, { signal });
    this.elements.filterPopover.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (action === "filter-close") this.elements.filterPopover.hidden = true;
      if (action === "filter-clear") this.#clearAdvancedFilters();
      if (action === "filter-save") {
        const name = this.filterElements.savedName.value.trim();
        if (!name) { this.filterElements.savedName.focus(); return; }
        this.container.dispatchEvent(new CustomEvent("graph:filter-save", { bubbles: true, detail: { name, criteria: this.#filterCriteria() } }));
      }
      if (action === "filter-delete" && this.filterElements.saved.value) this.container.dispatchEvent(new CustomEvent("graph:filter-delete", { bubbles: true, detail: { filterId: this.filterElements.saved.value } }));
    }, { signal });
    this.elements.nodeLayer.addEventListener("click", (event) => {
      const node = event.target.closest(".graph-node");
      if (!node) return;
      if (performance.now() < (this.suppressNodeClickUntil || 0)) return;
      this.#activateNode(node.dataset.nodeId, { toggle: event.ctrlKey || event.metaKey });
    }, { signal });
    this.elements.nodeLayer.addEventListener("dblclick", (event) => {
      const element = event.target.closest(".graph-node");
      const node = this.data.nodes.find(({ id }) => id === element?.dataset.nodeId);
      if (node && this.data.editable !== false) this.nodeEditor.openEdit(node);
    }, { signal });
    this.elements.nodeLayer.addEventListener("pointerover", (event) => this.#showTooltip(event), { signal });
    this.elements.nodeLayer.addEventListener("pointermove", (event) => this.#moveTooltip(event), { signal });
    this.elements.nodeLayer.addEventListener("pointerout", (event) => { if (!event.relatedTarget?.closest?.(".graph-node")) this.elements.tooltip.hidden = true; }, { signal });
    this.elements.nodeLayer.addEventListener("keydown", (event) => this.#keyboard(event), { signal });
    this.elements.edgeLayer.addEventListener("click", (event) => {
      const target = event.target.closest(".edge-hit-target");
      if (!target) return;
      event.stopPropagation();
      if (performance.now() < (this.suppressEdgeClickUntil || 0)) return;
      target.focus();
      this.selectEdge(target.dataset.edgeId);
    }, { signal });
    this.elements.edgeLayer.addEventListener("pointerdown", (event) => this.#beginEdgeDrag(event), { signal });
    this.elements.edgeLayer.addEventListener("pointermove", (event) => this.#moveEdgeDrag(event), { signal });
    this.elements.edgeLayer.addEventListener("pointerup", (event) => this.#endEdgeDrag(event), { signal });
    this.elements.edgeLayer.addEventListener("pointercancel", (event) => this.#endEdgeDrag(event, true), { signal });
    this.elements.edgeLayer.addEventListener("keydown", (event) => this.#edgeKeyboard(event), { signal });
    this.elements.viewport.addEventListener("graph:background-click", () => this.selectNode(null), { signal });
    this.elements.viewport.addEventListener("graph:node-activate", (event) => {
      this.suppressNodeClickUntil = performance.now() + 180;
      this.#activateNode(event.detail.nodeId, { toggle: event.detail.ctrlKey || event.detail.metaKey, pointer: true });
    }, { signal });
    this.elements.viewport.addEventListener("graph:nodes-drag-start", (event) => {
      if (!this.state.selectedNodeIds.has(event.detail.primaryId)) this.selectNode(event.detail.primaryId);
    }, { signal });
    this.elements.viewport.addEventListener("graph:nodes-drag", (event) => {
      event.detail.nodes.forEach(({ id, x, y }) => {
        const node = this.data.nodes.find((item) => item.id === id);
        if (node) {
          node.position = { x, y };
          node.layoutLocked = true;
        }
      });
      this.#scheduleEdges();
    }, { signal });
    this.elements.viewport.addEventListener("graph:nodes-drop", (event) => {
      if (event.detail.moved) this.suppressNodeClickUntil = performance.now() + 180;
      this.renderer.edgeRenderer.render(this.data.edges, this.data.nodes, this.data.layout);
      this.#refreshMinimap();
      if (event.detail.moved) this.container.dispatchEvent(new CustomEvent("graph:nodes-move", { detail: structuredClone(event.detail) }));
    }, { signal });
    this.elements.viewport.addEventListener("graph:edge-draft", (event) => {
      this.elements.tooltip.hidden = true;
      this.#renderDraftEdge(event.detail.start, event.detail.end);
    }, { signal });
    this.elements.viewport.addEventListener("graph:edge-draft-cancel", () => this.#clearDraftEdge(), { signal });
    this.elements.viewport.addEventListener("graph:edge-draft-drop", (event) => {
      this.#clearDraftEdge();
      this.suppressNodeClickUntil = performance.now() + 180;
      const sourceNode = this.data.nodes.find(({ id }) => id === event.detail.sourceId);
      if (!sourceNode) return;
      if (event.detail.targetId) {
        const result = this.#connectExistingNodes(sourceNode.id, event.detail.targetId);
        if (result?.edge) {
          this.selectNode(event.detail.targetId);
          if (result.created) {
            this.container.dispatchEvent(new CustomEvent("graph:edge-create", {
              detail: {
                edge: structuredClone(result.edge),
                replacedEdges: structuredClone(result.replacedEdges)
              }
            }));
          }
        }
        return;
      }
      this.nodeEditor.openCreate({ sourceNode, position: event.detail.position });
    }, { signal });
    this.elements.viewport.addEventListener("graph:selection-box-start", (event) => {
      this.marqueeBaseSelection = event.detail.additive ? new Set(this.state.selectedNodeIds) : new Set();
    }, { signal });
    this.elements.viewport.addEventListener("graph:selection-box", (event) => this.#previewSelectionBox(event.detail), { signal });
    this.elements.viewport.addEventListener("graph:selection-box-drop", (event) => {
      this.#previewSelectionBox(event.detail);
      this.#hideSelectionBox();
    }, { signal });
    this.elements.viewport.addEventListener("graph:selection-box-cancel", () => {
      this.#setSelectedNodes(this.marqueeBaseSelection || new Set());
      this.#hideSelectionBox();
    }, { signal });
  }

  #visibilitySets() {
    let visibleNodeIds = new Set(this.data.nodes.map(({ id }) => id));
    const primaryId = this.data.disciplines[0]?.id;
    if (this.data.viewMode !== "deliveryBreakdown" && this.state.activeDisciplineId && this.state.activeDisciplineId !== primaryId) {
      const direct = new Set(this.data.nodes.filter((node) => node.disciplineId === this.state.activeDisciplineId).map(({ id }) => id));
      if (this.data.viewMode === "discipline" || direct.size) {
        visibleNodeIds = new Set(direct);
        if (this.data.includeDependencies !== false) {
          this.data.edges.forEach((edge) => {
            if (direct.has(edge.source)) visibleNodeIds.add(edge.target);
            if (direct.has(edge.target)) visibleNodeIds.add(edge.source);
          });
          this.data.nodes.filter(({ type }) => type === "master" || type === "branch").forEach(({ id }) => visibleNodeIds.add(id));
        }
      }
    }
    const filteredIds = new Set();
    this.data.nodes.forEach((node) => {
      const statusMismatch = this.state.status !== "all" && node.type === "task" && node.status !== this.state.status;
      const cancelled = !this.state.showCancelled && node.status === "cancelled";
      const filter = { ...(node.metadata || {}), ...(node.filterData || {}) };
      const advanced = this.state.advancedFilters;
      const priority = String(filter.priority || node.priority || "").toLowerCase();
      const owner = String(filter.owner?.name || filter.owner || filter.assignee?.name || "").toLowerCase();
      const queryText = [node.label, node.subtitle, node.description, filter.description].filter(Boolean).join(" ").toLowerCase();
      const priorityMismatch = Boolean(advanced.priority) && node.type === "task" && priority !== advanced.priority.toLowerCase();
      const ownerMismatch = Boolean(advanced.owner) && node.type === "task" && !owner.includes(advanced.owner.toLowerCase());
      const queryMismatch = Boolean(advanced.query) && !queryText.includes(advanced.query.toLowerCase());
      const date = filter[advanced.dateField] || node[advanced.dateField] || null;
      const dateMismatch = node.type === "task" && ((advanced.dateFrom && (!date || date < advanced.dateFrom)) || (advanced.dateTo && (!date || date > advanced.dateTo)));
      if (statusMismatch || cancelled || priorityMismatch || ownerMismatch || queryMismatch || dateMismatch) { visibleNodeIds.delete(node.id); filteredIds.add(node.id); }
    });
    const visibleEdgeIds = new Set(this.data.edges.filter((edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)).map(({ id }) => id));
    return { visibleNodeIds, visibleEdgeIds, filteredIds };
  }

  #applyVisibility() {
    const sets = this.#visibilitySets();
    this.renderer?.setVisibility(sets.visibleNodeIds, sets.visibleEdgeIds, sets.filteredIds);
    const visibleSelection = new Set([...this.state.selectedNodeIds].filter((id) => sets.visibleNodeIds.has(id)));
    this.#setSelectedNodes(visibleSelection);
    this.renderer?.scheduleEdges(this.data.edges, this.data.nodes);
    this.minimap?.render(this.data.nodes, this.data.edges, sets.visibleNodeIds);
    if (this.viewportController) this.minimap?.updateViewport({ ...this.viewportController.state, viewportWidth: this.elements.viewport.clientWidth, viewportHeight: this.elements.viewport.clientHeight });
    const empty = sets.visibleNodeIds.size === 0;
    let emptyElement = this.elements.main.querySelector(".graph-empty");
    if (empty && !emptyElement) { emptyElement = this.#element("div", "graph-empty"); emptyElement.textContent = "Nenhum nó corresponde aos filtros atuais."; this.elements.main.append(emptyElement); }
    if (!empty) emptyElement?.remove();
    this.#updateFilterCount();
  }

  #filterCriteria() {
    const advanced = this.state.advancedFilters;
    return {
      status: this.state.status,
      showCancelled: this.state.showCancelled,
      disciplineId: this.state.activeDisciplineId || null,
      priority: advanced.priority || null,
      owner: advanced.owner || null,
      query: advanced.query || null,
      dateField: advanced.dateField || "dueDate",
      dateFrom: advanced.dateFrom || null,
      dateTo: advanced.dateTo || null
    };
  }

  #applySavedFilter(filterId) {
    const filter = (this.data.savedFilters || []).find(({ id }) => id === filterId);
    this.filterElements.remove.disabled = !filter;
    if (!filter) return;
    const criteria = filter.criteria || {};
    this.state.status = criteria.status || "all";
    this.state.showCancelled = criteria.showCancelled !== false;
    Object.keys(this.state.advancedFilters).forEach((key) => { this.state.advancedFilters[key] = criteria[key] || (key === "dateField" ? "dueDate" : ""); });
    if (criteria.disciplineId && this.data.disciplines.some(({ id }) => id === criteria.disciplineId)) {
      this.state.activeDisciplineId = criteria.disciplineId;
      this.disciplineTabs?.render(this.data.disciplines, criteria.disciplineId);
    }
    this.elements.statusFilter.value = this.state.status;
    this.elements.cancelledToggle.checked = this.state.showCancelled;
    Object.entries(this.state.advancedFilters).forEach(([key, value]) => { if (this.filterElements[key]) this.filterElements[key].value = value; });
    this.#applyVisibility();
  }

  #clearAdvancedFilters() {
    this.state.status = "all";
    this.state.showCancelled = true;
    this.state.advancedFilters = { priority: "", owner: "", query: "", dateField: "dueDate", dateFrom: "", dateTo: "" };
    this.elements.statusFilter.value = "all";
    this.elements.cancelledToggle.checked = true;
    Object.entries(this.state.advancedFilters).forEach(([key, value]) => { if (this.filterElements[key]) this.filterElements[key].value = value; });
    this.filterElements.saved.value = "";
    this.filterElements.remove.disabled = true;
    this.#applyVisibility();
  }

  #updateFilterCount() {
    if (!this.elements?.filterCount) return;
    const advanced = this.state.advancedFilters;
    const count = (this.state.status !== "all" ? 1 : 0) + (!this.state.showCancelled ? 1 : 0)
      + [advanced.priority, advanced.owner, advanced.query, advanced.dateFrom, advanced.dateTo].filter(Boolean).length;
    this.elements.filterCount.hidden = count === 0;
    this.elements.filterCount.textContent = String(count);
  }

  #related(nodeId) {
    const nodes = new Set(); const edges = new Set();
    if (!nodeId) return { nodes, edges };
    if (this.data.viewMode === "deliveryBreakdown") {
      const selected = this.data.nodes.find(({ id }) => id === nodeId);
      const disciplineId = selected?.disciplineId;
      const isAreaSelection = selected?.type === "areaAssignment";
      this.data.edges.forEach((edge) => {
        const source = this.data.nodes.find(({ id }) => id === edge.source);
        const target = this.data.nodes.find(({ id }) => id === edge.target);
        const touchesSelected = edge.source === nodeId || edge.target === nodeId;
        const belongsToArea = isAreaSelection && (source?.disciplineId === disciplineId || target?.disciplineId === disciplineId);
        if (!touchesSelected && !belongsToArea) return;
        edges.add(edge.id);
        nodes.add(edge.source);
        nodes.add(edge.target);
      });
      nodes.delete(nodeId);
      return { nodes, edges };
    }
    const walk = (direction) => {
      const queue = [nodeId]; const visited = new Set([nodeId]);
      while (queue.length) {
        const current = queue.shift();
        this.data.edges.forEach((edge) => {
          const matches = direction === "forward" ? edge.source === current : edge.target === current;
          if (!matches) return;
          edges.add(edge.id);
          const next = direction === "forward" ? edge.target : edge.source;
          nodes.add(next);
          if (!visited.has(next)) { visited.add(next); queue.push(next); }
        });
      }
    };
    walk("backward");
    walk("forward");
    return { nodes, edges };
  }

  #setSelectedNodes(ids, preferredId = null) {
    const validIds = new Set([...ids].filter((id) => this.data.nodes.some((node) => node.id === id)));
    this.state.selectedNodeIds = validIds;
    this.state.selectedNodeId = preferredId && validIds.has(preferredId) ? preferredId : [...validIds].at(-1) || null;
    this.state.selectedEdgeId = null;
    const relatedNodes = new Set();
    const relatedEdges = new Set();
    validIds.forEach((id) => {
      const related = this.#related(id);
      related.nodes.forEach((nodeId) => relatedNodes.add(nodeId));
      related.edges.forEach((edgeId) => relatedEdges.add(edgeId));
    });
    this.renderer?.setSelection(validIds, relatedNodes, relatedEdges, null);
  }

  #previewSelectionBox(detail) {
    const viewportRect = this.elements.viewport.getBoundingClientRect();
    const box = this.elements.selectionBox;
    box.hidden = false;
    box.style.left = `${detail.left - viewportRect.left}px`;
    box.style.top = `${detail.top - viewportRect.top}px`;
    box.style.width = `${detail.right - detail.left}px`;
    box.style.height = `${detail.bottom - detail.top}px`;
    const selected = new Set(this.marqueeBaseSelection || []);
    this.renderer.nodeRenderer.elements.forEach((element, id) => {
      if (element.hidden) return;
      const rect = element.getBoundingClientRect();
      const intersects = rect.right >= detail.left && rect.left <= detail.right && rect.bottom >= detail.top && rect.top <= detail.bottom;
      if (intersects) selected.add(id);
    });
    this.#setSelectedNodes(selected);
  }

  #hideSelectionBox() {
    this.elements.selectionBox.hidden = true;
    this.elements.selectionBox.removeAttribute("style");
    this.marqueeBaseSelection = null;
  }

  #keyboard(event) {
    const currentElement = event.target.closest(".graph-node");
    if (!currentElement) return;
    if (event.key === "Delete" && this.data.editable !== false) {
      event.preventDefault();
      const nodeId = currentElement.dataset.nodeId;
      const node = this.data.nodes.find(({ id }) => id === nodeId);
      const edges = this.data.edges.filter(({ source, target }) => source === nodeId || target === nodeId);
      if (node && this.removeNode(nodeId)) {
        this.container.dispatchEvent(new CustomEvent("graph:node-remove", {
          detail: { node: structuredClone(node), edges: structuredClone(edges) }
        }));
      }
      return;
    }
    if (event.key === "F2" && this.data.editable !== false) {
      event.preventDefault();
      const node = this.data.nodes.find(({ id }) => id === currentElement.dataset.nodeId);
      this.nodeEditor.openEdit(node);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      this.#activateNode(currentElement.dataset.nodeId);
      return;
    }
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    const current = this.data.nodes.find(({ id }) => id === currentElement.dataset.nodeId);
    const visible = this.#visibilitySets().visibleNodeIds;
    const candidates = this.data.nodes.filter((node) => node.id !== current.id && visible.has(node.id)).filter((node) => {
      const dx = node.position.x - current.position.x; const dy = node.position.y - current.position.y;
      return direction[0] ? Math.sign(dx) === direction[0] : Math.sign(dy) === direction[1];
    });
    candidates.sort((a, b) => this.#directionScore(current, a, direction) - this.#directionScore(current, b, direction));
    this.renderer.nodeRenderer.get(candidates[0]?.id)?.focus();
  }

  #edgeKeyboard(event) {
    const target = event.target.closest(".edge-hit-target, .edge-control-handle");
    if (!target) return;
    const edgeId = target.dataset.edgeId;
    const control = target.dataset.control;
    const edge = this.data.edges.find(({ id }) => id === edgeId);
    if (!edge) return;
    if (control && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) && this.data.editable !== false) {
      event.preventDefault();
      const route = this.renderer.edgeRenderer.getRouteHandles(edgeId);
      if (!route) return;
      const amount = event.shiftKey ? 10 : 1;
      const delta = {
        ArrowLeft: { x: -amount, y: 0 }, ArrowRight: { x: amount, y: 0 },
        ArrowUp: { x: 0, y: -amount }, ArrowDown: { x: 0, y: amount }
      }[event.key];
      const previousRoutePoints = edge.routePoints ? structuredClone(edge.routePoints) : null;
      edge.routeOffset = null;
      edge.routePoints = {
        source: { ...route.source },
        target: { ...route.target },
        [control]: {
          x: Math.round(route[control].x + delta.x),
          y: Math.round(route[control].y + delta.y)
        }
      };
      this.renderer.edgeRenderer.render(this.data.edges, this.data.nodes, this.data.layout);
      this.container.dispatchEvent(new CustomEvent("graph:edge-update", {
        detail: { edge: structuredClone(edge), previousRoutePoints }
      }));
      return;
    }
    if ((event.key === "r" || event.key === "R") && this.data.editable !== false) {
      event.preventDefault();
      const previousRouteOffset = edge.routeOffset ? structuredClone(edge.routeOffset) : null;
      const previousRoutePoints = edge.routePoints ? structuredClone(edge.routePoints) : null;
      edge.routeOffset = null;
      edge.routePoints = null;
      this.renderer.edgeRenderer.render(this.data.edges, this.data.nodes, this.data.layout);
      this.container.dispatchEvent(new CustomEvent("graph:edge-update", {
        detail: { edge: structuredClone(edge), previousRouteOffset, previousRoutePoints }
      }));
      this.renderer.edgeRenderer.hitPaths.get(edgeId)?.focus({ preventScroll: true });
      return;
    }
    if (!control && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      this.selectEdge(edgeId);
      return;
    }
    if (!control && (event.key === "Delete" || event.key === "Backspace") && this.data.editable !== false) {
      event.preventDefault();
      if (edge && this.removeEdge(edgeId)) {
        this.container.dispatchEvent(new CustomEvent("graph:edge-remove", { detail: { edge: structuredClone(edge) } }));
        this.elements.viewport.focus({ preventScroll: true });
      }
    }
  }

  #beginEdgeDrag(event) {
    const target = event.target.closest(".edge-hit-target, .edge-control-handle");
    if (!target || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    target.focus();
    const edge = this.data.edges.find(({ id }) => id === target.dataset.edgeId);
    if (!edge) return;
    this.selectEdge(edge.id);
    if (this.data.editable === false) return;
    const control = target.dataset.control || null;
    const route = this.renderer.edgeRenderer.getRouteHandles(edge.id);
    this.edgeDrag = {
      pointerId: event.pointerId,
      edgeId: edge.id,
      target,
      control,
      startX: event.clientX,
      startY: event.clientY,
      originalRouteOffset: edge.routeOffset ? { ...edge.routeOffset } : { x: 0, y: 0 },
      originalRoutePoints: edge.routePoints ? structuredClone(edge.routePoints) : null,
      route: route ? structuredClone(route) : null,
      hadRouteOffset: Boolean(edge.routeOffset),
      hadRoutePoints: Boolean(edge.routePoints),
      moved: false
    };
    target.classList.add("is-dragging");
    try { target.setPointerCapture(event.pointerId); } catch {}
  }

  #moveEdgeDrag(event) {
    if (this.edgeDrag?.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const dx = event.clientX - this.edgeDrag.startX;
    const dy = event.clientY - this.edgeDrag.startY;
    if (!this.edgeDrag.moved && Math.hypot(dx, dy) <= 3) return;
    this.edgeDrag.moved = true;
    const scale = this.viewportController?.state.scale || 1;
    const edge = this.data.edges.find(({ id }) => id === this.edgeDrag.edgeId);
    if (!edge) return;
    let worldX = dx / scale;
    let worldY = dy / scale;
    if (event.shiftKey) {
      if (Math.abs(worldX) >= Math.abs(worldY)) worldY = 0;
      else worldX = 0;
    }
    if (this.edgeDrag.control && this.edgeDrag.route) {
      const control = this.edgeDrag.control;
      edge.routeOffset = null;
      edge.routePoints = {
        source: { ...this.edgeDrag.route.source },
        target: { ...this.edgeDrag.route.target },
        [control]: {
          x: Math.round(this.edgeDrag.route[control].x + worldX),
          y: Math.round(this.edgeDrag.route[control].y + worldY)
        }
      };
    } else if (this.edgeDrag.hadRoutePoints && this.edgeDrag.originalRoutePoints) {
      edge.routeOffset = null;
      edge.routePoints = Object.fromEntries(Object.entries(this.edgeDrag.originalRoutePoints).map(([name, point]) => [name, {
        x: Math.round(point.x + worldX),
        y: Math.round(point.y + worldY)
      }]));
    } else {
      edge.routeOffset = {
        x: Math.round(this.edgeDrag.originalRouteOffset.x + worldX),
        y: Math.round(this.edgeDrag.originalRouteOffset.y + worldY)
      };
    }
    this.renderer.edgeRenderer.render(this.data.edges, this.data.nodes, this.data.layout);
  }

  #endEdgeDrag(event, cancelled = false) {
    if (this.edgeDrag?.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = this.edgeDrag;
    const edge = this.data.edges.find(({ id }) => id === drag.edgeId);
    drag.target.classList.remove("is-dragging");
    try { drag.target.releasePointerCapture(event.pointerId); } catch {}
    if (cancelled && edge) {
      if (drag.hadRouteOffset) edge.routeOffset = { ...drag.originalRouteOffset };
      else delete edge.routeOffset;
      if (drag.hadRoutePoints) edge.routePoints = structuredClone(drag.originalRoutePoints);
      else delete edge.routePoints;
      this.renderer.edgeRenderer.render(this.data.edges, this.data.nodes, this.data.layout);
    } else if (drag.moved && edge) {
      this.suppressEdgeClickUntil = performance.now() + 180;
      this.container.dispatchEvent(new CustomEvent("graph:edge-update", {
        detail: {
          edge: structuredClone(edge),
          previousRouteOffset: drag.hadRouteOffset ? structuredClone(drag.originalRouteOffset) : null,
          previousRoutePoints: drag.hadRoutePoints ? structuredClone(drag.originalRoutePoints) : null
        }
      }));
    }
    this.edgeDrag = null;
  }

  #activateNode(nodeId, { toggle = false, pointer = false } = {}) {
    const node = this.data.nodes.find(({ id }) => id === nodeId);
    if (!node) return false;
    const opensActivity = canOpenActivityDetail(node, this.data);
    if (!toggle && node.type === "taste" && (this.data.tastePhaseEditable === true || this.data.tasteReviewable === true)) {
      this.selectNode(nodeId);
      this.tasteReviewDialog.open(node);
      return true;
    }
    if (pointer && this.data.editable !== false && !opensActivity) {
      const now = performance.now();
      const repeated = this.lastPointerActivation?.nodeId === nodeId && now - this.lastPointerActivation.time < 360;
      this.lastPointerActivation = { nodeId, time: now };
      if (repeated) {
        this.lastPointerActivation = null;
        this.nodeEditor.openEdit(node);
        return true;
      }
    }
    this.selectNode(nodeId, { toggle });
    if (!toggle && opensActivity) {
      const activityId = node.detailView?.activityId || node.id;
      this.container.dispatchEvent(new CustomEvent("graph:node-open", { detail: { node: structuredClone(node) } }));
      this.openActivity(activityId, node.detailView, node);
    }
    return true;
  }

  #directionScore(origin, candidate, direction) {
    const dx = candidate.position.x - origin.position.x; const dy = candidate.position.y - origin.position.y;
    const main = direction[0] ? Math.abs(dx) : Math.abs(dy); const cross = direction[0] ? Math.abs(dy) : Math.abs(dx);
    return main + cross * 2.25;
  }

  #showTooltip(event) {
    const node = event.target.closest(".graph-node");
    if (!node) return;
    this.elements.tooltip.textContent = node.dataset.tooltip;
    this.elements.tooltip.hidden = false;
    this.#moveTooltip(event);
  }

  #moveTooltip(event) {
    if (this.elements.tooltip.hidden) return;
    this.elements.tooltip.style.left = `${Math.min(window.innerWidth - 280, event.clientX)}px`;
    this.elements.tooltip.style.top = `${Math.min(window.innerHeight - 80, event.clientY)}px`;
  }

  #scheduleEdges() {
    this.renderer.scheduleEdges(this.data.edges, this.data.nodes);
  }

  #refreshMinimap() {
    const sets = this.#visibilitySets();
    this.minimap.render(this.data.nodes, this.data.edges, sets.visibleNodeIds);
    this.minimap.updateViewport({ ...this.viewportController.state, viewportWidth: this.elements.viewport.clientWidth, viewportHeight: this.elements.viewport.clientHeight });
  }

  #createConnectedNode(node, context) {
    const source = this.data.nodes.find(({ id }) => id === context?.sourceNode?.id);
    if (!source || !context?.position || this.data.nodes.some(({ id }) => id === node.id)) return null;
    node.position = {
      x: Math.round(context.position.x / NODE_SNAP) * NODE_SNAP,
      y: Math.round(context.position.y / NODE_SNAP) * NODE_SNAP
    };
    node.layoutLocked = true;
    const edge = {
      id: this.#uniqueEdgeId(source.id, node.id),
      source: source.id,
      target: node.id,
      type: "dependency",
      animated: false
    };
    const edgeMutation = replaceOutgoingEdge(this.data.edges, edge, source);
    this.#commitStructure({
      ...this.data,
      nodes: [...this.data.nodes, structuredClone(node)],
      edges: edgeMutation.edges
    });
    return {
      created: this.data.nodes.find(({ id }) => id === node.id),
      edge: this.data.edges.find(({ id }) => id === edge.id),
      replacedEdges: edgeMutation.replacedEdges
    };
  }

  #addEdgeWithPolicy(edge) {
    if (this.data.edges.some(({ id }) => id === edge.id)) return null;
    const source = this.data.nodes.find(({ id }) => id === edge.source);
    const mutation = replaceOutgoingEdge(this.data.edges, edge, source);
    if (!mutation.changed) return null;
    if (!this.#commitStructure({ ...this.data, edges: mutation.edges })) return null;
    return {
      edge: this.data.edges.find(({ id }) => id === edge.id),
      replacedEdges: mutation.replacedEdges
    };
  }

  #connectExistingNodes(sourceId, targetId) {
    if (sourceId === targetId) return null;
    const source = this.data.nodes.find(({ id }) => id === sourceId);
    const target = this.data.nodes.find(({ id }) => id === targetId);
    if (!source || !target) return null;
    const existing = this.data.edges.find((edge) => edge.source === sourceId && edge.target === targetId);
    if (existing) return { edge: existing, replacedEdges: [], created: false };
    const edge = {
      id: this.#uniqueEdgeId(sourceId, targetId),
      source: sourceId,
      target: targetId,
      type: "dependency",
      animated: false
    };
    const mutation = this.#addEdgeWithPolicy(edge);
    if (!mutation) return null;
    return {
      ...mutation,
      created: true
    };
  }

  #uniqueEdgeId(sourceId, targetId) {
    const base = `edge-${sourceId}-${targetId}`;
    const ids = new Set(this.data.edges.map(({ id }) => id));
    let id = base;
    let suffix = 2;
    while (ids.has(id)) id = `${base}-${suffix++}`;
    return id;
  }

  #renderDraftEdge(start, end) {
    if (!this.draftEdge) {
      this.draftEdge = document.createElementNS("http://www.w3.org/2000/svg", "path");
      this.draftEdge.classList.add("edge-path", "edge-path--draft");
      this.draftEdge.setAttribute("marker-end", this.renderer.edgeRenderer.markerUrl("dependency"));
      this.elements.edgeLayer.append(this.draftEdge);
    }
    const forward = end.x >= start.x;
    const distance = Math.max(44, Math.abs(end.x - start.x) * .48);
    const c1x = start.x + (forward ? distance : -distance);
    const c2x = end.x - (forward ? distance : -distance);
    this.draftEdge.setAttribute("d", `M ${start.x} ${start.y} C ${c1x} ${start.y}, ${c2x} ${end.y}, ${end.x} ${end.y}`);
  }

  #clearDraftEdge() {
    this.draftEdge?.remove();
    this.draftEdge = null;
  }

  #updateStatusCount() {
    const count = this.elements?.statusbar?.querySelector(".graph-statusbar__count");
    if (count) count.textContent = `${this.data.nodes.length} nós · ${this.data.edges.length} conexões`;
  }

  #toggleRail() {
    this.state.collapsedRail = !this.state.collapsedRail;
    this.elements.shell.classList.toggle("is-rail-collapsed", this.state.collapsedRail);
    const button = this.elements.tabs.querySelector(".discipline-tabs__collapse");
    button?.setAttribute("aria-label", this.state.collapsedRail ? "Expandir barra de disciplinas" : "Recolher barra de disciplinas");
    requestAnimationFrame(() => this.viewportController?.setTransform(this.viewportController.state.x, this.viewportController.state.y, this.viewportController.state.scale));
  }

  #element(tag, className) { const element = document.createElement(tag); element.className = className; return element; }
  #kbd(text) { const element = document.createElement("kbd"); element.textContent = text; return element; }
  #iconButton(iconName, label, action) {
    const button = document.createElement("button"); button.type = "button"; button.className = "graph-icon-button"; button.dataset.action = action; button.setAttribute("aria-label", label); button.append(iconElement(iconName, "", this.container.ownerDocument)); return button;
  }
}
