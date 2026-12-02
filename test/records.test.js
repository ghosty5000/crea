import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed, mayApprove, mayFile, publicPath } from "../src/records.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");

function loadEdited(edit) {
  const seed = JSON.parse(readFileSync(seedPath, "utf8"));
  edit(seed);
  const dir = mkdtempSync(join(tmpdir(), "crea-seed-"));
  try {
    const path = join(dir, "seed.json");
    writeFileSync(path, JSON.stringify(seed));
    return loadSeed(path);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("loads the seeded organization and proposal", () => {
  const { organization, proposal } = loadSeed(seedPath);
  assert.equal(organization.name, "Film Club");
  assert.equal(organization.publishPolicy.whoMayPropose, "members");
  assert.equal(organization.publishPolicy.whoMustApprove, "lead");
  assert.equal(organization.publishPolicy.minimumLeadTimeDays, 10);
  assert.equal(proposal.title, "Winter screening");
  assert.equal(proposal.status, "pending_approval");
  assert.equal(publicPath(proposal), null);
});

test("rejects pending_approval when whoMustApprove is null", () => {
  assert.throws(
    () => loadEdited((seed) => (seed.organization.publishPolicy.whoMustApprove = null)),
    Error,
  );
});

test("published proposal has an event path", () => {
  assert.equal(
    publicPath({ id: "winter-screening", status: "published" }),
    "/events/winter-screening",
  );
});

test("loads both seeded members", () => {
  assert.deepEqual(loadSeed(seedPath).organization.members, [
    {
      id: "film-club-member",
      name: "Film Club member",
      role: "member",
      password: "member-secret",
    },
    {
      id: "film-club-lead",
      name: "Film Club lead",
      role: "lead",
      password: "lead-secret",
    },
  ]);
});

const badMembers = {
  "a duplicate member id": (members) => (members[1].id = members[0].id),
  "an empty password": (members) => (members[0].password = ""),
  "a role other than member or lead": (members) => (members[0].role = "admin"),
  "a missing member field": (members) => delete members[1].role,
  "a member id outside the id pattern": (members) => (members[0].id = "Film Club"),
  "an empty member name": (members) => (members[1].name = ""),
  "members that are not an array": (members, organization) =>
    (organization.members = { ...members }),
};

for (const [name, edit] of Object.entries(badMembers)) {
  test(`rejects ${name}`, () => {
    assert.throws(
      () => loadEdited((seed) => edit(seed.organization.members, seed.organization)),
      Error,
    );
  });
}

test("both roles may file and only a lead may approve", () => {
  const [member, lead] = loadSeed(seedPath).organization.members;
  assert.equal(mayFile(member), true);
  assert.equal(mayFile(lead), true);
  assert.equal(mayApprove(member), false);
  assert.equal(mayApprove(lead), true);
});
