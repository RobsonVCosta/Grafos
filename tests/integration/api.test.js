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
  const activity = Object.values(data.activityDetails)[0];
  assert.deepEqual([activity.nodes.length, activity.edges.length], [19, 29]);
});

test("client and project CRUD create an isolated empty graph", async () => {
  const suffix = Date.now().toString(36);
  const clientResult = await request("/clients", { method: "POST", body: { name: `Integration ${suffix}`, slug: `integration-${suffix}` } });
  assert.equal(clientResult.response.status, 201);
  const projectResult = await request(`/clients/${clientResult.data.id}/projects`, { method: "POST", body: { name: "Isolated Graph", projectKey: `isolated-${suffix}` } });
  assert.equal(projectResult.response.status, 201);
  const aggregateResult = await request(`/projects/${projectResult.data.id}/graph`);
  assert.equal(aggregateResult.response.status, 200);
  assert.deepEqual([aggregateResult.data.nodes.length, aggregateResult.data.edges.length], [0, 0]);
  globalThis.integrationProject = { client: clientResult.data, project: projectResult.data, graphId: aggregateResult.data._graphId };
});

test("edge replacement keeps one active outgoing edge", async () => {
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
  const aggregate = (await request(`/projects/${globalThis.integrationProject.project.id}/graph`)).data;
  assert.equal(aggregate.edges.length, 1);
  assert.equal(aggregate.edges[0].target, "second");
});

test("comments and invitations are persisted", async () => {
  const seededProject = login.clients.find(({ name }) => name === "Pocket Heroes Studio").projects[0];
  const graph = (await request(`/projects/${seededProject.id}/graph`)).data;
  const activity = Object.values(graph.activityDetails)[0];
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
  assert.equal((await requestAs(viewer, `/graphs/${globalThis.integrationProject.graphId}/nodes`, { method: "POST", body: { id: "forbidden-node", type: "task", label: "Forbidden" } })).response.status, 403);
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
  const task = await request(`/activities/${activity._publicId}/tasks`, { method: "POST", body: { taskKey, label: "Integration Task", deliveryGroupId: group.data.publicId, progress: 25, position: { x: 640, y: 420 } } });
  assert.equal(task.response.status, 201);
  assert.ok((await request(`/activities/${activity._publicId}/tasks`)).data.data.some(({ taskKey: key }) => key === taskKey));
  assert.equal((await request(`/tasks/${task.data.id}`, { method: "PATCH", body: { progress: 50 }, headers: { "if-match": "1" } })).response.status, 200);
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

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});
