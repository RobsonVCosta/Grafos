export const BRANCH_LAYOUT_DEFAULTS = Object.freeze({
  direction: "horizontal",
  rowGap: 26,
  branchToTaskGap: 62,
  labelToEdgeGap: 10,
  mergeGap: 82,
  groupPaddingTop: 12,
  groupPaddingBottom: 12
});

const numericKeys = [
  "rowGap",
  "branchToTaskGap",
  "labelToEdgeGap",
  "mergeGap",
  "groupPaddingTop",
  "groupPaddingBottom"
];

export function resolveBranchLayout(layout = {}) {
  const resolved = { ...BRANCH_LAYOUT_DEFAULTS };
  if (layout.direction === "horizontal") resolved.direction = layout.direction;
  numericKeys.forEach((key) => {
    if (Number.isFinite(layout[key]) && layout[key] >= 0) resolved[key] = layout[key];
  });
  return resolved;
}

export function layoutBranchTaskGroups(data, nodes) {
  const config = resolveBranchLayout(data.layout);
  if (config.direction !== "horizontal") return nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map();

  data.edges.forEach((edge, order) => {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (source?.type !== "branch" || target?.type !== "task") return;
    if (!outgoing.has(source.id)) outgoing.set(source.id, []);
    outgoing.get(source.id).push({ node: target, order });
  });

  outgoing.forEach((entries, branchId) => {
    const branch = byId.get(branchId);
    entries.sort((a, b) => {
      const ay = a.node.position?.y ?? 0;
      const by = b.node.position?.y ?? 0;
      return ay - by || a.order - b.order || a.node.id.localeCompare(b.node.id);
    });
    const contentHeight = Math.max(0, entries.length - 1) * config.rowGap;
    const paddedHeight = contentHeight + config.groupPaddingTop + config.groupPaddingBottom;
    const groupTop = branch.position.y - paddedHeight / 2;
    const firstCenterY = groupTop + config.groupPaddingTop;

    entries.forEach(({ node }, index) => {
      if (node.layoutLocked) return;
      node.position = {
        x: branch.position.x + config.branchToTaskGap,
        y: firstCenterY + index * config.rowGap
      };
    });
  });

  return nodes;
}
