import { type RouteConfig, route } from "@react-router/dev/routes";

export default [
  route("health", "routes/health.ts"),
  // The local runner only: builds and type generation run with DEV false.
  ...(import.meta.env.DEV ? [route("proof/batch", "routes/proof.batch.ts")] : []),
] satisfies RouteConfig;
