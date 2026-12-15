import { type RouteConfig, route } from "@react-router/dev/routes";

// Every route under o/ calls the gate (app/lib/gate.ts) first, unless test/isolation.test.ts lists it as a guest route.
export default [
  route("health", "routes/health.ts"),
  route("sign-in", "routes/sign-in.ts"),
  route("callback", "routes/callback.ts"),
  route("sign-out", "routes/sign-out.ts"),
  route("teams", "routes/teams.tsx"),
  route("o/:slug", "routes/team.tsx"),
  route("o/:slug/events/new", "routes/new-event.tsx"),
  route("o/:slug/events/:id", "routes/event.tsx"),
  route("o/:slug/events/:id/approve", "routes/approve.ts"),
  route("o/:slug/e/:id", "routes/public-event.tsx"),
] satisfies RouteConfig;
