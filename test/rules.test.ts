import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { approve, file, isPublic } from "../app/lib/rules.ts";
import type { EventState, Filing, Membership, Organization } from "../app/lib/rules.ts";

const filmClub: Organization = { id: "film-club", who_must_approve: "lead" };
const openClub: Organization = { id: "open-club", who_must_approve: null };
const sam: Membership = { workos_user_id: "sam", organization_id: "film-club", role: "member" };
const ana: Membership = { workos_user_id: "ana", organization_id: "film-club", role: "lead" };
const lee: Membership = { workos_user_id: "lee", organization_id: "film-club", role: "lead" };
const yuki: Membership = { workos_user_id: "yuki", organization_id: "tokyo-makers", role: "lead" };
const omar: Membership = { workos_user_id: "omar", organization_id: "open-club", role: "member" };

const input = {
  title: "Winter screening",
  starts_at: "2026-12-20T19:00:00-05:00",
  place: "Student center room 1",
  summary: "One public screening of a student film.",
};
const pending: EventState = { organization_id: "film-club", status: "pending_approval", approved_by: null };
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
    approved_by: null,
  });
});

test("a lead's own event is published at once (finding 1)", () => {
  assert.equal(statusOf(file(filmClub, ana, input)), "published");
  assert.deepEqual(file(filmClub, ana, input), {
    organization_id: "film-club",
    created_by: "ana",
    ...input,
    status: "published",
    approved_by: "ana",
  });
});

test("with no approval policy, a member's event and a lead's are both published", () => {
  assert.deepEqual(file(openClub, omar, input), {
    organization_id: "open-club",
    created_by: "omar",
    ...input,
    status: "published",
    approved_by: "omar",
  });
  assert.equal(statusOf(file(openClub, { ...omar, role: "lead" }, input)), "published");
});

test("a missing policy is not the same as no policy: the member's event still waits (R12)", () => {
  // @ts-expect-error who_must_approve is required
  const noPolicyField: Organization = { id: "film-club" };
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
    assert.deepEqual(file({ id, who_must_approve: "lead" }, lead, input), { refused: true });
    assert.deepEqual(approve(event, lead), { refused: true });
  }
});

test("with no membership and no organization id the answer is still a refusal, not a throw", () => {
  for (const id of missing) {
    assert.deepEqual(file({ id, who_must_approve: "lead" }, null, input), { refused: true });
    assert.deepEqual(approve({ ...pending, organization_id: id }, null), { refused: true });
  }
});

test("a membership whose user id is missing, empty or a number files nothing and approves nothing", () => {
  for (const workos_user_id of notIds) {
    const nobody = { ...ana, workos_user_id };
    assert.deepEqual(file(filmClub, nobody, input), { refused: true });
    assert.deepEqual(approve(pending, nobody), { refused: true });
  }
});

test("approve does not keep an empty approver or one that is not a string: the lead who approves is named", () => {
  assert.deepEqual(approve({ ...pending, approved_by: "" }, ana), { status: "published", approved_by: "ana" });
  // @ts-expect-error a number is not a person's id
  assert.deepEqual(approve({ ...pending, approved_by: 1 }, ana), { status: "published", approved_by: "ana" });
});

test("a refusal has no status that a store function could write", () => {
  const filing = file(filmClub, yuki, input);
  // @ts-expect-error not on a refusal: rule it out with `"refused" in filing` first
  assert.equal(filing.status, undefined);
  const approval = approve(pending, sam);
  // @ts-expect-error not on a refusal: rule it out with `"refused" in approval` first
  assert.equal(approval.status, undefined);
});

test("what the filer typed cannot set the status, the approver, the author or the organization", () => {
  const smuggled = {
    ...input,
    status: "published",
    approved_by: "sam",
    created_by: "ana",
    organization_id: "tokyo-makers",
    id: "winter-screening",
  };
  assert.deepEqual(file(filmClub, sam, smuggled), {
    organization_id: "film-club",
    created_by: "sam",
    ...input,
    status: "pending_approval",
    approved_by: null,
  });
});

test("a lead of the event's organization approves it, and a second approve returns the same result", () => {
  const published = { status: "published", approved_by: "ana" };
  assert.deepEqual(approve(pending, ana), published);
  const stored: EventState = { organization_id: "film-club", status: "published", approved_by: "ana" };
  assert.deepEqual(approve(stored, ana), published);
  assert.deepEqual(approve(stored, lee), published);
});

test("approve by a member, by a lead of another organization, and by a person with no membership each fail (finding 2)", () => {
  // The second event is published and its newest revision still waits, so an approve would name a new approver.
  for (const event of [pending, { ...pending, status: "published" }]) {
    assert.deepEqual(approve(event, sam), { refused: true });
    assert.deepEqual(approve(event, yuki), { refused: true });
    assert.deepEqual(approve(event, null), { refused: true });
  }
});

test("a role this release does not know is not a lead", () => {
  // @ts-expect-error "owner" is not a Role
  const owner: Membership = { workos_user_id: "olu", organization_id: "film-club", role: "owner" };
  assert.equal(statusOf(file(filmClub, owner, input)), "pending_approval");
  assert.deepEqual(approve(pending, owner), { refused: true });
});

test("a role or an organization id that differs only in case or a trailing space does not match", () => {
  for (const role of ["Lead", "lead "]) {
    // @ts-expect-error neither spelling is a Role
    const almostLead: Membership = { ...ana, role };
    assert.equal(statusOf(file(filmClub, almostLead, input)), "pending_approval");
    assert.deepEqual(approve(pending, almostLead), { refused: true });
  }
  for (const organization_id of ["FILM-CLUB", "film-club "]) {
    const elsewhere = { ...ana, organization_id };
    assert.deepEqual(file(filmClub, elsewhere, input), { refused: true });
    assert.deepEqual(approve(pending, elsewhere), { refused: true });
  }
});

test("a lead's approve does not bring back a taken-down event or one with an unknown status", () => {
  assert.deepEqual(approve({ ...pending, status: "taken_down", approved_by: "ana" }, ana), { refused: true });
  assert.deepEqual(approve({ ...pending, status: "archived" }, ana), { refused: true });
});

test("isPublic is true for a published event with an approved revision", () => {
  assert.equal(isPublic({ status: "published", approved_by: "ana" }), true);
});

test("isPublic is false for pending_approval, taken_down and the made-up status archived", () => {
  assert.equal(isPublic({ status: "pending_approval", approved_by: "ana" }), false);
  assert.equal(isPublic({ status: "taken_down", approved_by: "ana" }), false);
  assert.equal(isPublic({ status: "archived", approved_by: "ana" }), false);
});

test("a status that differs from published only in a space or a capital is not published", () => {
  for (const status of ["published ", " published", "Published"]) {
    assert.equal(isPublic({ status, approved_by: "ana" }), false);
    assert.deepEqual(approve({ ...pending, status }, ana), { refused: true });
  }
});

test("isPublic is false for a published event with no approved revision", () => {
  assert.equal(isPublic({ status: "published", approved_by: null }), false);
  // @ts-expect-error approved_by is required: a row read without its revision is not public
  assert.equal(isPublic({ status: "published" }), false);
});

test("isPublic is false for a published event whose approver is an empty string or not a string", () => {
  assert.equal(isPublic({ status: "published", approved_by: "" }), false);
  // @ts-expect-error a number is not a person's id
  assert.equal(isPublic({ status: "published", approved_by: 1 }), false);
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
