// What the database refuses by itself, whatever code is running (migrations/0001_base.sql). Every write here goes
// around the store, straight to D1, because these rules must hold even for code that forgets the store.
import assert from "node:assert/strict";
import test from "node:test";
import { AT, count, eventInserts, freshDatabase, historyInsert, memberInsert, organizationInsert, revisionInsert } from "./lib/database.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

await db.batch([
  organizationInsert(db, "org-a", "film-club"),
  organizationInsert(db, "org-b", "tokyo-makers"),
  memberInsert(db, "org-a", "ana", "lead"),
  ...eventInserts(db, { id: "event-a", organization_id: "org-a", status: "pending_approval", revisions: [{ number: 1, state: "proposed" }] }),
  ...eventInserts(db, { id: "event-b", organization_id: "org-b", status: "pending_approval", revisions: [{ number: 1, state: "proposed" }] }),
  ...eventInserts(db, {
    id: "event-live",
    organization_id: "org-a",
    status: "published",
    published_revision: 1,
    revisions: [{ number: 1, state: "accepted" }, { number: 2, state: "proposed", based_on: 1 }],
  }),
  historyInsert(db, "org-a", "event-a", "proposed"),
]);

test("the proof tables of m1-03 are gone and every table of the plan exists", async () => {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name").all<{ name: string }>();
  assert.deepEqual(results.map((r) => r.name), ["event_revisions", "events", "form_tokens", "history", "membership_changes", "memberships", "organizations"]);
});

test("a revision whose organization is not its event's is refused", async () => {
  await assert.rejects(revisionInsert(db, { id: "event-b", organization_id: "org-a" }, { number: 2, state: "proposed" }).run(), /FOREIGN KEY constraint failed/);
  assert.equal(await count(db, "event_revisions", "event_id = 'event-b'"), 1);
});

test("a history row whose organization is not its event's is refused", async () => {
  await assert.rejects(historyInsert(db, "org-a", "event-b", "proposed").run(), /FOREIGN KEY constraint failed/);
  assert.equal(await count(db, "history", "event_id = 'event-b'"), 0);
});

test("a form token whose organization is not its event's, or whose owner is not a member there, is refused", async () => {
  const token = (name: string, organizationId: string, userId: string, eventId: string | null) =>
    db.prepare("INSERT INTO form_tokens (token, organization_id, workos_user_id, expires_at, used_at, event_id) VALUES (?, ?, ?, ?, ?, ?)").bind(name, organizationId, userId, AT, eventId ? AT : null, eventId).run();
  await assert.rejects(token("t1", "org-a", "ana", "event-b"), /FOREIGN KEY constraint failed/);
  await assert.rejects(token("t2", "org-b", "ana", null), /FOREIGN KEY constraint failed/);
  await token("t3", "org-a", "ana", "event-a");
  assert.equal(await count(db, "form_tokens"), 1);
});

test("a removed member's form tokens go with the membership", async () => {
  await db.batch([
    memberInsert(db, "org-b", "ren", "member"),
    db.prepare("INSERT INTO form_tokens (token, organization_id, workos_user_id, expires_at) VALUES ('ren-token', 'org-b', 'ren', ?)").bind(AT),
  ]);
  await db.prepare("DELETE FROM memberships WHERE organization_id = 'org-b' AND workos_user_id = 'ren'").run();
  assert.equal(await count(db, "form_tokens", "token = 'ren-token'"), 0);
});

test("an event cannot be marked published with no published revision", async () => {
  await assert.rejects(db.prepare("UPDATE events SET status = 'published' WHERE id = 'event-a'").run(), /CHECK constraint failed/);
  await assert.rejects(db.prepare("UPDATE events SET published_revision = NULL WHERE id = 'event-live'").run(), /CHECK constraint failed/);
});

test("an event cannot be first saved as already published", async () => {
  await assert.rejects(
    db.prepare("INSERT INTO events (id, organization_id, created_by, status, published_revision, created_at) VALUES ('event-x', 'org-a', 'ana', 'published', 1, ?)").bind(AT).run(),
    /an event is saved with no published revision/,
  );
  assert.equal(await count(db, "events", "id = 'event-x'"), 0);
});

test("only an accepted revision of the same event can be published", async () => {
  const publish = (eventId: string, revision: number) => db.prepare("UPDATE events SET published_revision = ?, status = 'published' WHERE id = ?").bind(revision, eventId).run();
  // Proposed, not accepted.
  await assert.rejects(publish("event-a", 1), /only an accepted revision of this event can be published/);
  await assert.rejects(publish("event-live", 2), /only an accepted revision of this event can be published/);
  // A number no revision of this event has.
  await assert.rejects(publish("event-a", 7), /only an accepted revision of this event can be published/);
  assert.equal(await db.prepare("SELECT published_revision FROM events WHERE id = 'event-live'").first("published_revision"), 1);
});

test("the published revision cannot stop being accepted while the event points at it", async () => {
  for (const state of ["proposed", "declined", "replaced", "archived"]) {
    await assert.rejects(db.prepare("UPDATE event_revisions SET state = ? WHERE event_id = 'event-live' AND number = 1").bind(state).run(), /the published revision stays accepted/);
  }
});

test("a saved revision's content cannot be changed, whichever field", async () => {
  for (const column of ["title", "starts_at", "time_zone", "place", "summary", "created_by", "created_at", "based_on", "number", "event_id", "organization_id"]) {
    await assert.rejects(
      db.prepare(`UPDATE event_revisions SET ${column} = ${column} WHERE event_id = 'event-live' AND number = 1`).run(),
      /a saved revision's content never changes/,
      column,
    );
  }
  // Its state can change: a proposal is accepted or declined.
  await db.prepare("UPDATE event_revisions SET state = 'declined', decided_by = 'ana', decided_at = ? WHERE event_id = 'event-live' AND number = 2").bind(AT).run();
});

test("a decision is recorded once", async () => {
  await assert.rejects(db.prepare("UPDATE event_revisions SET decided_by = 'someone-else' WHERE event_id = 'event-live' AND number = 1").run(), /already decided/);
});

test("an accepted revision names who accepted it, and a decision has both its person and its time", async () => {
  await assert.rejects(revisionInsert(db, { id: "event-a", organization_id: "org-a" }, { number: 2, state: "accepted", decided_by: null }).run(), /CHECK constraint failed/);
  await assert.rejects(db.prepare("UPDATE event_revisions SET decided_by = 'ana' WHERE event_id = 'event-a' AND number = 1").run(), /CHECK constraint failed/);
});

test("an event never moves to another organization", async () => {
  await assert.rejects(db.prepare("UPDATE events SET organization_id = 'org-b' WHERE id = 'event-a'").run(), /never change/);
  await assert.rejects(db.prepare("UPDATE events SET created_by = 'someone-else' WHERE id = 'event-a'").run(), /never change/);
});

test("a history row and a membership-change row are never changed", async () => {
  await assert.rejects(db.prepare("UPDATE history SET action = 'accepted' WHERE event_id = 'event-a'").run(), /a history row is never changed/);
  await db.prepare("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES ('org-a', 'ana', 'added', 'lead', 'operator', 'operator', ?)").bind(AT).run();
  await assert.rejects(db.prepare("UPDATE membership_changes SET role = 'member'").run(), /a membership-change row is never changed/);
});

test("one person has one membership in one organization, and can be in two organizations", async () => {
  await assert.rejects(memberInsert(db, "org-a", "ana", "member").run(), /UNIQUE constraint failed/);
  await memberInsert(db, "org-b", "ana", "member").run();
  assert.equal(await count(db, "memberships", "workos_user_id = 'ana'"), 2);
});

test("a time that is not a UTC moment in the fixed shape is refused", async () => {
  for (const startsAt of ["2026-12-20T19:00:00-05:00", "2026-12-21T00:00:00Z", "2026-12-21 00:00:00.000Z", "tomorrow", ""]) {
    await assert.rejects(revisionInsert(db, { id: "event-a", organization_id: "org-a" }, { number: 2, state: "proposed", starts_at: startsAt }).run(), /CHECK constraint failed/, startsAt);
  }
});

test("a column holds only its declared type", async () => {
  await assert.rejects(
    db.prepare("INSERT INTO organizations (id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, created_at) VALUES ('org-c', 'c', 'C', 'UTC', 'members', NULL, 'soon', ?)").bind(AT).run(),
    /cannot store TEXT value in INTEGER column/,
  );
  // A number given for a text column is saved as text, never as a number, so an id is always a string when read.
  await db.prepare("INSERT INTO memberships (organization_id, workos_user_id, role, name, created_at) VALUES ('org-b', 1, 'lead', 'One', ?)").bind(AT).run();
  assert.equal(await db.prepare("SELECT typeof(workos_user_id) AS t FROM memberships WHERE name = 'One'").first("t"), "text");
});

test("an event with history cannot be deleted out from under it", async () => {
  await assert.rejects(db.prepare("DELETE FROM events WHERE id = 'event-a'").run(), /FOREIGN KEY constraint failed/);
});

// INSERT OR REPLACE removes the old row and saves a new one, and no UPDATE rule sees that (review of #27).
test("a saved event, revision, history row or membership-change row cannot be replaced by INSERT OR REPLACE", async () => {
  const replaced = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).run();
  await assert.rejects(
    replaced("INSERT OR REPLACE INTO events (id, organization_id, created_by, status, created_at) VALUES ('event-a', 'org-a', 'someone-else', 'pending_approval', ?)", AT),
    /an event is never replaced/,
  );
  await assert.rejects(
    replaced(
      `INSERT OR REPLACE INTO event_revisions (organization_id, event_id, number, state, title, starts_at, time_zone, place, summary, created_by, created_at)
       VALUES ('org-a', 'event-live', 1, 'proposed', 'Rewritten after guests saw it', ?, 'UTC', 'Elsewhere', '', 'someone-else', ?)`,
      AT,
      AT,
    ),
    /a saved revision is never replaced/,
  );
  assert.equal(await db.prepare("SELECT state FROM event_revisions WHERE event_id = 'event-live' AND number = 1").first("state"), "accepted");
  assert.notEqual(await db.prepare("SELECT title FROM event_revisions WHERE event_id = 'event-live' AND number = 1").first("title"), "Rewritten after guests saw it");

  const historyId = await db.prepare("SELECT id FROM history WHERE event_id = 'event-a'").first<number>("id");
  await assert.rejects(
    replaced("INSERT OR REPLACE INTO history (id, organization_id, event_id, action, actor_kind, actor_id, at) VALUES (?, 'org-a', 'event-a', 'accepted', 'person', 'someone-else', ?)", historyId, AT),
    /a history row is never replaced/,
  );
  assert.equal(await db.prepare("SELECT action FROM history WHERE id = ?").bind(historyId).first("action"), "proposed");

  await replaced("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES ('org-a', 'ana', 'added', 'lead', 'operator', 'operator', ?)", AT);
  const changeId = await db.prepare("SELECT max(id) AS id FROM membership_changes").first<number>("id");
  await assert.rejects(
    replaced("INSERT OR REPLACE INTO membership_changes (id, organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES (?, 'org-a', 'ana', 'removed', NULL, 'operator', 'operator', ?)", changeId, AT),
    /a membership-change row is never replaced/,
  );
  assert.equal(await db.prepare("SELECT action FROM membership_changes WHERE id = ?").bind(changeId).first("action"), "added");
});

test("a new revision, history row and membership-change row are still saved", async () => {
  const before = { revisions: await count(db, "event_revisions", "event_id = 'event-a'"), history: await count(db, "history", "event_id = 'event-a'") };
  const next = before.revisions + 1;
  await revisionInsert(db, { id: "event-a", organization_id: "org-a" }, { number: next, state: "proposed", based_on: 1 }).run();
  await historyInsert(db, "org-a", "event-a", "proposed").run();
  assert.equal(await count(db, "event_revisions", "event_id = 'event-a'"), next);
  assert.equal(await count(db, "history", "event_id = 'event-a'"), before.history + 1);
});

test("a saved revision, a history row and a membership-change row are never deleted", async () => {
  await assert.rejects(db.prepare("DELETE FROM event_revisions WHERE event_id = 'event-live' AND number = 2").run(), /a saved revision is never deleted/);
  await assert.rejects(db.prepare("DELETE FROM history WHERE event_id = 'event-a'").run(), /a history row is never deleted/);
  await db.prepare("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES ('org-a', 'ana', 'added', 'lead', 'operator', 'operator', ?)").bind(AT).run();
  await assert.rejects(db.prepare("DELETE FROM membership_changes").run(), /a membership-change row is never deleted/);
});
