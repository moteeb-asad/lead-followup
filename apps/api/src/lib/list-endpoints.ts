import type { Router } from "express";
import { requireAuth } from "../middleware/require-auth.ts";

export type Endpoint = { method: string; path: string; auth: boolean };

type RouteLayer = {
  route?: {
    path: unknown;
    methods: Record<string, boolean>;
    stack: { handle: unknown }[];
  };
};

// Lists the routes of the given routers, for the development-only endpoint
// list. A mount path is joined to each route path found on its router.
export function listEndpoints(mounts: readonly (readonly [string, Router])[]) {
  const endpoints: Endpoint[] = [];
  for (const [mount, router] of mounts) {
    // The Express types leave out route.methods, so describe the shape here.
    const layers = router.stack as unknown as RouteLayer[];
    for (const { route } of layers) {
      if (!route || typeof route.path !== "string") continue;
      const path = route.path === "/" ? mount : mount + route.path;
      const auth = route.stack.some((layer) => layer.handle === requireAuth);
      for (const method of Object.keys(route.methods)) {
        endpoints.push({ method: method.toUpperCase(), path, auth });
      }
    }
  }
  return endpoints;
}
