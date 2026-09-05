import { ProjectGraph } from "./ProjectGraph.js";
import { ActivityDetailView } from "./ActivityDetailView.js";
import { createAppHeader } from "./AppHeader.js";
import { createActivityPanel } from "./ActivityPanel.js";
import { blockingDeliveries, deliveryGroups, deliverySummary } from "./DeliveryData.js";
import { api, ApiError } from "./ApiClient.js";
import { createInviteView, createLoginView, createPasswordChangeView } from "./AuthViews.js";
import { AdminView } from "./AdminView.js";
import { canOpenActivityDetail } from "./ActivityDetailFactory.js";
import { ScheduleView } from "./schedule/ScheduleView.js";
import { buildScheduleData, scheduleActivityIdFromHash } from "./schedule/ScheduleDataAdapter.js";
import { graphCapabilities } from "./AccessCapabilities.js";

const root = document.querySelector("#project-graph");
let session = null;
let graphData = null;
let graph = null;
let detailView = null;
let adminView = null;
let scheduleView = null;
let scheduleData = null;
let activeClientId = null;
let activeProjectId = null;
let elements = null;
let routeSequence = 0;
const activityRequests = new Map();
let searchTimer = null;

function currentGraphCapabilities() {
  const { client, project } = selectedContext();
  return graphCapabilities({ session, client, project });
}

function applyGraphCapabilities(data) {
  return Object.assign(data, currentGraphCapabilities());
}

function notify(message, type = "success") {
  let region = document.querySelector(".app-toasts");
  if (!region) { region = document.createElement("div"); region.className = "app-toasts"; region.setAttribute("aria-live", "polite"); document.body.append(region); }
  const toast = document.createElement("div"); toast.className = `app-toast app-toast--${type}`; toast.textContent = message; region.append(toast);
  setTimeout(() => toast.remove(), 4200);
}

function replaceGraphData(next) {
  if (!graphData) { graphData = applyGraphCapabilities(next); return; }
  const cachedActivities = graphData.activityDetails || {};
  const savedFilters = graphData.savedFilters || [];
  Object.keys(graphData).forEach((key) => delete graphData[key]);
  Object.assign(graphData, next);
  graphData.activityDetails = { ...cachedActivities, ...(next.activityDetails || {}) };
  graphData.savedFilters = next.savedFilters || savedFilters;
  applyGraphCapabilities(graphData);
}

function cacheActivity(activity) {
  if (!activity?.id) return null;
  graphData.activityDetails ||= {};
  graphData.activityDetails[activity.id] = activity;
  graphData.activityIndex ||= {};
  graphData.activityIndex[activity.id] = {
    ...(graphData.activityIndex[activity.id] || {}),
    id: activity.id,
    publicId: activity._publicId,
    title: activity.title,
    subtitle: activity.subtitle,
    description: activity.description,
    type: activity.type,
    status: activity.status,
    owner: activity.owner,
    parentActivityId: activity.parentActivityId,
    sourceTaskId: activity.sourceTaskId,
    _publicId: activity._publicId,
    _version: activity._version
  };
  graph?.setActivityDetail(activity.id, activity);
  return activity;
}

async function loadActivity(activityId, { force = false } = {}) {
  if (!activityId) return null;
  if (!force && graphData.activityDetails?.[activityId]) return graphData.activityDetails[activityId];
  if (!force && activityRequests.has(activityId)) return activityRequests.get(activityId);
  const identifier = graphData.activityIndex?.[activityId]?.publicId || graphData.activityIndex?.[activityId]?._publicId || activityId;
  const request = api.activity(identifier).then(cacheActivity).finally(() => activityRequests.delete(activityId));
  activityRequests.set(activityId, request);
  return request;
}

async function loadProjectContributors() {
  const response = await api.request(`/projects/${encodeURIComponent(activeProjectId)}/contributors`).catch(() => ({ data: [] }));
  return response.data || [];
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
    onLogout: logoutCurrentSession
  }));
}

async function logoutCurrentSession(trigger = null) {
  if (trigger instanceof HTMLElement) {
    trigger.disabled = true;
    trigger.setAttribute("aria-busy", "true");
  }
  try {
    await api.logout();
    session = null;
    activeClientId = null;
    activeProjectId = null;
    graphData = null;
    location.hash = "#/";
    await showLogin();
  } catch (error) {
    notify(`Não foi possível sair da conta: ${error.message}`, "error");
    if (trigger instanceof HTMLElement) {
      trigger.disabled = false;
      trigger.removeAttribute("aria-busy");
    }
  }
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
  detailView?.destroy(); detailView = null; graph?.destroy(false); graph = null; scheduleView?.destroy(false); scheduleView = null; scheduleData = null; adminView = null; elements = null; activityRequests.clear();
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
  const scheduleHost = document.createElement("div"); scheduleHost.className = "graph-route graph-route--schedule"; scheduleHost.hidden = true;
  const adminHost = document.createElement("div"); adminHost.className = "graph-route graph-route--admin"; adminHost.hidden = true;
  mainRoute.append(mainHost, homePanelHost); routes.append(mainRoute, detailHost, scheduleHost, adminHost); application.append(appHeader, routes); root.replaceChildren(application);
  elements = { application, appHeader, routes, mainRoute, mainHost, homePanelHost, detailHost, scheduleHost, adminHost }; bindHeader();
}

function bindHeader() {
  elements.appHeader.addEventListener("change", async (event) => {
    const kind = event.target.dataset.appContext; if (!kind) return;
    if (kind === "client") { const client = session.clients.find(({ id }) => id === event.target.value); await setContext(client.id, client.projects[0]?.id || null); }
    else await setContext(activeClientId, event.target.value, true);
  });
  elements.appHeader.addEventListener("click", async (event) => {
    const routeItem = event.target.closest("[data-app-route]");
    if (routeItem && !routeItem.disabled) {
      if (routeItem.dataset.appRoute === "schedule") {
        const activityId = location.hash.match(/^#\/activities\/([^/?#]+)/)?.[1];
        location.hash = activityId ? `#/schedule?activity=${activityId}` : "#/schedule";
      } else location.hash = "#/";
      return;
    }
    const result = event.target.closest("[data-search-result]");
    if (result) {
      const activityId = result.dataset.activityId || null;
      const nodeId = result.dataset.nodeId || null;
      closeSearchResults();
      if (activityId) {
        if (nodeId) sessionStorage.setItem("graphflow.pendingDetailAction", JSON.stringify({ type: "node", id: nodeId }));
        location.hash = activityRoute(activityId);
      } else if (nodeId) {
        location.hash = "#/";
        graph?.selectNode(nodeId);
        graph?.focusNode(nodeId);
      }
      return;
    }
    const action = event.target.closest("[data-app-action]")?.dataset.appAction;
    if (action === "toggle-panel") {
      if (!elements.scheduleHost.hidden) scheduleView?.togglePanel();
      else if (!elements.mainRoute.hidden) elements.mainRoute.classList.toggle("is-panel-collapsed");
      else detailView?.togglePanel();
    }
    if (action === "admin") location.hash = "#/admin";
    if (action === "logout") await logoutCurrentSession(event.target.closest("[data-app-action]"));
  });
  const searchInput = elements.appHeader.querySelector("[data-app-search]");
  searchInput?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    const query = searchInput.value.trim();
    if (query.length < 2) return closeSearchResults();
    searchTimer = setTimeout(() => searchProject(query), 220);
  });
  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSearchResults();
    if (event.key === "Enter") elements.appHeader.querySelector("[data-search-result]")?.click();
  });
}

function setActiveNavigation(label) {
  elements?.appHeader?.querySelectorAll("[data-app-route]").forEach((item) => item.classList.toggle("is-active", item.textContent.trim() === label));
}

function closeSearchResults() {
  const input = elements?.appHeader?.querySelector("[data-app-search]");
  const region = elements?.appHeader?.querySelector(".activity-search__results");
  if (region) { region.hidden = true; region.replaceChildren(); }
  input?.setAttribute("aria-expanded", "false");
}

async function searchProject(query) {
  const input = elements?.appHeader?.querySelector("[data-app-search]");
  const region = elements?.appHeader?.querySelector(".activity-search__results");
  if (!input || !region || !activeProjectId || input.value.trim() !== query) return;
  region.hidden = false;
  region.replaceChildren(Object.assign(document.createElement("p"), { className: "activity-search__state", textContent: "Searching…" }));
  input.setAttribute("aria-expanded", "true");
  try {
    const response = await api.request(`/projects/${activeProjectId}/search?q=${encodeURIComponent(query)}&limit=30`);
    if (input.value.trim() !== query) return;
    region.replaceChildren();
    if (!response.data.length) {
      region.append(Object.assign(document.createElement("p"), { className: "activity-search__state", textContent: "No results found." }));
      return;
    }
    response.data.forEach((item) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "activity-search__result";
      row.dataset.searchResult = item.id;
      if (item.activityId) row.dataset.activityId = item.activityId;
      if (item.nodeId) row.dataset.nodeId = item.nodeId;
      const type = document.createElement("span"); type.className = "activity-search__type"; type.textContent = item.type;
      const copy = document.createElement("span"); copy.className = "activity-search__copy";
      const title = document.createElement("strong"); title.textContent = item.title;
      const subtitle = document.createElement("small"); subtitle.textContent = item.subtitle || "";
      copy.append(title, subtitle); row.append(type, copy); region.append(row);
    });
  } catch (error) {
    region.replaceChildren(Object.assign(document.createElement("p"), { className: "activity-search__state activity-search__state--error", textContent: error.message }));
  }
}

async function renderHomePanel(activityId) {
  const activity = await loadActivity(activityId);
  if (!activity) { hideHomePanel(); return; }
  const panel = createActivityPanel({ ownerDocument: document, activity, projectData: graphData, summary: deliverySummary(activity), groups: deliveryGroups(activity), blockers: blockingDeliveries(activity) });
  panel.dataset.activityId = activity.id;
  elements.homePanelHost.replaceChildren(panel);
  elements.mainRoute.classList.remove("is-panel-collapsed");
}

function hideHomePanel() {
  elements.homePanelHost.replaceChildren();
  elements.mainRoute.classList.add("is-panel-collapsed");
}

const optimisticHeaders = (entity) => entity?._version ? { "if-match": String(entity._version) } : {};
function updateVersion(collection, id, response) { const item = collection?.find((candidate) => candidate.id === id); if (item && response?._version) { item._version = response._version; item._publicId = response._publicId || item._publicId; } }

function contributorsForActivity(activity, members = []) {
  const contributors = new Map();
  const add = (person) => {
    const id = person?.userId || person?.id;
    if (!id) return;
    const current = contributors.get(id);
    contributors.set(id, {
      id,
      name: person.displayName || person.name || person.email || current?.name || "Unnamed contributor",
      role: person.jobTitle || person.roleLabel || person.role || current?.role || "Contributor",
      avatarUrl: person.avatarUrl || current?.avatarUrl || null
    });
  };
  members.filter(({ status }) => !status || status === "active").forEach((person) => add({
    ...person,
    roleLabel: person.jobTitle || "Contributor"
  }));
  Object.values(activity?.taskDetails || {}).forEach((detail) => {
    (detail.assignees?.length ? detail.assignees : detail.assignee?.id ? [detail.assignee] : []).forEach(add);
  });
  return [...contributors.values()].sort((left, right) => left.name.localeCompare(right.name));
}

async function persistTaskAssigneeChange({ task, user, action, assignmentId, nextAssigneeIds }, activity = null) {
  const sourceNodes = activity?.nodes || graphData.nodes;
  const sourceNode = sourceNodes.find(({ id }) => id === task.id);
  const activityDetail = activity?.taskDetails?.[task.id];
  const taskPublicId = Object.hasOwn(task, "_taskPublicId") ? task._taskPublicId : task._publicId;
  if (taskPublicId) {
    if (action === "add") {
      const response = await api.request(`/tasks/${encodeURIComponent(taskPublicId)}/assignees`, {
        method: "POST",
        body: { userId: user.id, role: user.role || "Contributor" }
      });
      if (activityDetail) {
        activityDetail.assignees ||= [];
        activityDetail.assignees = activityDetail.assignees.filter(({ id }) => id !== user.id);
        activityDetail.assignees.push({ ...user, assignmentId: response.id });
        activityDetail.assignee = activityDetail.assignees[0] || { name: "Unassigned", role: "Contributor" };
      }
      return { assignmentId: response.id };
    }
    let resolvedAssignmentId = assignmentId;
    if (!resolvedAssignmentId) {
      const response = await api.request(`/tasks/${encodeURIComponent(taskPublicId)}/assignees`);
      resolvedAssignmentId = response.data?.find((item) => item.userId === user.id)?.id;
    }
    if (!resolvedAssignmentId) throw new Error("Assignment record was not found.");
    await api.request(`/tasks/${encodeURIComponent(taskPublicId)}/assignees/${encodeURIComponent(resolvedAssignmentId)}`, { method: "DELETE" });
    if (activityDetail) {
      activityDetail.assignees = (activityDetail.assignees || []).filter(({ id }) => id !== user.id);
      activityDetail.assignee = activityDetail.assignees[0] || { name: "Unassigned", role: "Contributor" };
    }
    return { assignmentId: resolvedAssignmentId };
  }
  const graphId = activity?._graphId || graphData._graphId;
  const graphNodeId = task._graphNodePublicId || task._publicId || task.id;
  const graphVersion = task._graphNodeVersion || task._version;
  const response = await api.request(`/graphs/${encodeURIComponent(graphId)}/nodes/${encodeURIComponent(graphNodeId)}`, {
    method: "PATCH",
    headers: graphVersion ? { "if-match": String(graphVersion) } : {},
    body: { assigneeIds: nextAssigneeIds }
  });
  if (sourceNode) Object.assign(sourceNode, { assigneeIds: [...nextAssigneeIds], _version: response._version });
  return { graphVersion: response._version };
}

async function persistGraphEvent(event, graphId, activity = null) {
  const type = event.type || event.changeType; const detail = event.detail || event.change || {}; const nodes = activity?.nodes || graphData.nodes; const edges = activity?.edges || graphData.edges;
  try {
    if (type === "graph:node-update") { const node = detail.node; const response = await api.request(`/graphs/${graphId}/nodes/${encodeURIComponent(node._publicId || node.id)}`, { method: "PATCH", headers: optimisticHeaders(node), body: detail.changes || node }); updateVersion(nodes, node.id, response); }
    if (type === "graph:node-create") { const node = detail.node; const response = detail.edge ? await api.request(`/graphs/${graphId}/connected-nodes`, { method: "POST", body: { node, edge: detail.edge } }) : { node: await api.request(`/graphs/${graphId}/nodes`, { method: "POST", body: node }) }; updateVersion(nodes, node.id, response.node); if (detail.edge) updateVersion(edges, detail.edge.id, response.edge); }
    if (type === "graph:node-remove") await api.request(`/graphs/${graphId}/nodes/${encodeURIComponent(detail.node?._publicId || detail.node?.id)}`, { method: "DELETE" });
    if (type === "graph:edge-create") { const response = await api.request(`/graphs/${graphId}/edges`, { method: "POST", body: detail.edge }); updateVersion(edges, detail.edge.id, response.edge); }
    if (type === "graph:edge-update") { const edge = detail.edge; const response = await api.request(`/graphs/${graphId}/edges/${encodeURIComponent(edge._publicId || edge.id)}`, { method: "PATCH", headers: optimisticHeaders(edge), body: edge }); updateVersion(edges, edge.id, response); }
    if (type === "graph:edge-remove") { const edge = detail.edge || edges.find(({ id }) => id === detail.edgeId); await api.request(`/graphs/${graphId}/edges/${encodeURIComponent(edge?._publicId || edge?.id || detail.edgeId)}`, { method: "DELETE" }); }
    if (type === "graph:nodes-move") { const moved = (detail.nodes || []).map(({ id, x, y }) => { const stored = nodes.find((node) => node.id === id); return { id: stored?._publicId || id, x, y, version: stored?._version }; }); await api.request(`/graphs/${graphId}/node-positions`, { method: "PATCH", body: { nodes: moved } }); moved.forEach((item) => { const stored = nodes.find((node) => node._publicId === item.id || node.id === item.id); if (stored?._version) stored._version += 1; }); }
  } catch (error) { notify(error.status === 409 ? "This item changed elsewhere. The graph was refreshed." : `Could not save: ${error.message}`, "error"); await reloadGraphData(); }
}

async function persistTasteReview(event) {
  const { graphId, node, decision, comment } = event.detail || {};
  if (!graphId || !node?.id) return;
  try {
    const response = await api.request(`/graphs/${encodeURIComponent(graphId)}/nodes/${encodeURIComponent(node._publicId || node.id)}/taste-reviews`, {
      method: "POST",
      body: { decision, comment }
    });
    const activity = Object.values(graphData.activityDetails || {}).find((item) => item._graphId === graphId);
    const collection = activity?.nodes || graphData.nodes;
    const stored = collection.find(({ id }) => id === node.id);
    const reviews = [response.review, ...(stored?._tasteReviews || node._tasteReviews || [])];
    if (stored) Object.assign(stored, { tasteDecision: response.tasteDecision, _tasteReviews: reviews, _version: response._version });
    const targetGraph = graph?.data?._graphId === graphId ? graph : detailView?.graph?.data?._graphId === graphId ? detailView.graph : null;
    targetGraph?.updateNode(node.id, { tasteDecision: response.tasteDecision, _tasteReviews: reviews, _version: response._version });
    notify("Decisão e comentário registrados no Taste.");
  } catch (error) {
    notify(`Não foi possível registrar a decisão: ${error.message}`, "error");
    await reloadGraphData();
  }
}

async function persistActivityChange(event) {
  const { activityId, changeType, change, taskId, comment, files, dates, activity } = event.detail;
  if (changeType?.startsWith("graph:")) return persistGraphEvent({ type: changeType, detail: change }, activity._graphId, activity);
  try {
    const task = activity.taskDetails?.[taskId]; const taskIdentifier = task?._publicId || taskId;
    if (changeType === "task:comment-add") await api.request(`/tasks/${encodeURIComponent(taskIdentifier)}/comments`, { method: "POST", body: { text: comment.text } });
    if (changeType === "task:evidence-add") { const form = new FormData(); files.forEach((file) => form.append("files", file)); await api.request(`/tasks/${encodeURIComponent(taskIdentifier)}/evidence`, { method: "POST", body: form }); }
    if (changeType === "task:dates-update") {
      const response = await api.request(`/tasks/${encodeURIComponent(taskIdentifier)}`, { method: "PATCH", headers: optimisticHeaders(task), body: dates });
      task._version = response.version;
    }
    const stored = graphData.activityDetails[activityId]; if (stored) Object.assign(stored, activity);
  } catch (error) { notify(`Could not save activity data: ${error.message}`, "error"); await reloadGraphData(); }
}

async function ensureActivity(node, sourceGraphId = graphData._graphId) {
  if (!canOpenActivityDetail(node, graphData)) return null;
  const activityId = node.detailView?.activityId || node.id;
  if (graphData.activityDetails?.[activityId]) return graphData.activityDetails[activityId];
  if (graphData.activityIndex?.[activityId]) return loadActivity(activityId);
  const ensured = await api.request(`/projects/${activeProjectId}/activities/ensure`, {
    method: "POST",
    body: { sourceNodeId: node._publicId || node.id, sourceGraphId }
  });
  return cacheActivity(ensured.activity);
}

function activityRoute(activityId, ancestors = []) {
  const route = `#/activities/${encodeURIComponent(activityId)}`;
  return ancestors.length ? `${route}?trail=${encodeURIComponent(JSON.stringify(ancestors))}` : route;
}

function activityTrailFromHash() {
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  try {
    const trail = JSON.parse(params.get("trail") || "[]");
    if (Array.isArray(trail) && trail.every((id) => typeof id === "string")) return trail;
  } catch {}
  const legacyParent = params.get("parent");
  return legacyParent ? [legacyParent] : [];
}

async function reloadGraphData() { const next = await api.projectGraph(activeProjectId); replaceGraphData(next); graph?.setData(graphData); await route(); }

function syncSavedFilters(filters) {
  graphData.savedFilters = filters;
  graph?.setSavedFilters(filters);
  detailView?.graph?.setSavedFilters(filters);
}

async function saveGraphFilter(event) {
  try {
    const created = await api.request(`/projects/${activeProjectId}/saved-filters`, { method: "POST", body: event.detail });
    syncSavedFilters([...(graphData.savedFilters || []), created].sort((a, b) => a.name.localeCompare(b.name)));
    notify("Filter saved.");
  } catch (error) { notify(`Could not save filter: ${error.message}`, "error"); }
}

async function deleteGraphFilter(event) {
  try {
    await api.request(`/projects/${activeProjectId}/saved-filters/${event.detail.filterId}`, { method: "DELETE" });
    syncSavedFilters((graphData.savedFilters || []).filter(({ id }) => id !== event.detail.filterId));
    notify("Saved filter deleted.");
  } catch (error) { notify(`Could not delete filter: ${error.message}`, "error"); }
}

function bindGraph() {
  ["graph:node-update", "graph:node-create", "graph:node-remove", "graph:edge-create", "graph:edge-update", "graph:edge-remove", "graph:nodes-move"].forEach((name) => elements.mainHost.addEventListener(name, (event) => persistGraphEvent(event, graphData._graphId)));
  elements.mainHost.addEventListener("activity:open", async (event) => { try { const activity = await ensureActivity(event.detail.node); if (activity) location.hash = activityRoute(activity.id); } catch (error) { notify(`Could not open activity: ${error.message}`, "error"); } });
  elements.mainHost.addEventListener("activity:close", () => { location.hash = "#/"; });
  elements.mainHost.addEventListener("graph:node-select", async (event) => {
    const node = event.detail.node;
    const activityId = canOpenActivityDetail(node, graphData) ? node?.detailView?.activityId : null;
    if (activityId) {
      try { await renderHomePanel(activityId); }
      catch (error) { notify(`Could not load activity summary: ${error.message}`, "error"); hideHomePanel(); }
    }
    else hideHomePanel();
  });
  elements.homePanelHost.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action; const nodeId = event.target.closest("[data-node-id]")?.dataset.nodeId; const disciplineId = event.target.closest("[data-open-layer]")?.dataset.openLayer;
    const current = elements.homePanelHost.querySelector(".activity-panel")?.dataset.activityId;
    if (action === "close-panel") elements.mainRoute.classList.add("is-panel-collapsed");
    if (disciplineId || nodeId) { sessionStorage.setItem("graphflow.pendingDetailAction", JSON.stringify(disciplineId ? { type: "layer", id: disciplineId } : { type: "node", id: nodeId })); location.hash = `#/activities/${encodeURIComponent(current)}`; }
  });
  elements.detailHost.addEventListener("activity:data-change", persistActivityChange);
  elements.mainHost.addEventListener("taste:review-submit", persistTasteReview);
  elements.detailHost.addEventListener("taste:review-submit", persistTasteReview);
  elements.detailHost.addEventListener("activity:assignee-change", (event) => {
    const verb = event.detail.action === "add" ? "assigned to" : "removed from";
    notify(`${event.detail.user.name} ${verb} the activity.`);
  });
  elements.detailHost.addEventListener("activity:assignee-error", (event) => {
    notify(`Could not update Assigned to: ${event.detail.error.message}`, "error");
  });
  elements.mainHost.addEventListener("graph:filter-save", saveGraphFilter);
  elements.mainHost.addEventListener("graph:filter-delete", deleteGraphFilter);
  elements.detailHost.addEventListener("graph:filter-save", saveGraphFilter);
  elements.detailHost.addEventListener("graph:filter-delete", deleteGraphFilter);
  elements.detailHost.addEventListener("activity:task-open-detail", async (event) => {
    try {
      const activity = await ensureActivity(event.detail.task, event.detail.sourceGraphId);
      if (!activity) throw new Error("Task detail was not created.");
      location.hash = activityRoute(activity.id);
    } catch (error) {
      notify(`Could not open task detail: ${error.message}`, "error");
    }
  });
  elements.detailHost.addEventListener("activity:breadcrumb-open", (event) => {
    location.hash = event.detail.activityId ? activityRoute(event.detail.activityId) : "#/";
  });
}

async function showAdmin() {
  const client = session.clients.find(({ id }) => id === activeClientId) || session.clients[0];
  if (session.user.systemRole !== "superadmin" && !["owner", "admin"].includes(client?.role)) {
    notify("You do not have permission to administer this workspace.", "error");
    location.hash = "#/";
    return;
  }
  detailView?.destroy(); detailView = null; elements.mainRoute.hidden = true; elements.detailHost.hidden = true; elements.scheduleHost.hidden = true; elements.adminHost.hidden = false; setActiveNavigation("");
  adminView = new AdminView({ container: elements.adminHost, api, session, activeClientId, activeProjectId, onBack: () => { location.hash = "#/"; }, onContextChange: setContext, notify }); await adminView.render();
}

async function showSchedule() {
  detailView?.destroy(); detailView = null;
  elements.mainRoute.hidden = true;
  elements.mainRoute.inert = true;
  elements.detailHost.hidden = true;
  elements.detailHost.inert = true;
  elements.adminHost.hidden = true;
  elements.scheduleHost.hidden = false;
  elements.scheduleHost.inert = false;
  setActiveNavigation("Schedule");
  const templateResponse = await fetch("/data/schedule.json");
  const template = templateResponse.ok ? await templateResponse.json() : null;
  const explicitActivityId = scheduleActivityIdFromHash(location.hash);
  const storageKey = `graphflow.schedule.activity.${activeProjectId}`;
  const rememberedActivityId = sessionStorage.getItem(storageKey);
  const scheduledActivities = Object.values(graphData.activityIndex || {})
    .filter(({ taskCount }) => Number(taskCount) > 0)
    .sort((a, b) => Number(b.taskCount) - Number(a.taskCount));
  const activityId = explicitActivityId || (graphData.activityIndex?.[rememberedActivityId] ? rememberedActivityId : scheduledActivities[0]?.id) || null;
  const activity = activityId ? await loadActivity(activityId).catch(() => null) : null;
  if (activity) sessionStorage.setItem(storageKey, activity.id);
  const projectMembers = await loadProjectContributors();
  scheduleData = buildScheduleData({ projectData: graphData, activity, template, projectMembers });
  scheduleView?.destroy();
  scheduleView = new ScheduleView({
    container: elements.scheduleHost,
    data: scheduleData,
    onTaskReschedule: async ({ task, startDate, endDate }) => {
      const sourceNodes = activity?.nodes || graphData.nodes;
      const sourceNode = sourceNodes.find(({ id }) => id === task.id);
      let response;
      if (task._publicId) {
        response = await api.request(`/tasks/${encodeURIComponent(task._publicId)}`, {
          method: "PATCH",
          headers: task._version ? { "if-match": String(task._version) } : {},
          body: { startDate, dueDate: endDate }
        });
      } else {
        const graphId = activity?._graphId || graphData._graphId;
        response = await api.request(`/graphs/${encodeURIComponent(graphId)}/nodes/${encodeURIComponent(task._graphNodePublicId || task.id)}`, {
          method: "PATCH",
          headers: task._graphNodeVersion ? { "if-match": String(task._graphNodeVersion) } : {},
          body: { startDate, dueDate: endDate }
        });
      }
      const activityDetail = activity?.taskDetails?.[task.id];
      if (activityDetail) Object.assign(activityDetail, { startDate, dueDate: endDate, _version: response.version || activityDetail._version });
      if (sourceNode) Object.assign(sourceNode, {
        startDate,
        dueDate: endDate,
        ...(response.version ? { _taskVersion: response.version } : {}),
        ...(response._version ? { _version: response._version } : {})
      });
      return { version: response.version, graphVersion: response._version };
    },
    onTaskAssigneeChange: (change) => persistTaskAssigneeChange(change, activity)
  }).render();
  window.schedule = scheduleView;
}

async function route() {
  if (!elements || !graphData) return; const sequence = ++routeSequence;
  if (location.hash.startsWith("#/admin")) return showAdmin();
  if (location.hash.startsWith("#/schedule")) return showSchedule();
  elements.adminHost.hidden = true; elements.scheduleHost.hidden = true; elements.scheduleHost.inert = true; setActiveNavigation("Graph"); const match = location.hash.match(/^#\/activities\/([^/?#]+)/); const activityId = match ? decodeURIComponent(match[1]) : null;
  let activity = activityId ? graphData.activityDetails?.[activityId] : null;
  if (!activity && activityId) {
    if (graphData.activityIndex?.[activityId]) activity = await loadActivity(activityId);
    else {
      const node = graphData.nodes.find((candidate) => candidate.id === activityId || candidate.detailView?.activityId === activityId);
      if (node) activity = await ensureActivity(node);
      else activity = await loadActivity(activityId).catch(() => null);
    }
  }
  if (sequence !== routeSequence) return;
  if (!activity) { detailView?.destroy(); detailView = null; elements.detailHost.hidden = true; elements.detailHost.inert = true; elements.mainRoute.hidden = false; elements.mainRoute.inert = false; hideHomePanel(); return; }
  sessionStorage.setItem(`graphflow.schedule.activity.${activeProjectId}`, activity.id);
  elements.mainRoute.hidden = true; elements.mainRoute.inert = true; elements.detailHost.hidden = false; elements.detailHost.inert = false;
  const ancestors = activity.hierarchy?.ancestors || [];
  const parentActivity = ancestors.at(-1) || null;
  const projectMembers = await loadProjectContributors();
  if (sequence !== routeSequence) return;
  const contributors = contributorsForActivity(activity, projectMembers);
  detailView?.destroy(); detailView = new ActivityDetailView({
    container: elements.detailHost,
    activity,
    parentActivity,
    breadcrumbs: ancestors,
    projectData: graphData,
    contributors,
    onTaskAssigneeChange: (change) => persistTaskAssigneeChange(change, activity),
    onClose: () => { location.hash = parentActivity ? activityRoute(parentActivity.id) : "#/"; }
  }).render();
  const pending = JSON.parse(sessionStorage.getItem("graphflow.pendingDetailAction") || "null"); sessionStorage.removeItem("graphflow.pendingDetailAction"); if (pending?.type === "layer") detailView.openLayer(pending.id); if (pending?.type === "node") detailView.selectNode(pending.id); window.activityDetail = detailView;
}

async function bootAuthenticated() {
  if (!session) session = await api.session(); if (session.user.mustChangePassword) return showPasswordChange();
  const { client, project } = selectedContext(); activeClientId = client?.id || null; activeProjectId = project?.id || null;
  if (!activeProjectId) { graphData = { project: { name: "GraphFlow" } }; createWorkspaceShell(); location.hash = "#/admin"; return route(); }
  await api.setContext(activeClientId, activeProjectId);
  const [projectGraph, savedFilters] = await Promise.all([
    api.projectGraph(activeProjectId),
    api.request(`/projects/${activeProjectId}/saved-filters`).catch(() => ({ data: [] }))
  ]);
  graphData = applyGraphCapabilities({ ...projectGraph, savedFilters: savedFilters.data || [] });
  createWorkspaceShell(); graph = new ProjectGraph({ container: elements.mainHost, data: graphData }).render(); bindGraph(); window.projectGraph = graph; await route();
}

async function start() {
  try {
    const invite = location.hash.match(/^#\/invite\/([^/?#]+)/); if (invite) return showInvitation(decodeURIComponent(invite[1]));
    try { session = await api.session(); } catch (error) { if (error instanceof ApiError && error.status === 401) return showLogin(); throw error; }
    await bootAuthenticated(); window.addEventListener("hashchange", () => route().catch((error) => notify(error.message, "error")));
  } catch (error) { console.error("[GraphFlow] Failed to start:", error); const message = document.createElement("p"); message.className = "app-fatal-error"; message.textContent = `GraphFlow could not start: ${error.message}`; root.replaceChildren(message); }
}

start();
