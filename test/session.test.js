import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";
import { memberFor, openSession } from "../src/session.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const { members } = loadSeed(seedPath).organization;
const lead = members.find((member) => member.id === "film-club-lead");
const TOKEN = /^[0-9a-f]{64}$/;

test("the right password returns a token for film-club-lead", () => {
  const { token, member } = openSession(members, "film-club-lead", lead.password);
  assert.match(token, TOKEN);
  assert.equal(member.id, "film-club-lead");
  assert.equal(memberFor(token).id, "film-club-lead");
});

test("a wrong password throws and leaves no readable token", () => {
  assert.throws(() => openSession(members, "film-club-lead", "wrong"), Error);
  assert.throws(() => openSession(members, "film-club-lead", `${lead.password}x`), Error);
  assert.equal(memberFor("not-a-token"), null);
  assert.equal(memberFor("0".repeat(64)), null);
  assert.equal(memberFor(undefined), null);
});

test("an unknown member id fails with the same error as a wrong password", () => {
  let wrong;
  let unknown;
  try {
    openSession(members, "film-club-lead", "wrong");
  } catch (error) {
    wrong = error;
  }
  try {
    openSession(members, "nobody", "");
  } catch (error) {
    unknown = error;
  }
  assert.ok(wrong instanceof Error);
  assert.ok(unknown instanceof Error);
  assert.equal(unknown.message, wrong.message);
});

test("a second open returns a new token for the same member", () => {
  const first = openSession(members, "film-club-lead", lead.password);
  const second = openSession(members, "film-club-lead", lead.password);
  assert.match(second.token, TOKEN);
  assert.notEqual(second.token, first.token);
  assert.equal(second.member.id, first.member.id);
  assert.equal(memberFor(first.token).id, "film-club-lead");
  assert.equal(memberFor(second.token).id, "film-club-lead");
});
