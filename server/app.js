import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { sessionMiddleware, requireAuth, requireCsrf } from "./security.js";
import { asyncHandler, notFound, problemHandler } from "./errors.js";
import { readiness } from "./db.js";
import authRoutes from "./routes/auth.js";
import adminRoutes from "./routes/admin.js";
import graphRoutes from "./routes/graph.js";
import taskRoutes from "./routes/tasks.js";
import productionRoutes from "./routes/production.js";
import workspaceRoutes from "./routes/workspace.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.env === "production" ? 1 : false);
  app.use((req, res, next) => {
    req.id = req.get("x-request-id")?.slice(0, 36) || randomUUID();
    res.set("x-request-id", req.id);
    next();
  });
  app.use(helmet({
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"]
      }
    }
  }));
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false, limit: "128kb" }));
  app.use(sessionMiddleware);
  app.use(requireCsrf);

  app.get("/api/health/live", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/health/ready", asyncHandler(async (_req, res) => res.json({ status: "ready", ...await readiness() })));

  const authenticationLimiter = () => rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });
  app.use("/api/v1/auth/login", authenticationLimiter());
  app.use("/api/v1/invitations/:token/accept", authenticationLimiter());
  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/invitations", (req, _res, next) => {
    req.url = `/invitations${req.url}`;
    next();
  }, authRoutes);

  app.use("/api/v1", requireAuth, adminRoutes, graphRoutes, taskRoutes, productionRoutes, workspaceRoutes);
  app.use("/api/v1", (_req, _res, next) => next(notFound("API route not found.")));

  app.use("/js", express.static(path.join(config.rootDir, "js"), { fallthrough: false }));
  app.use("/styles", express.static(path.join(config.rootDir, "styles"), { fallthrough: false }));
  app.use("/assets", express.static(path.join(config.rootDir, "assets"), { fallthrough: false }));
  app.get("/data/schedule.json", (_req, res) => res.sendFile(path.join(config.rootDir, "data", "schedule.json")));
  if (config.env !== "production") {
    app.get("/tests/activity-detail-visual.html", (_req, res) => res.redirect(302, "/#/activities/2d-gameplay-poc"));
    app.use("/tests", express.static(path.join(config.rootDir, "tests"), { fallthrough: false }));
    app.use("/data", express.static(path.join(config.rootDir, "data"), { fallthrough: false }));
  }
  app.get("/", (_req, res) => res.sendFile(path.join(config.rootDir, "index.html")));
  app.get(/^\/(?!api\/|js\/|styles\/|tests\/|data\/).*/, (_req, res) => res.sendFile(path.join(config.rootDir, "index.html")));
  app.use(problemHandler);
  return app;
}
