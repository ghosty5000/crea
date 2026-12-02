import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed, publicPath } from "../src/records.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");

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
  const seed = JSON.parse(readFileSync(seedPath, "utf8"));
  seed.organization.publishPolicy.whoMustApprove = null;
  const dir = mkdtempSync(join(tmpdir(), "crea-seed-"));
  try {
    const path = join(dir, "seed.json");
    writeFileSync(path, JSON.stringify(seed));
    assert.throws(() => loadSeed(path), Error);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("published proposal has an event path", () => {
  assert.equal(
    publicPath({ id: "winter-screening", status: "published" }),
    "/events/winter-screening",
  );
});
