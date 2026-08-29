import { iconElement } from "./icons.js";
import { createProgressTrack } from "./ProgressBar.js";

const STATUS_LABELS = {
  todo: "A fazer", done: "Concluído", inProgress: "Em andamento", blocked: "Bloqueado", cancelled: "Cancelado"
};
const DECISION_LABELS = {
  approved: "APPROVED", continue: "CONTINUE", adjustments: "ADJUSTMENTS", rejected: "REJECTED"
};

export class NodeRenderer {
  constructor(layer) {
    this.layer = layer;
    this.elements = new Map();
  }

  render(nodes) {
    const nextIds = new Set(nodes.map(({ id }) => id));
    this.elements.forEach((element, id) => {
      if (!nextIds.has(id)) {
        element.remove();
        this.elements.delete(id);
      }
    });
    nodes.forEach((node) => this.update(node));
  }

  update(node) {
    const previous = this.elements.get(node.id);
    const element = this.#create(node);
    if (previous) previous.replaceWith(element);
    else this.layer.append(element);
    this.elements.set(node.id, element);
    return element;
  }

  get(id) { return this.elements.get(id); }

  setVisibility(visibleIds, hiddenByFilter = new Set()) {
    this.elements.forEach((element, id) => {
      element.hidden = !visibleIds.has(id);
      element.classList.toggle("is-filtered", hiddenByFilter.has(id));
    });
  }

  setSelection(selection, relatedIds = new Set()) {
    const selectedIds = selection instanceof Set
      ? selection
      : new Set(selection ? [selection] : []);
    this.elements.forEach((element, id) => {
      const selected = selectedIds.has(id);
      element.classList.toggle("is-selected", selected);
      element.classList.toggle("is-dimmed", selectedIds.size > 0 && !selected && !relatedIds.has(id));
      element.setAttribute("aria-pressed", String(selected));
    });
  }

  #create(node) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = `graph-node node-${node.type}`;
    element.dataset.nodeId = node.id;
    element.dataset.nodeType = node.type;
    if (node.phaseId) element.dataset.phaseId = node.phaseId;
    element.style.left = `${node.position.x}px`;
    element.style.top = `${node.position.y}px`;
    element.setAttribute("aria-pressed", "false");
    element.setAttribute("aria-label", this.#ariaLabel(node));
    element.dataset.tooltip = this.#tooltip(node);
    if (node.status) element.dataset.status = node.status;
    if (node.tasteStatus) element.dataset.tasteStatus = node.tasteStatus;
    if (node.tasteDecision) element.dataset.decision = node.tasteDecision;
    if (node.disciplineId) element.dataset.disciplineId = node.disciplineId;

    if (node.type === "master") this.#master(element, node);
    if (node.type === "branch") this.#branch(element, node);
    if (node.type === "task") this.#task(element, node);
    if (node.type === "taste") this.#taste(element, node);
    if (node.type === "milestone") this.#milestone(element, node);
    if (node.type === "areaAssignment") this.#areaAssignment(element, node);
    if (node.type === "task" && Number.isFinite(node.nodeProgress?.percent)) this.#nodeProgress(element, node);
    return element;
  }

  #master(element, node) {
    element.append(this.#span("node-master__orb"));
    element.append(this.#span("node-master__label", node.label));
    if (node.subtitle) element.append(this.#span("node-master__subtitle", node.subtitle));
    if (node.description) element.append(this.#span("node-master__description", node.description));
  }

  #branch(element, node) {
    element.append(this.#span("node-branch__dot"), this.#span("node-branch__label", node.label));
  }

  #task(element, node) {
    element.append(this.#span("node-task__dot"), this.#span("node-task__label", node.label));
    element.append(this.#span("node-task__state", STATUS_LABELS[node.status] || node.status));
  }

  #taste(element, node) {
    const orb = this.#span("node-taste__orb");
    orb.append(iconElement("forkKnife", "", this.layer.ownerDocument));
    element.append(orb, this.#span("node-taste__label", node.label));
    if (node.subtitle) element.append(this.#span("node-taste__subtitle", node.subtitle));
    if (node.tasteDecision || node.tasteStatus === "ready") {
      const badge = this.#span("node-taste__decision");
      if (!node.tasteDecision) badge.classList.add("node-taste__decision--ready");
      const badgeIcon = this.#span("node-taste__decision-icon");
      badgeIcon.append(this.#span("", node.tasteDecision === "rejected" ? "×" : "✓"));
      badge.append(badgeIcon, document.createTextNode(node.tasteDecision ? (DECISION_LABELS[node.tasteDecision] || node.tasteDecision.toUpperCase()) : "READY TO TEST"));
      element.append(badge);
    }
    if (node.note) element.append(this.#span("node-taste__note", node.note));
  }

  #milestone(element, node) {
    element.append(this.#span("node-milestone__dot"), this.#span("node-milestone__label", node.label));
    if (node.subtitle) element.append(this.#span("node-milestone__subtitle", node.subtitle));
  }

  #areaAssignment(element, node) {
    element.style.setProperty("--node-color", node.color || "#155eef");
    const orb = this.#span("node-area-assignment__orb");
    orb.append(iconElement(node.iconId || "architect", "", this.layer.ownerDocument));
    element.append(orb, this.#span("node-area-assignment__label", node.label));
  }

  #nodeProgress(element, node) {
    const percent = node.nodeProgress.percent;
    const tone = node.status === "blocked"
      ? "blocked"
      : percent >= 80 ? "healthy" : percent > 0 ? "warning" : "idle";
    element.classList.add("has-node-progress");
    element.dataset.progress = String(percent);
    const meter = this.#span("node-progress");
    meter.dataset.tone = tone;
    meter.append(createProgressTrack({
      ownerDocument: this.layer.ownerDocument,
      completed: percent,
      total: 100,
      percent,
      ariaValueText: `${percent}% concluído`,
      className: "node-progress__track"
    }), this.#span("node-progress__value", `${percent}%`));
    element.append(meter);
  }

  #span(className, text) {
    const span = document.createElement("span");
    if (className) span.className = className;
    if (text != null) span.textContent = text;
    return span;
  }

  #ariaLabel(node) {
    const parts = [node.label, node.subtitle];
    if (node.status) parts.push(`Status: ${STATUS_LABELS[node.status] || node.status}`);
    if (node.tasteDecision) parts.push(`Decisão: ${DECISION_LABELS[node.tasteDecision] || node.tasteDecision}`);
    if (Number.isFinite(node.nodeProgress?.percent)) parts.push(`Progresso: ${node.nodeProgress.percent}%`);
    return parts.filter(Boolean).join(". ");
  }

  #tooltip(node) {
    const details = [node.label, node.subtitle, Number.isFinite(node.nodeProgress?.percent) && `Progresso: ${node.nodeProgress.percent}%`, node.metadata?.owner && `Responsável: ${node.metadata.owner}`, node.metadata?.priority && `Prioridade: ${node.metadata.priority}`];
    return details.filter(Boolean).join(" · ");
  }
}

export { STATUS_LABELS, DECISION_LABELS };
