// DESIGN.md: "Every PR that adds or changes a page calls it from that page's live script." This holds the first half
// by machine: every page route in app/routes.ts has a live script that passes its address to designChecks.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Every call to `name` in the source, read by the TypeScript parser, so comments and quote styles cannot fool it.
function calls(source: string, name: string): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true));
  return found;
}

const literal = (node: ts.Node | undefined) => (node && ts.isStringLiteralLike(node) ? node.text : undefined);

// A route's full address: its own path after the paths of the route() and prefix() calls it sits inside.
function address(call: ts.CallExpression, own: string): string {
  const parts = [own];
  for (let node = call.parent; node; node = node.parent) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["route", "prefix"].includes(node.expression.text)) {
      parts.unshift(literal(node.arguments[0]) ?? "");
    }
  }
  return parts.filter(Boolean).join("/");
}

// A page is a route whose module is a .tsx component; .ts routes answer with data or a redirect. An index page has
// its parent's address.
// shortcut: reads route(), index() and prefix() calls whose paths and modules are literals; a route built another way is not seen.
function pages(routes: string): string[] {
  const named = calls(routes, "route").filter((c) => literal(c.arguments[1])?.endsWith(".tsx") && literal(c.arguments[0]) !== undefined);
  const index = calls(routes, "index").filter((c) => literal(c.arguments[0])?.endsWith(".tsx"));
  return [...named.map((c) => address(c, literal(c.arguments[0]) as string)), ...index.map((c) => address(c, ""))];
}

// The first argument of each designChecks call, as written, when it is one literal or one name, such as `${base}/whoami`.
// An argument built another way, such as base + "/whoami", is not read, so its page counts as unchecked.
const checked = (live: string[]) =>
  live.flatMap((source) =>
    calls(source, "designChecks")
      .map((c) => c.arguments[0])
      .filter((a) => a && (ts.isIdentifier(a) || ts.isStringLiteralLike(a) || ts.isTemplateExpression(a)))
      .map((a) => a.getText()),
  );

// Each live script names the runner's address `base`, so a page's address is `base`, or `${base}` then the whole route
// path, then at most a query or fragment.
function undesigned(routes: string, live: string[]): string[] {
  const addresses = checked(live);
  return pages(routes).filter((path) => {
    // `:slug` in a route matches whatever the script puts in that one segment, such as ${slug}; a segment ending in `?`,
    // such as `:lang?`, may also be left out, as React Router allows.
    const segment = (s: string) => {
      const optional = s.endsWith("?");
      const name = optional ? s.slice(0, -1) : s;
      const one = `/${name.startsWith(":") ? "[^/`?#]+" : name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
      return optional ? `(?:${one})?` : one;
    };
    const segments = path === "" ? [] : path.split("/");
    const template = `\`\\$\\{base\\}${segments.map(segment).join("")}\\/?([?#][^\`]*)?\``;
    // A bare `base` is the root, so it checks a page only when every segment of its route can be left out.
    const address = new RegExp(`^(${segments.every((s) => s.endsWith("?")) ? "base|" : ""}${template})$`);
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

test("a page declared with single quotes is seen, and a commented-out call does not count (review finding on #24)", () => {
  const added = routes("  route('account', 'routes/account.tsx'),\n");
  const live = ["// designChecks(`${base}/account`);\n/* designChecks(`${base}/whoami`) */\nawait designChecks(`${base}/whoami`);"];
  assert.deepEqual(undesigned(added, live), ["account"]);
  assert.deepEqual(undesigned(added, [...live, "await designChecks(`${base}/account`, cookies);"]), []);
});

test("a nested page is checked at its full address, and a nested index page at its parent's (review finding on #24)", () => {
  const nested =
    '  route("account", "routes/account.tsx", [route("settings", "routes/settings.tsx"), index("routes/account-home.tsx")]),\n' +
    '  ...prefix("o/:slug", [route("events", "routes/events.tsx")]),\n';
  const live = ["await designChecks(`${base}/whoami`);", "await designChecks(`${base}/account/settings`);", "await designChecks(base);"];
  assert.deepEqual(undesigned(routes(nested), live), ["account", "o/:slug/events", "account"]);
  const fixed = [...live, "await designChecks(`${base}/account`);", "await designChecks(`${base}/o/${slug}/events`);"];
  assert.deepEqual(undesigned(routes(nested), fixed), []);
});

test("an optional segment may be filled or left out, and a required one may not be left out (review finding on #24)", () => {
  const optional = routes('  ...prefix(":lang?", [route("about", "routes/about.tsx")]),\n  route("o/:slug", "routes/org.tsx"),\n');
  const base = ["await designChecks(`${base}/whoami`);", "await designChecks(`${base}/o/${slug}`);"];
  assert.deepEqual(undesigned(optional, [...base, "await designChecks(`${base}/about`);"]), []);
  assert.deepEqual(undesigned(optional, [...base, "await designChecks(`${base}/${lang}/about`);"]), []);
  assert.deepEqual(undesigned(optional, ["await designChecks(`${base}/whoami`);", "await designChecks(`${base}/o`);", "await designChecks(`${base}/about`);"]), ["o/:slug"]);
  const home = 'export default [...prefix(":lang?", [index("routes/home.tsx")])] satisfies RouteConfig;';
  assert.deepEqual(undesigned(home, ["await designChecks(base);"]), [], "base checks a root reached by leaving :lang? out");
  assert.deepEqual(undesigned(routes('  route("o/:slug", "routes/org.tsx"),\n'), ["designChecks(`${base}/whoami`)", "designChecks(base)"]), ["o/:slug"]);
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
