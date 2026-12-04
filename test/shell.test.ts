import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { createServer } from "vite";

const repo = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(`${repo}/${path}`, "utf8");

// The rendered top bar, after checking that it holds its five items in order.
async function topBar(t: test.TestContext, pageHasMainAction?: boolean): Promise<string> {
  // Node runs .ts files but not .tsx, so Vite compiles the component, as it does for the app.
  const vite = await createServer({ root: repo, configFile: false, appType: "custom", server: { middlewareMode: true }, logLevel: "silent" });
  t.after(() => vite.close());
  const { Shell } = (await vite.ssrLoadModule("/app/components/Shell.tsx")) as typeof import("../app/components/Shell.tsx");
  const shell = createElement(Shell, {
    organization: { name: "Film Club", slug: "film-club" },
    member: { name: "Ada Lovelace" },
    pageHasMainAction,
    children: "The page",
  });
  const html = renderToString(createElement(MemoryRouter, null, shell));
  const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));

  const at = ["Film Club", ">Events</a>", ">New event</a>", "Ada Lovelace", ">Sign out</button>"].map((item) => bar.indexOf(item));
  assert.ok(at.every((i) => i >= 0), `the top bar misses an item: ${bar}`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  return bar;
}

test("the shell's top bar shows its five items in order and exactly one primary button", async (t) => {
  const bar = await topBar(t);
  assert.equal(bar.match(/btn-primary/g)?.length, 1);
  assert.match(bar, /btn-primary"[^>]*>New event</);
});

test("on a page with its own main action, New event looks like Events and the top bar has no primary", async (t) => {
  const bar = await topBar(t, true);
  assert.doesNotMatch(bar, /btn-primary/);
  const look = (label: string) => bar.match(new RegExp(`class="([^"]*)"[^>]*>${label}</a>`))?.[1];
  assert.ok(look("Events"));
  assert.equal(look("New event"), look("Events"));
});

test("the stylesheet defines every colour in the design document's palette and no font weight above 500", () => {
  const css = read("app/app.css").toLowerCase();
  const section = read("DESIGN.md").match(/^## Palette\n([\s\S]*?)\n## /m)?.[1] ?? "";
  const palette = new Set(section.match(/#[0-9a-f]{6}/gi)?.map((colour) => colour.toLowerCase()));
  assert.equal(palette.size, 16);
  for (const colour of palette) assert.ok(css.includes(`: ${colour};`), `app/app.css does not define ${colour}`);

  const weights = [...css.matchAll(/weight[\w-]*\s*:\s*([^;]+);/g)].map((match) => match[1]);
  assert.ok(weights.length > 0);
  for (const weight of weights) {
    assert.doesNotMatch(weight, /bold/);
    for (const n of weight.match(/\b\d+\b/g) ?? []) assert.ok(Number(n) <= 500, `app/app.css sets a weight of ${n}`);
  }
});
