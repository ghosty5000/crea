import { execFileSync } from "node:child_process";
import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The commit this build was made from, served by /health. Read once when Vite starts.
// Cloudflare's Workers Builds documents this variable, not a .git folder, so it comes first.
const release =
  process.env.WORKERS_CI_COMMIT_SHA ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

// scripts/live.ts sets CREA_STATE_DIR so each run gets its own local state folder
// and no fixed debugger port, which lets two runs share this checkout at once.
const stateDir = process.env.CREA_STATE_DIR;

export default defineConfig({
  define: { __CREA_RELEASE__: JSON.stringify(release) },
  plugins: [
    cloudflare({
      viteEnvironment: { name: "ssr" },
      ...(stateDir ? { persistState: { path: stateDir }, inspectorPort: false } : {}),
    }),
    tailwindcss(),
    reactRouter(),
  ],
});
