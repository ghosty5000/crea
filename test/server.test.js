import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";
import { approve } from "../src/publish.js";
import { handle } from "../src/server.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const seededState = loadSeed(seedPath);
const approvedState = {
  organization: seededState.organization,
  proposal: approve(seededState.proposal),
};

const guest = [
  "Film Club",
  "Winter screening",
  "Student center room 1",
  "One public screening of a student film.",
  'datetime="2026-12-20T19:00:00-05:00"',
  "December 20, 2026, 7:00 PM",
];

test("GET / returns 404", () => {
  const res = handle("GET", "/", seededState);
  assert.equal(res.status, 404);
  assert.equal(res.body.includes("Winter screening"), false);
});

test("pending public page returns 404 without the title", () => {
  const res = handle("GET", "/events/winter-screening", seededState);
  assert.equal(res.status, 404);
  assert.equal(res.body.includes("Winter screening"), false);
});

test("approved public page returns the guest fields", () => {
  const res = handle("GET", "/events/winter-screening", approvedState);
  assert.equal(res.status, 200);
  assert.equal(res.body.startsWith("<!DOCTYPE html>"), true);
  for (const text of guest) assert.equal(res.body.includes(text), true);
  assert.equal(res.body.includes("<h1>Winter screening</h1>"), true);
  assert.equal(res.body.includes("Publish"), false);
});

test("any other method or path returns 404", () => {
  const posted = handle("POST", "/events/winter-screening", approvedState);
  const other = handle("GET", "/nope", approvedState);
  assert.equal(posted.status, 404);
  assert.equal(other.status, 404);
  assert.equal(posted.body.includes("Winter screening"), false);
});
