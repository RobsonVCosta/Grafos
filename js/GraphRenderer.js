import { NodeRenderer } from "./NodeRenderer.js";
import { EdgeRenderer } from "./EdgeRenderer.js";

export class GraphRenderer {
  constructor({ nodeLayer, edgeLayer, phaseTrack, worldWidth }) {
    this.nodeRenderer = new NodeRenderer(nodeLayer);
    this.edgeRenderer = new EdgeRenderer(edgeLayer, { getNodeElement: (id) => this.nodeRenderer.get(id) });
    this.phaseTrack = phaseTrack;
    this.worldWidth = worldWidth;
  }

  render(data) {
    this.data = data;
    this.renderPhases(data.phases);
    this.nodeRenderer.render(data.nodes);
    this.edgeRenderer.render(data.edges, data.nodes, data.layout);
  }

  renderPhases(phases) {
    this.phaseTrack.replaceChildren();
    phases.forEach((phase) => {
      const element = document.createElement("div");
      element.className = "phase";
      element.dataset.phaseId = phase.id;
      element.style.left = `${phase.start}%`;
      element.style.width = `${phase.end - phase.start}%`;
      element.style.setProperty("--phase-color", phase.color || "#f9fafb");
      element.style.setProperty("--phase-text", phase.textColor || "#344054");
      element.textContent = phase.label;
      this.phaseTrack.append(element);
    });
  }

  updateNode(node, allEdges, allNodes, layout) {
    this.nodeRenderer.update(node);
    this.data = { ...this.data, edges: allEdges, nodes: allNodes, layout };
    this.edgeRenderer.render(allEdges, allNodes, layout);
  }

  scheduleEdges(edges = this.data?.edges, nodes = this.data?.nodes) {
    if (edges && nodes) this.edgeRenderer.scheduleRender(edges, nodes);
  }

  setVisibility(visibleNodeIds, visibleEdgeIds, filteredIds) {
    this.nodeRenderer.setVisibility(visibleNodeIds, filteredIds);
    this.edgeRenderer.setVisibility(visibleEdgeIds);
  }

  setSelection(selectedId, relatedNodeIds, relatedEdgeIds, selectedEdgeId = null) {
    this.nodeRenderer.setSelection(selectedId, relatedNodeIds);
    this.edgeRenderer.setSelection(selectedId, relatedEdgeIds, selectedEdgeId);
  }
}
