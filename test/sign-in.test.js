import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed } from "../src/records.js";
import { handle } from "../src/server.js";
import { memberFor } from "../src/session.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const seededState = loadSeed(seedPath);
const lead = seededState.organization.members.find((member) => member.id === "film-club-lead");
const alert = '<p role="alert">Wrong member id or password.</p>';

function signIn(member, password) {
  const body = new URLSearchParams({ member, password }).toString();
  return handle("POST", "/sign-in", seededState, { body });
}

function input(body, name) {
  return (body.match(/<input\b[^>]*>/g) ?? []).find((tag) => tag.includes(`name="${name}"`));
}

function setCookie(res) {
  const key = Object.keys(res.headers).find((name) => name.toLowerCase() === "set-cookie");
  return key === undefined ? undefined : res.headers[key];
}

test("GET /sign-in returns the form and no Publish", () => {
  const res = handle("GET", "/sign-in", seededState);
  assert.equal(res.status, 200);
  assert.equal(res.state, seededState);
  assert.equal(res.body.startsWith("<!DOCTYPE html>"), true);
  assert.equal(res.body.includes('<p class="host">Film Club</p>'), true);
  assert.equal(res.body.includes("<h1>Sign in</h1>"), true);
  assert.equal(res.body.includes('<form method="post" action="/sign-in">'), true);
  assert.equal(res.body.includes('<label for="member">'), true);
  const member = input(res.body, "member");
  for (const attribute of ['id="member"', 'autocomplete="username"', " required"]) {
    assert.equal(member.includes(attribute), true);
  }
  assert.equal(res.body.includes('<label for="password">'), true);
  const password = input(res.body, "password");
  for (const attribute of [
    'id="password"',
    'type="password"',
    'autocomplete="current-password"',
    " required",
  ]) {
    assert.equal(password.includes(attribute), true);
  }
  const buttons = res.body.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.deepEqual(buttons, ['<button type="submit">Sign in</button>']);
  assert.equal(res.body.includes("Publish"), false);
  assert.equal(res.body.includes("Wrong member id or password."), false);
  assert.equal(setCookie(res), undefined);
});

test("the correct lead POST returns 303 to the proposal with a crea-session cookie", () => {
  const res = signIn("film-club-lead", lead.password);
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, "/proposals/winter-screening");
  assert.equal(res.state, seededState);

  const [pair, ...attributes] = setCookie(res).split(";").map((part) => part.trim());
  const [name, value] = pair.split("=");
  assert.equal(name, "crea-session");
  assert.equal(attributes.includes("HttpOnly"), true);
  assert.equal(attributes.includes("SameSite=Lax"), true);
  assert.equal(memberFor(value).id, "film-club-lead");

  const next = handle("GET", res.headers.location, res.state, { cookie: pair });
  assert.equal(next.status, 200);
  assert.equal(next.body.includes("<h1>Winter screening</h1>"), true);
});

test("a wrong password returns 401, no cookie, and the typed member id", () => {
  const res = signIn("film-club-lead", "not-the-lead-secret");
  assert.equal(res.status, 401);
  assert.equal(setCookie(res), undefined);
  assert.equal(res.state, seededState);
  assert.equal(res.body.includes("<h1>Sign in</h1>"), true);
  assert.equal(res.body.includes(alert), true);
  assert.equal(res.body.includes('value="film-club-lead"'), true);
  assert.equal(res.body.includes("not-the-lead-secret"), false);
});

test("an unknown member id returns 401 and no cookie", () => {
  const res = signIn("nobody", lead.password);
  assert.equal(res.status, 401);
  assert.equal(setCookie(res), undefined);
  assert.equal(res.body.includes(alert), true);
});

test("a POST with no body returns 401 and no cookie", () => {
  for (const res of [
    handle("POST", "/sign-in", seededState),
    handle("POST", "/sign-in", seededState, {}),
    handle("POST", "/sign-in", seededState, { body: "" }),
  ]) {
    assert.equal(res.status, 401);
    assert.equal(setCookie(res), undefined);
    assert.equal(res.body.includes(alert), true);
    assert.equal(res.body.includes('value=""'), true);
  }
});

test("the typed member id is escaped in the input", () => {
  const res = signIn('"><script>x</script>', "nope");
  assert.equal(res.status, 401);
  assert.equal(res.body.includes("<script>"), false);
  assert.equal(res.body.includes('value="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"'), true);
});
