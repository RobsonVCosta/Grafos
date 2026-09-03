import { config } from "../config.js";

const response = await fetch(`${config.appOrigin}/api/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: config.appOrigin },
  body: JSON.stringify({ email: config.bootstrap.email, password: config.bootstrap.password })
});
if (!response.ok) throw new Error(`Login failed: ${response.status} ${await response.text()}`);
const login = await response.json();
const setCookie = response.headers.get("set-cookie") || "";
const sessionCookie = setCookie.match(/graphflow_session=([^;]+)/)?.[1];
const csrfCookie = setCookie.match(/graphflow_csrf=([^;]+)/)?.[1];
if (!sessionCookie || !csrfCookie) throw new Error("Session cookies were not returned.");
const cookie = `graphflow_session=${sessionCookie}; graphflow_csrf=${csrfCookie}`;
const projectId = login.clients.find(({ slug }) => slug === "pocket-heroes-studio")?.projects?.find(({ projectKey }) => projectKey === "pocket-heroes")?.id;
if (!projectId) throw new Error("Seeded project was not available to the admin.");
const graphResponse = await fetch(`${config.appOrigin}/api/v1/projects/${projectId}/graph`, { headers: { cookie } });
if (!graphResponse.ok) throw new Error(`Graph request failed: ${graphResponse.status} ${await graphResponse.text()}`);
const graph = await graphResponse.json();
if (Object.keys(graph.activityDetails || {}).length !== 0) throw new Error("Project overview eagerly returned activity details.");
const activitySummary = Object.values(graph.activityIndex || {})[0];
if (!activitySummary?.publicId) throw new Error("Project overview did not return an activity index.");
const activityResponse = await fetch(`${config.appOrigin}/api/v1/activities/${activitySummary.publicId}`, { headers: { cookie } });
if (!activityResponse.ok) throw new Error(`Activity request failed: ${activityResponse.status} ${await activityResponse.text()}`);
const activity = await activityResponse.json();
const expected = { phases: 4, disciplines: 5, nodes: 44, edges: 64, activityNodes: 19, activityEdges: 29 };
const actual = { phases: graph.phases.length, disciplines: graph.disciplines.length, nodes: graph.nodes.length, edges: graph.edges.length, activityNodes: activity?.nodes?.length || 0, activityEdges: activity?.edges?.length || 0 };
for (const [key, value] of Object.entries(expected)) if (actual[key] !== value) throw new Error(`Seed parity failed for ${key}: expected ${value}, got ${actual[key]}`);
console.log(JSON.stringify({ user: login.user.email, project: graph.project.name, counts: actual, ready: true }, null, 2));
