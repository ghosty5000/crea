import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getPlatformProxy } from "wrangler";
import { batch } from "../app/lib/db.ts";
import { migrate, repo } from "../scripts/live.ts";

// A real local D1, the same one the local runner uses, in a new folder with every migration applied.
const stateDir = mkdtempSync(join(tmpdir(), "crea-batch-test-"));
await migrate(stateDir);
const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
const db = proxy.env.DB;
test.after(async () => {
  await proxy.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

const insertEvent = (id: string) => db.prepare("INSERT INTO proof_events (id, title) VALUES (?, ?)").bind(id, `Event ${id}`);
const insertFiled = (eventId: string) => db.prepare("INSERT INTO proof_history (event_id, what) VALUES (?, 'filed')").bind(eventId);

async function rows(eventId: string): Promise<{ events: number; history: number }> {
  const events = await db.prepare("SELECT count(*) AS n FROM proof_events WHERE id = ?").bind(eventId).first<number>("n");
  const history = await db.prepare("SELECT count(*) AS n FROM proof_history WHERE event_id = ?").bind(eventId).first<number>("n");
  return { events: events ?? 0, history: history ?? 0 };
}

test("a batch of two valid inserts leaves both rows", async () => {
  await batch(db, [insertEvent("a"), insertFiled("a")]);
  assert.deepEqual(await rows("a"), { events: 1, history: 1 });
});

test("a batch whose second insert breaks a UNIQUE rule throws and leaves none of its rows", async () => {
  await insertFiled("taken").run();
  await assert.rejects(batch(db, [insertEvent("b"), insertFiled("taken")]), /UNIQUE constraint failed/);
  assert.deepEqual(await rows("b"), { events: 0, history: 0 });
  assert.deepEqual(await rows("taken"), { events: 0, history: 1 });
});

test("a build has no /proof/batch address", () => {
  // react-router routes reads app/routes.ts with DEV false, as react-router build does.
  const routes = execFileSync(join(repo, "node_modules/.bin/react-router"), ["routes", "--json"], { cwd: repo, encoding: "utf8" });
  assert.match(routes, /"routes\/health\.ts"/);
  assert.doesNotMatch(routes, /proof/);
});
