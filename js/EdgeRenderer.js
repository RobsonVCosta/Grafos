import { resolveBranchLayout } from "./BranchLayout.js";

const RADII = { master: 28, branch: 4, task: 7, taste: 23, milestone: 5, areaAssignment: 24 };
const SVG_NS = "http://www.w3.org/2000/svg";
let rendererSequence = 0;

export class EdgeRenderer {
  constructor(svg, { getNodeElement } = {}) {
    this.svg = svg;
    this.markerPrefix = `graph-arrow-${++rendererSequence}`;
    this.getNodeElement = getNodeElement;
    this.paths = new Map();
    this.hitPaths = new Map();
    this.nodeMap = new Map();
    this.layout = resolveBranchLayout();
    this.geometryCache = new Map();
    this.routeHandles = new Map();
    this.#createDefinitions();
    this.controlLayer = this.svg.ownerDocument.createElementNS(SVG_NS, "g");
    this.controlLayer.classList.add("edge-controls");
    this.svg.append(this.controlLayer);
  }

  setLayout(layout) {
    this.layout = resolveBranchLayout(layout);
  }

  render(edges, nodes, layout) {
    if (layout) this.setLayout(layout);
    this.edges = edges;
    this.nodes = nodes;
    this.nodeMap = new Map(nodes.map((node) => [node.id, node]));
    this.geometryCache.clear();
    this.routeHandles.clear();
    const nextIds = new Set(edges.map(({ id }) => id));
    this.paths.forEach((path, id) => {
      if (!nextIds.has(id)) {
        path.remove();
        this.hitPaths.get(id)?.remove();
        this.paths.delete(id);
        this.hitPaths.delete(id);
      }
    });
    edges.forEach((edge) => this.update(edge));
    this.#renderControls();
  }

  scheduleRender(edges = this.edges, nodes = this.nodes) {
    cancelAnimationFrame(this.renderFrame);
    this.renderFrame = requestAnimationFrame(() => this.render(edges, nodes));
  }

  invalidate(nodeId) {
    this.geometryCache.delete(nodeId);
  }

  update(edge) {
    const source = this.nodeMap.get(edge.source);
    const target = this.nodeMap.get(edge.target);
    if (!source || !target) return;
    let path = this.paths.get(edge.id);
    if (!path) {
      path = this.svg.ownerDocument.createElementNS(SVG_NS, "path");
      path.classList.add("edge-path");
      this.svg.append(path);
      this.paths.set(edge.id, path);
      const hitPath = this.svg.ownerDocument.createElementNS(SVG_NS, "path");
      hitPath.classList.add("edge-hit-target");
      hitPath.dataset.edgeId = edge.id;
      hitPath.setAttribute("tabindex", "0");
      hitPath.setAttribute("role", "button");
      this.svg.append(hitPath);
      this.hitPaths.set(edge.id, hitPath);
    }
    const hitPath = this.hitPaths.get(edge.id);
    const shape = (source.type === "branch" || source.type === "areaAssignment") && target.type === "task"
      ? "branch-entry"
      : source.type === "task" ? "task-exit" : "dependency";
    path.dataset.edgeId = edge.id;
    path.dataset.source = edge.source;
    path.dataset.target = edge.target;
    path.dataset.type = edge.type || "dependency";
    path.dataset.shape = shape;
    path.classList.toggle("is-branch-entry", shape === "branch-entry");
    path.classList.toggle("is-task-exit", shape === "task-exit");
    path.classList.toggle("is-animated", Boolean(edge.animated));
    path.setAttribute("marker-end", this.markerUrl(edge.type));
    const route = this.#route(edge, source, target, shape);
    path.setAttribute("d", route.d);
    hitPath.setAttribute("d", route.d);
    this.routeHandles.set(edge.id, route);
    hitPath.setAttribute("aria-label", `Conexão de ${source.label} para ${target.label}`);
  }

  setVisibility(visibleEdges) {
    this.visibleEdges = visibleEdges;
    this.paths.forEach((path, id) => {
      const hidden = !visibleEdges.has(id);
      path.hidden = hidden;
      this.hitPaths.get(id).hidden = hidden;
    });
    this.#renderControls();
  }

  setSelection(selection, relatedEdgeIds = new Set(), selectedEdgeId = null) {
    this.selectedEdgeId = selectedEdgeId;
    const hasNodeSelection = selection instanceof Set ? selection.size > 0 : Boolean(selection);
    const hasSelection = hasNodeSelection || Boolean(selectedEdgeId);
    this.paths.forEach((path, id) => {
      path.classList.toggle("is-related", relatedEdgeIds.has(id));
      path.classList.toggle("is-selected", id === selectedEdgeId);
      path.classList.toggle("is-dimmed", hasSelection && !relatedEdgeIds.has(id));
      this.hitPaths.get(id)?.setAttribute("aria-pressed", String(id === selectedEdgeId));
    });
    this.#renderControls();
  }

  getRouteHandles(edgeId) {
    const route = this.routeHandles.get(edgeId);
    return route ? { source: { ...route.source }, target: { ...route.target } } : null;
  }

  markerUrl(type = "dependency") {
    const markerType = ["dependency", "approved", "cancelled", "feedback", "blocked"].includes(type) ? type : "dependency";
    return `url(#${this.markerPrefix}-${markerType})`;
  }

  #route(edge, source, target, shape) {
    const sourceGeometry = this.#geometry(source);
    const targetGeometry = this.#geometry(target);
    const forward = targetGeometry.centerX >= sourceGeometry.centerX;
    const arrowClearance = 4;
    const sx = forward
      ? source.type === "task" ? sourceGeometry.labelRight + this.layout.labelToEdgeGap : sourceGeometry.right
      : sourceGeometry.left;
    const tx = forward ? targetGeometry.left - arrowClearance : targetGeometry.right + arrowClearance;
    const sy = sourceGeometry.centerY;
    const ty = targetGeometry.centerY;
    const routeOffset = Number.isFinite(edge.routeOffset?.x) && Number.isFinite(edge.routeOffset?.y)
      ? edge.routeOffset
      : null;

    const routePoints = this.#validRoutePoints(edge.routePoints) ? edge.routePoints : null;

    if (shape === "branch-entry" && forward) return this.#branchEntryRoute(sx, sy, tx, ty, routeOffset, routePoints);
    if (shape === "task-exit" && forward) return this.#taskExitRoute(sx, sy, tx, ty, routeOffset, routePoints);
    return this.#dependencyRoute(sx, sy, tx, ty, forward, routeOffset, routePoints);
  }

  #branchEntryRoute(sx, sy, tx, ty, offset = null, points = null) {
    const distance = Math.max(24, tx - sx);
    const ox = offset?.x || 0;
    const oy = offset?.y || 0;
    const source = points?.source || { x: sx + distance * .42 + ox, y: sy + oy };
    const target = points?.target || { x: tx - distance * .3 + ox, y: ty + oy };
    return { d: `M ${sx} ${sy} C ${source.x} ${source.y}, ${target.x} ${target.y}, ${tx} ${ty}`, start: { x: sx, y: sy }, source, target, end: { x: tx, y: ty } };
  }

  #taskExitRoute(sx, sy, tx, ty, offset = null, points = null) {
    const distance = Math.max(24, tx - sx);
    const ox = offset?.x || 0;
    const oy = offset?.y || 0;
    const source = points?.source || { x: sx + distance * .3 + ox, y: sy + oy };
    const target = points?.target || { x: tx - distance * .42 + ox, y: ty + oy };
    return { d: `M ${sx} ${sy} C ${source.x} ${source.y}, ${target.x} ${target.y}, ${tx} ${ty}`, start: { x: sx, y: sy }, source, target, end: { x: tx, y: ty } };
  }

  #dependencyRoute(sx, sy, tx, ty, forward, offset = null, points = null) {
    const distance = Math.max(44, Math.abs(tx - sx) * .48);
    const ox = offset?.x || 0;
    const oy = offset?.y || 0;
    const source = points?.source || { x: sx + (forward ? distance : -distance) + ox, y: sy + oy };
    const target = points?.target || { x: tx - (forward ? distance : -distance) + ox, y: ty + oy };
    return { d: `M ${sx} ${sy} C ${source.x} ${source.y}, ${target.x} ${target.y}, ${tx} ${ty}`, start: { x: sx, y: sy }, source, target, end: { x: tx, y: ty } };
  }

  #validRoutePoints(points) {
    return [points?.source, points?.target].every((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y));
  }

  #renderControls() {
    if (!this.controlLayer) return;
    const edgeId = this.selectedEdgeId;
    const route = edgeId ? this.routeHandles.get(edgeId) : null;
    if (!route || (this.visibleEdges && !this.visibleEdges.has(edgeId))) {
      this.controlLayer.replaceChildren();
      this.controlsEdgeId = null;
      return;
    }

    if (this.controlsEdgeId !== edgeId) {
      this.controlLayer.replaceChildren();
      this.controlsEdgeId = edgeId;
    }
    let guide = this.controlLayer.querySelector?.(".edge-control-guide");
    if (!guide) {
      guide = this.svg.ownerDocument.createElementNS(SVG_NS, "path");
      guide.classList.add("edge-control-guide");
      this.controlLayer.append(guide);
    }
    guide.setAttribute("d", `M ${route.start.x} ${route.start.y} L ${route.source.x} ${route.source.y} M ${route.target.x} ${route.target.y} L ${route.end.x} ${route.end.y}`);
    [["source", route.source, "Ajustar junção de saída"], ["target", route.target, "Ajustar junção de chegada"]].forEach(([control, point, label]) => {
      let handle = this.controlLayer.querySelector?.(`.edge-control-handle[data-control="${control}"]`);
      if (!handle) {
        handle = this.svg.ownerDocument.createElementNS(SVG_NS, "circle");
        handle.classList.add("edge-control-handle");
        handle.dataset.control = control;
        handle.setAttribute("r", "8");
        handle.setAttribute("tabindex", "0");
        handle.setAttribute("role", "button");
        this.controlLayer.append(handle);
      }
      handle.dataset.edgeId = edgeId;
      handle.setAttribute("cx", String(point.x));
      handle.setAttribute("cy", String(point.y));
      handle.setAttribute("aria-label", label);
    });
    this.svg.append(this.controlLayer);
  }

  #geometry(node) {
    if (this.geometryCache.has(node.id)) return this.geometryCache.get(node.id);
    const element = this.getNodeElement?.(node.id);
    const marker = element?.querySelector(
      node.type === "task" ? ".node-task__dot"
        : node.type === "branch" ? ".node-branch__dot"
          : node.type === "taste" ? ".node-taste__orb"
            : node.type === "master" ? ".node-master__orb"
              : node.type === "areaAssignment" ? ".node-area-assignment__orb"
              : ".node-milestone__dot"
    );
    const markerRect = marker?.getBoundingClientRect();
    if (markerRect?.width) {
      const topLeft = this.#screenToWorld(markerRect.left, markerRect.top);
      const bottomRight = this.#screenToWorld(markerRect.right, markerRect.bottom);
      const labelRect = node.type === "task" ? element.querySelector(".node-task__label")?.getBoundingClientRect() : null;
      const progressRect = node.type === "task" ? element.querySelector(".node-progress")?.getBoundingClientRect() : null;
      const contentRight = Math.max(labelRect?.right || 0, progressRect?.right || 0);
      const labelRight = contentRight ? this.#screenToWorld(contentRight, markerRect.top).x : bottomRight.x;
      const geometry = {
        left: topLeft.x,
        right: bottomRight.x,
        centerX: (topLeft.x + bottomRight.x) / 2,
        centerY: (topLeft.y + bottomRight.y) / 2,
        labelRight
      };
      this.geometryCache.set(node.id, geometry);
      return geometry;
    }

    const radius = RADII[node.type] ?? 8;
    const centerX = node.type === "task" ? node.position.x + 17 : node.position.x;
    const fallback = {
      left: centerX - radius,
      right: centerX + radius,
      centerX,
      centerY: node.position.y,
      labelRight: centerX + radius
    };
    this.geometryCache.set(node.id, fallback);
    return fallback;
  }

  #screenToWorld(screenX, screenY) {
    const rect = this.svg.getBoundingClientRect();
    const viewBox = this.svg.viewBox.baseVal;
    const scaleX = rect.width ? rect.width / viewBox.width : 1;
    const scaleY = rect.height ? rect.height / viewBox.height : scaleX;
    return {
      x: viewBox.x + (screenX - rect.left) / scaleX,
      y: viewBox.y + (screenY - rect.top) / scaleY
    };
  }

  #createDefinitions() {
    const definitions = this.svg.ownerDocument.createElementNS(SVG_NS, "defs");
    const colors = { dependency: "#aeb9ca", approved: "#20ad44", cancelled: "#cdd5df", feedback: "#4c6fb7", blocked: "#d92d20" };
    Object.entries(colors).forEach(([type, color]) => {
      const marker = this.svg.ownerDocument.createElementNS(SVG_NS, "marker");
      marker.id = `${this.markerPrefix}-${type}`;
      marker.setAttribute("viewBox", "0 0 6 6");
      marker.setAttribute("refX", "5.2");
      marker.setAttribute("refY", "3");
      marker.setAttribute("markerWidth", "5.5");
      marker.setAttribute("markerHeight", "5.5");
      marker.setAttribute("orient", "auto");
      const polygon = this.svg.ownerDocument.createElementNS(SVG_NS, "path");
      polygon.setAttribute("d", "M 0 0 L 6 3 L 0 6 z");
      polygon.setAttribute("fill", color);
      marker.append(polygon);
      definitions.append(marker);
    });
    this.svg.append(definitions);
  }
}
