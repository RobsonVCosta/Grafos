const NODE_TYPES = new Set(["master", "branch", "task", "taste", "milestone", "areaAssignment"]);
const TASK_STATUS = new Set(["todo", "done", "inProgress", "blocked", "cancelled"]);
const TASTE_STATUS = new Set(["ready", "partial", "notStarted"]);
const TASTE_DECISIONS = new Set(["approved", "continue", "adjustments", "rejected", null]);
const EDGE_TYPES = new Set(["dependency", "approved", "cancelled", "feedback", "blocked"]);

export class GraphValidator {
  validate(input) {
    const data = structuredClone(input || {});
    const errors = [];
    data.phases = Array.isArray(data.phases) ? data.phases : [];
    data.disciplines = Array.isArray(data.disciplines) ? data.disciplines : [];
    data.nodes = Array.isArray(data.nodes) ? data.nodes : [];
    data.edges = Array.isArray(data.edges) ? data.edges : [];

    const phaseIds = this.#uniqueIds(data.phases, "fase", errors);
    const disciplineIds = this.#uniqueIds(data.disciplines, "disciplina", errors);
    const nodeIds = this.#uniqueIds(data.nodes, "nó", errors);
    this.#uniqueIds(data.edges, "conexão", errors);

    data.phases = data.phases.filter((phase) => {
      const valid = Number.isFinite(phase.start) && Number.isFinite(phase.end) && phase.start >= 0 && phase.end <= 100 && phase.start < phase.end;
      if (!valid) errors.push(`Fase "${phase.id || "sem ID"}" possui intervalo inválido.`);
      return Boolean(phase.id) && valid;
    });

    data.nodes = data.nodes.filter((node) => {
      let valid = Boolean(node.id);
      if (!NODE_TYPES.has(node.type)) {
        errors.push(`Nó "${node.id || "sem ID"}" possui tipo ausente ou inválido: "${node.type}".`);
        valid = false;
      }
      if (node.phaseId && !phaseIds.has(node.phaseId)) {
        errors.push(`Nó "${node.id}" referencia a fase inexistente "${node.phaseId}".`);
        valid = false;
      }
      if (node.disciplineId && !disciplineIds.has(node.disciplineId)) {
        errors.push(`Nó "${node.id}" referencia a disciplina inexistente "${node.disciplineId}".`);
        valid = false;
      }
      if (node.type === "task" && !TASK_STATUS.has(node.status)) {
        errors.push(`Nó "${node.id}" possui status inválido: "${node.status}".`);
        node.status = "todo";
      }
      if (node.type === "task" && node.progress != null) {
        if (!Number.isFinite(node.progress)) {
          errors.push(`Nó "${node.id}" possui progresso inválido: "${node.progress}".`);
          delete node.progress;
        } else {
          node.progress = Math.min(100, Math.max(0, Math.round(node.progress)));
        }
      }
      if (node.type === "taste") {
        if (!TASTE_STATUS.has(node.tasteStatus)) {
          errors.push(`Taste "${node.id}" possui estado de desenvolvimento inválido: "${node.tasteStatus}".`);
          node.tasteStatus = "notStarted";
        }
        if (!TASTE_DECISIONS.has(node.tasteDecision ?? null)) {
          errors.push(`Taste "${node.id}" possui decisão inválida: "${node.tasteDecision}".`);
          node.tasteDecision = null;
        }
      }
      if (node.position != null) {
        const { x, y } = node.position;
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          errors.push(`Nó "${node.id}" possui posição inválida; o layout automático será usado.`);
          delete node.position;
        }
      }
      return valid;
    });

    const validNodeIds = new Set(data.nodes.map(({ id }) => id));
    data.edges = data.edges.filter((edge) => {
      let valid = Boolean(edge.id);
      if (!EDGE_TYPES.has(edge.type)) {
        errors.push(`Conexão "${edge.id || "sem ID"}" possui tipo inválido: "${edge.type}".`);
        edge.type = "dependency";
      }
      if (!nodeIds.has(edge.source) || !validNodeIds.has(edge.source)) {
        errors.push(`Conexão "${edge.id}" possui origem inexistente: "${edge.source}".`);
        valid = false;
      }
      if (!nodeIds.has(edge.target) || !validNodeIds.has(edge.target)) {
        errors.push(`Conexão "${edge.id}" possui destino inexistente: "${edge.target}".`);
        valid = false;
      }
      if (edge.routeOffset != null) {
        if (!Number.isFinite(edge.routeOffset.x) || !Number.isFinite(edge.routeOffset.y)) {
          errors.push(`Conexão "${edge.id}" possui deslocamento de rota inválido.`);
          delete edge.routeOffset;
        } else {
          edge.routeOffset = {
            x: Math.round(edge.routeOffset.x),
            y: Math.round(edge.routeOffset.y)
          };
        }
      }
      if (edge.routePoints != null) {
        const validRoutePoints = [edge.routePoints.source, edge.routePoints.target]
          .every((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y));
        if (!validRoutePoints) {
          errors.push(`Conexão "${edge.id}" possui pontos de controle inválidos.`);
          delete edge.routePoints;
        } else {
          edge.routePoints = {
            source: { x: Math.round(edge.routePoints.source.x), y: Math.round(edge.routePoints.source.y) },
            target: { x: Math.round(edge.routePoints.target.x), y: Math.round(edge.routePoints.target.y) }
          };
        }
      }
      return valid;
    });

    errors.forEach((message) => console.error(`[ProjectGraph] ${message}`));
    return { data, errors, valid: errors.length === 0 };
  }

  #uniqueIds(items, label, errors) {
    const ids = new Set();
    items.forEach((item) => {
      if (!item?.id) {
        errors.push(`${label[0].toUpperCase()}${label.slice(1)} sem ID.`);
      } else if (ids.has(item.id)) {
        errors.push(`ID duplicado em ${label}: "${item.id}".`);
      } else {
        ids.add(item.id);
      }
    });
    return ids;
  }
}

export const graphSchema = { NODE_TYPES, TASK_STATUS, TASTE_STATUS, TASTE_DECISIONS, EDGE_TYPES };
