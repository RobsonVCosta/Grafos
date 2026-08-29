import { layoutBranchTaskGroups } from "./BranchLayout.js";

export class GraphLayout {
  constructor({ width = 1500, height = 660 } = {}) {
    this.width = width;
    this.height = height;
  }

  apply(data) {
    const nodes = data.nodes.map((node) => ({ ...node, position: node.position ? { ...node.position } : null }));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const incoming = new Map(nodes.map((node) => [node.id, []]));
    data.edges.forEach((edge) => incoming.get(edge.target)?.push(edge.source));
    const phaseIndex = new Map(data.phases.map((phase, index) => [phase.id, index]));
    const disciplineIndex = new Map(data.disciplines.map((discipline, index) => [discipline.id, index]));
    const levels = this.#levels(nodes, incoming, byId);
    const occupied = [];

    nodes.filter((node) => node.position).forEach((node) => occupied.push(node.position));
    nodes.filter((node) => !node.position).sort((a, b) => {
      return (phaseIndex.get(a.phaseId) ?? 0) - (phaseIndex.get(b.phaseId) ?? 0)
        || (levels.get(a.id) ?? 0) - (levels.get(b.id) ?? 0)
        || (disciplineIndex.get(a.disciplineId) ?? 0) - (disciplineIndex.get(b.disciplineId) ?? 0)
        || a.id.localeCompare(b.id);
    }).forEach((node) => {
      const phase = data.phases.find(({ id }) => id === node.phaseId) || { start: 0, end: 100 };
      const level = levels.get(node.id) ?? 0;
      const phaseStart = (phase.start / 100) * this.width;
      const phaseWidth = ((phase.end - phase.start) / 100) * this.width;
      const x = Math.min(phaseStart + 52 + level * 150, phaseStart + phaseWidth - 60);
      const baseY = 72 + (disciplineIndex.get(node.disciplineId) ?? 0) * 112;
      node.position = this.#findFreePosition(x, baseY, occupied);
      occupied.push(node.position);
    });
    layoutBranchTaskGroups(data, nodes);
    return { ...data, nodes };
  }

  #levels(nodes, incoming, byId) {
    const memo = new Map();
    const visit = (id, path = new Set()) => {
      if (memo.has(id)) return memo.get(id);
      if (path.has(id)) return 0;
      path.add(id);
      const parents = (incoming.get(id) || []).filter((parent) => byId.has(parent));
      const level = parents.length ? Math.max(...parents.map((parent) => visit(parent, new Set(path)))) + 1 : 0;
      memo.set(id, level);
      return level;
    };
    nodes.forEach((node) => visit(node.id));
    return memo;
  }

  #findFreePosition(x, y, occupied) {
    let candidate = { x, y };
    let attempts = 0;
    while (occupied.some((position) => Math.abs(position.x - candidate.x) < 120 && Math.abs(position.y - candidate.y) < 42) && attempts < 20) {
      candidate = { x, y: Math.min(this.height - 40, y + 48 * (attempts + 1)) };
      attempts += 1;
    }
    return candidate;
  }
}
