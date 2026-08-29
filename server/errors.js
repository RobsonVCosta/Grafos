export class HttpError extends Error {
  constructor(status, title, detail = title, extensions = {}) {
    super(detail);
    this.name = "HttpError";
    this.status = status;
    this.title = title;
    this.extensions = extensions;
  }
}

export const notFound = (detail = "Resource not found") => new HttpError(404, "Not Found", detail);
export const forbidden = (detail = "You do not have permission to perform this action") => new HttpError(403, "Forbidden", detail);
export const conflict = (detail, current = null) => new HttpError(409, "Conflict", detail, current ? { current } : {});
export const badRequest = (detail, errors = null) => new HttpError(400, "Bad Request", detail, errors ? { errors } : {});

export function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

export function problemHandler(error, req, res, _next) {
  const status = error.status || (error.code === "ER_DUP_ENTRY" ? 409 : 500);
  if (status >= 500) console.error(`[${req.id || "request"}]`, error);
  res.status(status).type("application/problem+json").json({
    type: `https://graphflow.local/problems/${status}`,
    title: error.title || (status === 500 ? "Internal Server Error" : "Request Failed"),
    status,
    detail: status >= 500 ? "An unexpected server error occurred." : error.message,
    instance: req.originalUrl,
    requestId: req.id,
    ...(error.extensions || {})
  });
}

