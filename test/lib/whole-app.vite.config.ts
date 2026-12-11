// The Vite configuration test/lib/whole-app.ts loads the whole app with in Node: React Router's own plugin, which
// insists on a configuration file, and a `cloudflare:workers` whose `env` is the bindings the test hands in. The
// Cloudflare plugin is left out, so the app runs in Node rather than workerd. Vite's cache goes to a folder of its
// own, so a test never rewrites the cache a running local runner serves from.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

export default defineConfig({
  cacheDir: join(tmpdir(), "crea-whole-app-vite"),
  plugins: [
    {
      name: "test-cloudflare-workers",
      resolveId: (id) => (id === "cloudflare:workers" ? "\0cloudflare:workers" : undefined),
      load: (id) => (id === "\0cloudflare:workers" ? "export const env = globalThis.__creaTestBindings;" : undefined),
    },
    reactRouter(),
  ],
});
