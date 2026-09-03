export function activityIdForNode(node) {
  return node?.detailView?.activityId || node?.id || null;
}

export function canOpenActivityDetail(node, graphData = {}) {
  if (!node || node.type === "taste") return false;
  return Boolean(
    node.detailView?.enabled
    || (graphData.activityDetailDefaults?.enabledForAllNodes && graphData.viewMode !== "deliveryBreakdown")
  );
}

export function ensureActivityDetailForNode(inputNode, projectData) {
  if (!inputNode?.id || !projectData) return null;
  if (!canOpenActivityDetail(inputNode, projectData)) return null;
  projectData.activityDetails ||= {};
  const node = projectData.nodes?.find(({ id }) => id === inputNode.id) || inputNode;
  const activityId = activityIdForNode(node);
  if (projectData.activityDetails[activityId]) return projectData.activityDetails[activityId];

  const discipline = projectData.disciplines?.find(({ id }) => id === node.disciplineId);
  const activity = {
    id: activityId,
    sourceNodeId: node.id,
    title: node.label || "Untitled activity",
    subtitle: node.subtitle || "Activity entrypoint",
    description: node.description || "Start building this activity detail from its entrypoint.",
    type: "masterActivity",
    status: node.status || "todo",
    owner: {
      id: `owner-${node.disciplineId || "unassigned"}`,
      name: node.metadata?.owner || discipline?.label || "Unassigned"
    },
    primaryTasteId: null,
    tasteCheckpoints: node.type === "taste" ? [{
      id: `checkpoint-${node.id}`,
      label: node.label,
      status: node.tasteStatus || "notStarted"
    }] : [],
    deliveryGroups: [],
    nodes: [{
      id: `activity-entry-${node.id}`,
      type: "master",
      label: node.label || "Untitled activity",
      subtitle: "ACTIVITY ENTRYPOINT",
      description: node.subtitle || node.description || "Add the first connected delivery",
      disciplineId: node.disciplineId || projectData.disciplines?.[0]?.id,
      phaseId: "delivery",
      position: { x: 180, y: 330 }
    }],
    edges: [],
    comments: [],
    activityLog: []
  };
  node.detailView = { enabled: true, type: "deliveryBreakdown", activityId };
  projectData.activityDetails[activityId] = activity;
  return activity;
}
