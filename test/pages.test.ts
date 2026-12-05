// DESIGN.md: "Every PR that adds or changes a page calls it from that page's live script." This holds the first half
// by machine: every page route in app/routes.ts has a live script that passes its address to designChecks.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// A page is a route whose module is a .tsx component; .ts routes answer with data or a redirect.
// shortcut: reads route() and index() calls written with string literals; a route built another way is not seen.
function pages(routes: string): string[] {
  const named = [...routes.matchAll(/route\(\s*"([^"]*)"\s*,\s*"[^"]+\.tsx"/g)].map((match) => match[1]);
  const index = [...routes.matchAll(/index\(\s*"[^"]+\.tsx"/g)].map(() => "");
  return [...named, ...index];
}

// The first argument of each designChecks call when it is one literal or one name, such as `${base}/whoami`. An
// argument built another way, such as base + "/whoami", is not read, so its page counts as unchecked.
const checked = (live: string[]) =>
  live.flatMap((source) => [...source.matchAll(/designChecks\(\s*(`[^`]*`|"[^"]*"|\w+)\s*[,)]/g)].map((m) => m[1]));

// Each live script names the runner's address `base`, so a page's address is `base`, or `${base}` then the whole route
// path, then at most a query or fragment.
function undesigned(routes: string, live: string[]): string[] {
  const addresses = checked(live);
  return pages(routes).filter((path) => {
    // `:slug` in a route matches whatever the script puts in that one segment, such as ${slug}.
    const segments = path.split("/").map((s) => (s.startsWith(":") ? "[^/`?#]+" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const address = path === "" ? /^(base|`\$\{base\}\/?([?#][^`]*)?`)$/ : new RegExp(`^\`\\$\\{base\\}/${segments.join("/")}([?#][^\`]*)?\`$`);
    return !addresses.some((a) => address.test(a));
  });
}

const message = (missing: string[]) =>
  `these pages have no live script that calls designChecks with their address: ${missing.map((p) => `/${p}`).join(", ")}. ` +
  "Call designChecks from the page's live script in test/live/, with the session cookie for a signed-in page, and fail " +
  "the script on what it returns (DESIGN.md; review finding on #22, test/live/sign-in.ts:195).";

const routes = (extra = "") => `export default [\n  route("health", "routes/health.ts"),\n  route("whoami", "routes/whoami.tsx"),\n${extra}] satisfies RouteConfig;`;

test("a page with no design check fails, and passes once its live script checks it", () => {
  const live = ["const design = await designChecks(`${base}/whoami`, cookies);"];
  const added = routes('  route("o/:slug/e/:id", "routes/public.event.tsx"),\n  index("routes/home.tsx"),\n');
  assert.deepEqual(undesigned(added, live), ["o/:slug/e/:id", ""]);
  const fixed = [...live, "await designChecks(`${base}/o/${slug}/e/${event.id}`);", "await designChecks(base);"];
  assert.deepEqual(undesigned(added, fixed), []);
});

test("another address held in a variable, or a route under another path, does not count (review finding on #24)", () => {
  const added = routes('  index("routes/home.tsx"),\n');
  assert.deepEqual(undesigned(added, ["designChecks(whoamiUrl)", "designChecks(`${base}/other/whoami`)"]), ["whoami", ""]);
  assert.deepEqual(undesigned(added, ["designChecks(base)", "designChecks(`${base}/whoami?from=menu`)"]), []);
  assert.deepEqual(undesigned(added, ["designChecks(`${base}/?from=menu`)", "designChecks(`${base}/whoami#top`)"]), []);
  assert.deepEqual(undesigned(added, ['designChecks(base + "/whoami", cookies)']), ["whoami", ""], "base + a path is neither page");
});

test("a check on another page, or a longer address, does not count", () => {
  const added = routes('  route("o/:slug", "routes/org.tsx"),\n');
  assert.deepEqual(undesigned(added, ["designChecks(`${base}/whoami`)", "designChecks(`${base}/o/${slug}/events`)"]), ["o/:slug"]);
});

test("every page in app/routes.ts has a live script that runs the design checks on it", () => {
  const dir = new URL("./live/", import.meta.url);
  const live = readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => readFileSync(new URL(name, dir), "utf8"));
  const app = readFileSync(new URL("../app/routes.ts", import.meta.url), "utf8");
  assert.ok(pages(app).length > 0, "found no page in app/routes.ts, so this check reads nothing");
  const missing = undesigned(app, live);
  assert.deepEqual(missing, [], message(missing));
});
