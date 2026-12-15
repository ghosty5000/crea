// Loads the Worker itself, workers/app.ts, in a unit test, with every route and the server entry behind it, so a
// test can send it a request the way Cloudflare does and read what it printed. Vite compiles it as for the local
// runner (a development build), with the configuration in whole-app.vite.config.ts. The bindings object is read on
// every request, so a test may swap what it holds between requests.
import { join } from "node:path";
import { createServer } from "vite";
import { repo } from "./route-modules.ts";
import type { Bindings } from "./route-modules.ts";

export type Worker = { fetch: (request: Request) => Promise<Response> };

export async function wholeApp(bindings: Bindings): Promise<{ worker: Worker; close: () => Promise<void> }> {
  Object.assign(globalThis, { __creaTestBindings: bindings });
  const vite = await createServer({
    root: repo,
    configFile: join(repo, "test/lib/whole-app.vite.config.ts"),
    appType: "custom",
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "silent",
  });
  const worker = ((await vite.ssrLoadModule("/workers/app.ts")) as { default: Worker }).default;
  return { worker, close: () => vite.close() };
}
