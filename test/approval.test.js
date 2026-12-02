import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";
import { handle } from "../src/server.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const seededState = loadSeed(seedPath);
const proposalPath = "/proposals/winter-screening";
const approvePath = "/proposals/winter-screening/approve";
const publicPath = "/events/winter-screening";

const guest = [
  "Film Club",
  "Winter screening",
  "Student center room 1",
  "One public screening of a student film.",
  "December 20, 2026, 7:00 PM",
];

test("GET /proposals/winter-screening returns the guest fields and Publish", () => {
  const res = handle("GET", proposalPath, seededState);
  assert.equal(res.status, 200);
  assert.equal(res.state, seededState);
  assert.equal(res.body.startsWith("<!DOCTYPE html>"), true);
  for (const text of guest) assert.equal(res.body.includes(text), true);
  assert.equal(res.body.includes('action="/proposals/winter-screening/approve"'), true);
  assert.equal(res.body.includes('method="post"'), true);
  const buttons = res.body.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.deepEqual(buttons, ["<button type=\"submit\">Publish</button>"]);
});

test("the first POST publishes and the following GET is the public page", () => {
  const hidden = handle("GET", publicPath, seededState);
  assert.equal(hidden.status, 404);
  assert.equal(hidden.state, seededState);
  assert.equal(hidden.body.includes("Winter screening"), false);

  const posted = handle("POST", approvePath, seededState);
  assert.equal(posted.status, 303);
  assert.equal(posted.headers.location, publicPath);
  assert.equal(posted.state.proposal.status, "published");
  assert.equal(seededState.proposal.status, "pending_approval");

  const page = handle("GET", posted.headers.location, posted.state);
  assert.equal(page.status, 200);
  assert.equal(page.state, posted.state);
  assert.equal(page.body.includes("Winter screening"), true);
  assert.equal(page.body.includes("<h1>Winter screening</h1>"), true);
  assert.equal(page.body.includes("Publish"), false);
});

test("a second POST stays on the public path and the proposal stays published", () => {
  const first = handle("POST", approvePath, seededState);
  const second = handle("POST", approvePath, first.state);
  assert.equal(second.status, 303);
  assert.equal(second.headers.location, publicPath);
  assert.equal(second.state.proposal.status, "published");
  assert.equal(first.state.proposal.status, "published");
});
