import { type RouteConfig, route } from "@react-router/dev/routes";

export default [
  route("health", "routes/health.ts"),
  route("sign-in", "routes/sign-in.ts"),
  route("callback", "routes/callback.ts"),
  route("whoami", "routes/whoami.tsx"),
  route("sign-out", "routes/sign-out.ts"),
  // The local runner only: builds and type generation run with DEV false.
  ...(import.meta.env.DEV ? [route("proof/batch", "routes/proof.batch.ts")] : []),
] satisfies RouteConfig;
