// The two store functions `m1-08-membership-gate` adds: addMemberFromWorkos, which the sign-in callback uses to copy
// one WorkOS membership, and teamsFor, which says where a person lands. The plan's rules: the callback writes a
// membership_changes row for each membership it adds, and it never adds a row for a person whose latest
// membership_changes row in that organization is `removed`; a later `invited` row lets them in again.
// Rows are put in place and read back with plain SQL on a real local D1.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { accessFor, addMemberFromWorkos, Refusal, teamsFor } from "../app/lib/store.ts";
import { changeInsert, count, freshDatabase, memberInsert, organizationInsert, removal } from "./lib/database.ts";

fc.configureGlobal({ includeErrorInReport: true });

const { db, dispose } = await freshDatabase();
test.after(dispose);

const NOW = new Date("2026-12-11T09:30:00.000Z");
let made = 0;
// A new organization that WorkOS knows as `org_<n>`, so tests share one database without sharing rows.
async function team(name = "Film Club", who_must_approve: string | null = "lead"): Promise<{ id: string; slug: string; workos: string }> {
  const n = made++;
  const made_ = { id: `id-${n}`, slug: `team-${n}`, workos: `org_${n}` };
  await db.batch([
    organizationInsert(db, made_.id, made_.slug, name, who_must_approve),
    db.prepare("UPDATE organizations SET workos_org_id = ? WHERE id = ?").bind(made_.workos, made_.id),
  ]);
  return made_;
}
const memberships = (organizationId: string, userId: string) =>
  db.prepare("SELECT organization_id, workos_user_id, role, name, created_at FROM memberships WHERE organization_id = ? AND workos_user_id = ?").bind(organizationId, userId).all();
const changes = async (organizationId: string, userId: string) =>
  (await db.prepare("SELECT action, role, actor_kind, actor_id, at FROM membership_changes WHERE organization_id = ? AND workos_user_id = ? ORDER BY id").bind(organizationId, userId).all()).results;

test("copying a WorkOS membership saves the membership and one membership_changes row, together", async () => {
  const film = await team();
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_lee", role: "lead", name: "Lee Park" }, NOW), "added");
  assert.deepEqual((await memberships(film.id, "user_lee")).results, [
    { organization_id: film.id, workos_user_id: "user_lee", role: "lead", name: "Lee Park", created_at: "2026-12-11T09:30:00.000Z" },
  ]);
  assert.deepEqual(await changes(film.id, "user_lee"), [{ action: "added", role: "lead", actor_kind: "person", actor_id: "user_lee", at: "2026-12-11T09:30:00.000Z" }]);
  // The row is one the gate's read accepts.
  assert.equal((await accessFor(db, "user_lee", film.slug))?.member.role, "lead");
});

test("copying it again changes nothing, whatever role WorkOS now names", async () => {
  const film = await team();
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_lee", role: "member", name: "Lee" }, NOW), "added");
  for (const role of ["member", "lead"] as const) {
    assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_lee", role, name: "Another name" }, new Date("2026-12-12T00:00:00.000Z")), "already_a_member");
  }
  assert.deepEqual((await memberships(film.id, "user_lee")).results.map((r) => [r.role, r.name]), [["member", "Lee"]]);
  assert.equal((await changes(film.id, "user_lee")).length, 1);
});

test("a person whose latest change in that organization is `removed` is not added, and is after a later `invited` row", async () => {
  const film = await team();
  // Removed in D1, as after the operator's remove-member, while WorkOS still holds the membership.
  await db.batch([memberInsert(db, film.id, "user_rex", "member", "Rex"), changeInsert(db, film.id, "user_rex", "added", "member"), ...removal(db, film.id, "user_rex")]);
  for (let signIn = 0; signIn < 2; signIn++) {
    assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_rex", role: "member", name: "Rex" }, NOW), "removed");
    assert.equal(await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", film.id, "user_rex"), 0);
    assert.deepEqual((await changes(film.id, "user_rex")).map((c) => c.action), ["added", "removed"], "a refused copy wrote a membership_changes row");
    assert.equal(await accessFor(db, "user_rex", film.slug), null);
  }
  // The operator invites them again (m1-09-operator-commands writes this row).
  await db.batch([changeInsert(db, film.id, "user_rex", "invited", "member")]);
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_rex", role: "member", name: "Rex" }, NOW), "added");
  assert.equal(await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", film.id, "user_rex"), 1);
  assert.deepEqual((await changes(film.id, "user_rex")).map((c) => c.action), ["added", "removed", "invited", "added"]);
  assert.equal((await accessFor(db, "user_rex", film.slug))?.member.name, "Rex");
});

// Review finding (PR 36, 4893917712): SQLite's trim() strips only spaces, so a removal typed by hand with a tab or a
// line break around it once failed to keep the person out.
test("a hand-typed removal with tabs or line breaks around it still keeps the person out", async () => {
  for (const action of ["\tremoved", "removed\n", " \r\nRemoved\t "]) {
    const film = await team();
    await db.batch([changeInsert(db, film.id, "user_tab", action, null)]);
    assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_tab", role: "member", name: "Tab" }, NOW), "removed", JSON.stringify(action));
    assert.equal(await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", film.id, "user_tab"), 0);
  }
});

// Independent evaluator, P2-1: the WorkOS membership left behind by a removal can still name the old role.
test("a person let back in by an `invited` row gets the role that row names, not the one WorkOS still holds", async () => {
  const film = await team();
  await db.batch([memberInsert(db, film.id, "user_rae", "lead", "Rae"), changeInsert(db, film.id, "user_rae", "added", "lead"), ...removal(db, film.id, "user_rae")]);
  await db.batch([changeInsert(db, film.id, "user_rae", "invited", "member")]);
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_rae", role: "lead", name: "Rae" }, NOW), "added");
  assert.deepEqual((await memberships(film.id, "user_rae")).results.map((r) => r.role), ["member"]);
  assert.deepEqual((await changes(film.id, "user_rae")).at(-1), { action: "added", role: "member", actor_kind: "person", actor_id: "user_rae", at: "2026-12-11T09:30:00.000Z" });
});

// The role an `invited` row names counts only when it is one Crea has. A row with no role, or with one written by
// hand that Crea does not know, lets the person in with the role WorkOS holds, and that role is the one saved.
test("an `invited` row with no role, or a role Crea does not have, lets the person in with the role WorkOS holds", async () => {
  const film = await team();
  const cases: [string | null, "lead" | "member"][] = [[null, "lead"], [null, "member"], ["owner", "lead"], ["owner", "member"], ["", "lead"]];
  for (const [i, [invitedAs, workosRole]] of cases.entries()) {
    const userId = `user_invited_${i}`;
    const said = `invited as ${JSON.stringify(invitedAs)}, ${workosRole} at WorkOS`;
    await db.batch([memberInsert(db, film.id, userId, "member", "Io"), changeInsert(db, film.id, userId, "added", "member"), ...removal(db, film.id, userId), changeInsert(db, film.id, userId, "invited", invitedAs)]);
    assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: userId, role: workosRole, name: "Io" }, NOW), "added", said);
    assert.deepEqual((await memberships(film.id, userId)).results.map((r) => r.role), [workosRole], said);
    assert.deepEqual((await changes(film.id, userId)).at(-1), { action: "added", role: workosRole, actor_kind: "person", actor_id: userId, at: "2026-12-11T09:30:00.000Z" }, said);
    assert.equal((await accessFor(db, userId, film.slug))?.member.role, workosRole, said);
  }
});

// Independent evaluator, P2-2: a removal spelled another way by hand still stands.
test("a removal stands whatever its letter case or spaces", async () => {
  const film = await team();
  for (const [i, spelled] of ["Removed", "REMOVED", " removed", "removed "].entries()) {
    const userId = `user_spelled_${i}`;
    await db.batch([changeInsert(db, film.id, userId, "added", "member"), changeInsert(db, film.id, userId, spelled, null)]);
    assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: userId, role: "member", name: "Someone" }, NOW), "removed", spelled);
  }
});

test("a removal counts only for the person and the organization it names", async () => {
  const [film, tokyo] = [await team("Film Club"), await team("Tokyo Makers")];
  await db.batch([changeInsert(db, film.id, "user_rex", "removed"), changeInsert(db, tokyo.id, "user_kim", "removed")]);
  // Kim was removed from Tokyo Makers, not Film Club. Rex was removed from Film Club, not Tokyo Makers.
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_kim", role: "member", name: "Kim" }, NOW), "added");
  assert.equal(await addMemberFromWorkos(db, tokyo.workos, { workos_user_id: "user_rex", role: "member", name: "Rex" }, NOW), "added");
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "user_rex", role: "member", name: "Rex" }, NOW), "removed");
  assert.equal(await addMemberFromWorkos(db, tokyo.workos, { workos_user_id: "user_kim", role: "member", name: "Kim" }, NOW), "removed");
});

test("for any history of changes, the copy adds the person exactly when their latest change is not `removed`", async () => {
  const action = fc.constantFrom("added", "removed", "invited", "role_changed");
  let person = 0;
  const film = await team();
  await fc.assert(
    fc.asyncProperty(fc.array(action, { maxLength: 6 }), async (history) => {
      const userId = `user_history_${person++}`;
      if (history.length > 0) await db.batch(history.map((a) => changeInsert(db, film.id, userId, a, a === "removed" ? null : "member")));
      const got = await addMemberFromWorkos(db, film.workos, { workos_user_id: userId, role: "member", name: "Someone" }, NOW);
      const want = history.at(-1) === "removed" ? "removed" : "added";
      assert.equal(got, want, `after ${JSON.stringify(history)}`);
      assert.equal(await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", film.id, userId), want === "added" ? 1 : 0);
      assert.equal((await changes(film.id, userId)).length, history.length + (want === "added" ? 1 : 0));
    }),
    { numRuns: 60 },
  );
});

test("a removal that races the copy always wins: the person never ends with a row", async () => {
  const film = await team();
  for (let i = 0; i < 12; i++) {
    const userId = `user_race_${i}`;
    // Invited, so the copy may add them. The operator's removal and the person's sign-in then land together.
    await db.batch([changeInsert(db, film.id, userId, "invited", "member")]);
    const [, copied] = await Promise.all([db.batch(removal(db, film.id, userId)), addMemberFromWorkos(db, film.workos, { workos_user_id: userId, role: "member", name: "Racer" }, NOW)]);
    assert.equal(await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", film.id, userId), 0, `the copy answered ${copied} and left a row after the removal`);
    // Whichever came first, a later sign-in does not bring them back.
    assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: userId, role: "member", name: "Racer" }, NOW), "removed");
  }
});

test("an organization WorkOS names that Crea does not hold gives no membership", async () => {
  const before = [await count(db, "memberships"), await count(db, "membership_changes")];
  // One Crea made with no WorkOS organization yet: its workos_org_id is NULL, which no WorkOS id matches.
  await db.batch([organizationInsert(db, "id-unlinked", "unlinked", "Unlinked")]);
  for (const workosOrgId of ["org_nobody_made", "unlinked", "id-unlinked", "null", "NULL"]) {
    assert.equal(await addMemberFromWorkos(db, workosOrgId, { workos_user_id: "user_lee", role: "lead", name: "Lee" }, NOW), "no_such_team", workosOrgId);
  }
  assert.deepEqual([await count(db, "memberships"), await count(db, "membership_changes")], before);
});

test("what WorkOS sent is checked before anything is saved", async () => {
  const film = await team();
  const before = [await count(db, "memberships"), await count(db, "membership_changes")];
  const good = { workos_user_id: "user_lee", role: "member", name: "Lee" } as const;
  const bad: [string, unknown, unknown][] = [
    ["an empty WorkOS organization id", "", good],
    ["a WorkOS organization id that is not text", 7, good],
    ["a WorkOS organization id over 200 characters", "o".repeat(201), good],
    ["an empty person id", film.workos, { ...good, workos_user_id: "" }],
    ["a person id over 200 characters", film.workos, { ...good, workos_user_id: "u".repeat(201) }],
    ["a role Crea does not have", film.workos, { ...good, role: "owner" }],
    ["WorkOS's admin role", film.workos, { ...good, role: "admin" }],
    ["a role that is not text", film.workos, { ...good, role: null }],
    ["a name that is not text", film.workos, { ...good, name: 7 }],
    ["a name over 200 characters", film.workos, { ...good, name: "n".repeat(201) }],
    ["no membership at all", film.workos, null],
  ];
  for (const [what, workosOrgId, input] of bad) {
    await assert.rejects(addMemberFromWorkos(db, workosOrgId as string, input as never, NOW), Refusal, what);
  }
  assert.deepEqual([await count(db, "memberships"), await count(db, "membership_changes")], before);
  // The longest values that are kept.
  assert.equal(await addMemberFromWorkos(db, film.workos, { workos_user_id: "u".repeat(200), role: "member", name: "n".repeat(200) }, NOW), "added");
});

test("teamsFor lists the teams a person has a row in right now, by name, and nobody else's", async () => {
  const [zine, film, tokyo] = [await team("Zine Circle"), await team("Film Club"), await team("Tokyo Makers")];
  await db.batch([
    memberInsert(db, zine.id, "user_kai", "member", "Kai"),
    memberInsert(db, film.id, "user_kai", "lead", "Kai"),
    memberInsert(db, tokyo.id, "user_yuki", "lead", "Yuki"),
    memberInsert(db, film.id, "user_sam", "member", "Sam"),
  ]);
  assert.deepEqual(await teamsFor(db, "user_kai"), [{ slug: film.slug, name: "Film Club" }, { slug: zine.slug, name: "Zine Circle" }]);
  assert.deepEqual(await teamsFor(db, "user_yuki"), [{ slug: tokyo.slug, name: "Tokyo Makers" }]);
  assert.deepEqual(await teamsFor(db, "user_sam"), [{ slug: film.slug, name: "Film Club" }]);
  assert.deepEqual(await teamsFor(db, "user_nobody"), []);
  for (const notAnId of ["", undefined, null, 7]) assert.deepEqual(await teamsFor(db, notAnId as string), []);

  // Removed from one team, Kai's list loses that team on the next read.
  await db.batch(removal(db, zine.id, "user_kai"));
  assert.deepEqual(await teamsFor(db, "user_kai"), [{ slug: film.slug, name: "Film Club" }]);
});

// CodeRabbit review: a team with no approval policy is a valid team. Its who_must_approve is NULL, the other value
// the list and the gate's read both accept.
test("a team that needs nobody's approval is on the person's list, and the gate's read accepts it", async () => {
  const [open, film] = [await team("Open Mic", null), await team("Film Club")];
  await db.batch([memberInsert(db, open.id, "user_noor", "member", "Noor"), memberInsert(db, film.id, "user_noor", "lead", "Noor")]);
  assert.equal((await db.prepare("SELECT who_must_approve FROM organizations WHERE id = ?").bind(open.id).first<{ who_must_approve: string | null }>())?.who_must_approve, null);
  assert.deepEqual(await teamsFor(db, "user_noor"), [{ slug: film.slug, name: "Film Club" }, { slug: open.slug, name: "Open Mic" }]);
  assert.equal((await accessFor(db, "user_noor", open.slug))?.member.role, "member");
});

test("teamsFor leaves out a team the gate would refuse: a role or an approval policy this release does not know", async () => {
  const [film, odd] = [await team("Film Club"), await team("Odd Policy", "two_leads")];
  const tokyo = await team("Tokyo Makers");
  await db.batch([
    memberInsert(db, film.id, "user_olu", "owner", "Olu"),
    memberInsert(db, odd.id, "user_olu", "lead", "Olu"),
    memberInsert(db, tokyo.id, "user_olu", "member", "Olu"),
  ]);
  assert.deepEqual(await teamsFor(db, "user_olu"), [{ slug: tokyo.slug, name: "Tokyo Makers" }]);
  // The list and the gate's read agree, team by team.
  for (const t of [film, odd, tokyo]) assert.equal((await accessFor(db, "user_olu", t.slug)) !== null, t === tokyo, t.slug);
});
