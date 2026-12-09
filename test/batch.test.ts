import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { batch } from "../app/lib/db.ts";
import { repo } from "../scripts/live.ts";
import { count, eventInserts, freshDatabase, historyInsert, organizationInsert } from "./lib/database.ts";

// m1-03's proof that a batch lands whole or not at all, now on the real tables: an event, its revision and its
// history row, saved together.
const { db, dispose } = await freshDatabase();
test.after(dispose);
await organizationInsert(db, "org-a", "film-club").run();

const filing = (id: string, historyEvent = id): [D1PreparedStatement, ...D1PreparedStatement[]] => {
  const [event, ...rest] = eventInserts(db, { id, organization_id: "org-a", status: "pending_approval", revisions: [{ number: 1, state: "proposed" }] });
  return [event, ...rest, historyInsert(db, "org-a", historyEvent, "proposed")];
};

const rows = async (id: string) => ({
  events: await count(db, "events", "id = ?", id),
  revisions: await count(db, "event_revisions", "event_id = ?", id),
  history: await count(db, "history", "event_id = ?", id),
});

test("a batch of valid writes leaves every row", async () => {
  await batch(db, filing("a"));
  assert.deepEqual(await rows("a"), { events: 1, revisions: 1, history: 1 });
});

test("a batch whose last write breaks a rule throws and leaves none of its rows", async () => {
  // The history row names an event that does not exist, which the foreign key refuses.
  await assert.rejects(batch(db, filing("b", "no-such-event")), /FOREIGN KEY constraint failed/);
  assert.deepEqual(await rows("b"), { events: 0, revisions: 0, history: 0 });
  assert.deepEqual(await rows("a"), { events: 1, revisions: 1, history: 1 });
});

test("a build has no /proof address", () => {
  // react-router routes reads app/routes.ts with DEV false, as react-router build does.
  const routes = execFileSync(join(repo, "node_modules/.bin/react-router"), ["routes", "--json"], { cwd: repo, encoding: "utf8" });
  assert.match(routes, /"routes\/health\.ts"/);
  assert.doesNotMatch(routes, /proof/);
});
