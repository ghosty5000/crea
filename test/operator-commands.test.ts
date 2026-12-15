// The operator's four commands (scripts/ops/), run in this process over a real local D1 and the WorkOS stand-in
// (test/lib/workos-stand-in.ts), through the same WorkOS client the commands use for real. The expected outcomes come
// from "m1-09-operator-commands" in PLAN-m1.md: each command run twice ends in the same state as once; remove-member
// deletes the D1 row first, leaves no row when WorkOS fails, says the WorkOS step needs a retry, and the callback does
// not add the person back; take-down makes isPublic false and writes one history row; and an invite after a removal
// writes the `invited` row and sets the role at WorkOS too (docs/plan-fixes.md, m1-08's last line).
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import fc from "fast-check";
import { isPublic } from "../app/lib/rules.ts";
import { accessFor, addMember, addMemberFromWorkos, eventFor, fileEvent, newFormToken, publicEvent } from "../app/lib/store.ts";
import { type Done, type Ops, run } from "../scripts/ops/command.ts";
import { COMMANDS } from "../scripts/ops/ops.ts";
import { workos } from "../scripts/ops/workos.ts";
import { changeInsert, count, freshDatabase } from "./lib/database.ts";
import { driveTeam } from "./live/lib/operator-store.ts";
import { startWorkosStandIn } from "./lib/workos-stand-in.ts";

fc.configureGlobal({ includeErrorInReport: true });

const { db, dispose } = await freshDatabase();
const standIn = await startWorkosStandIn();
test.after(async () => {
  await standIn.close();
  await dispose();
});

const NOW = new Date("2026-12-11T09:30:00.000Z");
let said: string[] = [];
const ops: Ops = { db, workos: () => workos(standIn.key, standIn.url), actor: "operator", now: () => NOW, say: (line) => said.push(line) };
async function ops_(command: string, ...args: string[]): Promise<Done & { said: string[] }> {
  said = [];
  const done = await COMMANDS[command](ops, args);
  return { ...done, said };
}

const TABLES = ["organizations", "memberships", "membership_changes", "events", "event_revisions", "history", "form_tokens"];
// Every row of every table, in a fixed order, and everything WorkOS holds.
async function everything(): Promise<string> {
  const rows: Record<string, unknown[]> = {};
  for (const table of TABLES) rows[table] = (await db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results;
  return JSON.stringify({ rows, workos: standIn.snapshot() });
}

let made = 0;
// A new team, made by create-team, with its WorkOS organization's id.
async function team(): Promise<{ slug: string; id: string; workos: string }> {
  const slug = `club-${made++}`;
  const done = await ops_("create-team", `Club ${slug}`, slug, "America/New_York");
  assert.equal(done.ok, true, JSON.stringify(done));
  const row = await db.prepare("SELECT id, workos_org_id FROM organizations WHERE slug = ?").bind(slug).first<{ id: string; workos_org_id: string }>();
  assert.ok(row?.workos_org_id);
  return { slug, id: row.id, workos: row.workos_org_id };
}
const changes = async (organizationId: string, userId: string) =>
  (await db.prepare("SELECT action, role, actor_kind, actor_id FROM membership_changes WHERE organization_id = ? AND workos_user_id = ? ORDER BY id").bind(organizationId, userId).all()).results;
// What the sign-in callback does with the WorkOS memberships a person holds in this team.
async function signIn(club: { workos: string }, userId: string, name: string) {
  const held = standIn.memberships.filter((m) => m.user_id === userId && m.organization_id === club.workos && m.status === "active");
  const done = [];
  for (const m of held) done.push(await addMemberFromWorkos(db, club.workos, { workos_user_id: userId, role: m.role as "lead" | "member", name }, NOW));
  return done;
}

test("create-team makes the D1 row and the WorkOS organization and links them; run again it changes nothing", async () => {
  const first = await ops_("create-team", "Film Club", "film-club", "America/New_York");
  assert.equal(first.ok, true, JSON.stringify(first));
  const row = await db.prepare("SELECT name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, workos_org_id FROM organizations WHERE slug = 'film-club'").first();
  const org = standIn.organizations.find((o) => o.name === "Film Club");
  assert.ok(org);
  assert.deepEqual(row, { name: "Film Club", time_zone: "America/New_York", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0, workos_org_id: org.id });
  assert.match(first.said.join("\n"), /made team film-club/);
  assert.match(first.said.join("\n"), new RegExp(`linked team film-club to WorkOS organization ${org.id}`));
  const before = await everything();
  const second = await ops_("create-team", "Film Club", "film-club", "America/New_York");
  assert.equal(second.ok, true);
  assert.equal(await everything(), before);
  assert.match(second.said.join("\n"), /already in the database/);
  assert.match(second.said.join("\n"), /already linked/);
});

test("create-team refuses a zone the platform does not know, and makes nothing", async () => {
  const before = await everything();
  const done = await ops_("create-team", "Moon Club", "moon-club", "Moon/Base");
  assert.equal(done.ok, false);
  assert.match(done.ok ? "" : done.error, /time_zone/);
  assert.equal(await everything(), before);
});

test("create-team after a WorkOS failure keeps the D1 row, says to run again, and the second run links one organization", async () => {
  standIn.failing.add("POST /organizations");
  const failed = await ops_("create-team", "Chess Club", "chess-club", "Europe/London");
  standIn.failing.clear();
  assert.equal(failed.ok, false);
  assert.ok(!failed.ok && failed.retry && failed.next === "npm run ops -- create-team 'Chess Club' chess-club Europe/London", JSON.stringify(failed));
  assert.equal(await db.prepare("SELECT workos_org_id FROM organizations WHERE slug = 'chess-club'").first("workos_org_id"), null);
  assert.equal(standIn.organizations.filter((o) => o.name === "Chess Club").length, 0);
  const again = await ops_("create-team", "Chess Club", "chess-club", "Europe/London");
  assert.equal(again.ok, true);
  assert.equal(standIn.organizations.filter((o) => o.name === "Chess Club").length, 1);
  assert.equal(await db.prepare("SELECT workos_org_id FROM organizations WHERE slug = 'chess-club'").first("workos_org_id"), standIn.organizations.find((o) => o.name === "Chess Club")?.id);
});

test("create-team finds the WorkOS organization an earlier run made but did not link, and makes no second one", async () => {
  // As when the link step failed after WorkOS made the organization.
  const done = await ops_("create-team", "Go Club", "go-club", "Asia/Tokyo");
  assert.equal(done.ok, true);
  const orgId = standIn.organizations.find((o) => o.name === "Go Club")?.id;
  await db.prepare("UPDATE organizations SET workos_org_id = NULL WHERE slug = 'go-club'").run();
  const again = await ops_("create-team", "Go Club", "go-club", "Asia/Tokyo");
  assert.equal(again.ok, true);
  assert.equal(standIn.organizations.filter((o) => o.name === "Go Club").length, 1);
  assert.match(again.said.join("\n"), /found WorkOS organization/);
  assert.equal(await db.prepare("SELECT workos_org_id FROM organizations WHERE slug = 'go-club'").first("workos_org_id"), orgId);
});

test("invite sends one WorkOS invitation that expires in 7 days; run again it sends nothing; accepting it puts the person on the team", async () => {
  const club = await team();
  const first = await ops_("invite", club.slug, "new@example.com", "member");
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(standIn.sent.filter((s) => s.email === "new@example.com"), [{ email: "new@example.com", organization_id: club.workos, role_slug: "member" }]);
  const invitation = standIn.invitations.find((i) => i.email === "new@example.com");
  assert.ok(invitation);
  const days = (Date.parse(invitation.expires_at) - Date.now()) / 86_400_000;
  assert.ok(days > 6.99 && days <= 7, `the invitation expires in ${days} days`);
  const before = await everything();
  const second = await ops_("invite", club.slug, "new@example.com", "member");
  assert.equal(second.ok, true);
  assert.equal(await everything(), before);
  assert.match(second.said.join("\n"), /already has a pending invitation/);
  // The person sets a password on WorkOS's page, then signs in.
  const userId = standIn.accept(invitation.id);
  assert.deepEqual(await signIn(club, userId, "New Person"), ["added"]);
  assert.equal((await accessFor(db, userId, club.slug))?.member.role, "member");
});

test("invite with another role revokes the pending invitation and sends one with the new role", async () => {
  const club = await team();
  await ops_("invite", club.slug, "lee@example.com", "member");
  const done = await ops_("invite", club.slug, "lee@example.com", "lead");
  assert.equal(done.ok, true);
  assert.deepEqual(
    standIn.invitations.filter((i) => i.email === "lee@example.com").map((i) => [i.role_slug, i.state]),
    [
      ["member", "revoked"],
      ["lead", "pending"],
    ],
  );
});

test("invite refuses a role other than lead or member, an address that is not an email, and a team with no WorkOS organization", async () => {
  const club = await team();
  for (const [args, pattern] of [
    [[club.slug, "a@example.com", "admin"], /lead or member/],
    [[club.slug, "not-an-email", "member"], /not an email address/],
    [["no-such-team", "a@example.com", "member"], /there is no team/],
  ] as const) {
    const before = await everything();
    const done = await ops_("invite", ...args);
    assert.equal(done.ok, false);
    assert.match(done.ok ? "" : done.error, pattern);
    assert.equal(await everything(), before);
  }
  await db.prepare("INSERT INTO organizations (id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, created_at) VALUES ('unlinked', 'unlinked', 'Unlinked', 'UTC', 'members', 'lead', 0, ?)").bind(NOW.toISOString()).run();
  const unlinked = await ops_("invite", "unlinked", "a@example.com", "member");
  assert.ok(!unlinked.ok && /no WorkOS organization/.test(unlinked.error) && unlinked.next.includes("create-team"), JSON.stringify(unlinked));
});

test("invite of a person already on the team sends nothing and writes nothing", async () => {
  const club = await team();
  const userId = standIn.addUser("on@example.com");
  await addMember(db, club.id, { workos_user_id: userId, role: "lead", name: "On" }, { kind: "operator", id: "test" }, NOW);
  const before = await everything();
  const done = await ops_("invite", club.slug, "on@example.com", "member");
  assert.equal(done.ok, true);
  assert.equal(await everything(), before);
  assert.match(done.said.join("\n"), /already on team/);
});

test("remove-member deletes the D1 row first, then the WorkOS membership, and revokes a pending invitation; run again it changes nothing", async () => {
  const club = await team();
  await ops_("invite", club.slug, "rex@example.com", "member");
  const userId = standIn.accept(standIn.invitations.find((i) => i.email === "rex@example.com")?.id ?? "");
  await signIn(club, userId, "Rex");
  // A second invitation, still pending, which a removal must not leave open.
  await ops_("invite", club.slug, "rex2@example.com", "member");
  standIn.requests.length = 0;
  // A WorkOS client that, at each call that changes something at WorkOS, notes what D1 holds for Rex at that moment.
  const seen: string[] = [];
  const d1 = async () => `${await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", club.id, userId)} rows, latest ${(await changes(club.id, userId)).at(-1)?.action}`;
  const watching: Ops = {
    ...ops,
    workos: () => {
      const real = workos(standIn.key, standIn.url);
      return {
        ...real,
        deleteMembership: async (id) => (seen.push(`delete membership: ${await d1()}`), real.deleteMembership(id)),
        revokeInvitation: async (id) => (seen.push(`revoke invitation: ${await d1()}`), real.revokeInvitation(id)),
      };
    },
  };
  const done = await COMMANDS["remove-member"](watching, [club.slug, "rex@example.com"]);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(await accessFor(db, userId, club.slug), null);
  assert.deepEqual((await changes(club.id, userId)).map((c) => c.action), ["added", "removed"]);
  assert.equal(standIn.memberships.filter((m) => m.user_id === userId).length, 0);
  assert.ok(standIn.requests.some((r) => r.startsWith("DELETE /user_management/organization_memberships/")));
  // The D1 step came before any WorkOS step that changes something: when WorkOS was asked to delete the membership, D1
  // already held no row for Rex and a `removed` row.
  assert.deepEqual(seen, ["delete membership: 0 rows, latest removed"]);
  const before = await everything();
  const again = await ops_("remove-member", club.slug, "rex@example.com");
  assert.equal(again.ok, true);
  assert.equal(await everything(), before);
  assert.match(again.said.join("\n"), /already removed/);
  // Removing the person who was only invited revokes the invitation.
  const invited = await ops_("remove-member", club.slug, "rex2@example.com");
  assert.equal(invited.ok, true);
  assert.deepEqual(standIn.invitations.filter((i) => i.email === "rex2@example.com").map((i) => i.state), ["revoked"]);
});

test("remove-member leaves no row when WorkOS fails, says the WorkOS step needs a retry, and the callback does not add the person back", async () => {
  const club = await team();
  await ops_("invite", club.slug, "sam@example.com", "lead");
  const userId = standIn.accept(standIn.invitations.find((i) => i.email === "sam@example.com")?.id ?? "");
  await signIn(club, userId, "Sam");
  assert.ok(await accessFor(db, userId, club.slug));
  standIn.failing.add("DELETE /user_management/organization_memberships");
  const failed = await ops_("remove-member", club.slug, "sam@example.com");
  standIn.failing.clear();
  assert.equal(failed.ok, false);
  assert.ok(!failed.ok && failed.retry && /needs a retry/.test(failed.error) && failed.next === `npm run ops -- remove-member ${club.slug} sam@example.com`, JSON.stringify(failed));
  assert.equal(await count(db, "memberships", "organization_id = ? AND workos_user_id = ?", club.id, userId), 0);
  // WorkOS still holds the membership, so the person can still sign in to WorkOS, and the callback adds no row.
  assert.equal(standIn.memberships.filter((m) => m.user_id === userId && m.status === "active").length, 1);
  assert.deepEqual(await signIn(club, userId, "Sam"), ["removed"]);
  assert.equal(await accessFor(db, userId, club.slug), null);
  assert.deepEqual((await changes(club.id, userId)).at(-1)?.action, "removed");
  // The retry finishes the WorkOS step.
  const retried = await ops_("remove-member", club.slug, "sam@example.com");
  assert.equal(retried.ok, true);
  assert.equal(standIn.memberships.filter((m) => m.user_id === userId).length, 0);
});

// A person invited who has not signed up yet has no WorkOS user, so D1 has no id to write a `removed` row under: only
// revoking the invitation keeps them out. When that fails, the command must not say they cannot get in (independent
// evaluator of m1-09): it says the invitation is still open, asks for a retry and exits 1.
test("remove-member of a person only invited, whose revoke fails, says they can still get in and needs a retry", async () => {
  const club = await team();
  await ops_("invite", club.slug, "ivy@example.com", "lead");
  standIn.failing.add("POST /user_management/invitations/");
  const failed = await ops_("remove-member", club.slug, "ivy@example.com");
  standIn.failing.clear();
  assert.ok(!failed.ok && failed.retry && failed.next === `npm run ops -- remove-member ${club.slug} ivy@example.com`, JSON.stringify(failed));
  assert.doesNotMatch(failed.error, /cannot get in|database step is saved/);
  assert.match(failed.error, /invitation is still open/);
  assert.match(failed.error, /can still accept it/);
  assert.deepEqual(standIn.invitations.filter((i) => i.email === "ivy@example.com").map((i) => i.state), ["pending"]);
  const retried = await ops_("remove-member", club.slug, "ivy@example.com");
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.deepEqual(standIn.invitations.filter((i) => i.email === "ivy@example.com").map((i) => i.state), ["revoked"]);
  // Run once more, it finds the revoked invitation and changes nothing.
  const before = await everything();
  const again = await ops_("remove-member", club.slug, "ivy@example.com");
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(await everything(), before);
});

// A mistyped email matches nobody: no WorkOS user, no invitation to this team. Answering ok would leave the operator
// thinking the person is gone while they keep their access (independent evaluator of m1-09).
test("remove-member with an email that matches nobody in the team answers ok: false and changes nothing", async () => {
  const club = await team();
  const bob = standIn.addUser("bob@example.com");
  await addMember(db, club.id, { workos_user_id: bob, role: "lead", name: "Bob" }, { kind: "operator", id: "test" }, NOW);
  const before = await everything();
  const done = await ops_("remove-member", club.slug, "bob@exmaple.com");
  assert.ok(!done.ok && /nobody by that email in this team/.test(done.error), JSON.stringify(done));
  assert.ok(!done.ok && !done.retry && done.next === `npm run ops -- remove-member ${club.slug} <email>`, JSON.stringify(done));
  assert.equal(await everything(), before);
  assert.ok(await accessFor(db, bob, club.slug));
});

test("remove-member removes nothing when WorkOS cannot say who the email is, and takes the WorkOS user id instead", async () => {
  const club = await team();
  await ops_("invite", club.slug, "kim@example.com", "member");
  const userId = standIn.accept(standIn.invitations.find((i) => i.email === "kim@example.com")?.id ?? "");
  await signIn(club, userId, "Kim");
  standIn.failing.add("GET /user_management/users");
  const before = await everything();
  const failed = await ops_("remove-member", club.slug, "kim@example.com");
  assert.ok(!failed.ok && /nothing was removed/.test(failed.error) && failed.next.includes("<WorkOS user id>"), JSON.stringify(failed));
  assert.equal(await everything(), before);
  const byId = await ops_("remove-member", club.slug, userId);
  standIn.failing.clear();
  assert.equal(byId.ok, true, JSON.stringify(byId));
  assert.equal(await accessFor(db, userId, club.slug), null);
  assert.equal(standIn.memberships.filter((m) => m.user_id === userId).length, 0);
});

test("invite after a removal writes an invited row and sends an invitation; the next sign-in adds the person with that role", async () => {
  const club = await team();
  await ops_("invite", club.slug, "ada@example.com", "lead");
  const userId = standIn.accept(standIn.invitations.find((i) => i.email === "ada@example.com")?.id ?? "");
  await signIn(club, userId, "Ada");
  await ops_("remove-member", club.slug, "ada@example.com");
  const done = await ops_("invite", club.slug, "ada@example.com", "member");
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual((await changes(club.id, userId)).map((c) => [c.action, c.role]), [
    ["added", "lead"],
    ["removed", null],
    ["invited", "member"],
  ]);
  const before = await everything();
  assert.equal((await ops_("invite", club.slug, "ada@example.com", "member")).ok, true);
  assert.equal(await everything(), before, "a second invite changed something");
  standIn.accept(standIn.invitations.filter((i) => i.email === "ada@example.com").at(-1)?.id ?? "");
  assert.deepEqual(await signIn(club, userId, "Ada"), ["added"]);
  assert.equal((await accessFor(db, userId, club.slug))?.member.role, "member");
});

// Codex on #37 (4923619989): the sign-in callback reads a removal typed by hand with a tab or a line break around it
// as a removal (test/memberships.test.ts), but invite once trimmed only spaces. It then took the person for never
// removed, wrote no `invited` row and still said ok, and the callback went on refusing them.
test("invite after a hand-typed removal padded with a tab and a line break writes the invited row, and the next sign-in adds the person", async () => {
  const club = await team();
  await ops_("invite", club.slug, "tab@example.com", "lead");
  const userId = standIn.accept(standIn.invitations.find((i) => i.email === "tab@example.com")?.id ?? "");
  await signIn(club, userId, "Tab");
  // The removal as someone might type it into the database by hand. WorkOS still holds the membership.
  await db.batch([db.prepare("DELETE FROM memberships WHERE organization_id = ? AND workos_user_id = ?").bind(club.id, userId), changeInsert(db, club.id, userId, "\tremoved\n")]);
  assert.deepEqual(await signIn(club, userId, "Tab"), ["removed"]);
  const done = await ops_("invite", club.slug, "tab@example.com", "member");
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual((await changes(club.id, userId)).map((c) => [c.action, c.role]).at(-1), ["invited", "member"]);
  assert.deepEqual(await signIn(club, userId, "Tab"), ["added"]);
  assert.equal((await accessFor(db, userId, club.slug))?.member.role, "member");
});

// Codex on #37 (4923619982): `verify.ts drive operator-commands` run twice after one launch keeps the runner's
// database and starts a new, empty WorkOS stand-in. With one fixed team the second drive found the team already linked
// to an organization the new stand-in had never heard of, and its invite got "Organization not found". Each drive now
// makes its own team (driveTeam), and no two stand-ins hand out the same id.
test("a second drive on the same database, with a new WorkOS stand-in, makes its own team and lets its own newcomer in", async () => {
  const seen: { slug: string; userId: string; workosOrg: string }[] = [];
  for (let drive = 0; drive < 2; drive++) {
    const fresh = await startWorkosStandIn();
    try {
      const driveOps: Ops = { ...ops, workos: () => workos(fresh.key, fresh.url), say: () => {} };
      const club = driveTeam();
      const made = await COMMANDS["create-team"](driveOps, [club.name, club.slug, club.zone]);
      assert.equal(made.ok, true, JSON.stringify(made));
      assert.equal(fresh.organizations.length, 1, `drive ${drive} made no WorkOS organization of its own`);
      const invited = await COMMANDS.invite(driveOps, [club.slug, "newcomer@example.com", "member"]);
      assert.equal(invited.ok, true, JSON.stringify(invited));
      const userId = fresh.accept(fresh.invitations[0].id);
      assert.equal(await addMemberFromWorkos(db, fresh.memberships[0].organization_id, { workos_user_id: userId, role: "member", name: "Noor Newcomer" }, NOW), "added");
      // One team, so /teams sends them straight to it.
      assert.equal(await count(db, "memberships", "workos_user_id = ?", userId), 1);
      assert.ok(await accessFor(db, userId, club.slug));
      seen.push({ slug: club.slug, userId, workosOrg: fresh.organizations[0].id });
    } finally {
      await fresh.close();
    }
  }
  for (const key of ["slug", "userId", "workosOrg"] as const) assert.notEqual(seen[0][key], seen[1][key], `both drives used the same ${key}`);
});

test("invite after a removal whose WorkOS step failed sets the left-behind WorkOS membership's role, so WorkOS and the invited row agree", async () => {
  const club = await team();
  await ops_("invite", club.slug, "bo@example.com", "lead");
  const userId = standIn.accept(standIn.invitations.find((i) => i.email === "bo@example.com")?.id ?? "");
  await signIn(club, userId, "Bo");
  standIn.failing.add("DELETE /user_management/organization_memberships");
  assert.equal((await ops_("remove-member", club.slug, "bo@example.com")).ok, false);
  standIn.failing.clear();
  const sentBefore = standIn.sent.length;
  const done = await ops_("invite", club.slug, "bo@example.com", "member");
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(standIn.sent.length, sentBefore, "an invitation was emailed to a person WorkOS already lets in");
  assert.deepEqual(standIn.memberships.filter((m) => m.user_id === userId).map((m) => m.role), ["member"]);
  assert.deepEqual((await changes(club.id, userId)).at(-1), { action: "invited", role: "member", actor_kind: "operator", actor_id: "operator" });
  assert.deepEqual(await signIn(club, userId, "Bo"), ["added"]);
  assert.equal((await accessFor(db, userId, club.slug))?.member.role, "member");
});

// Codex review on #37: the invitee accepts between the user lookup (no one yet) and the invitation list. The list then
// holds only an accepted invitation, and the pending-only loop used to answer ok: true while the person kept their new
// WorkOS membership and no `removed` row stopped the callback from adding them.
test("remove-member when the invitation is accepted just after the user lookup still removes the new member, D1 first", async () => {
  const club = await team();
  await ops_("invite", club.slug, "rae@example.com", "member");
  let userId = "";
  const real = workos(standIn.key, standIn.url);
  const racing: Ops = {
    ...ops,
    workos: () => ({
      ...real,
      userByEmail: async (email: string) => {
        const found = await real.userByEmail(email);
        if (!userId) userId = standIn.accept(standIn.invitations.find((i) => i.email === "rae@example.com" && i.state === "pending")?.id ?? "");
        return found;
      },
    }),
  };
  said = [];
  const done = await COMMANDS["remove-member"](racing, [club.slug, "rae@example.com"]);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.ok(userId);
  assert.deepEqual((await changes(club.id, userId)).map((c) => c.action), ["removed"]);
  assert.equal(standIn.memberships.filter((m) => m.user_id === userId && m.organization_id === club.workos).length, 0);
  assert.deepEqual(await signIn(club, userId, "Rae"), []);
  assert.equal(await accessFor(db, userId, club.slug), null);
});

// Codex review on #37: the printed retry command is pasted into a shell. JSON quoting left `$` and backticks live inside
// double quotes, so `sam$tag@example.com` became `sam@example.com`. Bash must read back exactly the arguments given.
test("property: the printed next command, run by bash, gives back exactly the arguments, whatever characters they hold", () => {
  const check = (args: string[]) => {
    const line = run(args);
    assert.ok(line.startsWith("npm run ops -- "));
    const echoed = spawnSync("bash", ["-c", `printf '%s\\0' ${line.slice("npm run ops -- ".length)}`], { encoding: "utf8", env: { PATH: process.env.PATH } as unknown as NodeJS.ProcessEnv });
    assert.equal(echoed.status, 0, echoed.stderr);
    assert.deepEqual(echoed.stdout.split("\0").slice(0, -1), args);
  };
  check(["invite", "club", "sam$tag@example.com", "member"]);
  check(["remove-member", "club", "a`id`b@example.com"]);
  check(["x", "it's", "\"q\"", "back\\slash", "!bang", "*glob?", "~home", "a b", "#hash", ""]);
  // A placeholder such as <slug> is left bare on purpose, for the operator to replace, so it is not drawn here.
  fc.assert(fc.property(fc.array(fc.string({ unit: "binary" }).map((a) => a.replaceAll("\0", "")).filter((a) => !/^<[^<>]+>$/.test(a)), { minLength: 1, maxLength: 5 }), check));
});

test("take-down makes isPublic false, the public page gone, and writes one history row; run again it changes nothing", async () => {
  const club = await team();
  const leadId = standIn.addUser("lead@example.com");
  await addMember(db, club.id, { workos_user_id: leadId, role: "lead", name: "Lead" }, { kind: "operator", id: "test" }, NOW);
  const lead = await accessFor(db, leadId, club.slug);
  assert.ok(lead);
  const filed = await fileEvent(lead, { title: "Open night", starts_at: "2026-12-21T00:00:00.000Z", place: "Hall", summary: "Come." }, await newFormToken(lead, NOW), NOW);
  assert.ok(filed.ok && filed.status === "published");
  const shown = async () => {
    const event = await eventFor(lead, filed.id);
    assert.ok(event);
    return isPublic(event, event.revisions.find((r) => r.number === event.published_revision) ?? null);
  };
  assert.equal(await shown(), true);
  assert.ok(await publicEvent(db, club.slug, filed.id));
  const historyBefore = await count(db, "history", "event_id = ?", filed.id);
  const done = await ops_("take-down", club.slug, filed.id);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(await shown(), false);
  assert.equal(await publicEvent(db, club.slug, filed.id), null);
  assert.equal(await count(db, "history", "event_id = ?", filed.id), historyBefore + 1);
  assert.deepEqual(
    await db.prepare("SELECT revision_number, action, actor_kind, actor_id, at FROM history WHERE event_id = ? ORDER BY id DESC LIMIT 1").bind(filed.id).first(),
    { revision_number: null, action: "took_down", actor_kind: "operator", actor_id: "operator", at: NOW.toISOString() },
  );
  const before = await everything();
  const again = await ops_("take-down", club.slug, filed.id);
  assert.equal(again.ok, true);
  assert.equal(await everything(), before);
  assert.match(again.said.join("\n"), /already taken down/);
  // Another team's slug does not reach the event.
  const other = await team();
  const elsewhere = await ops_("take-down", other.slug, filed.id);
  assert.ok(!elsewhere.ok && /has no event/.test(elsewhere.error));
});

test("a command given the wrong number of arguments says what it takes", async () => {
  for (const [command, args] of [["create-team", ["Only name"]], ["invite", ["slug"]], ["remove-member", []], ["take-down", ["slug", "id", "extra"]]] as const) {
    await assert.rejects(() => COMMANDS[command](ops, [...args]), (err: Error) => err.message.startsWith(`${command} <`));
  }
});

// Each command, run twice in a row, ends in the same state as run once: everything D1 holds and everything WorkOS
// holds, for any order of commands over a few teams, people and roles, with WorkOS's invitations accepted in between.
test("property: every command run a second time changes nothing in D1 or at WorkOS", async () => {
  const slugs = ["prop-a", "prop-b"];
  const emails = ["p1@example.com", "p2@example.com", "p3@example.com"];
  const step = fc.oneof(
    fc.record({ kind: fc.constant("create-team" as const), slug: fc.constantFrom(...slugs), zone: fc.constantFrom("UTC", "Asia/Tokyo") }),
    fc.record({ kind: fc.constant("invite" as const), slug: fc.constantFrom(...slugs), email: fc.constantFrom(...emails), role: fc.constantFrom("lead", "member") }),
    fc.record({ kind: fc.constant("remove-member" as const), slug: fc.constantFrom(...slugs), email: fc.constantFrom(...emails) }),
    fc.record({ kind: fc.constant("accept-and-sign-in" as const), email: fc.constantFrom(...emails) }),
    fc.record({ kind: fc.constant("take-down" as const), slug: fc.constantFrom(...slugs) }),
  );
  let round = 0;
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 8 }), async (steps) => {
      // Each run gets its own slugs and emails, so runs share the database without meeting.
      const r = round++;
      const slug = (s: string) => `${s}-${r}`;
      const mail = (e: string) => e.replace("@", `+${r}@`);
      for (const s of steps) {
        if (s.kind === "accept-and-sign-in") {
          for (const invitation of standIn.invitations.filter((i) => i.email === mail(s.email) && i.state === "pending")) {
            const userId = standIn.accept(invitation.id);
            const orgId = await db.prepare("SELECT id FROM organizations WHERE workos_org_id = ?").bind(invitation.organization_id).first<string>("id");
            if (orgId) await signIn({ workos: invitation.organization_id }, userId, "Prop");
          }
          continue;
        }
        let args: string[];
        if (s.kind === "create-team") args = [`Team ${slug(s.slug)}`, slug(s.slug), s.zone];
        else if (s.kind === "invite") args = [slug(s.slug), mail(s.email), s.role];
        else if (s.kind === "remove-member") args = [slug(s.slug), mail(s.email)];
        else args = [slug(s.slug), "no-such-event"];
        const once = await ops_(s.kind, ...args);
        const afterOnce = await everything();
        const twice = await ops_(s.kind, ...args);
        assert.equal(await everything(), afterOnce, `${s.kind} ${args.join(" ")} changed something the second time: ${twice.said.join(" / ")}`);
        assert.equal(twice.ok, once.ok);
      }
    }),
    { numRuns: 25 },
  );
});
