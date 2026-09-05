import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../../server/app.js";
import { closePool } from "../../server/db.js";
import { config } from "../../server/config.js";
import { seedProjectGraph } from "../../server/seed.js";

const server = createApp().listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}/api/v1`;

const loginResponse = await fetch(`${base}/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: config.appOrigin },
  body: JSON.stringify({ email: config.bootstrap.email, password: config.bootstrap.password })
});
assert.equal(loginResponse.status, 200);
const login = await loginResponse.json();
const setCookie = loginResponse.headers.get("set-cookie") || "";
const sessionToken = setCookie.match(/graphflow_session=([^;]+)/)?.[1];
const csrfToken = setCookie.match(/graphflow_csrf=([^;]+)/)?.[1];
assert.ok(sessionToken && csrfToken);
const cookie = `graphflow_session=${sessionToken}; graphflow_csrf=${csrfToken}`;

async function request(path, { method = "GET", body, authentication = true, headers: extraHeaders = {}, rawBody } = {}) {
  const headers = { accept: "application/json", origin: config.appOrigin, ...extraHeaders };
  if (authentication) { headers.cookie = cookie; headers["x-csrf-token"] = csrfToken; }
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${path}`, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { response, data };
}

function authenticationFrom(response) {
  const value = response.headers.get("set-cookie") || "";
  const session = value.match(/graphflow_session=([^;]+)/)?.[1];
  const csrf = value.match(/graphflow_csrf=([^;]+)/)?.[1];
  assert.ok(session && csrf);
  return { cookie: `graphflow_session=${session}; graphflow_csrf=${csrf}`, csrf };
}

async function requestAs(authentication, path, { method = "GET", body, headers: extraHeaders = {} } = {}) {
  const headers = { accept: "application/json", origin: config.appOrigin, cookie: authentication.cookie, "x-csrf-token": authentication.csrf, ...extraHeaders };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { response, data };
}

test("seed aggregate preserves the source JSON counts", async () => {
  const projectId = login.clients.find(({ name }) => name === "Pocket Heroes Studio").projects[0].id;
  const { response, data } = await request(`/projects/${projectId}/graph`);
  assert.equal(response.status, 200);
  assert.deepEqual([data.phases.length, data.disciplines.length, data.nodes.length, data.edges.length], [4, 5, 44, 64]);
  assert.ok(data.project.description);
  assert.ok(data.project.ownerUserId);
  assert.deepEqual(data.activityDetails, {});
  const summary = Object.values(data.activityIndex)[0];
  assert.ok(summary?.publicId);
  const detailResult = await request(`/activities/${summary.publicId}`);
  assert.equal(detailResult.response.status, 200);
  const activity = detailResult.data;
  assert.deepEqual([activity.nodes.length, activity.edges.length], [19, 29]);
  assert.ok(JSON.stringify(data).length < JSON.stringify(activity).length * 3, "The project overview should not embed every activity detail.");

  const target = activity.taskDetails["task-controller-prototype"];
  const alex = target.assignees.find(({ name }) => name === "Alex Reed");
  const maya = Object.values(activity.taskDetails).flatMap(({ assignees }) => assignees || []).find(({ name }) => name === "Maya Cole");
  assert.ok(target?._publicId && alex?.assignmentId && maya?.id);
  assert.equal(alex.avatarUrl, "/assets/avatars/diego.jpg");
  assert.equal(maya.avatarUrl, "/assets/avatars/ana.jpg");
  const contributors = await request(`/projects/${projectId}/contributors`);
  assert.equal(contributors.response.status, 200);
  assert.ok(contributors.data.data.some(({ userId, displayName, avatarUrl }) => userId === maya.id && displayName === "Maya Cole" && avatarUrl === "/assets/avatars/ana.jpg"));
  assert.equal((await request(`/tasks/${target._publicId}/assignees/${alex.assignmentId}`, { method: "DELETE" })).response.status, 204);
  const replacement = await request(`/tasks/${target._publicId}/assignees`, { method: "POST", body: { userId: maya.id, role: "Contributor" } });
  assert.equal(replacement.response.status, 201);
  assert.equal(replacement.data.role, "Contributor");
  assert.equal((await request(`/tasks/${target._publicId}/assignees/${replacement.data.id}`, { method: "DELETE" })).response.status, 204);
  const restored = await request(`/tasks/${target._publicId}/assignees`, { method: "POST", body: { userId: alex.id, role: alex.role } });
  assert.equal(restored.response.status, 201);
});

test("client and project CRUD create a graph with its initial node", async () => {
  const suffix = Date.now().toString(36);
  const clientResult = await request("/clients", { method: "POST", body: { name: `Integration ${suffix}`, slug: `integration-${suffix}` } });
  assert.equal(clientResult.response.status, 201);
  const owner = (await request(`/clients/${clientResult.data.id}/members`)).data.data[0];
  const projectResult = await request(`/clients/${clientResult.data.id}/projects`, { method: "POST", body: { name: "Isolated Graph", projectKey: `isolated-${suffix}`, description: "Integration project with an explicit owner.", ownerUserId: owner.userId } });
  assert.equal(projectResult.response.status, 201);
  assert.equal(projectResult.data.ownerUserId, owner.userId);
  assert.equal(projectResult.data.description, "Integration project with an explicit owner.");
  const aggregateResult = await request(`/projects/${projectResult.data.id}/graph`);
  assert.equal(aggregateResult.response.status, 200);
  assert.deepEqual([aggregateResult.data.nodes.length, aggregateResult.data.edges.length], [1, 0]);
  assert.deepEqual(
    { id: aggregateResult.data.nodes[0].id, type: aggregateResult.data.nodes[0].type, label: aggregateResult.data.nodes[0].label },
    { id: "project-start", type: "master", label: "Isolated Graph" }
  );
  assert.equal(aggregateResult.data.nodes[0].detailView.activityId, "project-start");
  globalThis.integrationProject = { client: clientResult.data, project: projectResult.data, owner, graphId: aggregateResult.data._graphId };
});

test("profiles, teams, saved filters and global search are scoped to the project client", async () => {
  const { client, project, owner } = globalThis.integrationProject;
  const profile = await request(`/clients/${client.id}/members/${owner.userId}/profile`);
  assert.equal(profile.response.status, 200);
  const updatedProfile = await request(`/clients/${client.id}/members/${owner.userId}/profile`, {
    method: "PATCH", headers: { "if-match": String(profile.data.version) },
    body: { jobTitle: "Integration Lead", department: "Quality", timezone: "America/Bahia", locale: "pt-BR", bio: "Integration profile" }
  });
  assert.equal(updatedProfile.response.status, 200);
  assert.equal(updatedProfile.data.department, "Quality");

  const team = await request(`/clients/${client.id}/teams`, { method: "POST", body: { name: `Quality ${Date.now()}`, description: "Integration team", leadUserId: owner.userId } });
  assert.equal(team.response.status, 201);
  const teams = await request(`/clients/${client.id}/teams`);
  assert.ok(teams.data.data.some(({ id, members }) => id === team.data.id && members.some(({ userId }) => userId === owner.userId)));

  const savedFilter = await request(`/projects/${project.id}/saved-filters`, {
    method: "POST", body: { name: `High priority ${Date.now()}`, criteria: { status: "all", showCancelled: false, priority: "high", owner: "Integration", query: "Graph", dateField: "dueDate", dateFrom: null, dateTo: null, disciplineId: null } }
  });
  assert.equal(savedFilter.response.status, 201);
  assert.ok((await request(`/projects/${project.id}/saved-filters`)).data.data.some(({ id }) => id === savedFilter.data.id));

  const search = await request(`/projects/${project.id}/search?q=Isolated`);
  assert.equal(search.response.status, 200);
  assert.ok(search.data.data.some(({ type, nodeId }) => type === "node" && nodeId === "project-start"));

  assert.equal((await request(`/projects/${project.id}/saved-filters/${savedFilter.data.id}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/clients/${client.id}/teams/${team.data.id}`, { method: "DELETE" })).response.status, 204);
});

test("tasks replace outgoing edges while every other node type keeps many", async () => {
  const { graphId } = globalThis.integrationProject;
  for (const node of [
    { id: "source", type: "task", label: "Source", status: "todo", position: { x: 100, y: 100 } },
    { id: "first", type: "task", label: "First", status: "todo", position: { x: 300, y: 80 } },
    { id: "second", type: "task", label: "Second", status: "todo", position: { x: 300, y: 180 } }
  ]) assert.equal((await request(`/graphs/${graphId}/nodes`, { method: "POST", body: node })).response.status, 201);
  assert.equal((await request(`/graphs/${graphId}/edges`, { method: "POST", body: { id: "edge-first", source: "source", target: "first", type: "dependency" } })).response.status, 201);
  const replaced = await request(`/graphs/${graphId}/edges`, { method: "POST", body: { id: "edge-second", source: "source", target: "second", type: "dependency" } });
  assert.equal(replaced.response.status, 201);
  assert.deepEqual(replaced.data.replacedEdges, ["edge-first"]);
  const routePoints = { source: { x: 188, y: 124 }, target: { x: 246, y: 168 } };
  const routed = await request(`/graphs/${graphId}/edges/${replaced.data.edge._publicId}`, {
    method: "PATCH",
    headers: { "if-match": String(replaced.data.edge._version) },
    body: { routeOffset: null, routePoints }
  });
  assert.equal(routed.response.status, 200);
  const aggregate = (await request(`/projects/${globalThis.integrationProject.project.id}/graph`)).data;
  assert.equal(aggregate.edges.length, 1);
  assert.equal(aggregate.edges[0].target, "second");
  assert.deepEqual(aggregate.edges[0].routePoints, routePoints);

  for (const type of ["master", "branch", "taste", "milestone", "areaAssignment"]) {
    const source = `${type}-source`;
    assert.equal((await request(`/graphs/${graphId}/nodes`, { method: "POST", body: { id: source, type, label: `${type} source`, position: { x: 120, y: 260 } } })).response.status, 201);
    const firstEdge = await request(`/graphs/${graphId}/edges`, { method: "POST", body: { id: `${source}-first`, source, target: "first", type: "dependency" } });
    const secondEdge = await request(`/graphs/${graphId}/edges`, { method: "POST", body: { id: `${source}-second`, source, target: "second", type: "dependency" } });
    assert.equal(firstEdge.response.status, 201);
    assert.equal(secondEdge.response.status, 201);
    assert.deepEqual(secondEdge.data.replacedEdges, []);
  }
  const withMultipleChildren = (await request(`/projects/${globalThis.integrationProject.project.id}/graph`)).data;
  for (const type of ["master", "branch", "taste", "milestone", "areaAssignment"]) {
    assert.equal(withMultipleChildren.edges.filter(({ source }) => source === `${type}-source`).length, 2);
  }
});

test("Taste nodes remain decision gates without activity details", async () => {
  const { project, graphId } = globalThis.integrationProject;
  const result = await request(`/projects/${project.id}/activities/ensure`, {
    method: "POST",
    body: { sourceNodeId: "taste-source", sourceGraphId: graphId }
  });
  assert.equal(result.response.status, 400);
  assert.match(result.data.detail, /do not have activity details/i);
});

test("entering a task creates one nested detail with an initial node", async () => {
  const { project, graphId } = globalThis.integrationProject;
  const parentResult = await request(`/projects/${project.id}/activities/ensure`, {
    method: "POST",
    body: { sourceNodeId: "project-start", sourceGraphId: graphId }
  });
  assert.ok([200, 201].includes(parentResult.response.status));
  const parentId = parentResult.data.ensuredActivityId;
  const parent = parentResult.data.activity;
  assert.ok(parent);
  assert.deepEqual([parent.nodes.length, parent.edges.length], [1, 0]);
  assert.equal(parent.nodes[0].disciplineId, undefined);

  const taskResult = await request(`/graphs/${parent._graphId}/nodes`, {
    method: "POST",
    body: { id: "nested-task", type: "task", label: "Nested task", status: "todo", position: { x: 420, y: 320 } }
  });
  assert.equal(taskResult.response.status, 201);
  const secondTaskResult = await request(`/graphs/${parent._graphId}/connected-nodes`, {
    method: "POST",
    body: {
      node: { id: "second-nested-task", type: "task", label: "Second nested task", status: "todo", position: { x: 620, y: 320 } },
      edge: { id: "entry-second-nested-task", source: parent.nodes[0].id, target: "second-nested-task", type: "dependency" }
    }
  });
  assert.equal(secondTaskResult.response.status, 201);
  const parentAfterSecondTask = (await request(`/activities/${parent._publicId}`)).data;
  assert.equal(parentAfterSecondTask.deliveryGroups.length, 1);
  assert.deepEqual(parentAfterSecondTask.deliveryGroups[0].taskIds.sort(), ["nested-task", "second-nested-task"]);
  const nestedResult = await request(`/projects/${project.id}/activities/ensure`, {
    method: "POST",
    body: { sourceNodeId: taskResult.data._publicId, sourceGraphId: parent._graphId }
  });
  assert.equal(nestedResult.response.status, 201);
  const nestedId = nestedResult.data.ensuredActivityId;
  const nested = nestedResult.data.activity;
  assert.ok(nested);
  assert.equal(nested.type, "taskActivity");
  assert.equal(nested.parentActivityId, parentId);
  assert.equal(nested.hierarchy.depth, 1);
  assert.deepEqual(nested.hierarchy.ancestors.map(({ id }) => id), [parentId]);
  assert.ok(nested.sourceTaskId);
  assert.deepEqual([nested.nodes.length, nested.edges.length], [1, 0]);
  assert.deepEqual(
    { type: nested.nodes[0].type, label: nested.nodes[0].label, subtitle: nested.nodes[0].subtitle },
    { type: "master", label: "Nested task", subtitle: "TASK ENTRYPOINT" }
  );

  const repeated = await request(`/projects/${project.id}/activities/ensure`, {
    method: "POST",
    body: { sourceNodeId: taskResult.data._publicId, sourceGraphId: parent._graphId }
  });
  assert.equal(repeated.response.status, 200);
  assert.equal(repeated.data.ensuredActivityId, nestedId);
  assert.equal(repeated.data.activity.id, nestedId);

  const childTask = await request(`/activities/${nested._publicId}/tasks`, {
    method: "POST",
    body: { taskKey: "native-subtask", label: "Native subtask", positionOrder: 1 }
  });
  assert.equal(childTask.response.status, 201);
  assert.equal((await request(`/tasks/${childTask.data.id}`)).data.parentTaskId, nested.sourceTaskId);

  const rootTask = await request(`/activities/${nested._publicId}/tasks`, {
    method: "POST",
    body: { taskKey: "hierarchy-root", label: "Hierarchy root", parentTaskId: null, positionOrder: 2 }
  });
  const nestedTask = await request(`/activities/${nested._publicId}/tasks`, {
    method: "POST",
    body: { taskKey: "hierarchy-child", label: "Hierarchy child", parentTaskId: rootTask.data.id, positionOrder: 3 }
  });
  assert.equal(rootTask.response.status, 201);
  assert.equal(nestedTask.response.status, 201);
  assert.equal((await request(`/tasks/${rootTask.data.id}`, {
    method: "PATCH", body: { parentTaskId: nestedTask.data.id }, headers: { "if-match": "1" }
  })).response.status, 400);
  assert.equal((await request(`/activities/${parent._publicId}`, {
    method: "PATCH", body: { parentActivityId: nested._publicId }, headers: { "if-match": String(parent._version) }
  })).response.status, 400);
});

test("comments and invitations are persisted", async () => {
  const seededProject = login.clients.find(({ name }) => name === "Pocket Heroes Studio").projects[0];
  const graph = (await request(`/projects/${seededProject.id}/graph`)).data;
  const activitySummary = Object.values(graph.activityIndex)[0];
  const activity = (await request(`/activities/${activitySummary.publicId}`)).data;
  globalThis.integrationSeedActivity = activity;
  const task = activity.taskDetails["task-core-loop"];
  globalThis.integrationSeedTask = task;
  const comment = await request(`/tasks/${task._publicId}/comments`, { method: "POST", body: { text: "Integration persistence check" } });
  assert.equal(comment.response.status, 201);
  const comments = await request(`/tasks/${task._publicId}/comments`);
  assert.ok(comments.data.data.some(({ text }) => text === "Integration persistence check"));
  const invitation = await request(`/clients/${graph.project.clientId}/invitations`, { method: "POST", body: { email: `invite-${Date.now()}@example.test`, clientRole: "viewer", projectId: seededProject.id, projectRole: "viewer" } });
  assert.equal(invitation.response.status, 201);
  assert.match(invitation.data.inviteUrl, /#\/invite\//);
});

test("CSRF, Origin and optimistic concurrency are enforced", async () => {
  const client = globalThis.integrationProject.client;
  const withoutCsrf = await fetch(`${base}/clients/${client.id}`, {
    method: "PATCH", headers: { "content-type": "application/json", origin: config.appOrigin, cookie }, body: JSON.stringify({ name: "Must not change" })
  });
  assert.equal(withoutCsrf.status, 403);

  const invalidOrigin = await fetch(`${base}/clients/${client.id}`, {
    method: "PATCH", headers: { "content-type": "application/json", origin: "https://attacker.example", cookie, "x-csrf-token": csrfToken }, body: JSON.stringify({ name: "Must not change" })
  });
  assert.equal(invalidOrigin.status, 403);

  const current = await request(`/clients/${client.id}`);
  const stale = await request(`/clients/${client.id}`, { method: "PATCH", body: { name: "Stale update" }, headers: { "if-match": String(current.data.version + 100) } });
  assert.equal(stale.response.status, 409);
  assert.equal(stale.data.current.version, current.data.version);
});

test("the last active client owner cannot be removed", async () => {
  const client = globalThis.integrationProject.client;
  const members = await request(`/clients/${client.id}/members`);
  const owner = members.data.data.find(({ role }) => role === "owner");
  assert.ok(owner);
  const removal = await request(`/clients/${client.id}/members/${owner.id}`, { method: "DELETE" });
  assert.equal(removal.response.status, 409);
});

test("invited users are isolated from other clients", async () => {
  const { client, project } = globalThis.integrationProject;
  const email = `viewer-${Date.now()}@example.test`;
  const invitation = await request(`/clients/${client.id}/invitations`, { method: "POST", body: { email, clientRole: "viewer", projectId: project.id, projectRole: "viewer" } });
  assert.equal(invitation.response.status, 201);
  const token = invitation.data.inviteUrl.split("/invite/")[1];
  const accepted = await fetch(`${base}/invitations/${token}/accept`, {
    method: "POST", headers: { "content-type": "application/json", origin: config.appOrigin },
    body: JSON.stringify({ displayName: "Integration Viewer", password: "SecureViewer2026" })
  });
  assert.equal(accepted.status, 201);
  const viewer = authenticationFrom(accepted);
  assert.equal((await requestAs(viewer, `/projects/${project.id}/graph`)).response.status, 200);
  const seededProject = login.clients.find(({ name }) => name === "Pocket Heroes Studio").projects[0];
  assert.equal((await requestAs(viewer, `/projects/${seededProject.id}/graph`)).response.status, 404);
  assert.equal((await requestAs(viewer, `/projects/${seededProject.id}/production`)).response.status, 404);
  assert.equal((await requestAs(viewer, `/graphs/${globalThis.integrationProject.graphId}/nodes`, { method: "POST", body: { id: "forbidden-node", type: "task", label: "Forbidden" } })).response.status, 403);
});

test("stakeholders can change only the phase of Taste nodes", async () => {
  const seededProject = login.clients.find(({ name }) => name === "Pocket Heroes Studio").projects[0];
  const graph = (await request(`/projects/${seededProject.id}/graph`)).data;
  const clientMembers = (await request(`/clients/${graph.project.clientId}/members`)).data.data;
  const projectMembers = (await request(`/projects/${seededProject.id}/members`)).data.data;
  const seededStakeholders = ["Helena Duarte", "Rafael Torres", "Beatriz Lima"];
  assert.ok(seededStakeholders.every((name) => clientMembers.some(({ displayName }) => displayName === name)));
  assert.ok(seededStakeholders.every((name) => projectMembers.some(({ displayName, role }) => displayName === name && role === "stakeholder")));

  const email = `stakeholder-${Date.now()}@example.test`;
  const invitation = await request(`/clients/${graph.project.clientId}/invitations`, {
    method: "POST",
    body: { email, clientRole: "viewer", projectId: seededProject.id, projectRole: "stakeholder" }
  });
  assert.equal(invitation.response.status, 201);
  const token = invitation.data.inviteUrl.split("/invite/")[1];
  const accepted = await fetch(`${base}/invitations/${token}/accept`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: config.appOrigin },
    body: JSON.stringify({ displayName: "Integration Stakeholder", password: "SecureStakeholder2026" })
  });
  assert.equal(accepted.status, 201);
  const stakeholder = authenticationFrom(accepted);
  const stakeholderGraph = (await requestAs(stakeholder, `/projects/${seededProject.id}/graph`)).data;
  const taste = stakeholderGraph.nodes.find(({ type }) => type === "taste");
  const task = stakeholderGraph.nodes.find(({ type }) => type === "task");
  const originalPhaseId = taste.phaseId;
  const targetPhaseId = stakeholderGraph.phases.find(({ id }) => id !== originalPhaseId).id;

  const changed = await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${taste._publicId}`, {
    method: "PATCH",
    headers: { "if-match": String(taste._version) },
    body: { phaseId: targetPhaseId }
  });
  assert.equal(changed.response.status, 200);
  assert.equal(changed.data.phaseId, targetPhaseId);
  assert.equal((await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${taste._publicId}`, {
    method: "PATCH", body: { label: "Forbidden rename" }
  })).response.status, 403);
  assert.equal((await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${task._publicId}`, {
    method: "PATCH", body: { phaseId: targetPhaseId }
  })).response.status, 403);
  assert.equal((await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${taste._publicId}`, {
    method: "PATCH", body: { phaseId: "unknown-phase" }
  })).response.status, 400);

  const restored = await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${taste._publicId}`, {
    method: "PATCH",
    headers: { "if-match": String(changed.data._version) },
    body: { phaseId: originalPhaseId }
  });
  assert.equal(restored.response.status, 200);

  const review = await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${taste._publicId}/taste-reviews`, {
    method: "POST",
    body: { decision: "adjustments", comment: "Please refine the timing before final approval." }
  });
  assert.equal(review.response.status, 201);
  assert.equal(review.data.tasteDecision, "adjustments");
  assert.equal(review.data.review.authorName, "Integration Stakeholder");
  assert.equal(review.data.review.comment, "Please refine the timing before final approval.");
  assert.equal((await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${taste._publicId}/taste-reviews`, {
    method: "POST", body: { decision: "approved", comment: "" }
  })).response.status, 400);
  assert.equal((await requestAs(stakeholder, `/graphs/${stakeholderGraph._graphId}/nodes/${task._publicId}/taste-reviews`, {
    method: "POST", body: { decision: "approved", comment: "This is not a Taste." }
  })).response.status, 400);
  const reviewedTaste = (await requestAs(stakeholder, `/projects/${seededProject.id}/graph`)).data.nodes.find(({ id }) => id === taste.id);
  assert.equal(reviewedTaste.tasteDecision, "adjustments");
  assert.ok(reviewedTaste._tasteReviews.some(({ decision, comment, authorName }) => decision === "adjustments" && comment.includes("refine the timing") && authorName === "Integration Stakeholder"));
});

test("sequences, scenes, shots and takes expose native CRUD", async () => {
  const { project } = globalThis.integrationProject;
  const serial = Date.now() % 4_000_000_000;
  const sequence = await request(`/projects/${project.id}/sequences`, {
    method: "POST",
    body: { sequenceKey: `sequence-${serial}`, number: serial, title: "Integration sequence", synopsis: "Production hierarchy test" }
  });
  assert.equal(sequence.response.status, 201);
  assert.equal(sequence.data.sceneCount, 0);

  const scene = await request(`/sequences/${sequence.data.id}/scenes`, {
    method: "POST",
    body: { sceneKey: `scene-${serial}`, number: serial, title: "Integration scene", slugline: "INT. TEST LAB — DAY" }
  });
  assert.equal(scene.response.status, 201);
  const shot = await request(`/scenes/${scene.data.id}/shots`, {
    method: "POST",
    body: { shotKey: `shot-${serial}`, number: `${serial}.1`, title: "Integration shot", camera: "Locked wide" }
  });
  assert.equal(shot.response.status, 201);
  const take = await request(`/shots/${shot.data.id}/takes`, {
    method: "POST",
    body: { takeNumber: 1, model: "LTX", prompt: "A deterministic integration take", references: ["ref:test"], durationSeconds: 5 }
  });
  assert.equal(take.response.status, 201);
  assert.deepEqual(take.data.references, ["ref:test"]);

  assert.equal((await request(`/projects/${project.id}/production`)).data.counts.takes, 1);
  assert.equal((await request(`/sequences/${sequence.data.id}/scenes`)).data.data[0].id, scene.data.id);
  assert.equal((await request(`/scenes/${scene.data.id}/shots`)).data.data[0].id, shot.data.id);
  assert.equal((await request(`/shots/${shot.data.id}/takes`)).data.data[0].id, take.data.id);

  const updatedSequence = await request(`/sequences/${sequence.data.id}`, { method: "PATCH", body: { status: "active" }, headers: { "if-match": String(sequence.data.version) } });
  const updatedScene = await request(`/scenes/${scene.data.id}`, { method: "PATCH", body: { status: "ready" }, headers: { "if-match": String(scene.data.version) } });
  const updatedShot = await request(`/shots/${shot.data.id}`, { method: "PATCH", body: { lens: "35mm" }, headers: { "if-match": String(shot.data.version) } });
  const updatedTake = await request(`/takes/${take.data.id}`, { method: "PATCH", body: { status: "approved" }, headers: { "if-match": String(take.data.version) } });
  assert.deepEqual([updatedSequence.data.status, updatedScene.data.status, updatedShot.data.lens, updatedTake.data.status], ["active", "ready", "35mm", "approved"]);

  assert.equal((await request(`/sequences/${sequence.data.id}`, { method: "DELETE" })).response.status, 409);
  assert.equal((await request(`/scenes/${scene.data.id}`, { method: "DELETE" })).response.status, 409);
  assert.equal((await request(`/shots/${shot.data.id}`, { method: "DELETE" })).response.status, 409);
  assert.equal((await request(`/takes/${take.data.id}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/shots/${shot.data.id}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/scenes/${scene.data.id}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/sequences/${sequence.data.id}`, { method: "DELETE" })).response.status, 204);
});

test("evidence upload and authorized download preserve file content", async () => {
  const task = globalThis.integrationSeedTask;
  const form = new FormData();
  form.append("files", new Blob(["GraphFlow integration evidence"], { type: "text/plain" }), "evidence.txt");
  const response = await fetch(`${base}/tasks/${task._publicId}/evidence`, {
    method: "POST", headers: { origin: config.appOrigin, cookie, "x-csrf-token": csrfToken }, body: form
  });
  assert.equal(response.status, 201);
  const upload = await response.json();
  const evidence = upload.data[0];
  assert.equal(evidence.title, "evidence.txt");
  assert.match(evidence.sha256, /^[a-f0-9]{64}$/);
  const download = await fetch(`${new URL(base).origin}${evidence.href}`, { headers: { cookie, origin: config.appOrigin } });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "GraphFlow integration evidence");
  assert.equal((await request(`/evidence/${evidence.id}`, { method: "DELETE" })).response.status, 204);
});

test("graphs, checkpoints, delivery groups and tasks expose complete CRUD", async () => {
  const { project } = globalThis.integrationProject;
  const suffix = Date.now().toString(36);
  const graph = await request(`/projects/${project.id}/graphs`, { method: "POST", body: { graphKey: `detail-${suffix}`, kind: "activity", name: "Disposable detail", settings: { viewMode: "deliveryBreakdown" } } });
  assert.equal(graph.response.status, 201);
  assert.equal((await request(`/graphs/${graph.data.id}`)).response.status, 200);
  const renamed = await request(`/graphs/${graph.data.id}`, { method: "PATCH", body: { name: "Renamed detail" }, headers: { "if-match": "1" } });
  assert.equal(renamed.response.status, 200);
  assert.equal(renamed.data.name, "Renamed detail");
  assert.ok((await request(`/projects/${project.id}/graphs`)).data.data.some(({ id }) => id === graph.data.id));
  assert.equal((await request(`/graphs/${graph.data.id}`, { method: "DELETE" })).response.status, 204);

  const activity = globalThis.integrationSeedActivity;
  const checkpointKey = `checkpoint-${suffix}`;
  const checkpoint = await request(`/activities/${activity._publicId}/checkpoints`, { method: "POST", body: { id: checkpointKey, label: "Integration Taste", status: "notStarted", order: 99 } });
  assert.equal(checkpoint.response.status, 201);
  assert.ok((await request(`/activities/${activity._publicId}/checkpoints`)).data.data.some(({ id }) => id === checkpointKey));
  assert.equal((await request(`/activities/${activity._publicId}/checkpoints/${checkpoint.data.publicId}`, { method: "PATCH", body: { status: "ready" }, headers: { "if-match": "1" } })).data.status, "ready");

  const groupKey = `group-${suffix}`;
  const group = await request(`/activities/${activity._publicId}/delivery-groups`, { method: "POST", body: { id: groupKey, label: "Integration Delivery", disciplineId: "game-design", order: 99 } });
  assert.equal(group.response.status, 201);
  const taskKey = `task-${suffix}`;
  const schedule = {
    startDate: "2026-08-01",
    dueDate: "2026-08-31",
    projectedCompletionDate: "2026-08-28",
    actualCompletionDate: "2026-08-27"
  };
  const task = await request(`/activities/${activity._publicId}/tasks`, { method: "POST", body: { taskKey, label: "Integration Task", deliveryGroupId: group.data.publicId, progress: 25, position: { x: 640, y: 420 }, ...schedule } });
  assert.equal(task.response.status, 201);
  const listedTask = (await request(`/activities/${activity._publicId}/tasks`)).data.data.find(({ taskKey: key }) => key === taskKey);
  assert.deepEqual(
    [listedTask.startDate, listedTask.dueDate, listedTask.projectedCompletionDate, listedTask.actualCompletionDate],
    Object.values(schedule)
  );
  const updatedTask = await request(`/tasks/${task.data.id}`, { method: "PATCH", body: { progress: 50, projectedCompletionDate: "2026-08-29" }, headers: { "if-match": "1" } });
  assert.equal(updatedTask.response.status, 200);
  assert.equal(updatedTask.data.projectedCompletionDate, "2026-08-29");
  const invalidSchedule = await request(`/tasks/${task.data.id}`, { method: "PATCH", body: { startDate: "2026-09-01" }, headers: { "if-match": "2" } });
  assert.equal(invalidSchedule.response.status, 400);
  const clearedCompletion = await request(`/tasks/${task.data.id}`, { method: "PATCH", body: { actualCompletionDate: null }, headers: { "if-match": "2" } });
  assert.equal(clearedCompletion.response.status, 200);
  const storedTask = await request(`/tasks/${task.data.id}`);
  assert.equal(storedTask.data.actualCompletionDate, null);
  assert.equal(storedTask.data.projectedCompletionDate, "2026-08-29");
  const assignment = await request(`/tasks/${task.data.id}/assignees`, { method: "POST", body: { userId: login.user.id, role: "Contributor" } });
  assert.equal(assignment.response.status, 201);
  assert.equal(assignment.data.role, "Contributor");
  assert.ok((await request(`/tasks/${task.data.id}/assignees`)).data.data.some(({ userId, role }) => userId === login.user.id && role === "Contributor"));
  const refreshedActivity = await request(`/activities/${activity._publicId}`);
  assert.equal(refreshedActivity.data.taskDetails[taskKey].assignees[0].assignmentId, assignment.data.id);
  assert.equal((await request(`/tasks/${task.data.id}/assignees/${assignment.data.id}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/tasks/${task.data.id}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/activities/${activity._publicId}/delivery-groups/${group.data.publicId}`, { method: "DELETE" })).response.status, 204);
  assert.equal((await request(`/activities/${activity._publicId}/checkpoints/${checkpoint.data.publicId}`, { method: "DELETE" })).response.status, 204);
});

test("rerunning the idempotent seed never overwrites graph edits", async () => {
  const seededProject = login.clients.find(({ name }) => name === "Pocket Heroes Studio").projects[0];
  const graph = (await request(`/projects/${seededProject.id}/graph`)).data;
  const node = graph.nodes.find(({ id }) => id === "task-2d-gameplay");
  const originalLabel = node.label;
  const editedLabel = `Persisted ${Date.now()}`;
  const edited = await request(`/graphs/${graph._graphId}/nodes/${node._publicId}`, { method: "PATCH", headers: { "if-match": String(node._version) }, body: { label: editedLabel } });
  assert.equal(edited.response.status, 200);
  assert.equal((await seedProjectGraph()).alreadyImported, true);
  const afterSeed = (await request(`/projects/${seededProject.id}/graph`)).data.nodes.find(({ id }) => id === node.id);
  assert.equal(afterSeed.label, editedLabel);
  assert.equal((await request(`/graphs/${graph._graphId}/nodes/${node._publicId}`, { method: "PATCH", headers: { "if-match": String(afterSeed._version) }, body: { label: originalLabel } })).response.status, 200);
});

test("logout revokes the current session", async () => {
  const loginResult = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: config.appOrigin },
    body: JSON.stringify({ email: config.bootstrap.email, password: config.bootstrap.password })
  });
  assert.equal(loginResult.status, 200);
  const authentication = authenticationFrom(loginResult);
  const logout = await requestAs(authentication, "/auth/logout", { method: "POST" });
  assert.equal(logout.response.status, 204);
  assert.match(logout.response.headers.get("set-cookie") || "", /graphflow_session=;/);
  assert.equal((await requestAs(authentication, "/auth/session")).response.status, 401);
});

test("session refreshes are not rate limited while login attempts are", async () => {
  const sessionStatuses = [];
  for (let index = 0; index < 35; index += 1) sessionStatuses.push((await request("/auth/session")).response.status);
  assert.deepEqual(new Set(sessionStatuses), new Set([200]));

  const loginStatuses = [];
  for (let index = 0; index < 35; index += 1) {
    const response = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: config.appOrigin },
      body: JSON.stringify({ email: `unknown-${index}@example.test`, password: "InvalidPass2026" })
    });
    loginStatuses.push(response.status);
  }
  assert.ok(loginStatuses.includes(401));
  assert.ok(loginStatuses.includes(429));
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});
