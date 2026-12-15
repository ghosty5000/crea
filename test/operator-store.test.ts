// The store's operator functions (app/lib/store.ts, m1-09-operator-commands), each branch on a real local D1. Rows
// are put in place with plain SQL, around the store, so a read is never proven with the write it depends on.
import assert from "node:assert/strict";
import test from "node:test";
import { accessFor, addMemberFromWorkos, latestChange, linkWorkosOrganization, newFormToken, operatorAccess, recordInvite, Refusal, removeMember, takeDown } from "../app/lib/store.ts";
import { changeInsert, count, eventInserts, freshDatabase, memberInsert, organizationInsert } from "./lib/database.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

const NOW = new Date("2026-12-11T09:30:00.000Z");
let made = 0;
async function team() {
  const n = made++;
  const t = { id: `op-${n}`, slug: `op-team-${n}` };
  await db.batch([organizationInsert(db, t.id, t.slug)]);
  const access = await operatorAccess(db, t.slug);
  assert.ok(access);
  return { ...t, access };
}
const actions = async (organizationId: string, userId: string) =>
  (await db.prepare("SELECT action, role, actor_kind, actor_id FROM membership_changes WHERE organization_id = ? AND workos_user_id = ? ORDER BY id").bind(organizationId, userId).all()).results;

test("operatorAccess names the organization by slug, with its WorkOS id, and gives null for an unknown or empty slug", async () => {
  const t = await team();
  assert.equal(t.access.organization.id, t.id);
  assert.equal(t.access.organization.workos_org_id, null);
  assert.equal(await operatorAccess(db, "no-such-team"), null);
  assert.equal(await operatorAccess(db, ""), null);
  // It is frozen, and it is not an OrgAccess: it carries no member.
  assert.ok(Object.isFrozen(t.access));
  assert.equal("member" in t.access, false);
});

test("linkWorkosOrganization saves the id once, accepts the same id again, and refuses another", async () => {
  const t = await team();
  assert.equal(await linkWorkosOrganization(t.access, "org_one"), "linked");
  assert.equal(await linkWorkosOrganization(t.access, "org_one"), "already_linked");
  await assert.rejects(linkWorkosOrganization(t.access, "org_two"), (err) => err instanceof Refusal && /already linked to WorkOS organization org_one/.test(err.message));
  await assert.rejects(linkWorkosOrganization(t.access, ""), Refusal);
  assert.equal(await db.prepare("SELECT workos_org_id FROM organizations WHERE id = ?").bind(t.id).first("workos_org_id"), "org_one");
});

test("recordInvite writes an invited row only after a removal, or to change the role of an earlier invited row", async () => {
  const t = await team();
  // Never removed: nothing to write.
  assert.equal(await recordInvite(t.access, "user_new", "member", "operator", NOW), "not_removed");
  // A member now: nothing to write.
  await db.batch([memberInsert(db, t.id, "user_on", "lead")]);
  assert.equal(await recordInvite(t.access, "user_on", "member", "operator", NOW), "member");
  // Removed, with the action spelled as a hand-written row might spell it.
  await db.batch([changeInsert(db, t.id, "user_back", "added", "lead"), changeInsert(db, t.id, "user_back", " Removed ")]);
  assert.equal(await recordInvite(t.access, "user_back", "member", "operator", NOW), "invited");
  assert.equal(await recordInvite(t.access, "user_back", "member", "operator", NOW), "already_invited");
  assert.equal(await recordInvite(t.access, "user_back", "lead", "operator", NOW), "invited");
  assert.deepEqual((await actions(t.id, "user_back")).slice(2), [
    { action: "invited", role: "member", actor_kind: "operator", actor_id: "operator" },
    { action: "invited", role: "lead", actor_kind: "operator", actor_id: "operator" },
  ]);
  assert.deepEqual(await latestChange(t.access, "user_back"), { action: "invited", role: "lead" });
  assert.equal(await count(db, "membership_changes", "organization_id = ? AND workos_user_id IN ('user_new', 'user_on')", t.id), 0);
  await assert.rejects(recordInvite(t.access, "user_back", "admin" as "lead", "operator", NOW), Refusal);
  await assert.rejects(recordInvite(t.access, "", "lead", "operator", NOW), Refusal);
  await assert.rejects(recordInvite(t.access, "user_back", "lead", "", NOW), Refusal);
});

// Codex on #37 (4923619989): SQLite's trim() takes off only spaces. The callback (addMemberFromWorkos) also takes off
// tabs and line breaks, so the operator's reads and writes must match an action the same way.
test("a removal typed by hand with tabs or line breaks around it is a removal to recordInvite, latestChange and removeMember", async () => {
  for (const [i, action] of ["\tremoved\n", "removed\r\n", " \r\nRemoved\t "].entries()) {
    const t = await team();
    const userId = `user_tab_${i}`;
    await db.batch([changeInsert(db, t.id, userId, action)]);
    assert.deepEqual(await latestChange(t.access, userId), { action: "removed", role: null }, JSON.stringify(action));
    // Already removed, so a second removal writes no second row.
    assert.deepEqual(await removeMember(t.access, userId, "operator", NOW), { deleted: false, recorded: false }, JSON.stringify(action));
    assert.equal(await recordInvite(t.access, userId, "member", "operator", NOW), "invited", JSON.stringify(action));
    // And the callback, reading the same rows, now lets them in.
    await db.prepare("UPDATE organizations SET workos_org_id = ? WHERE id = ?").bind(`org_tab_${i}`, t.id).run();
    assert.equal(await addMemberFromWorkos(db, `org_tab_${i}`, { workos_user_id: userId, role: "lead", name: "Tab" }, NOW), "added");
    assert.equal((await accessFor(db, userId, t.slug))?.member.role, "member");
  }
  // An `invited` row typed the same way is read as one too: the same role again writes nothing.
  const t = await team();
  await db.batch([changeInsert(db, t.id, "user_inv", "removed"), changeInsert(db, t.id, "user_inv", "\tinvited\n", "member")]);
  assert.equal(await recordInvite(t.access, "user_inv", "member", "operator", NOW), "already_invited");
  assert.equal(await recordInvite(t.access, "user_inv", "lead", "operator", NOW), "invited");
});

test("removeMember deletes the row and records the removal in one batch, takes the person's form tokens with it, and changes nothing the second time", async () => {
  const t = await team();
  await db.batch([memberInsert(db, t.id, "user_rex", "member"), changeInsert(db, t.id, "user_rex", "added", "member")]);
  const rex = await accessFor(db, "user_rex", t.slug);
  assert.ok(rex);
  await newFormToken(rex, NOW);
  assert.deepEqual(await removeMember(t.access, "user_rex", "operator", NOW), { deleted: true, recorded: true });
  assert.equal(await accessFor(db, "user_rex", t.slug), null);
  assert.equal(await count(db, "form_tokens", "organization_id = ? AND workos_user_id = ?", t.id, "user_rex"), 0);
  assert.deepEqual((await actions(t.id, "user_rex")).at(-1), { action: "removed", role: null, actor_kind: "operator", actor_id: "operator" });
  assert.deepEqual(await removeMember(t.access, "user_rex", "operator", NOW), { deleted: false, recorded: false });
  assert.equal((await actions(t.id, "user_rex")).length, 2);
});

test("removeMember records a removal for a person with no row, so the callback never adds them, and only once", async () => {
  const t = await team();
  await db.prepare("UPDATE organizations SET workos_org_id = ? WHERE id = ?").bind(`org_${t.id}`, t.id).run();
  assert.deepEqual(await removeMember(t.access, "user_pending", "operator", NOW), { deleted: false, recorded: true });
  assert.deepEqual(await removeMember(t.access, "user_pending", "operator", NOW), { deleted: false, recorded: false });
  assert.equal(await addMemberFromWorkos(db, `org_${t.id}`, { workos_user_id: "user_pending", role: "member", name: "P" }, NOW), "removed");
  // A removal after an invited row is recorded again.
  await db.batch([changeInsert(db, t.id, "user_pending", "invited", "member")]);
  assert.deepEqual(await removeMember(t.access, "user_pending", "operator", NOW), { deleted: false, recorded: true });
});

test("removeMember stays inside its organization", async () => {
  const [a, b] = [await team(), await team()];
  await db.batch([memberInsert(db, a.id, "user_both", "member"), memberInsert(db, b.id, "user_both", "member")]);
  await removeMember(a.access, "user_both", "operator", NOW);
  assert.equal(await accessFor(db, "user_both", a.slug), null);
  assert.ok(await accessFor(db, "user_both", b.slug));
  assert.equal(await count(db, "membership_changes", "organization_id = ? AND workos_user_id = 'user_both'", b.id), 0);
});

test("takeDown sets taken_down with one history row, leaves an event already down alone, and does not reach another organization's event", async () => {
  const [a, b] = [await team(), await team()];
  await db.batch([
    ...eventInserts(db, { id: "ev-op-1", organization_id: a.id, status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted" }] }),
    ...eventInserts(db, { id: "ev-op-2", organization_id: a.id, status: "pending_approval", revisions: [{ number: 1, state: "proposed" }] }),
  ]);
  assert.equal(await takeDown(b.access, "ev-op-1", "operator", NOW), "not_found");
  assert.equal(await db.prepare("SELECT status FROM events WHERE id = 'ev-op-1'").first("status"), "published");
  assert.equal(await takeDown(a.access, "ev-op-1", "operator", NOW), "taken_down");
  assert.equal(await takeDown(a.access, "ev-op-1", "operator", NOW), "already_taken_down");
  assert.equal(await count(db, "history", "event_id = 'ev-op-1'"), 1);
  // A proposal can be taken down too.
  assert.equal(await takeDown(a.access, "ev-op-2", "operator", NOW), "taken_down");
  assert.equal(await db.prepare("SELECT status FROM events WHERE id = 'ev-op-2'").first("status"), "taken_down");
  assert.equal(await takeDown(a.access, "", "operator", NOW), "not_found");
  assert.equal(await takeDown(a.access, "x".repeat(65), "operator", NOW), "not_found");
  await assert.rejects(takeDown(a.access, "ev-op-2", "", NOW), Refusal);
});

test("removeMember records the removal when it deletes a row, even if the latest change already says removed", async () => {
  const t = await team();
  // A row put back by hand after a removal.
  await db.batch([changeInsert(db, t.id, "user_hand", "removed"), memberInsert(db, t.id, "user_hand", "member")]);
  const hand = await accessFor(db, "user_hand", t.slug);
  assert.ok(hand);
  await newFormToken(hand, NOW);
  assert.deepEqual(await removeMember(t.access, "user_hand", "operator", NOW), { deleted: true, recorded: true });
  assert.deepEqual((await actions(t.id, "user_hand")).map((c) => c.action), ["removed", "removed"]);
});
