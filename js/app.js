import { ProjectGraph } from "./ProjectGraph.js";
import { ActivityDetailView } from "./ActivityDetailView.js";
import { createAppHeader } from "./AppHeader.js";
import { createActivityPanel } from "./ActivityPanel.js";
import { blockingDeliveries, deliveryGroups, deliverySummary } from "./DeliveryData.js";
import { api, ApiError } from "./ApiClient.js";
import { createInviteView, createLoginView, createPasswordChangeView } from "./AuthViews.js";
import { AdminView } from "./AdminView.js";

const root = document.querySelector("#project-graph");
let session = null;
let graphData = null;
let graph = null;
let detailView = null;
let adminView = null;
let activeClientId = null;
let activeProjectId = null;
let elements = null;
let routeSequence = 0;

function notify(message, type = "success") {
  let region = document.querySelector(".app-toasts");
  if (!region) { region = document.createElement("div"); region.className = "app-toasts"; region.setAttribute("aria-live", "polite"); document.body.append(region); }
  const toast = document.createElement("div"); toast.className = `app-toast app-toast--${type}`; toast.textContent = message; region.append(toast);
  setTimeout(() => toast.remove(), 4200);
}

function replaceGraphData(next) {
  if (!graphData) { graphData = next; return; }
  Object.keys(graphData).forEach((key) => delete graphData[key]);
  Object.assign(graphData, next);
}

function selectedContext() {
  const storedClient = localStorage.getItem("graphflow.client");
  const client = session.clients.find(({ id }) => id === storedClient) || session.clients[0] || null;
  const storedProject = localStorage.getItem("graphflow.project");
  const project = client?.projects?.find(({ id }) => id === storedProject) || client?.projects?.[0] || null;
  return { client, project };
}

async function setContext(clientId, projectId, openGraph = false) {
  activeClientId = clientId; activeProjectId = projectId;
  if (clientId) localStorage.setItem("graphflow.client", clientId); else localStorage.removeItem("graphflow.client");
  if (projectId) localStorage.setItem("graphflow.project", projectId); else localStorage.removeItem("graphflow.project");
  await api.setContext(clientId, projectId);
  if (openGraph) location.hash = "#/";
  session = await api.session();
  await bootAuthenticated();
}

async function showLogin() {
  destroyWorkspace();
  root.replaceChildren(createLoginView({ ownerDocument: document, onSubmit: async (credentials) => { session = await api.login(credentials); await bootAuthenticated(); } }));
}

async function showPasswordChange() {
  destroyWorkspace();
  root.replaceChildren(createPasswordChangeView({
    ownerDocument: document,
    onSubmit: async (values) => { await api.changePassword(values); session.user.mustChangePassword = false; notify("Password updated."); await bootAuthenticated(); },
    onLogout: async () => { await api.logout(); session = null; await showLogin(); }
  }));
}

async function showInvitation(token) {
  destroyWorkspace();
  try {
    const invitation = await api.request(`/invitations/${encodeURIComponent(token)}`);
    root.replaceChildren(createInviteView({ ownerDocument: document, invitation, onSubmit: async (values) => {
      session = await api.request(`/invitations/${encodeURIComponent(token)}/accept`, { method: "POST", body: values }); location.hash = "#/"; await bootAuthenticated();
    } }));
  } catch (error) {
    const message = document.createElement("p"); message.className = "auth-error auth-error--standalone"; message.textContent = error.message; root.replaceChildren(message);
  }
}

function destroyWorkspace() {
  detailView?.destroy(); detailView = null; graph?.destroy(false); graph = null; adminView = null; elements = null;
}

function createWorkspaceShell() {
  destroyWorkspace();
  const application = document.createElement("div"); application.className = "graph-application";
  const appHeader = createAppHeader({ ownerDocument: document, projectName: graphData?.project?.name, session, activeClientId, activeProjectId });
  const routes = document.createElement("div"); routes.className = "graph-routes";
  const mainRoute = document.createElement("div"); mainRoute.className = "graph-route graph-route--main home-view";
  const mainHost = document.createElement("div"); mainHost.className = "home-graph-host";
  const homePanelHost = document.createElement("div"); homePanelHost.className = "home-panel-host";
  const detailHost = document.createElement("div"); detailHost.className = "graph-route graph-route--detail"; detailHost.hidden = true;
  const adminHost = document.createElement("div"); adminHost.className = "graph-route graph-route--admin"; adminHost.hidden = true;
  mainRoute.append(mainHost, homePanelHost); routes.append(mainRoute, detailHost, adminHost); application.append(appHeader, routes); root.replaceChildren(application);
  elements = { application, appHeader, routes, mainRoute, mainHost, homePanelHost, detailHost, adminHost }; bindHeader();
}

function bindHeader() {
  elements.appHeader.addEventListener("change", async (event) => {
    const kind = event.target.dataset.appContext; if (!kind) return;
    if (kind === "client") { const client = session.clients.find(({ id }) => id === event.target.value); await setContext(client.id, client.projects[0]?.id || null); }
    else await setContext(activeClientId, event.target.value, true);
  });
  elements.appHeader.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-app-action]")?.dataset.appAction;
    if (action === "toggle-panel") { if (!elements.mainRoute.hidden) elements.mainRoute.classList.toggle("is-panel-collapsed"); else detailView?.togglePanel(); }
    if (action === "admin") location.hash = "#/admin";
    if (action === "logout") { await api.logout(); session = null; location.hash = "#/"; await showLogin(); }
  });
}

function renderHomePanel(activityId) {
  const activity = graphData.activityDetails?.[activityId];
  if (!activity) { elements.homePanelHost.replaceChildren(); return; }
  const panel = createActivityPanel({ ownerDocument: document, activity, projectData: graphData, summary: deliverySummary(activity), groups: deliveryGroups(activity), blockers: blockingDeliveries(activity) });
  panel.dataset.activityId = activity.id; elements.homePanelHost.replaceChildren(panel);
}

const optimisticHeaders = (entity) => entity?._version ? { "if-match": String(entity._version) } : {};
function updateVersion(collection, id, response) { const item = collection?.find((candidate) => candidate.id === id); if (item && response?._version) { item._version = response._version; item._publicId = response._publicId || item._publicId; } }

async function persistGraphEvent(event, graphId, activity = null) {
  const type = event.type || event.changeType; const detail = event.detail || event.change || {}; const nodes = activity?.nodes || graphData.nodes; const edges = activity?.edges || graphData.edges;
  try {
    if (type === "graph:node-update") { const node = detail.node; const response = await api.request(`/graphs/${graphId}/nodes/${encodeURIComponent(node._publicId || node.id)}`, { method: "PATCH", headers: optimisticHeaders(node), body: node }); updateVersion(nodes, node.id, response); }
    if (type === "graph:node-create") { const node = detail.node; const response = detail.edge ? await api.request(`/graphs/${graphId}/connected-nodes`, { method: "POST", body: { node, edge: detail.edge } }) : { node: await api.request(`/graphs/${graphId}/nodes`, { method: "POST", body: node }) }; updateVersion(nodes, node.id, response.node); if (detail.edge) updateVersion(edges, detail.edge.id, response.edge); }
    if (type === "graph:node-remove") await api.request(`/graphs/${graphId}/nodes/${encodeURIComponent(detail.node?._publicId || detail.node?.id)}`, { method: "DELETE" });
    if (type === "graph:edge-create") { const response = await api.request(`/graphs/${graphId}/edges`, { method: "POST", body: detail.edge }); updateVersion(edges, detail.edge.id, response.edge); }
    if (type === "graph:edge-update") { const edge = detail.edge; const response = await api.request(`/graphs/${graphId}/edges/${encodeURIComponent(edge._publicId || edge.id)}`, { method: "PATCH", headers: optimisticHeaders(edge), body: edge }); updateVersion(edges, edge.id, response); }
    if (type === "graph:edge-remove") { const edge = detail.edge || edges.find(({ id }) => id === detail.edgeId); await api.request(`/graphs/${graphId}/edges/${encodeURIComponent(edge?._publicId || edge?.id || detail.edgeId)}`, { method: "DELETE" }); }
    if (type === "graph:nodes-move") { const moved = (detail.nodes || []).map(({ id, x, y }) => { const stored = nodes.find((node) => node.id === id); return { id: stored?._publicId || id, x, y, version: stored?._version }; }); await api.request(`/graphs/${graphId}/node-positions`, { method: "PATCH", body: { nodes: moved } }); moved.forEach((item) => { const stored = nodes.find((node) => node._publicId === item.id || node.id === item.id); if (stored?._version) stored._version += 1; }); }
  } catch (error) { notify(error.status === 409 ? "This item changed elsewhere. The graph was refreshed." : `Could not save: ${error.message}`, "error"); await reloadGraphData(); }
}

async function persistActivityChange(event) {
  const { activityId, changeType, change, taskId, comment, files, activity } = event.detail;
  if (changeType?.startsWith("graph:")) return persistGraphEvent({ type: changeType, detail: change }, activity._graphId, activity);
  try {
    const task = activity.taskDetails?.[taskId]; const taskIdentifier = task?._publicId || taskId;
    if (changeType === "task:comment-add") await api.request(`/tasks/${encodeURIComponent(taskIdentifier)}/comments`, { method: "POST", body: { text: comment.text } });
    if (changeType === "task:evidence-add") { const form = new FormData(); files.forEach((file) => form.append("files", file)); await api.request(`/tasks/${encodeURIComponent(taskIdentifier)}/evidence`, { method: "POST", body: form }); }
    const stored = graphData.activityDetails[activityId]; if (stored) Object.assign(stored, activity);
  } catch (error) { notify(`Could not save activity data: ${error.message}`, "error"); await reloadGraphData(); }
}

async function ensureActivity(node) {
  const activityId = node.detailView?.activityId || node.id;
  if (graphData.activityDetails?.[activityId]) return graphData.activityDetails[activityId];
  const aggregate = await api.request(`/projects/${activeProjectId}/activities/ensure`, { method: "POST", body: { sourceNodeId: node._publicId || node.id } });
  replaceGraphData(aggregate); graph.setData(graphData); return graphData.activityDetails[activityId] || graphData.activityDetails[node.id];
}

async function reloadGraphData() { const next = await api.projectGraph(activeProjectId); replaceGraphData(next); graph?.setData(graphData); await route(); }

function bindGraph() {
  ["graph:node-update", "graph:node-create", "graph:node-remove", "graph:edge-create", "graph:edge-update", "graph:edge-remove", "graph:nodes-move"].forEach((name) => elements.mainHost.addEventListener(name, (event) => persistGraphEvent(event, graphData._graphId)));
  elements.mainHost.addEventListener("activity:open", async (event) => { try { const activity = await ensureActivity(event.detail.node); location.hash = `#/activities/${encodeURIComponent(activity.id)}`; } catch (error) { notify(`Could not open activity: ${error.message}`, "error"); } });
  elements.mainHost.addEventListener("activity:close", () => { location.hash = "#/"; });
  elements.mainHost.addEventListener("graph:node-select", (event) => { const activityId = event.detail.node?.detailView?.activityId; if (activityId) renderHomePanel(activityId); });
  elements.homePanelHost.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action; const nodeId = event.target.closest("[data-node-id]")?.dataset.nodeId; const disciplineId = event.target.closest("[data-open-layer]")?.dataset.openLayer;
    const current = elements.homePanelHost.querySelector(".activity-panel")?.dataset.activityId || Object.keys(graphData.activityDetails || {})[0];
    if (action === "close-panel") elements.mainRoute.classList.add("is-panel-collapsed");
    if (disciplineId || nodeId) { sessionStorage.setItem("graphflow.pendingDetailAction", JSON.stringify(disciplineId ? { type: "layer", id: disciplineId } : { type: "node", id: nodeId })); location.hash = `#/activities/${encodeURIComponent(current)}`; }
  });
  elements.detailHost.addEventListener("activity:data-change", persistActivityChange);
}

async function showAdmin() {
  const client = session.clients.find(({ id }) => id === activeClientId) || session.clients[0];
  if (session.user.systemRole !== "superadmin" && !["owner", "admin"].includes(client?.role)) {
    notify("You do not have permission to administer this workspace.", "error");
    location.hash = "#/";
    return;
  }
  detailView?.destroy(); detailView = null; elements.mainRoute.hidden = true; elements.detailHost.hidden = true; elements.adminHost.hidden = false;
  adminView = new AdminView({ container: elements.adminHost, api, session, activeClientId, activeProjectId, onBack: () => { location.hash = "#/"; }, onContextChange: setContext, notify }); await adminView.render();
}

async function route() {
  if (!elements || !graphData) return; const sequence = ++routeSequence;
  if (location.hash.startsWith("#/admin")) return showAdmin();
  elements.adminHost.hidden = true; const match = location.hash.match(/^#\/activities\/([^/?#]+)/); const activityId = match ? decodeURIComponent(match[1]) : null; let activity = activityId ? graphData.activityDetails?.[activityId] : null;
  if (!activity && activityId) { const node = graphData.nodes.find((candidate) => candidate.id === activityId || candidate.detailView?.activityId === activityId); if (node) activity = await ensureActivity(node); }
  if (sequence !== routeSequence) return;
  if (!activity) { detailView?.destroy(); detailView = null; elements.detailHost.hidden = true; elements.detailHost.inert = true; elements.mainRoute.hidden = false; elements.mainRoute.inert = false; renderHomePanel(Object.keys(graphData.activityDetails || {})[0]); return; }
  elements.mainRoute.hidden = true; elements.mainRoute.inert = true; elements.detailHost.hidden = false; elements.detailHost.inert = false;
  detailView?.destroy(); detailView = new ActivityDetailView({ container: elements.detailHost, activity, projectData: graphData, onClose: () => { location.hash = "#/"; } }).render();
  const pending = JSON.parse(sessionStorage.getItem("graphflow.pendingDetailAction") || "null"); sessionStorage.removeItem("graphflow.pendingDetailAction"); if (pending?.type === "layer") detailView.openLayer(pending.id); if (pending?.type === "node") detailView.selectNode(pending.id); window.activityDetail = detailView;
}

async function bootAuthenticated() {
  if (!session) session = await api.session(); if (session.user.mustChangePassword) return showPasswordChange();
  const { client, project } = selectedContext(); activeClientId = client?.id || null; activeProjectId = project?.id || null;
  if (!activeProjectId) { graphData = { project: { name: "GraphFlow" } }; createWorkspaceShell(); location.hash = "#/admin"; return route(); }
  await api.setContext(activeClientId, activeProjectId); graphData = await api.projectGraph(activeProjectId); createWorkspaceShell(); graph = new ProjectGraph({ container: elements.mainHost, data: graphData }).render(); bindGraph(); window.projectGraph = graph; await route();
}

async function start() {
  try {
    const invite = location.hash.match(/^#\/invite\/([^/?#]+)/); if (invite) return showInvitation(decodeURIComponent(invite[1]));
    try { session = await api.session(); } catch (error) { if (error instanceof ApiError && error.status === 401) return showLogin(); throw error; }
    await bootAuthenticated(); window.addEventListener("hashchange", () => route().catch((error) => notify(error.message, "error")));
  } catch (error) { console.error("[GraphFlow] Failed to start:", error); const message = document.createElement("p"); message.className = "app-fatal-error"; message.textContent = `GraphFlow could not start: ${error.message}`; root.replaceChildren(message); }
}

start();
