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

function cookieFor(memberId) {
  const { password } = seededState.organization.members.find((member) => member.id === memberId);
  const body = new URLSearchParams({ member: memberId, password }).toString();
  const res = handle("POST", "/sign-in", seededState, { body });
  assert.equal(res.status, 303);
  return res.headers["set-cookie"].split(";")[0];
}

const memberCookie = cookieFor("film-club-member");
const leadCookie = cookieFor("film-club-lead");

function buttons(body) {
  return body.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

function assertSentToSignIn(res) {
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, "/sign-in");
  assert.equal(res.state, seededState);
  assert.equal(res.state.proposal.status, "pending_approval");
  assert.equal(res.body.includes("Winter screening"), false);
}

test("no cookie sends the proposal GET and the approve POST to /sign-in", () => {
  assertSentToSignIn(handle("GET", proposalPath, seededState));
  assertSentToSignIn(handle("POST", approvePath, seededState));
  assertSentToSignIn(handle("POST", approvePath, seededState, {}));
});

test("a garbage cookie behaves like no cookie", () => {
  for (const cookie of ["crea-session=not-a-token", "crea-session=", "crea-session", "other=1"]) {
    assertSentToSignIn(handle("GET", proposalPath, seededState, { cookie }));
    assertSentToSignIn(handle("POST", approvePath, seededState, { cookie }));
  }
});

test("a member reads the five fields with no Publish button", () => {
  const res = handle("GET", proposalPath, seededState, { cookie: memberCookie });
  assert.equal(res.status, 200);
  assert.equal(res.state, seededState);
  for (const text of guest) assert.equal(res.body.includes(text), true);
  assert.deepEqual(buttons(res.body), []);
  assert.equal(res.body.includes("Publish"), false);
  assert.equal(res.body.includes(approvePath), false);
});

test("a member approve POST returns 403 and the proposal stays pending", () => {
  const res = handle("POST", approvePath, seededState, { cookie: memberCookie });
  assert.equal(res.status, 403);
  assert.equal(res.headers["content-type"].startsWith("text/plain"), true);
  assert.equal(res.state, seededState);
  assert.equal(res.state.proposal.status, "pending_approval");
  assert.equal(handle("GET", publicPath, res.state).status, 404);
});

test("the lead reads the guest fields and one Publish button", () => {
  const res = handle("GET", proposalPath, seededState, { cookie: `theme=dark; ${leadCookie}` });
  assert.equal(res.status, 200);
  assert.equal(res.state, seededState);
  assert.equal(res.body.startsWith("<!DOCTYPE html>"), true);
  for (const text of guest) assert.equal(res.body.includes(text), true);
  assert.equal(res.body.includes(`action="${approvePath}"`), true);
  assert.equal(res.body.includes('method="post"'), true);
  assert.deepEqual(buttons(res.body), ['<button type="submit">Publish</button>']);
});

test("the guest link is 404 before the lead approves and the public page after", () => {
  const hidden = handle("GET", publicPath, seededState);
  assert.equal(hidden.status, 404);
  assert.equal(hidden.body.includes("Winter screening"), false);

  const posted = handle("POST", approvePath, seededState, { cookie: leadCookie });
  assert.equal(posted.status, 303);
  assert.equal(posted.headers.location, publicPath);
  assert.equal(posted.state.proposal.status, "published");
  assert.equal(seededState.proposal.status, "pending_approval");

  const page = handle("GET", posted.headers.location, posted.state);
  assert.equal(page.status, 200);
  assert.equal(page.state, posted.state);
  assert.equal(page.body.includes("<h1>Winter screening</h1>"), true);
  assert.equal(page.body.includes("Publish"), false);
});

test("a second lead POST stays on the public path and the proposal stays published", () => {
  const first = handle("POST", approvePath, seededState, { cookie: leadCookie });
  const second = handle("POST", approvePath, first.state, { cookie: leadCookie });
  assert.equal(second.status, 303);
  assert.equal(second.headers.location, publicPath);
  assert.equal(second.state.proposal.status, "published");
  assert.equal(first.state.proposal.status, "published");
});
