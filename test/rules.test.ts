import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { approve, file, isPublic } from "../app/lib/rules.ts";
import type { EventState, Filing, Membership, Organization, RevisionState } from "../app/lib/rules.ts";

const filmClub: Organization = { id: "film-club", who_may_propose: "members", who_must_approve: "lead" };
const openClub: Organization = { id: "open-club", who_may_propose: "members", who_must_approve: null };
// The same two teams where only leads may propose ("leads" means members may not file: docs/plan-fixes.md, m1-07).
const leadsOnlyClub: Organization = { ...filmClub, who_may_propose: "leads" };
const leadsOnlyOpenClub: Organization = { ...openClub, who_may_propose: "leads" };
const sam: Membership = { workos_user_id: "sam", organization_id: "film-club", role: "member" };
const ana: Membership = { workos_user_id: "ana", organization_id: "film-club", role: "lead" };
const lee: Membership = { workos_user_id: "lee", organization_id: "film-club", role: "lead" };
const yuki: Membership = { workos_user_id: "yuki", organization_id: "tokyo-makers", role: "lead" };
const omar: Membership = { workos_user_id: "omar", organization_id: "open-club", role: "member" };

const input = {
  title: "Winter screening",
  starts_at: "2026-12-21T00:00:00.000Z",
  place: "Student center room 1",
  summary: "One public screening of a student film.",
};
const pending: EventState = { organization_id: "film-club", status: "pending_approval", published_revision: null };
// An event's first revision, waiting for a lead.
const first: RevisionState = { number: 1, state: "proposed", based_on: null, decided_by: null };
// What a malformed row can hold where its type says string.
const missing = ["", null, undefined] as string[];
const notIds = [...missing, 1] as string[];

// A refusal has no status, so a test that reads one says first that the filing was accepted.
function statusOf(filing: Filing) {
  assert.ok("status" in filing);
  return filing.status;
}

test("a member's event waits for a lead", () => {
  assert.deepEqual(file(filmClub, sam, input), {
    organization_id: "film-club",
    created_by: "sam",
    ...input,
    status: "pending_approval",
    state: "proposed",
    decided_by: null,
  });
});

test("a lead's own event is published at once (finding 1)", () => {
  assert.equal(statusOf(file(filmClub, ana, input)), "published");
  assert.deepEqual(file(filmClub, ana, input), {
    organization_id: "film-club",
    created_by: "ana",
    ...input,
    status: "published",
    state: "accepted",
    decided_by: "ana",
  });
});

test("with no approval policy, a member's event and a lead's are both published", () => {
  assert.deepEqual(file(openClub, omar, input), {
    organization_id: "open-club",
    created_by: "omar",
    ...input,
    status: "published",
    state: "accepted",
    decided_by: "omar",
  });
  assert.equal(statusOf(file(openClub, { ...omar, role: "lead" }, input)), "published");
});

test("a missing policy is not the same as no policy: the member's event still waits (R12)", () => {
  // @ts-expect-error who_must_approve is required
  const noPolicyField: Organization = { id: "film-club", who_may_propose: "members" };
  assert.equal(statusOf(file(noPolicyField, sam, input)), "pending_approval");
});

test("a filer from another organization, or with no membership, is refused", () => {
  assert.deepEqual(file(filmClub, yuki, input), { refused: true });
  assert.deepEqual(file(openClub, sam, input), { refused: true });
  assert.deepEqual(file(openClub, null, input), { refused: true });
});

test("an organization id that is missing, empty or a number matches no membership", () => {
  for (const id of notIds) {
    const lead = { ...ana, organization_id: id };
    const event = { ...pending, organization_id: id };
    assert.deepEqual(file({ id, who_may_propose: "members", who_must_approve: "lead" }, lead, input), { refused: true });
    assert.deepEqual(approve(event, first, lead), { refused: true });
  }
});

test("with no membership and no organization id the answer is still a refusal, not a throw", () => {
  for (const id of missing) {
    assert.deepEqual(file({ id, who_may_propose: "members", who_must_approve: "lead" }, null, input), { refused: true });
    assert.deepEqual(approve({ ...pending, organization_id: id }, first, null), { refused: true });
  }
});

test("where only leads may propose, a member's filing is refused and a lead's is published at once", () => {
  assert.deepEqual(file(leadsOnlyClub, sam, input), { refused: true });
  assert.deepEqual(file(leadsOnlyClub, ana, input), {
    organization_id: "film-club",
    created_by: "ana",
    ...input,
    status: "published",
    state: "accepted",
    decided_by: "ana",
  });
  // With no approval policy a member's filing would publish at once, so the refusal matters most here.
  assert.deepEqual(file(leadsOnlyOpenClub, omar, input), { refused: true });
  assert.equal(statusOf(file(leadsOnlyOpenClub, { ...omar, role: "lead" }, input)), "published");
});

test("where only leads may propose, a role that is not exactly lead files nothing", () => {
  for (const role of ["owner", "Lead", "lead ", "", null, undefined]) {
    // @ts-expect-error none of these is a Role
    const almostLead: Membership = { ...ana, role };
    assert.deepEqual(file(leadsOnlyClub, almostLead, input), { refused: true });
  }
});

test("a who_may_propose that is missing, or that this release does not know, lets nobody file, not even a lead", () => {
  // @ts-expect-error who_may_propose is required
  const noProposeField: Organization = { id: "film-club", who_must_approve: "lead" };
  assert.deepEqual(file(noProposeField, sam, input), { refused: true });
  assert.deepEqual(file(noProposeField, ana, input), { refused: true });
  for (const who_may_propose of ["anyone", "everyone", "Members", "members ", " leads", "LEADS", "lead", "", null, undefined, 1, true] as string[]) {
    for (const club of [filmClub, openClub]) {
      const filer = club === filmClub ? [sam, ana] : [omar, { ...omar, role: "lead" as const }];
      for (const who of filer) assert.deepEqual(file({ ...club, who_may_propose }, who, input), { refused: true }, `${JSON.stringify(who_may_propose)} let a ${who.role} file`);
    }
  }
});

// The whole rule for filing, for every case fast-check makes up: the two policies, each with values this release
// does not know, a filer of any role inside or outside the organization, or no filer. What must hold comes from
// PLAN-m1.md ("m1-07-store-writes", "Change") and docs/plan-fixes.md, not from rules.ts:
//   * nobody outside the organization files; under "leads" only a lead files; an unknown who_may_propose lets nobody;
//   * under "members" every member's filing is taken;
//   * a filing is published at once only for a lead or under a null approval policy, and waits for a lead otherwise.
test("for any policy and any filer, file() refuses, publishes or holds exactly as the plan says", () => {
  const orgId = fc.constantFrom("film-club", "open-club");
  const propose = fc.oneof(fc.constantFrom("members", "leads"), fc.constantFrom("anyone", "Members", "leads ", "", "lead"), fc.string());
  const approvePolicy = fc.constantFrom<"lead" | null>("lead", null);
  const role = fc.oneof(fc.constantFrom("lead", "member"), fc.constantFrom("owner", "Lead", "member "));
  const filer = fc.option(fc.record({ workos_user_id: fc.constantFrom("sam", "ana", ""), organization_id: orgId, role }), { nil: null });
  fc.assert(
    fc.property(orgId, propose, approvePolicy, filer, (id, who_may_propose, who_must_approve, member) => {
      const filing = file({ id, who_may_propose, who_must_approve }, member as Membership | null, input);
      const inside = member !== null && member.workos_user_id !== "" && member.organization_id === id;
      const allowed = inside && (who_may_propose === "members" || (who_may_propose === "leads" && member.role === "lead"));
      if (!allowed) return assert.deepEqual(filing, { refused: true });
      assert.ok("status" in filing, "a member the policy lets file was refused");
      const atOnce = who_must_approve === null || member.role === "lead";
      assert.equal(filing.status, atOnce ? "published" : "pending_approval");
      assert.equal(filing.state, atOnce ? "accepted" : "proposed");
      assert.equal(filing.decided_by, atOnce ? member.workos_user_id : null);
      assert.equal(filing.created_by, member.workos_user_id);
      assert.equal(filing.organization_id, id);
    }),
    { numRuns: 2000 },
  );
});

test("a membership whose user id is missing, empty or a number files nothing and approves nothing", () => {
  for (const workos_user_id of notIds) {
    const nobody = { ...ana, workos_user_id };
    assert.deepEqual(file(filmClub, nobody, input), { refused: true });
    assert.deepEqual(approve(pending, first, nobody), { refused: true });
  }
});

test("a replayed approve names the lead who first accepted, and one whose stored approver is empty or not a string is refused", () => {
  const shown: RevisionState = { number: 1, state: "accepted", based_on: null, decided_by: "ana" };
  const live: EventState = { ...pending, status: "published", published_revision: 1 };
  assert.deepEqual(approve(live, shown, lee), { status: "published", state: "accepted", decided_by: "ana", replay: true });
  assert.deepEqual(approve(live, { ...shown, decided_by: "" }, lee), { refused: true });
  // @ts-expect-error a number is not a person's id
  assert.deepEqual(approve(live, { ...shown, decided_by: 1 }, lee), { refused: true });
});

test("a refusal has no status that a store function could write", () => {
  const filing = file(filmClub, yuki, input);
  // @ts-expect-error not on a refusal: rule it out with `"refused" in filing` first
  assert.equal(filing.status, undefined);
  const approval = approve(pending, first, sam);
  // @ts-expect-error not on a refusal: rule it out with `"refused" in approval` first
  assert.equal(approval.status, undefined);
});

test("what the filer typed cannot set the status, the approver, the author or the organization", () => {
  const smuggled = {
    ...input,
    status: "published",
    decided_by: "sam",
    state: "accepted",
    created_by: "ana",
    organization_id: "tokyo-makers",
    id: "winter-screening",
  };
  assert.deepEqual(file(filmClub, sam, smuggled), {
    organization_id: "film-club",
    created_by: "sam",
    ...input,
    status: "pending_approval",
    state: "proposed",
    decided_by: null,
  });
});

test("a lead of the event's organization approves it, and a second approve returns the same result", () => {
  const accepted = { status: "published", state: "accepted", decided_by: "ana" };
  assert.deepEqual(approve(pending, first, ana), { ...accepted, replay: false });
  // What the database holds after that approval. Approving the same revision again, by the same lead or another,
  // gives the same answer and asks for nothing new to be written.
  const stored: EventState = { organization_id: "film-club", status: "published", published_revision: 1 };
  const decided: RevisionState = { ...first, state: "accepted", decided_by: "ana" };
  assert.deepEqual(approve(stored, decided, ana), { ...accepted, replay: true });
  assert.deepEqual(approve(stored, decided, lee), { ...accepted, replay: true });
});

test("approve decides one revision: one that is not proposed is refused, unless it is the one already shown", () => {
  const live: EventState = { organization_id: "film-club", status: "published", published_revision: 1 };
  for (const state of ["declined", "replaced", "archived"]) {
    assert.deepEqual(approve(live, { number: 2, state, based_on: 1, decided_by: "ana" }, ana), { refused: true });
  }
  // Accepted, but not the revision the event shows: an older one, so approving it would go back in time.
  assert.deepEqual(approve({ ...live, published_revision: 2 }, { number: 1, state: "accepted", based_on: null, decided_by: "ana" }, ana), { refused: true });
  // Accepted and shown, but the event is waiting or taken down: not a replay.
  assert.deepEqual(approve({ ...live, status: "taken_down" }, { number: 1, state: "accepted", based_on: null, decided_by: "ana" }, ana), { refused: true });
});

test("approve refuses a revision written from a revision that is no longer the published one", () => {
  const live: EventState = { organization_id: "film-club", status: "published", published_revision: 2 };
  // Written while revision 1 was public. Revision 2 has been accepted since, so this one was written from a stale page.
  assert.deepEqual(approve(live, { number: 3, state: "proposed", based_on: 1, decided_by: null }, ana), { refused: true });
  assert.deepEqual(approve(live, { number: 3, state: "proposed", based_on: null, decided_by: null }, ana), { refused: true });
  assert.deepEqual(approve(live, { number: 3, state: "proposed", based_on: 2, decided_by: null }, ana), { status: "published", state: "accepted", decided_by: "ana", replay: false });
  // A first proposal is written from nothing, and an event that has never been public shows nothing.
  assert.deepEqual(approve(pending, { ...first, based_on: 1 }, ana), { refused: true });
});

test("a revision number that is missing, zero or not a whole number is refused", () => {
  for (const number of [0, -1, 1.5, Number.NaN, "1", null] as number[]) {
    assert.deepEqual(approve(pending, { ...first, number }, ana), { refused: true });
  }
});

test("approve by a member, by a lead of another organization, and by a person with no membership each fail (finding 2)", () => {
  // The second event is published and its newest revision still waits, so an approve would name a new approver.
  for (const event of [pending, { ...pending, status: "published" }]) {
    assert.deepEqual(approve(event, first, sam), { refused: true });
    assert.deepEqual(approve(event, first, yuki), { refused: true });
    assert.deepEqual(approve(event, first, null), { refused: true });
  }
});

test("a role this release does not know is not a lead", () => {
  // @ts-expect-error "owner" is not a Role
  const owner: Membership = { workos_user_id: "olu", organization_id: "film-club", role: "owner" };
  assert.equal(statusOf(file(filmClub, owner, input)), "pending_approval");
  assert.deepEqual(approve(pending, first, owner), { refused: true });
});

test("a role or an organization id that differs only in case or a trailing space does not match", () => {
  for (const role of ["Lead", "lead "]) {
    // @ts-expect-error neither spelling is a Role
    const almostLead: Membership = { ...ana, role };
    assert.equal(statusOf(file(filmClub, almostLead, input)), "pending_approval");
    assert.deepEqual(approve(pending, first, almostLead), { refused: true });
  }
  for (const organization_id of ["FILM-CLUB", "film-club "]) {
    const elsewhere = { ...ana, organization_id };
    assert.deepEqual(file(filmClub, elsewhere, input), { refused: true });
    assert.deepEqual(approve(pending, first, elsewhere), { refused: true });
  }
});

test("a lead's approve does not bring back a taken-down event or one with an unknown status", () => {
  assert.deepEqual(approve({ ...pending, status: "taken_down", published_revision: 1 }, { ...first, number: 2, based_on: 1 }, ana), { refused: true });
  assert.deepEqual(approve({ ...pending, status: "archived" }, first, ana), { refused: true });
});

const shownRevision: RevisionState = { number: 1, state: "accepted", based_on: null, decided_by: "ana" };
const live = { status: "published", published_revision: 1 };

test("isPublic is true for a published event whose shown revision is accepted", () => {
  assert.equal(isPublic(live, shownRevision), true);
});

test("isPublic is false for pending_approval, taken_down and the made-up status archived", () => {
  assert.equal(isPublic({ ...live, status: "pending_approval" }, shownRevision), false);
  assert.equal(isPublic({ ...live, status: "taken_down" }, shownRevision), false);
  assert.equal(isPublic({ ...live, status: "archived" }, shownRevision), false);
});

test("a status that differs from published only in a space or a capital is not published", () => {
  for (const status of ["published ", " published", "Published"]) {
    assert.equal(isPublic({ ...live, status }, shownRevision), false);
    assert.deepEqual(approve({ ...pending, status }, first, ana), { refused: true });
  }
});

test("isPublic is false for a published event with no approved revision", () => {
  assert.equal(isPublic(live, null), false);
  assert.equal(isPublic({ ...live, published_revision: null }, shownRevision), false);
  for (const state of ["proposed", "declined", "replaced", "Accepted"]) {
    assert.equal(isPublic(live, { ...shownRevision, state }), false);
  }
  // A revision other than the one the event points at is not what guests see.
  assert.equal(isPublic(live, { ...shownRevision, number: 2 }), false);
  // @ts-expect-error the revision is required: an event read without its revision is not public
  assert.equal(isPublic(live), false);
});

test("isPublic is false for a published event whose approver is an empty string or not a string", () => {
  assert.equal(isPublic(live, { ...shownRevision, decided_by: "" }), false);
  assert.equal(isPublic(live, { ...shownRevision, decided_by: null }), false);
  // @ts-expect-error a number is not a person's id
  assert.equal(isPublic(live, { ...shownRevision, decided_by: 1 }), false);
});

const rules = new URL("../app/lib/rules.ts", import.meta.url);

test("node app/lib/rules.ts prints the three filing outcomes", () => {
  assert.equal(
    execFileSync(process.execPath, [fileURLToPath(rules)], { encoding: "utf8" }),
    "member: pending_approval\nlead: published\nno policy: published\n",
  );
});

test("rules.ts prints nothing when another file imports it or a build inlines it", () => {
  const imported = execFileSync(
    process.execPath,
    ["--input-type=module", "--eval", `import ${JSON.stringify(rules.href)};`],
    { encoding: "utf8" },
  );
  assert.equal(imported, "");
  // Read from standard input, the same source is the main module at another address, which is
  // what a build that inlines it into the Worker's main module makes of it.
  const inlined = execFileSync(process.execPath, ["--input-type=module-typescript"], {
    input: readFileSync(rules),
    encoding: "utf8",
  });
  assert.equal(inlined, "");
});
