// The store's reads and its two operator writes, on a real local D1. Rows are put in place with plain SQL
// (test/lib/database.ts), so a read is not proven with a write that shares its mistakes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { accessFor, addMember, createOrganization, databaseAnswers, eventFor, eventsFor, historyFor, isInstant, isTimeZone, newId, publicEvent, Refusal } from "../app/lib/store.ts";
import type { NewOrganization, OrgAccess } from "../app/lib/store.ts";
import { repo } from "../scripts/live.ts";
import { count, eventInserts, freshDatabase, historyInsert, memberInsert, organizationInsert } from "./lib/database.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

await db.batch([
  organizationInsert(db, "org-a", "film-club", "Film Club"),
  organizationInsert(db, "org-b", "tokyo-makers", "Tokyo Makers"),
  memberInsert(db, "org-a", "ana", "lead", "Ana"),
  memberInsert(db, "org-a", "sam", "member", "Sam"),
  memberInsert(db, "org-b", "yuki", "lead", "Yuki"),
  memberInsert(db, "org-b", "ren", "member", "Ren"),
  // A role a newer release might add. This release gives it no access.
  memberInsert(db, "org-a", "pat", "owner", "Pat"),
  ...eventInserts(db, { id: "a-pending", organization_id: "org-a", status: "pending_approval", created_at: "2026-12-01T00:00:00.000Z", revisions: [{ number: 1, state: "proposed", title: "Winter screening" }] }),
  ...eventInserts(db, {
    id: "a-live",
    organization_id: "org-a",
    status: "published",
    published_revision: 1,
    created_at: "2026-12-02T00:00:00.000Z",
    revisions: [
      { number: 1, state: "accepted", title: "Spring screening" },
      { number: 2, state: "proposed", based_on: 1, title: "Spring screening, new room" },
    ],
  }),
  ...eventInserts(db, { id: "a-down", organization_id: "org-a", status: "taken_down", published_revision: 1, created_at: "2026-12-03T00:00:00.000Z", revisions: [{ number: 1, state: "accepted", title: "Cancelled screening" }] }),
  // A status a newer release might add, with an accepted revision behind it.
  ...eventInserts(db, { id: "a-archived", organization_id: "org-a", status: "archived", published_revision: 1, created_at: "2026-12-04T00:00:00.000Z", revisions: [{ number: 1, state: "accepted", title: "Archived screening" }] }),
  ...eventInserts(db, { id: "b-pending", organization_id: "org-b", status: "pending_approval", revisions: [{ number: 1, state: "proposed", title: "Winter screening" }] }),
  ...eventInserts(db, { id: "b-live", organization_id: "org-b", status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted", title: "Solder night" }] }),
  historyInsert(db, "org-a", "a-live", "proposed", 1, "sam"),
  historyInsert(db, "org-a", "a-live", "accepted", 1, "ana"),
  historyInsert(db, "org-b", "b-live", "published", 1, "yuki"),
]);

async function access(userId: string, slug: string): Promise<OrgAccess> {
  const granted = await accessFor(db, userId, slug);
  assert.ok(granted, `${userId} should have access to ${slug}`);
  return granted;
}

test("accessFor gives a member and a lead access to their own team, with their role and the team's settings", async () => {
  const ana = await access("ana", "film-club");
  assert.deepEqual({ ...ana.member }, { workos_user_id: "ana", organization_id: "org-a", role: "lead", name: "Ana" });
  assert.deepEqual({ ...ana.organization }, { id: "org-a", slug: "film-club", name: "Film Club", time_zone: "America/New_York", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 });
  assert.equal((await access("sam", "film-club")).member.role, "member");
});

test("accessFor gives nothing to a stranger, a member of another team, an unknown slug, an unknown role, or a malformed id", async () => {
  assert.equal(await accessFor(db, "nobody", "film-club"), null);
  assert.equal(await accessFor(db, "yuki", "film-club"), null);
  assert.equal(await accessFor(db, "ana", "tokyo-makers"), null);
  assert.equal(await accessFor(db, "ana", "no-such-team"), null);
  assert.equal(await accessFor(db, "pat", "film-club"), null);
  // The slug is not matched as a pattern, and an organization id is not accepted in its place.
  assert.equal(await accessFor(db, "ana", "film-%"), null);
  assert.equal(await accessFor(db, "ana", "org-a"), null);
  for (const bad of ["", null, undefined, 1, {}, ["ana"]] as string[]) {
    assert.equal(await accessFor(db, bad, "film-club"), null);
    assert.equal(await accessFor(db, "ana", bad), null);
  }
});

test("accessFor gives nothing when the team's approval policy is one this release does not know", async () => {
  await db.batch([organizationInsert(db, "org-odd", "odd-policy", "Odd", "board"), memberInsert(db, "org-odd", "ana", "lead")]);
  assert.equal(await accessFor(db, "ana", "odd-policy"), null);
});

test("a removed member has no access on the very next call (finding 3)", async () => {
  await memberInsert(db, "org-b", "temp", "member").run();
  assert.ok(await accessFor(db, "temp", "tokyo-makers"));
  await db.prepare("DELETE FROM memberships WHERE organization_id = 'org-b' AND workos_user_id = 'temp'").run();
  assert.equal(await accessFor(db, "temp", "tokyo-makers"), null);
});

test("an access cannot be changed or pointed at another team after it is made", async () => {
  const ana = await access("ana", "film-club");
  assert.throws(() => Object.assign(ana.organization, { id: "org-b" }), TypeError);
  assert.throws(() => Object.assign(ana, { organization: { id: "org-b" } }), TypeError);
  assert.deepEqual((await eventsFor(ana)).map((e) => e.id).sort(), ["a-archived", "a-down", "a-live", "a-pending"]);
});

test("a read refuses an object that only looks like an access", async () => {
  const ana = await access("ana", "film-club");
  const copies = [{ ...ana }, Object.create(Object.getPrototypeOf(ana), Object.getOwnPropertyDescriptors(ana)), { organization: { id: "org-b" }, member: ana.member }];
  for (const forged of copies as OrgAccess[]) {
    await assert.rejects(eventsFor(forged), TypeError);
    await assert.rejects(eventFor(forged, "b-live"), TypeError);
    await assert.rejects(historyFor(forged, "b-live"), TypeError);
  }
});

test("code that hands a read an organization id or a hand-built object does not pass the type check", () => {
  const dir = mkdtempSync(join(repo, "test/.typecheck-"));
  try {
    const good = 'import { accessFor, eventsFor } from "../../app/lib/store.ts";\nexport async function page(db: D1Database) {\n  const access = await accessFor(db, "ana", "film-club");\n  return access ? eventsFor(access) : [];\n}\n';
    const bad = [
      'import { eventsFor } from "../../app/lib/store.ts";\nexport const events = eventsFor("org-a");\n',
      'import { eventFor } from "../../app/lib/store.ts";\nexport const event = eventFor({ organization: { id: "org-a" } }, "a-live");\n',
      'import { eventsFor } from "../../app/lib/store.ts";\nimport type { Member, Organization } from "../../app/lib/store.ts";\ndeclare const organization: Organization;\ndeclare const member: Member;\nexport const events = eventsFor({ organization, member });\n',
      'import { OrgAccess } from "../../app/lib/store.ts";\nexport const access = new OrgAccess();\n',
    ];
    const check = (source: string) => {
      writeFileSync(join(dir, "probe.ts"), source);
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ extends: "../../tsconfig.json", files: ["probe.ts", "../../worker-configuration.d.ts"], references: [], compilerOptions: { noEmit: true, composite: false, types: ["node"] } }));
      try {
        execFileSync(join(repo, "node_modules/.bin/tsc"), ["-p", dir], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        return "";
      } catch (err) {
        return (err as { stdout: string }).stdout;
      }
    };
    // Only this file's errors count: the config pulls in the Worker's types, whose own file needs Vite to check.
    // worker-configuration.d.ts comes from `npm run typecheck`, which declares D1Database.
    assert.doesNotMatch(check(good), /probe\.ts/);
    for (const source of bad) assert.match(check(source), /probe\.ts\(\d+,\d+\): error TS/, source);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("eventsFor lists only the access's team, newest first, each with its newest revision", async () => {
  const events = await eventsFor(await access("sam", "film-club"));
  assert.deepEqual(events.map((e) => [e.id, e.status, e.published_revision, e.latest.number, e.latest.title]), [
    ["a-archived", "archived", 1, 1, "Archived screening"],
    ["a-down", "taken_down", 1, 1, "Cancelled screening"],
    ["a-live", "published", 1, 2, "Spring screening, new room"],
    ["a-pending", "pending_approval", null, 1, "Winter screening"],
  ]);
  assert.deepEqual((await eventsFor(await access("ren", "tokyo-makers"))).map((e) => e.id).sort(), ["b-live", "b-pending"]);
});

test("eventFor returns the team's own event with every revision in order", async () => {
  const event = await eventFor(await access("ana", "film-club"), "a-live");
  assert.ok(event);
  assert.deepEqual([event.id, event.status, event.published_revision, event.created_by], ["a-live", "published", 1, "author"]);
  assert.deepEqual(event.revisions.map((r) => [r.number, r.state, r.based_on, r.title]), [
    [1, "accepted", null, "Spring screening"],
    [2, "proposed", 1, "Spring screening, new room"],
  ]);
  assert.deepEqual(Object.keys(event.revisions[0]).sort(), ["based_on", "created_at", "created_by", "decided_at", "decided_by", "number", "place", "starts_at", "state", "summary", "time_zone", "title"]);
});

test("eventFor and historyFor return nothing for another team's event, published or not (H1, finding 2)", async () => {
  const ana = await access("ana", "film-club");
  for (const id of ["b-pending", "b-live", "no-such-event", "", "%"]) {
    assert.equal(await eventFor(ana, id), null, id);
    assert.deepEqual(await historyFor(ana, id), [], id);
  }
  const yuki = await access("yuki", "tokyo-makers");
  for (const id of ["a-pending", "a-live", "a-down", "a-archived"]) {
    assert.equal(await eventFor(yuki, id), null, id);
    assert.deepEqual(await historyFor(yuki, id), [], id);
  }
});

test("historyFor returns the team's own rows in order, as facts", async () => {
  const rows = await historyFor(await access("sam", "film-club"), "a-live");
  assert.deepEqual(rows.map((r) => [r.action, r.revision_number, r.actor_kind, r.actor_id]), [
    ["proposed", 1, "person", "sam"],
    ["accepted", 1, "person", "ana"],
  ]);
});

test("publicEvent shows a guest the published revision, and not a newer proposal (hard limit 6)", async () => {
  const event = await publicEvent(db, "film-club", "a-live");
  assert.deepEqual(event, {
    id: "a-live",
    title: "Spring screening",
    starts_at: "2026-12-21T00:00:00.000Z",
    time_zone: "America/New_York",
    place: "Room 1",
    summary: "A summary.",
    organization: { slug: "film-club", name: "Film Club" },
  });
});

test("publicEvent gives nothing for pending, taken down, an unknown status, an unknown id, or the right id under the wrong team", async () => {
  for (const [slug, id] of [["film-club", "a-pending"], ["film-club", "a-down"], ["film-club", "a-archived"], ["film-club", "no-such-event"], ["tokyo-makers", "a-live"], ["film-club", "b-live"], ["no-such-team", "a-live"], ["", "a-live"], ["film-club", ""]]) {
    assert.equal(await publicEvent(db, slug, id), null, `${slug}/${id}`);
  }
});

test("two events with the same title have different ids, and each is found by its own (finding 4)", async () => {
  const [a, b] = [await eventFor(await access("ana", "film-club"), "a-pending"), await eventFor(await access("yuki", "tokyo-makers"), "b-pending")];
  assert.equal(a?.revisions[0].title, "Winter screening");
  assert.equal(b?.revisions[0].title, "Winter screening");
  assert.notEqual(a?.id, b?.id);
});

test("1,000 generated ids are unique and match [a-z0-9]{16}", () => {
  const ids = Array.from({ length: 1000 }, newId);
  assert.equal(new Set(ids).size, 1000);
  for (const id of ids) assert.match(id, /^[a-z0-9]{16}$/);
  // Every character of the alphabet turns up, so none is unreachable.
  assert.equal(new Set(ids.join("")).size, 36);
});

const club: NewOrganization = { slug: "chess-club", name: "Chess Club", time_zone: "Europe/London", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 3 };

test("createOrganization saves a team, and run again returns the same team unchanged", async () => {
  const first = await createOrganization(db, club);
  assert.equal(first.created, true);
  assert.match(first.organization.id, /^[a-z0-9]{16}$/);
  const again = await createOrganization(db, { ...club, name: "Another name" });
  assert.deepEqual(again, { organization: first.organization, created: false });
  assert.equal(await count(db, "organizations", "slug = 'chess-club'"), 1);
});

test("an organization with who_must_approve missing is rejected; null is accepted (R12)", async () => {
  const { who_must_approve: _, ...missing } = { ...club, slug: "no-policy" };
  await assert.rejects(createOrganization(db, missing as NewOrganization), Refusal);
  await assert.rejects(createOrganization(db, { ...club, slug: "no-policy", who_must_approve: undefined } as unknown as NewOrganization), Refusal);
  await assert.rejects(createOrganization(db, { ...club, slug: "no-policy", who_must_approve: "board" } as unknown as NewOrganization), Refusal);
  assert.equal(await count(db, "organizations", "slug = 'no-policy'"), 0);
  const open = await createOrganization(db, { ...club, slug: "open-club", who_must_approve: null });
  assert.equal(open.organization.who_must_approve, null);
  assert.equal(await db.prepare("SELECT who_must_approve FROM organizations WHERE slug = 'open-club'").first("who_must_approve"), null);
});

test("a time zone the platform does not know is rejected (from m1-17)", async () => {
  for (const zone of ["Mars/Olympus", "EST5", "+05:00", "america/new_york", "", null, 5]) {
    await assert.rejects(createOrganization(db, { ...club, slug: "bad-zone", time_zone: zone as string }), /time_zone/, String(zone));
  }
  assert.equal(await count(db, "organizations", "slug = 'bad-zone'"), 0);
  assert.ok(isTimeZone("Asia/Tokyo") && isTimeZone("America/New_York") && isTimeZone("UTC"));
  // Names the platform formats but does not list, such as the newer spelling of a renamed zone (review of #27).
  for (const zone of ["Asia/Kolkata", "Asia/Calcutta", "Asia/Ho_Chi_Minh", "Europe/Kyiv", "America/Argentina/Buenos_Aires"]) assert.ok(isTimeZone(zone), zone);
  for (const zone of Intl.supportedValuesOf("timeZone")) assert.ok(isTimeZone(zone), zone);
  for (const zone of ["EST", "utc", "Asia/tokyo", "Etc/Nowhere", "Asia/Tokyo ", "+05:00"]) assert.ok(!isTimeZone(zone), zone);
  const kolkata = await createOrganization(db, { ...club, slug: "kolkata-club", time_zone: "Asia/Kolkata" });
  assert.equal(kolkata.organization.time_zone, "Asia/Kolkata");
});

test("createOrganization refuses each other malformed field and saves nothing", async () => {
  const bad: Partial<Record<keyof NewOrganization, unknown[]>> = {
    slug: ["", "Film Club", "film_club", "-film", "film-", "a".repeat(41), "o/x", 7],
    name: ["", "   ", "n".repeat(201), 7],
    who_may_propose: ["anyone", "", null],
    minimum_lead_time_days: [-1, 1.5, "3", 366, null],
  };
  const before = await count(db, "organizations");
  for (const [field, values] of Object.entries(bad)) {
    for (const value of values) await assert.rejects(createOrganization(db, { ...club, slug: "unsaved", [field]: value } as NewOrganization), Refusal, `${field}: ${JSON.stringify(value)}`);
  }
  await assert.rejects(createOrganization(db, null as unknown as NewOrganization), Refusal);
  assert.equal(await count(db, "organizations"), before);
});

test("addMember saves the membership and its change row together, and run again changes nothing", async () => {
  const { organization } = await createOrganization(db, club);
  const operator = { kind: "operator", id: "operator" } as const;
  const first = await addMember(db, organization.id, { workos_user_id: "kim", role: "lead", name: "Kim" }, operator);
  assert.deepEqual(first, { member: { workos_user_id: "kim", organization_id: organization.id, role: "lead", name: "Kim" }, created: true });
  const again = await addMember(db, organization.id, { workos_user_id: "kim", role: "member", name: "Kim Again" }, operator);
  assert.deepEqual(again, { member: first.member, created: false });
  const changes = await db.prepare("SELECT workos_user_id, action, role, actor_kind, actor_id FROM membership_changes WHERE organization_id = ?").bind(organization.id).all();
  assert.deepEqual(changes.results, [{ workos_user_id: "kim", action: "added", role: "lead", actor_kind: "operator", actor_id: "operator" }]);
  assert.equal((await access("kim", "chess-club")).member.role, "lead");
});

test("addMember refuses malformed input and an organization that does not exist, and leaves no change row behind", async () => {
  const { organization } = await createOrganization(db, club);
  const operator = { kind: "operator", id: "operator" } as const;
  const before = [await count(db, "memberships"), await count(db, "membership_changes")];
  const lee = { workos_user_id: "lee", role: "member", name: "Lee" } as const;
  await assert.rejects(addMember(db, organization.id, { ...lee, role: "owner" as "lead" }, operator), Refusal);
  await assert.rejects(addMember(db, organization.id, { ...lee, workos_user_id: "" }, operator), Refusal);
  await assert.rejects(addMember(db, organization.id, { ...lee, name: 7 as unknown as string }, operator), Refusal);
  await assert.rejects(addMember(db, organization.id, lee, { kind: "robot" as "person", id: "x" }), Refusal);
  await assert.rejects(addMember(db, organization.id, lee, { kind: "person", id: "" }), Refusal);
  await assert.rejects(addMember(db, "", lee, operator), Refusal);
  await assert.rejects(addMember(db, "no-such-organization", lee, operator), /FOREIGN KEY constraint failed/);
  assert.deepEqual([await count(db, "memberships"), await count(db, "membership_changes")], before);
});

test("isInstant accepts only a real UTC moment in the fixed shape", () => {
  assert.ok(isInstant("2026-12-21T00:00:00.000Z"));
  for (const bad of ["2026-12-20T19:00:00-05:00", "2026-12-21T00:00:00Z", "2026-02-30T00:00:00.000Z", "2026-12-21T24:00:00.000Z", "", null, 0]) assert.equal(isInstant(bad), false, String(bad));
});

test("publicEvent checks the revision's state itself, even if the database's own rule were gone", async () => {
  // The database refuses to let a published revision stop being accepted (test/schema.test.ts). This test drops that
  // rule in its own database, so the store's check is proven on its own and not only through the database's.
  const own = await freshDatabase();
  try {
    await own.db.batch([
      organizationInsert(own.db, "org-a", "film-club"),
      ...eventInserts(own.db, { id: "a-live", organization_id: "org-a", status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted" }] }),
    ]);
    assert.ok(await publicEvent(own.db, "film-club", "a-live"));
    await own.db.exec("DROP TRIGGER event_revisions_published_stays_accepted");
    for (const state of ["proposed", "declined", "replaced", "archived"]) {
      await own.db.prepare("UPDATE event_revisions SET state = ? WHERE event_id = 'a-live'").bind(state).run();
      assert.equal(await publicEvent(own.db, "film-club", "a-live"), null, state);
    }
  } finally {
    await own.dispose();
  }
});

test("databaseAnswers is true on a working database and false, without throwing, on one that fails", async () => {
  assert.equal(await databaseAnswers(db), true);
  const failing = { prepare: () => ({ first: () => Promise.reject(new Error("D1_ERROR: no such database")) }) } as unknown as D1Database;
  assert.equal(await databaseAnswers(failing), false);
  const throwing = { prepare: () => { throw new Error("binding missing"); } } as unknown as D1Database;
  assert.equal(await databaseAnswers(throwing), false);
  const wrong = { prepare: () => ({ first: () => Promise.resolve(null) }) } as unknown as D1Database;
  assert.equal(await databaseAnswers(wrong), false);
});
