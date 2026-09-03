export function replaceOutgoingEdge(edges, candidate, sourceNode = null) {
  const current = Array.isArray(edges) ? edges : [];
  const sameConnection = current.find((edge) => edge.source === candidate.source && edge.target === candidate.target);
  if (sameConnection) {
    return { edges: current, edge: sameConnection, replacedEdges: [], changed: false };
  }
  if (sourceNode?.type !== "task") {
    return {
      edges: [...current, structuredClone(candidate)],
      edge: candidate,
      replacedEdges: [],
      changed: true
    };
  }
  const replacedEdges = current.filter((edge) => edge.source === candidate.source);
  return {
    edges: [...current.filter((edge) => edge.source !== candidate.source), structuredClone(candidate)],
    edge: candidate,
    replacedEdges,
    changed: true
  };
}
