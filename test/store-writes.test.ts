// The store's writes on a real local D1: fileEvent, approveEvent and form tokens (m1-07-store-writes). Rows the store
// has no write for yet (a second revision, a take-down) are put in place with plain SQL from test/lib/database.ts.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { accessFor, approveEvent, eventFor, fileEvent, FORM_TOKEN_MINUTES, historyFor, newFormToken, publicEvent, Refusal } from "../app/lib/store.ts";
import type { NewEvent, OrgAccess } from "../app/lib/store.ts";
import { count, freshDatabase, memberInsert, organizationInsert, revisionInsert } from "./lib/database.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

await db.batch([
  organizationInsert(db, "org-a", "film-club", "Film Club"),
  organizationInsert(db, "org-b", "tokyo-makers", "Tokyo Makers"),
  organizationInsert(db, "org-open", "open-club", "Open Club", null),
  memberInsert(db, "org-a", "ana", "lead", "Ana"),
  memberInsert(db, "org-a", "lee", "lead", "Lee"),
  memberInsert(db, "org-a", "sam", "member", "Sam"),
  memberInsert(db, "org-b", "yuki", "lead", "Yuki"),
  memberInsert(db, "org-b", "ren", "member", "Ren"),
  memberInsert(db, "org-open", "omar", "member", "Omar"),
]);

const NOW = new Date("2026-12-11T12:00:00.000Z");
const input: NewEvent = { title: "Winter screening", starts_at: "2026-12-21T00:00:00.000Z", place: "Student center room 1", summary: "One public screening." };

async function access(userId: string, slug: string, database = db): Promise<OrgAccess> {
  const granted = await accessFor(database, userId, slug);
  assert.ok(granted, `${userId} should have access to ${slug}`);
  return granted;
}

async function fileAs(who: OrgAccess, fields: NewEvent = input, now = NOW) {
  const filed = await fileEvent(who, fields, await newFormToken(who, now), now);
  assert.ok(filed.ok, `the filing should be saved: ${JSON.stringify(filed)}`);
  return filed;
}

const rowsOf = async (eventId: string) => ({
  events: await count(db, "events", "id = ?", eventId),
  revisions: await count(db, "event_revisions", "event_id = ?", eventId),
  history: await count(db, "history", "event_id = ?", eventId),
});

test("a member's filing writes exactly one event, one proposed revision and one proposed history row, with created_by set (H1)", async () => {
  const sam = await access("sam", "film-club");
  const filed = await fileAs(sam);
  assert.deepEqual(filed, { ok: true, id: filed.id, status: "pending_approval", replay: false });
  assert.deepEqual(await rowsOf(filed.id), { events: 1, revisions: 1, history: 1 });
  const event = await eventFor(sam, filed.id);
  assert.ok(event);
  assert.deepEqual([event.status, event.published_revision, event.created_by], ["pending_approval", null, "sam"]);
  assert.deepEqual(
    event.revisions.map((r) => [r.number, r.state, r.based_on, r.title, r.time_zone, r.created_by, r.decided_by]),
    [[1, "proposed", null, "Winter screening", "America/New_York", "sam", null]],
  );
  assert.deepEqual((await historyFor(sam, filed.id)).map((h) => [h.action, h.revision_number, h.actor_kind, h.actor_id, h.at]), [["proposed", 1, "person", "sam", NOW.toISOString()]]);
  assert.equal(await publicEvent(db, "film-club", filed.id), null);
});

test("an approval writes exactly one more history row and makes the event public", async () => {
  const filed = await fileAs(await access("sam", "film-club"));
  const ana = await access("ana", "film-club");
  const later = new Date(NOW.getTime() + 60_000);
  assert.deepEqual(await approveEvent(ana, filed.id, 1, later), { ok: true, status: "published", published_revision: 1, replay: false });
  assert.deepEqual(await rowsOf(filed.id), { events: 1, revisions: 1, history: 2 });
  const event = await eventFor(ana, filed.id);
  assert.ok(event);
  assert.deepEqual([event.status, event.published_revision], ["published", 1]);
  assert.deepEqual([event.revisions[0].state, event.revisions[0].decided_by, event.revisions[0].decided_at], ["accepted", "ana", later.toISOString()]);
  assert.deepEqual((await historyFor(ana, filed.id)).map((h) => [h.action, h.actor_id]), [["proposed", "sam"], ["accepted", "ana"]]);
  assert.equal((await publicEvent(db, "film-club", filed.id))?.title, "Winter screening");
});

test("a second approve of the same revision gives the same answer and writes nothing", async () => {
  const filed = await fileAs(await access("sam", "film-club"));
  await approveEvent(await access("ana", "film-club"), filed.id, 1, NOW);
  assert.deepEqual(await approveEvent(await access("lee", "film-club"), filed.id, 1, NOW), { ok: true, status: "published", published_revision: 1, replay: true });
  assert.deepEqual(await rowsOf(filed.id), { events: 1, revisions: 1, history: 2 });
  assert.equal((await eventFor(await access("ana", "film-club"), filed.id))?.revisions[0].decided_by, "ana");
});

test("a lead's own filing, and a member's under a null policy, publish at once with one published history row and nothing else", async () => {
  for (const [who, slug] of [["ana", "film-club"], ["omar", "open-club"]]) {
    const filer = await access(who, slug);
    const filed = await fileAs(filer);
    assert.equal(filed.status, "published");
    assert.deepEqual(await rowsOf(filed.id), { events: 1, revisions: 1, history: 1 });
    assert.deepEqual((await historyFor(filer, filed.id)).map((h) => [h.action, h.revision_number, h.actor_id]), [["published", 1, who]]);
    const event = await eventFor(filer, filed.id);
    assert.deepEqual([event?.status, event?.published_revision, event?.revisions[0].state, event?.revisions[0].decided_by], ["published", 1, "accepted", who]);
    assert.equal((await publicEvent(db, slug, filed.id))?.id, filed.id);
  }
});

// A database whose history insert fails, as a disk error or a rule broken on the last statement would. Everything
// else goes to the real database, so the failure happens inside D1's own batch.
function failingHistory(real: D1Database): D1Database {
  return new Proxy(real, {
    get(target, key) {
      if (key === "prepare") {
        return (sql: string) => {
          if (!/INSERT INTO history/.test(sql)) return target.prepare(sql);
          const broken = target.prepare("INSERT INTO history (organization_id, event_id, action, actor_kind, actor_id, at) VALUES ('none', 'none', 'proposed', 'person', 'x', 'not a time')");
          return { bind: () => broken } as unknown as D1PreparedStatement;
        };
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

// who_may_propose (docs/plan-fixes.md, m1-07: "leads" means members may not file). Each team here is made for this
// test, so the counts are its own.
test("where only leads may propose, a member's filing is refused and writes nothing, and a lead's publishes at once", async () => {
  await db.batch([
    organizationInsert(db, "org-leads", "leads-only", "Leads Only", "lead", "leads"),
    organizationInsert(db, "org-leads-open", "leads-only-open", "Leads Only Open", null, "leads"),
    memberInsert(db, "org-leads", "lena", "lead", "Lena"),
    memberInsert(db, "org-leads", "milo", "member", "Milo"),
    memberInsert(db, "org-leads-open", "lars", "lead", "Lars"),
    memberInsert(db, "org-leads-open", "mina", "member", "Mina"),
  ]);
  for (const [slug, org, member, lead] of [["leads-only", "org-leads", "milo", "lena"], ["leads-only-open", "org-leads-open", "mina", "lars"]] as const) {
    const who = await access(member, slug);
    const token = await newFormToken(who, NOW);
    assert.deepEqual(await fileEvent(who, input, token, NOW), { ok: false, reason: "not_allowed" });
    // Nothing was written, and the token is still unused: it was never looked at.
    assert.deepEqual([await count(db, "events", "organization_id = ?", org), await count(db, "event_revisions", "organization_id = ?", org), await count(db, "history", "organization_id = ?", org)], [0, 0, 0]);
    assert.equal(await count(db, "form_tokens", "token = ? AND used_at IS NULL AND event_id IS NULL", token), 1);
    // A second try with the same token is refused the same way.
    assert.deepEqual(await fileEvent(who, input, token, NOW), { ok: false, reason: "not_allowed" });
    const filed = await fileAs(await access(lead, slug));
    assert.equal(filed.status, "published");
    assert.deepEqual([await count(db, "events", "organization_id = ?", org), await count(db, "events", "organization_id = ? AND created_by = ?", org, lead)], [1, 1]);
    assert.equal((await publicEvent(db, slug, filed.id))?.title, "Winter screening");
  }
});

test("a who_may_propose this release does not know lets nobody file, not even a lead", async () => {
  await db.batch([organizationInsert(db, "org-board", "board-only", "Board Only", null, "board"), memberInsert(db, "org-board", "bea", "lead", "Bea"), memberInsert(db, "org-board", "ben", "member", "Ben")]);
  for (const person of ["bea", "ben"]) {
    const who = await access(person, "board-only");
    assert.deepEqual(await fileEvent(who, input, await newFormToken(who, NOW), NOW), { ok: false, reason: "not_allowed" });
  }
  assert.equal(await count(db, "events", "organization_id = 'org-board'"), 0);
});

test("a filing whose history insert fails leaves no event, no revision, no history row and an unused token", async () => {
  const broken = failingHistory(db);
  const sam = await access("sam", "film-club", broken);
  const before = { events: await count(db, "events"), revisions: await count(db, "event_revisions"), history: await count(db, "history") };
  const token = await newFormToken(sam, NOW);
  await assert.rejects(fileEvent(sam, { ...input, title: "Never saved" }, token, NOW));
  assert.deepEqual({ events: await count(db, "events"), revisions: await count(db, "event_revisions"), history: await count(db, "history") }, before);
  assert.equal(await count(db, "event_revisions", "title = 'Never saved'"), 0);
  assert.equal(await count(db, "form_tokens", "token = ? AND used_at IS NULL AND event_id IS NULL", token), 1);
  // The same token still works once the database does.
  const filed = await fileEvent(await access("sam", "film-club"), { ...input, title: "Saved on retry" }, token, NOW);
  assert.equal(filed.ok, true);
});

test("an approval whose history insert fails leaves the event and its revision as they were", async () => {
  const filed = await fileAs(await access("sam", "film-club"));
  const ana = await access("ana", "film-club", failingHistory(db));
  await assert.rejects(approveEvent(ana, filed.id, 1, NOW));
  const event = await eventFor(await access("ana", "film-club"), filed.id);
  assert.deepEqual([event?.status, event?.published_revision, event?.revisions[0].state, event?.revisions[0].decided_by], ["pending_approval", null, "proposed", null]);
  assert.deepEqual(await rowsOf(filed.id), { events: 1, revisions: 1, history: 1 });
});

test("the same form token submitted twice yields one event, and the second submit is told which", async () => {
  const sam = await access("sam", "film-club");
  const token = await newFormToken(sam, NOW);
  const first = await fileEvent(sam, input, token, NOW);
  const second = await fileEvent(sam, { ...input, title: "A different title" }, token, NOW);
  assert.ok(first.ok && second.ok);
  assert.equal(second.id, first.id);
  assert.equal(second.replay, true);
  assert.equal(await count(db, "event_revisions", "title = 'A different title'"), 0);
});

test("two submits of one form at the same moment save one event", async () => {
  const sam = await access("sam", "film-club");
  const token = await newFormToken(sam, NOW);
  const before = await count(db, "events");
  const results = await Promise.all(Array.from({ length: 8 }, () => fileEvent(sam, input, token, NOW)));
  assert.equal(await count(db, "events"), before + 1);
  const ids = new Set(results.map((r) => (r.ok ? r.id : r.reason)));
  assert.equal(ids.size, 1, JSON.stringify(results));
  assert.equal(results.filter((r) => r.ok && !r.replay).length, 1);
});

test("a form token lasts one hour, and an expired one is refused", async () => {
  const sam = await access("sam", "film-club");
  const token = await newFormToken(sam, NOW);
  const almost = new Date(NOW.getTime() + FORM_TOKEN_MINUTES * 60_000 - 1);
  const after = new Date(NOW.getTime() + FORM_TOKEN_MINUTES * 60_000);
  assert.equal(FORM_TOKEN_MINUTES, 60);
  assert.deepEqual(await fileEvent(sam, input, token, after), { ok: false, reason: "expired" });
  assert.equal((await fileEvent(sam, input, token, almost)).ok, true);
});

test("another person's token, another team's token, an unknown token and a malformed one are refused", async () => {
  const sam = await access("sam", "film-club");
  const samsToken = await newFormToken(sam, NOW);
  const before = await count(db, "events");
  assert.deepEqual(await fileEvent(await access("ana", "film-club"), input, samsToken, NOW), { ok: false, reason: "token" });
  // Ren is in another team. His own token is refused in Film Club, and Sam's in Tokyo Makers.
  const ren = await access("ren", "tokyo-makers");
  assert.deepEqual(await fileEvent(ren, input, samsToken, NOW), { ok: false, reason: "token" });
  const rensToken = await newFormToken(ren, NOW);
  assert.deepEqual(await fileEvent(sam, input, rensToken, NOW), { ok: false, reason: "token" });
  for (const bad of ["no-such-token", "", "x".repeat(65), null, 7] as string[]) {
    assert.deepEqual(await fileEvent(sam, input, bad, NOW), { ok: false, reason: "token" });
  }
  assert.equal(await count(db, "events"), before);
  // A refused token can still be used by its own person.
  assert.equal((await fileEvent(sam, input, samsToken, NOW)).ok, true);
});

test("a used token never shows another team's event, even to its own holder", async () => {
  const sam = await access("sam", "film-club");
  const token = await newFormToken(sam, NOW);
  const filed = await fileEvent(sam, input, token, NOW);
  assert.ok(filed.ok);
  assert.deepEqual(await fileEvent(await access("yuki", "tokyo-makers"), input, token, NOW), { ok: false, reason: "token" });
});

test("fields that are missing, too long, of the wrong type, or a time that is not one UTC moment are refused before anything is saved", async () => {
  const sam = await access("sam", "film-club");
  const token = await newFormToken(sam, NOW);
  const bad: Record<string, unknown>[] = [
    { title: "" },
    { title: "   " },
    { title: "x".repeat(201) },
    { title: 5 },
    { starts_at: "2026-12-20T19:00:00-05:00" },
    { starts_at: "2026-02-30T00:00:00.000Z" },
    { starts_at: "tomorrow" },
    { place: "x".repeat(201) },
    { summary: "x".repeat(5001) },
    { title: "\u0000\u0007\t" },
    { summary: undefined },
    { time_zone: "EST" },
    { time_zone: "Mars/Olympus" },
  ];
  const before = await count(db, "events");
  for (const change of bad) await assert.rejects(fileEvent(sam, { ...input, ...change } as NewEvent, token, NOW), Refusal, JSON.stringify(change));
  assert.equal(await count(db, "events"), before);
  // Text at the limits is kept whole, counted in characters, not bytes.
  const filed = await fileEvent(sam, { ...input, title: "é".repeat(200), place: "", summary: "語".repeat(5000), time_zone: "Asia/Tokyo" }, token, NOW);
  assert.ok(filed.ok);
  const saved = (await eventFor(sam, filed.id))?.revisions[0];
  assert.deepEqual([saved?.title, saved?.time_zone], ["é".repeat(200), "Asia/Tokyo"]);
});

test("what the form sends beyond its fields cannot set the status, state, author or team", async () => {
  const sam = await access("sam", "film-club");
  const smuggled = { ...input, status: "published", state: "accepted", decided_by: "sam", created_by: "ana", organization_id: "org-b", id: "chosen-id" } as NewEvent;
  const filed = await fileAs(sam, smuggled);
  assert.notEqual(filed.id, "chosen-id");
  const event = await eventFor(sam, filed.id);
  assert.deepEqual([event?.status, event?.created_by, event?.revisions[0].state, event?.revisions[0].decided_by], ["pending_approval", "sam", "proposed", null]);
});

test("a member cannot approve, and a lead of another team finds no such event", async () => {
  const filed = await fileAs(await access("sam", "film-club"));
  assert.deepEqual(await approveEvent(await access("sam", "film-club"), filed.id, 1, NOW), { ok: false, reason: "not_allowed" });
  assert.deepEqual(await approveEvent(await access("yuki", "tokyo-makers"), filed.id, 1, NOW), { ok: false, reason: "not_found" });
  assert.deepEqual(await rowsOf(filed.id), { events: 1, revisions: 1, history: 1 });
});

test("approving a revision that does not exist, or with a malformed number or id, finds nothing", async () => {
  const filed = await fileAs(await access("sam", "film-club"));
  const ana = await access("ana", "film-club");
  for (const [id, number] of [[filed.id, 2], [filed.id, 0], [filed.id, 1.5], ["", 1], ["no-such-event", 1]] as [string, number][]) {
    assert.deepEqual(await approveEvent(ana, id, number, NOW), { ok: false, reason: "not_found" });
  }
});

// A published event with a second revision proposed from the first, the way a change to a live page will be saved.
async function liveWithChange(basedOn: number | null = 1) {
  const filed = await fileAs(await access("ana", "film-club"));
  await revisionInsert(db, { id: filed.id, organization_id: "org-a" }, { number: 2, state: "proposed", based_on: basedOn, title: "Winter screening, new room", decided_by: null }).run();
  return filed.id;
}

test("approving a change to a published event points the event at it, marks the old revision replaced, and writes one history row", async () => {
  const id = await liveWithChange();
  const lee = await access("lee", "film-club");
  assert.deepEqual(await approveEvent(lee, id, 2, NOW), { ok: true, status: "published", published_revision: 2, replay: false });
  const event = await eventFor(lee, id);
  assert.deepEqual(event?.revisions.map((r) => [r.number, r.state, r.decided_by]), [[1, "replaced", "ana"], [2, "accepted", "lee"]]);
  assert.equal(event?.published_revision, 2);
  assert.deepEqual((await historyFor(lee, id)).map((h) => [h.action, h.revision_number]), [["published", 1], ["accepted", 2]]);
  assert.equal((await publicEvent(db, "film-club", id))?.title, "Winter screening, new room");
});

test("approving a revision that is not proposed, or one written from an older published revision, is refused", async () => {
  const ana = await access("ana", "film-club");
  // Declined: not proposed.
  const declinedOn = await liveWithChange();
  await db.prepare("UPDATE event_revisions SET state = 'declined', decided_by = 'lee', decided_at = ? WHERE event_id = ? AND number = 2").bind(NOW.toISOString(), declinedOn).run();
  assert.deepEqual(await approveEvent(ana, declinedOn, 2, NOW), { ok: false, reason: "stale" });
  // Revisions 2 and 3 were both written from 1. Once 2 is accepted, 3 was written from a page nobody sees any more.
  const id = await liveWithChange();
  await revisionInsert(db, { id, organization_id: "org-a" }, { number: 3, state: "proposed", based_on: 1, title: "Written from revision 1", decided_by: null }).run();
  assert.equal((await approveEvent(ana, id, 2, NOW)).ok, true);
  assert.deepEqual(await approveEvent(ana, id, 3, NOW), { ok: false, reason: "stale" });
  // And revision 1, replaced now, cannot be approved back.
  assert.deepEqual(await approveEvent(ana, id, 1, NOW), { ok: false, reason: "stale" });
  const event = await eventFor(ana, id);
  assert.deepEqual([event?.published_revision, event?.revisions.map((r) => r.state)], [2, ["replaced", "accepted", "proposed"]]);
  assert.equal(await count(db, "history", "event_id = ? AND action = 'accepted'", id), 1);
});

test("approving never brings back an event the operator took down", async () => {
  const id = await liveWithChange();
  await db.prepare("UPDATE events SET status = 'taken_down' WHERE id = ?").bind(id).run();
  assert.deepEqual(await approveEvent(await access("ana", "film-club"), id, 2, NOW), { ok: false, reason: "stale" });
  assert.equal(await publicEvent(db, "film-club", id), null);
  const pending = await fileAs(await access("sam", "film-club"));
  await db.prepare("UPDATE events SET status = 'taken_down' WHERE id = ?").bind(pending.id).run();
  assert.deepEqual(await approveEvent(await access("ana", "film-club"), pending.id, 1, NOW), { ok: false, reason: "stale" });
  assert.equal(await count(db, "history", "event_id = ? AND action = 'accepted'", pending.id), 0);
});

test("two leads approving two changes of one event at the same moment: one wins, and the other writes nothing", async () => {
  const id = await liveWithChange();
  await revisionInsert(db, { id, organization_id: "org-a" }, { number: 3, state: "proposed", based_on: 1, title: "The other change", decided_by: null }).run();
  const [ana, lee] = [await access("ana", "film-club"), await access("lee", "film-club")];
  const results = await Promise.all([approveEvent(ana, id, 2, NOW), approveEvent(lee, id, 3, NOW)]);
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
  assert.equal(await count(db, "history", "event_id = ? AND action = 'accepted'", id), 1);
  assert.equal(await count(db, "event_revisions", "event_id = ? AND state = 'accepted'", id), 1);
});

test("one lead's racing double click, in the same millisecond, writes one history row and both clicks are told it worked", async () => {
  // Found by the independent evaluator on this PR: the losing request wrote a second accepted row and was told stale.
  for (const id of [(await fileAs(await access("sam", "film-club"))).id, await liveWithChange()]) {
    const number = (await eventFor(await access("ana", "film-club"), id))?.revisions.length ?? 0;
    const lee = await access("lee", "film-club");
    const results = await Promise.all(Array.from({ length: 4 }, () => approveEvent(lee, id, number, NOW)));
    assert.equal(await count(db, "history", "event_id = ? AND action = 'accepted'", id), 1);
    assert.deepEqual(results.map((r) => r.ok), [true, true, true, true], JSON.stringify(results));
    assert.equal(results.filter((r) => r.ok && !r.replay).length, 1);
  }
});

// The property: whatever people do, in whatever order, the store's writes keep hard limits 5 and 6.
const TEAMS = [
  { slug: "film-club", id: "org-a", people: ["ana", "lee", "sam"] },
  { slug: "tokyo-makers", id: "org-b", people: ["yuki", "ren"] },
  { slug: "open-club", id: "org-open", people: ["omar"] },
];
const step = fc.oneof(
  fc.record({ kind: fc.constant("file" as const), team: fc.nat({ max: 2 }), person: fc.nat(), title: fc.string({ minLength: 1, maxLength: 20 }).filter((t) => t.trim() !== "") }),
  fc.record({ kind: fc.constant("approve" as const), team: fc.nat({ max: 2 }), person: fc.nat(), pick: fc.nat(), revision: fc.integer({ min: 1, max: 3 }) }),
);

test("property: after any sequence of filings and approvals, every published event points at its own accepted revision and no row names another team", async () => {
  const ids: string[] = [];
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12 }), async (steps) => {
      for (const s of steps) {
        const team = TEAMS[s.team];
        const who = await access(team.people[s.person % team.people.length], team.slug);
        if (s.kind === "file") {
          const filed = await fileEvent(who, { ...input, title: s.title }, await newFormToken(who, NOW), NOW);
          if (filed.ok) ids.push(filed.id);
        } else if (ids.length > 0) {
          // Any event, of any team: approving another team's must find nothing.
          const id = ids[s.pick % ids.length];
          const before = await count(db, "history", "event_id = ?", id);
          const result = await approveEvent(who, id, s.revision, NOW);
          const owner = await db.prepare("SELECT organization_id FROM events WHERE id = ?").bind(id).first<string>("organization_id");
          if (owner !== team.id) assert.deepEqual(result, { ok: false, reason: "not_found" });
          assert.equal(await count(db, "history", "event_id = ?", id), before + (result.ok && !result.replay ? 1 : 0));
        }
      }
      // Every published event points at an accepted revision of its own.
      const badPointers = await count(
        db,
        "events e",
        "e.status = 'published' AND NOT EXISTS (SELECT 1 FROM event_revisions r WHERE r.event_id = e.id AND r.organization_id = e.organization_id AND r.number = e.published_revision AND r.state = 'accepted')",
      );
      assert.equal(badPointers, 0);
      // No revision, history row or token names a team other than its event's.
      assert.equal(await count(db, "event_revisions r", "r.organization_id <> (SELECT organization_id FROM events WHERE id = r.event_id)"), 0);
      assert.equal(await count(db, "history h", "h.organization_id <> (SELECT organization_id FROM events WHERE id = h.event_id)"), 0);
      assert.equal(await count(db, "form_tokens t", "t.event_id IS NOT NULL AND t.organization_id <> (SELECT organization_id FROM events WHERE id = t.event_id)"), 0);
      // At most one accepted revision per event, and the public page shows exactly the one the event points at.
      assert.equal(await count(db, "(SELECT event_id FROM event_revisions WHERE state = 'accepted' GROUP BY event_id HAVING count(*) > 1)"), 0);
      // Every event so far: what a guest sees is every field of the revision the event points at, or nothing.
      for (const id of ids) {
        const row = await db
          .prepare(
            `SELECT o.slug, o.name, e.status, r.title, r.starts_at, r.time_zone, r.place, r.summary FROM events e JOIN organizations o ON o.id = e.organization_id
             LEFT JOIN event_revisions r ON r.event_id = e.id AND r.number = e.published_revision WHERE e.id = ?`,
          )
          .bind(id)
          .first<{ slug: string; name: string; status: string; title: string | null; starts_at: string; time_zone: string; place: string; summary: string }>();
        assert.ok(row);
        const expected = row.status === "published" ? { id, title: row.title, starts_at: row.starts_at, time_zone: row.time_zone, place: row.place, summary: row.summary, organization: { slug: row.slug, name: row.name } } : null;
        assert.deepEqual(await publicEvent(db, row.slug, id), expected);
        for (const other of TEAMS.filter((t) => t.slug !== row.slug)) assert.equal(await publicEvent(db, other.slug, id), null);
      }
    }),
    { numRuns: 40 },
  );
});
