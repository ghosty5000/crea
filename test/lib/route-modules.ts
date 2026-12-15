// Loads the app's real route modules in a unit test. Node runs .ts files but not .tsx, and has no
// `cloudflare:workers`, the module a route reads the Worker's bindings from. So Vite compiles each route, as it does
// for the app, and is given a `cloudflare:workers` whose `env` is the bindings the test hands in.
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import type { Plugin } from "vite";

export const repo = fileURLToPath(new URL("../..", import.meta.url));

export type Bindings = { DB: D1Database; WORKOS_API_KEY: string; WORKOS_CLIENT_ID: string; WORKOS_COOKIE_PASSWORD: string; WORKOS_COOKIE_PASSWORD_PREVIOUS?: string };

// What a route module may export that answers a request, and the page it draws.
export type RouteModule = {
  loader?: (args: { request: Request; params: Record<string, string | undefined>; context: unknown }) => unknown;
  action?: (args: { request: Request; params: Record<string, string | undefined>; context: unknown }) => unknown;
  headers?: (args: Record<string, unknown>) => HeadersInit;
  default?: (props: { loaderData: never }) => unknown;
};

const workersModule: Plugin = {
  name: "test-cloudflare-workers",
  resolveId: (id) => (id === "cloudflare:workers" ? "\0cloudflare:workers" : undefined),
  load: (id) => (id === "\0cloudflare:workers" ? "export const env = globalThis.__creaTestBindings;" : undefined),
};

// `load("routes/team.tsx")` gives that file's exports, the file named as app/routes.ts names it. The bindings object
// is read on every request, so a test may swap what it holds between requests. Under Vite the routes run as a
// development build, as on the local runner.
export async function routeModules(bindings: Bindings): Promise<{ load: (file: string) => Promise<RouteModule>; close: () => Promise<void> }> {
  Object.assign(globalThis, { __creaTestBindings: bindings });
  const vite = await createServer({ root: repo, configFile: false, appType: "custom", server: { middlewareMode: true }, logLevel: "silent", plugins: [workersModule] });
  return {
    load: async (file) => (await vite.ssrLoadModule(`/app/${file}`)) as RouteModule,
    close: () => vite.close(),
  };
}
