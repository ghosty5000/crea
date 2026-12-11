// GET /health through its real route module ("m1-22a-health-and-logs" in PLAN-m1.md): it runs one read against D1
// and reports `database: "ok"`, or answers 503 and names the database.
import assert from "node:assert/strict";
import test from "node:test";
import { freshDatabase } from "./lib/database.ts";
import { routeModules } from "./lib/route-modules.ts";
import type { Bindings } from "./lib/route-modules.ts";

Object.assign(globalThis, { __CREA_RELEASE__: "test-release" });
const { db, dispose } = await freshDatabase();
const bindings: Bindings = { DB: db, WORKOS_API_KEY: "not-a-key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: "x".repeat(32) };
const modules = await routeModules(bindings);
const health = (await modules.load("routes/health.ts")) as { loader: () => Promise<Response>; databaseUp: (db: D1Database | undefined, deadlineMs?: number) => Promise<boolean> };
test.after(async () => {
  await modules.close();
  await dispose();
});

async function ask(database: D1Database | undefined): Promise<{ status: number; body: unknown; cacheControl: string | null }> {
  bindings.DB = database as D1Database;
  try {
    const res = await health.loader();
    return { status: res.status, body: await res.json(), cacheControl: res.headers.get("Cache-Control") };
  } finally {
    bindings.DB = db;
  }
}

test("the health loader answers ok with the release and the database field", async () => {
  const res = await ask(db);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, release: "test-release", database: "ok" });
  assert.equal(res.cacheControl, "no-store");
});

test("with the database unbound, /health answers 503 and names the database", async () => {
  const res = await ask(undefined);
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { ok: false, release: "test-release", database: "unreachable" });
  assert.equal(res.cacheControl, "no-store");
});

test("with a database whose read fails, /health answers 503 and names the database", async () => {
  const failing = new Proxy(db, {
    get: (target, key) => (key === "prepare" ? () => ({ first: () => Promise.reject(new Error("D1_ERROR: no such table")) }) : Reflect.get(target, key)),
  });
  const res = await ask(failing);
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { ok: false, release: "test-release", database: "unreachable" });
});

test("a database read that never answers counts as down once the deadline passes", { timeout: 10_000 }, async () => {
  const hanging = { prepare: () => ({ first: () => new Promise(() => {}) }) } as unknown as D1Database;
  const started = Date.now();
  assert.equal(await health.databaseUp(hanging, 50), false);
  assert.ok(Date.now() - started < 2_000);
  assert.equal(await health.databaseUp(db, 5_000), true);
});

test("a database with none of Crea's tables is down: the read is of a real table, not SELECT 1", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { getPlatformProxy } = await import("wrangler");
  const stateDir = mkdtempSync(join(tmpdir(), "crea-test-empty-db-"));
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
  try {
    const res = await ask(proxy.env.DB);
    assert.equal(res.status, 503);
    assert.deepEqual(res.body, { ok: false, release: "test-release", database: "unreachable" });
  } finally {
    await proxy.dispose();
    rmSync(stateDir, { recursive: true, force: true });
  }
});
