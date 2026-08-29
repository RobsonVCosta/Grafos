export function replaceOutgoingEdge(edges, candidate) {
  const current = Array.isArray(edges) ? edges : [];
  const sameConnection = current.find((edge) => edge.source === candidate.source && edge.target === candidate.target);
  if (sameConnection) {
    return { edges: current, edge: sameConnection, replacedEdges: [], changed: false };
  }
  const replacedEdges = current.filter((edge) => edge.source === candidate.source);
  return {
    edges: [...current.filter((edge) => edge.source !== candidate.source), structuredClone(candidate)],
    edge: candidate,
    replacedEdges,
    changed: true
  };
}
