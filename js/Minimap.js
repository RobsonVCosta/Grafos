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
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.classList.add("minimap-node");
      circle.dataset.status = node.status || "";
      circle.setAttribute("cx", node.position.x);
      circle.setAttribute("cy", node.position.y);
      circle.setAttribute("r", node.type === "taste" ? "8" : node.type === "master" ? "10" : node.type === "areaAssignment" ? "7" : "4");
      this.svg.append(circle);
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
