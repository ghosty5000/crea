import { type RouteConfig, route } from "@react-router/dev/routes";

export default [
  route("health", "routes/health.ts"),
  route("sign-in", "routes/sign-in.ts"),
  route("callback", "routes/callback.ts"),
  route("whoami", "routes/whoami.tsx"),
  route("sign-out", "routes/sign-out.ts"),
] satisfies RouteConfig;
