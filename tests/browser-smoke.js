import { ProjectGraph } from "../js/ProjectGraph.js";

const result = document.querySelector("#result");
const assert = (condition, message) => { if (!condition) throw new Error(message); };

try {
  const response = await fetch("../data/project-graph.json");
  const data = await response.json();
  const root = document.querySelector("#project-graph");
  const graph = new ProjectGraph({ container: root, data }).render();
  graph.renderer.edgeRenderer.render(graph.data.edges, graph.data.nodes, graph.data.layout);

  assert(root.querySelectorAll(".graph-node").length === data.nodes.length, "Node count mismatch");
  assert(root.querySelectorAll(".edge-path").length === data.edges.length, "Edge count mismatch");
  assert(root.querySelectorAll(".graph-node .node-progress").length === 0, "Home graph should not render delivery progress bars");
  assert(!root.querySelector('[data-action="create-node"]'), "New node button should not exist");
  const viewport = root.querySelector(".graph-viewport");

  let openedActivityId = null;
  root.addEventListener("activity:open", (event) => { openedActivityId = event.detail.activityId; }, { once: true });
  const detailNode = root.querySelector('[data-node-id="task-2d-gameplay"]');
  const detailRect = detailNode.getBoundingClientRect();
  const activatePointerId = 41;
  const activateX = detailRect.left + detailRect.width / 2;
  const activateY = detailRect.top + detailRect.height / 2;
  detailNode.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: activatePointerId, pointerType: "mouse", button: 0, clientX: activateX, clientY: activateY }));
  viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: activatePointerId, pointerType: "mouse", button: 0, clientX: activateX, clientY: activateY }));
  assert(openedActivityId === "2d-gameplay-poc", "A mouse click did not open the configured activity detail");
  graph.suppressNodeClickUntil = 0;

  const taskIds = ["task-25d-gameplay", "task-25d-perspective", "task-25d-parallax", "task-25d-hybrid", "task-25d-mobile"];
  const taskDots = taskIds.map((id) => root.querySelector(`[data-node-id="${id}"] .node-task__dot`).getBoundingClientRect());
  const rowGaps = taskDots.slice(1).map((rect, index) => rect.top + rect.height / 2 - (taskDots[index].top + taskDots[index].height / 2));
  const worldRows = taskIds.map((id) => Number.parseFloat(root.querySelector(`[data-node-id="${id}"]`).style.top));
  const worldRowGaps = worldRows.slice(1).map((value, index) => value - worldRows[index]);
  assert(Math.max(...rowGaps) - Math.min(...rowGaps) < .6, "Task rows are not evenly spaced");
  assert(worldRowGaps.every((gap) => gap >= 26), "Task rows remain vertically compressed in world coordinates");

  const branchDot = root.querySelector('[data-node-id="branch-25d"] .node-branch__dot').getBoundingClientRect();
  const branchLabel = root.querySelector('[data-node-id="branch-25d"] .node-branch__label').getBoundingClientRect();
  assert(branchLabel.bottom <= branchDot.top - 5, "Branch label overlaps the branch point");

  const svg = root.querySelector(".graph-edges");
  const svgRect = svg.getBoundingClientRect();
  const worldScale = svgRect.width / svg.viewBox.baseVal.width;
  const outputPath = root.querySelector('[data-edge-id="e-25d-parallax-taste"]');
  const outputStart = outputPath.getPointAtLength(0);
  const outputStartScreenX = svgRect.left + outputStart.x * worldScale;
  const outputLabel = root.querySelector('[data-node-id="task-25d-parallax"] .node-task__label').getBoundingClientRect();
  assert(outputStartScreenX >= outputLabel.right + 5, "Task output starts before the label ends");

  const inputPath = root.querySelector('[data-edge-id="e-25d-parallax"]');
  const inputEnd = inputPath.getPointAtLength(inputPath.getTotalLength());
  const inputEndScreenX = svgRect.left + inputEnd.x * worldScale;
  assert(inputEndScreenX < taskDots[2].left, "Input arrow overlaps the task node");
  assert(taskDots[2].left - inputEndScreenX < 12, "Input arrow stops too far from the task node");

  const assertOutputStartsAfterLabel = () => {
    const currentSvgRect = svg.getBoundingClientRect();
    const currentScale = currentSvgRect.width / svg.viewBox.baseVal.width;
    const currentStart = outputPath.getPointAtLength(0);
    const currentStartX = currentSvgRect.left + currentStart.x * currentScale;
    const currentLabel = root.querySelector('[data-node-id="task-25d-parallax"] .node-task__label').getBoundingClientRect();
    assert(currentStartX >= currentLabel.right + 5, "Task output lost label clearance after viewport change");
  };

  const initialScale = graph.viewportController.state.scale;
  const toolbarStyle = getComputedStyle(root.querySelector(".graph-toolbar"));
  assert(toolbarStyle.position === "absolute" && Number.parseFloat(toolbarStyle.top) <= 12, "Zoom toolbar was not anchored at the top of the graph");
  root.querySelector('[data-action="zoom-in"]').click();
  assert(graph.viewportController.state.scale > initialScale, "Zoom control failed");
  root.querySelector('[data-action="fit"]').click();
  graph.viewportController.setTransform(18, 12, graph.viewportController.state.scale);
  graph.renderer.edgeRenderer.render(graph.data.edges, graph.data.nodes, graph.data.layout);
  assert(root.querySelector(".graph-world").style.transform.includes("translate(18px, 12px)"), "Pan transform failed");
  assertOutputStartsAfterLabel();

  root.style.width = "1120px";
  root.style.height = "500px";
  graph.fitView();
  graph.renderer.edgeRenderer.render(graph.data.edges, graph.data.nodes, graph.data.layout);
  assertOutputStartsAfterLabel();

  let updatedNode = null;
  let createdNode = null;
  let createdEdge = null;
  root.addEventListener("graph:node-update", (event) => { updatedNode = event.detail.node; }, { once: true });
  root.addEventListener("graph:node-create", (event) => {
    createdNode = event.detail.node;
    createdEdge = event.detail.edge;
  }, { once: true });

  const editableNode = root.querySelector('[data-node-id="task-25d-parallax"]');
  editableNode.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const editor = root.querySelector(".graph-node-editor");
  assert(editor.open, "Double click did not open the node editor");
  const labelInput = editor.querySelector('input[type="text"][required]');
  labelInput.value = "Parallax World";
  editor.querySelector("form").requestSubmit();
  assert(!editor.open, "Editor did not close after saving");
  assert(root.querySelector('[data-node-id="task-25d-parallax"] .node-task__label').textContent === "Parallax World", "Edited node text did not render");
  assert(updatedNode?.label === "Parallax World", "Node update event was not emitted");

  root.querySelector('[data-node-id="task-25d-parallax"]').dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
  assert(editor.open, "F2 did not open the node editor");
  editor.querySelector(".graph-node-editor__cancel").click();
  assert(!editor.open, "Cancel did not close the node editor");

  graph.selectNode(null);
  const multiA = root.querySelector('[data-node-id="task-25d-parallax"]');
  const multiB = root.querySelector('[data-node-id="task-25d-perspective"]');
  multiA.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
  multiB.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
  assert(root.querySelectorAll(".graph-node.is-selected").length === 2, "Control click did not build a multiple selection");

  const firstX = Number.parseFloat(multiA.style.left);
  const firstY = Number.parseFloat(multiA.style.top);
  const secondX = Number.parseFloat(multiB.style.left);
  const secondY = Number.parseFloat(multiB.style.top);
  const multiRect = multiA.getBoundingClientRect();
  const movePointerId = 61;
  const moveStartX = multiRect.left + multiRect.width / 2;
  const moveStartY = multiRect.top + multiRect.height / 2;
  multiA.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: movePointerId, button: 0, shiftKey: true, clientX: moveStartX, clientY: moveStartY }));
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: movePointerId, shiftKey: true, clientX: moveStartX + 43, clientY: moveStartY + 31 }));
  viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: movePointerId, shiftKey: true, clientX: moveStartX + 43, clientY: moveStartY + 31 }));
  const movedFirstX = Number.parseFloat(multiA.style.left);
  const movedFirstY = Number.parseFloat(multiA.style.top);
  const movedSecondX = Number.parseFloat(multiB.style.left);
  const movedSecondY = Number.parseFloat(multiB.style.top);
  assert(movedFirstX % 16 === 0 && movedFirstY % 16 === 0, "Moved node did not snap to the global grid");
  assert(Math.abs((movedFirstX - firstX) - (movedSecondX - secondX)) < .01 && Math.abs((movedFirstY - firstY) - (movedSecondY - secondY)) < .01, "Multiple selection did not move as a group");

  graph.selectNode(null);
  const boxA = multiA.getBoundingClientRect();
  const boxB = multiB.getBoundingClientRect();
  const marqueePointerId = 62;
  const marqueeStartX = Math.min(boxA.left, boxB.left) - 3;
  const marqueeStartY = Math.min(boxA.top, boxB.top) - 3;
  const marqueeEndX = Math.max(boxA.right, boxB.right) + 3;
  const marqueeEndY = Math.max(boxA.bottom, boxB.bottom) + 3;
  const transformBeforeBackgroundPan = { ...graph.viewportController.state };
  viewport.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: marqueePointerId, button: 0, clientX: marqueeStartX, clientY: marqueeStartY }));
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: marqueePointerId, clientX: marqueeEndX, clientY: marqueeEndY }));
  assert(root.querySelector(".graph-selection-box").hidden, "Selection rectangle was available without Control");
  assert(!multiA.classList.contains("is-selected") && !multiB.classList.contains("is-selected"), "Dragging without Control selected multiple nodes");
  assert(graph.viewportController.state.x !== transformBeforeBackgroundPan.x || graph.viewportController.state.y !== transformBeforeBackgroundPan.y, "Dragging the background without Control did not pan the viewport");
  viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: marqueePointerId, clientX: marqueeEndX, clientY: marqueeEndY }));
  graph.viewportController.setTransform(transformBeforeBackgroundPan.x, transformBeforeBackgroundPan.y, transformBeforeBackgroundPan.scale);

  const controlMarqueePointerId = 63;
  viewport.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: controlMarqueePointerId, button: 0, ctrlKey: true, clientX: marqueeStartX, clientY: marqueeStartY }));
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: controlMarqueePointerId, ctrlKey: true, clientX: marqueeEndX, clientY: marqueeEndY }));
  assert(!root.querySelector(".graph-selection-box").hidden, "Selection rectangle was not visible while dragging");
  assert(multiA.classList.contains("is-selected") && multiB.classList.contains("is-selected"), "Selection rectangle did not preview selected nodes");
  viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: controlMarqueePointerId, ctrlKey: true, clientX: marqueeEndX, clientY: marqueeEndY }));
  assert(root.querySelector(".graph-selection-box").hidden, "Selection rectangle remained visible after release");

  const edgeCountBeforeJoin = root.querySelectorAll(".edge-path").length;
  const joinSource = root.querySelector('[data-node-id="task-25d-parallax"]');
  const joinTarget = root.querySelector('[data-node-id="task-25d-perspective"]');
  const joinSourceRect = joinSource.getBoundingClientRect();
  const joinTargetRect = joinTarget.getBoundingClientRect();
  const joinPointerId = 64;
  let joinedEdge = null;
  root.addEventListener("graph:edge-create", (event) => { joinedEdge = event.detail.edge; }, { once: true });
  joinSource.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: joinPointerId, button: 0, clientX: joinSourceRect.left + joinSourceRect.width / 2, clientY: joinSourceRect.top + joinSourceRect.height / 2 }));
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: joinPointerId, clientX: joinTargetRect.left + joinTargetRect.width / 2, clientY: joinTargetRect.top + joinTargetRect.height / 2 }));
  assert(joinTarget.classList.contains("is-connection-target"), "Existing node was not highlighted as the connection target");
  viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: joinPointerId, clientX: joinTargetRect.left + joinTargetRect.width / 2, clientY: joinTargetRect.top + joinTargetRect.height / 2 }));
  assert(!editor.open, "Dropping an edge over an existing node opened the node editor");
  assert(root.querySelectorAll(".edge-path").length === edgeCountBeforeJoin, "The new outgoing edge did not replace the previous one");
  assert(!root.querySelector('[data-edge-id="e-25d-parallax-taste"]'), "The previous outgoing edge was not removed");
  assert(joinedEdge?.source === "task-25d-parallax" && joinedEdge?.target === "task-25d-perspective", "Created edge did not join the expected nodes");

  const nodeCountBeforeCreate = root.querySelectorAll(".graph-node").length;
  const edgeCountBeforeCreate = root.querySelectorAll(".edge-path").length;
  const sourceNode = root.querySelector('[data-node-id="task-25d-parallax"]');
  const sourceRect = sourceNode.getBoundingClientRect();
  const viewportRect = viewport.getBoundingClientRect();
  const pointerId = 71;
  const startX = sourceRect.left + sourceRect.width / 2;
  const startY = sourceRect.top + sourceRect.height / 2;
  const endX = viewportRect.right + 360;
  const endY = startY + 70;
  const transformBeforeAutoPan = graph.viewportController.state.x;
  sourceNode.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId, button: 0, clientX: startX, clientY: startY }));
  viewport.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId, clientX: endX, clientY: endY }));
  assert(graph.viewportController.state.x < transformBeforeAutoPan, "Viewport did not auto-pan while creating beyond its right edge");
  assert(root.querySelector(".edge-path--draft"), "Dragging a node did not render the provisional edge");
  viewport.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId, clientX: endX, clientY: endY }));
  assert(!root.querySelector(".edge-path--draft"), "Provisional edge remained after pointer release");
  assert(editor.open, "Releasing the dragged edge did not open the node editor");
  assert(editor.querySelector('[data-field="discipline"]').hidden, "Create dialog should initially request only type and text");
  assert(!editor.querySelector('input[type="radio"]'), "Node type cards still render radio inputs");
  const typeOption = editor.querySelector('[data-field="type"] [data-node-type="milestone"]');
  const taskTypeOption = editor.querySelector('[data-field="type"] [data-node-type="task"]');
  typeOption.click();
  assert(typeOption.classList.contains("is-selected"), "Clicking the card did not select its node type");
  taskTypeOption.click();
  const progressSlider = editor.querySelector('[data-field="progress"] input[type="range"]');
  assert(progressSlider?.min === "0" && progressSlider.max === "100" && progressSlider.value === "0", "Task progress slider limits or initial value are incorrect");
  progressSlider.value = "42";
  progressSlider.dispatchEvent(new Event("input", { bubbles: true }));
  editor.querySelector('input[type="text"][required]').value = "New Concept Node";
  editor.querySelector("form").requestSubmit();
  assert(root.querySelectorAll(".graph-node").length === nodeCountBeforeCreate + 1, "New node was not rendered");
  assert(root.querySelectorAll(".edge-path").length === edgeCountBeforeCreate, "The connected edge did not replace the previous outgoing edge");
  assert(!root.querySelector(`[data-edge-id="${joinedEdge.id}"]`), "The outgoing edge replaced by node creation is still rendered");
  assert(root.querySelector('[data-node-id="task-new-concept-node"] .node-task__label')?.textContent === "New Concept Node", "Selected node type or text is incorrect");
  assert(createdNode?.id === "task-new-concept-node" && createdNode.progress === 42, "Node create event did not preserve the task slider value");
  assert(createdNode?.position?.x > 1500, "Connected-node drag is still limited to the initial world width");
  assert(createdNode.position.x % 16 === 0 && createdNode.position.y % 16 === 0, "Created node did not snap to the global grid");
  assert(createdEdge?.source === "task-25d-parallax" && createdEdge?.target === "task-new-concept-node", "Node create event did not include the connected edge");
  assert(root.querySelector('[data-edge-id="edge-task-25d-parallax-task-new-concept-node"]'), "Created edge does not connect the source to the new node");
  assert(root.querySelector(".graph-statusbar__count").textContent === `${data.nodes.length + 1} nós · ${edgeCountBeforeCreate} conexões`, "Node and edge counts were not updated");

  let removedNode = null;
  let removedEdges = null;
  root.addEventListener("graph:node-remove", (event) => {
    removedNode = event.detail.node;
    removedEdges = event.detail.edges;
  }, { once: true });
  root.querySelector('[data-node-id="task-new-concept-node"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  assert(!root.querySelector('[data-node-id="task-new-concept-node"]'), "Delete key did not remove the selected node");
  assert(!root.querySelector('[data-edge-id="edge-task-25d-parallax-task-new-concept-node"]'), "Deleting a node did not remove its connected edge");
  assert(removedNode?.id === "task-new-concept-node" && removedEdges?.length === 1, "Node removal event did not include the removed graph data");

  graph.selectNode("taste-2d");
  assert(root.querySelector('[data-node-id="taste-2d"]').classList.contains("is-selected"), "Node selection failed");
  assert(root.querySelectorAll(".edge-path.is-related").length > 0, "Related edges were not highlighted");
  assert(root.querySelectorAll(".graph-node.is-dimmed").length > 0, "Unrelated nodes were not dimmed");

  const removableEdgeId = "e-2d-camera";
  const edgeHitTarget = root.querySelector(`.edge-hit-target[data-edge-id="${removableEdgeId}"]`);
  const nodeCountBeforeEdgeRemoval = graph.data.nodes.length;
  const edgeCountBeforeSingleRemoval = graph.data.edges.length;
  const preservedEdgeId = "e-2d-gameplay";
  let removedEdge = null;
  root.addEventListener("graph:edge-remove", (event) => { removedEdge = event.detail.edge; }, { once: true });
  edgeHitTarget.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  assert(root.querySelector(`[data-edge-id="${removableEdgeId}"].edge-path`).classList.contains("is-selected"), "Click did not select the edge");
  const edgePathBeforeDrag = root.querySelector(`[data-edge-id="${removableEdgeId}"].edge-path`).getAttribute("d");
  const nodePositionsBeforeEdgeDrag = graph.data.nodes.map(({ id, position }) => [id, position.x, position.y]);
  let updatedEdge = null;
  root.addEventListener("graph:edge-update", (event) => { updatedEdge = event.detail.edge; }, { once: true });
  const edgePointerId = 88;
  edgeHitTarget.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: edgePointerId, button: 0, clientX: 400, clientY: 200 }));
  edgeHitTarget.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: edgePointerId, button: 0, clientX: 448, clientY: 232 }));
  edgeHitTarget.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: edgePointerId, button: 0, clientX: 448, clientY: 232 }));
  assert(root.querySelector(`[data-edge-id="${removableEdgeId}"].edge-path`).getAttribute("d") !== edgePathBeforeDrag, "Dragging the edge did not change its route");
  assert(Number.isFinite(updatedEdge?.routeOffset?.x) && Number.isFinite(updatedEdge?.routeOffset?.y), "Edge update event did not include the route offset");
  assert(JSON.stringify(graph.data.nodes.map(({ id, position }) => [id, position.x, position.y])) === JSON.stringify(nodePositionsBeforeEdgeDrag), "Dragging an edge moved one or more nodes");
  const sourceHandle = root.querySelector(`.edge-control-handle[data-edge-id="${removableEdgeId}"][data-control="source"]`);
  const targetHandle = root.querySelector(`.edge-control-handle[data-edge-id="${removableEdgeId}"][data-control="target"]`);
  assert(sourceHandle && targetHandle, "Selecting an edge did not expose its two route controls");
  const targetBeforeControlDrag = graph.renderer.edgeRenderer.getRouteHandles(removableEdgeId).target;
  let controlUpdatedEdge = null;
  root.addEventListener("graph:edge-update", (event) => { controlUpdatedEdge = event.detail.edge; }, { once: true });
  const controlPointerId = 89;
  sourceHandle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: controlPointerId, button: 0, clientX: 420, clientY: 210 }));
  sourceHandle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: controlPointerId, button: 0, clientX: 452, clientY: 194 }));
  sourceHandle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: controlPointerId, button: 0, clientX: 452, clientY: 194 }));
  assert(Number.isFinite(controlUpdatedEdge?.routePoints?.source?.x), "Dragging a route control did not persist its position");
  assert(JSON.stringify(controlUpdatedEdge.routePoints.target) === JSON.stringify(targetBeforeControlDrag), "Dragging the source control also moved the target control");
  assert(controlUpdatedEdge.routeOffset === null, "Independent controls did not replace the legacy whole-route offset");
  edgeHitTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  assert(!root.querySelector(`[data-edge-id="${removableEdgeId}"]`), "Delete key did not remove the selected edge");
  assert(removedEdge?.id === removableEdgeId, "Edge removal event did not include the removed edge");
  assert(graph.data.nodes.length === nodeCountBeforeEdgeRemoval, "Deleting an edge also deleted a node");
  assert(graph.data.edges.length === edgeCountBeforeSingleRemoval - 1, "Deleting an edge removed more than one connection");
  assert(root.querySelector(`[data-edge-id="${preservedEdgeId}"].edge-path`), "Deleting one edge removed another connection");

  graph.selectDiscipline("game-design");
  assert(root.querySelectorAll(".graph-node[hidden]").length > 0, "Discipline filter failed");
  assert(graph.updateNodeStatus("task-2d-gameplay", "blocked"), "Status API returned false");
  assert(root.querySelector('[data-node-id="task-2d-gameplay"]').dataset.status === "blocked", "Status UI did not update");

  root.querySelector('[data-action="minimap"]').click();
  assert(!root.querySelector(".graph-minimap").hidden, "Minimap toggle failed");
  graph.destroy();
  assert(root.childElementCount === 0, "Destroy did not clear the root");

  document.documentElement.dataset.testResult = "passed";
  result.textContent = "PASS · render · layout · zoom · fit · edit · multi-select · marquee · group-snap · drag-create · unlimited · connect · node-delete · edge-select · edge-route-controls · edge-delete · filter · minimap · destroy";
} catch (error) {
  document.documentElement.dataset.testResult = "failed";
  result.textContent = `FAIL · ${error.message}`;
  console.error(error);
}
