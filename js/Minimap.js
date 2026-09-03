export class Minimap {
  constructor(container, width, height, onNavigate) {
    this.container = container;
    this.width = width;
    this.height = height;
    this.onNavigate = onNavigate;
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.container.append(this.svg);
    this.svg.addEventListener("pointerdown", (event) => {
      const rect = this.svg.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * this.width;
      const y = ((event.clientY - rect.top) / rect.height) * this.height;
      this.onNavigate(x, y);
    });
  }

  render(nodes, edges, visibleNodeIds) {
    this.svg.replaceChildren();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    edges.forEach((edge) => {
      const source = nodeMap.get(edge.source);
      const target = nodeMap.get(edge.target);
      if (!source || !target || !visibleNodeIds.has(source.id) || !visibleNodeIds.has(target.id)) return;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.classList.add("minimap-edge");
      line.setAttribute("x1", source.position.x);
      line.setAttribute("y1", source.position.y);
      line.setAttribute("x2", target.position.x);
      line.setAttribute("y2", target.position.y);
      this.svg.append(line);
    });
    nodes.forEach((node) => {
      if (!visibleNodeIds.has(node.id)) return;
      const isBar = Number.isFinite(node.width) && Number.isFinite(node.height);
      const shape = document.createElementNS("http://www.w3.org/2000/svg", isBar ? "rect" : "circle");
      shape.classList.add("minimap-node");
      shape.dataset.status = node.status || "";
      if (node.disciplineId) shape.dataset.disciplineId = node.disciplineId;
      if (isBar) {
        shape.classList.add("minimap-node--bar");
        shape.setAttribute("x", node.position.x);
        shape.setAttribute("y", node.position.y);
        shape.setAttribute("width", Math.max(4, node.width));
        shape.setAttribute("height", Math.max(4, node.height));
        shape.setAttribute("rx", Math.min(7, node.height / 2));
      } else {
        shape.setAttribute("cx", node.position.x);
        shape.setAttribute("cy", node.position.y);
        shape.setAttribute("r", node.type === "taste" ? "8" : node.type === "master" ? "10" : node.type === "areaAssignment" ? "7" : "4");
      }
      this.svg.append(shape);
    });
    this.viewportRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    this.viewportRect.classList.add("minimap-viewport");
    this.svg.append(this.viewportRect);
  }

  updateViewport({ x, y, scale, viewportWidth, viewportHeight }) {
    if (!this.viewportRect) return;
    this.viewportRect.setAttribute("x", Math.max(0, -x / scale));
    this.viewportRect.setAttribute("y", Math.max(0, -y / scale));
    this.viewportRect.setAttribute("width", Math.min(this.width, viewportWidth / scale));
    this.viewportRect.setAttribute("height", Math.min(this.height, viewportHeight / scale));
  }
}
