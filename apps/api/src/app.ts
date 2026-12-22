import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import { authRouter, meRouter } from "./features/auth/auth.routes.ts";
import { healthRouter } from "./features/health/health.routes.ts";
import { leadsRouter } from "./features/leads/leads.routes.ts";
import { publicLeadsRouter } from "./features/leads/public-leads.routes.ts";
import { listEndpoints } from "./lib/list-endpoints.ts";
import { csrfOriginCheck } from "./middleware/csrf.ts";
import { requireAuth } from "./middleware/require-auth.ts";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api", csrfOriginCheck);

  const routers = [
    ["/api/health", healthRouter],
    ["/api/auth", authRouter],
    ["/api/me", meRouter],
    ["/api/leads", leadsRouter],
    ["/api/public/leads", publicLeadsRouter],
  ] as const;
  for (const [path, router] of routers) app.use(path, router);

  // Development only: lists the routes above. Never mounted in production.
  if (process.env.NODE_ENV !== "production") {
    app.get("/api/endpoints", requireAuth, (_req, res) => {
      res.json(listEndpoints(routers));
    });
  }

  // Any /api route that didn't match above
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  const errorHandler: ErrorRequestHandler = (
    err: unknown,
    _req,
    res,
    _next,
  ) => {
    // Body parser errors (bad JSON, body too large) are the client's fault, and
    // they carry the raw request body, which can hold a password. Never log them.
    const status =
      err instanceof Error && "status" in err && typeof err.status === "number"
        ? err.status
        : 500;
    if (status < 500) {
      res.status(status).json({ error: "Invalid request body" });
      return;
    }

    // Log the stack only, not the whole error object.
    console.error(err instanceof Error ? err.stack : "Unknown error");
    res.status(500).json({ error: "Something went wrong" });
  };
  app.use(errorHandler);

  return app;
}
