export class ApiError extends Error {
  constructor(problem, status) {
    super(problem?.detail || `Request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.problem = problem;
  }
}

function cookie(name) {
  return document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || null;
}

export class ApiClient {
  constructor(baseUrl = "/api/v1") { this.baseUrl = baseUrl; }

  async request(path, { method = "GET", body, headers = {}, signal } = {}) {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    const options = { method, headers: { accept: "application/json", ...headers }, credentials: "same-origin", signal };
    if (body instanceof FormData) options.body = body;
    else if (body !== undefined) {
      options.headers["content-type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      const csrf = cookie("graphflow_csrf");
      if (csrf) options.headers["x-csrf-token"] = decodeURIComponent(csrf);
    }
    const response = await fetch(`${this.baseUrl}${normalized}`, options);
    if (!response.ok) {
      const problem = await response.json().catch(() => ({ detail: response.statusText }));
      throw new ApiError(problem, response.status);
    }
    if (response.status === 204) return null;
    const contentType = response.headers.get("content-type") || "";
    return contentType.includes("json") ? response.json() : response.text();
  }

  session() { return this.request("/auth/session"); }
  login(credentials) { return this.request("/auth/login", { method: "POST", body: credentials }); }
  logout() { return this.request("/auth/logout", { method: "POST" }); }
  changePassword(values) { return this.request("/auth/change-password", { method: "POST", body: values }); }
  setContext(clientId, projectId) { return this.request("/auth/context", { method: "POST", body: { clientId, projectId } }); }
  projectGraph(projectId) { return this.request(`/projects/${projectId}/graph`); }
  activity(activityId) { return this.request(`/activities/${encodeURIComponent(activityId)}`); }
}

export const api = new ApiClient();
