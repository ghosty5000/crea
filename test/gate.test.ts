// The team gate, app/lib/gate.ts ("m1-08-membership-gate" in PLAN-m1.md). Each expected answer is the plan's: a
// lead and a member of the team pass; a member of another team, a removed member and a team that does not exist get
// one 404, the same bytes each time; a request with no session goes to /sign-in; and the gate asks WorkOS nothing.
// The rows are put in place with plain SQL, on a real local D1, so the gate is not proven with the store's own writes.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import fc from "fast-check";
import { readSession, sessionCookie } from "../app/lib/auth.ts";
import { gate } from "../app/lib/gate.ts";
import { changeInsert, count, freshDatabase, memberInsert, organizationInsert, removal } from "./lib/database.ts";
import { asking, bytesOf, cookieFor, counting, DEPLOYED, ORIGIN, outcome, pair } from "./lib/people.ts";

fc.configureGlobal({ includeErrorInReport: true });

const { db, dispose } = await freshDatabase();
test.after(dispose);

// Made new on every run, so this file holds no cookie password a deployed build would accept.
const PASSWORD = randomBytes(32).toString("base64url");
const PREVIOUS = randomBytes(32).toString("base64url");
const counted = counting(db);
const env = { DB: counted.db, WORKOS_COOKIE_PASSWORD: PASSWORD };

const FILM = "org_film";
const TOKYO = "org_tokyo";
await db.batch([
  organizationInsert(db, FILM, "film-club", "Film Club"),
  organizationInsert(db, TOKYO, "tokyo-makers", "Tokyo Makers"),
  memberInsert(db, FILM, "user_ana", "lead", "Ana"),
  memberInsert(db, FILM, "user_sam", "member", "Sam"),
  memberInsert(db, TOKYO, "user_yuki", "lead", "Yuki"),
  memberInsert(db, TOKYO, "user_ren", "member", "Ren"),
  // Rex was a Film Club member until the operator removed him: no row is left, only the record of both changes.
  memberInsert(db, FILM, "user_rex", "member", "Rex"),
  changeInsert(db, FILM, "user_rex", "added", "member"),
  ...removal(db, FILM, "user_rex"),
]);

// What the gate answered `userId`, or a request with no cookie, at a team's page.
async function at(slug: string | undefined, userId?: string, gateEnv = env) {
  const cookie = userId ? await cookieFor(userId, PASSWORD) : undefined;
  return outcome(gate(asking(`/o/${slug}`, cookie), slug, gateEnv, DEPLOYED));
}

test("gate matrix: a lead and a member pass; a member of another team, a removed member and a signed-out request do not (findings 2, 3)", async () => {
  const lead = await at("film-club", "user_ana");
  assert.equal(lead.kind, "through");
  if (lead.kind === "through") {
    assert.deepEqual({ ...lead.gated.access.organization }, { id: FILM, slug: "film-club", name: "Film Club", time_zone: "America/New_York", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 });
    assert.deepEqual({ ...lead.gated.access.member }, { workos_user_id: "user_ana", organization_id: FILM, role: "lead", name: "Ana" });
  }
  const member = await at("film-club", "user_sam");
  assert.equal(member.kind, "through");
  if (member.kind === "through") {
    assert.equal(member.gated.access.organization.id, FILM);
    assert.deepEqual({ ...member.gated.access.member }, { workos_user_id: "user_sam", organization_id: FILM, role: "member", name: "Sam" });
  }

  for (const [who, userId] of [["another team's lead", "user_yuki"], ["another team's member", "user_ren"], ["a removed member", "user_rex"], ["a person on no team", "user_nobody"]] as const) {
    const refused = await at("film-club", userId);
    assert.equal(refused.kind, "not-found", `${who} at Film Club's page`);
  }

  const signedOut = await at("film-club");
  assert.equal(signedOut.kind, "sign-in", "a request with no cookie");
  if (signedOut.kind === "sign-in") assert.equal(signedOut.response.headers.get("Cache-Control"), "private, no-store");

  // The other way round, so the matrix is not one team's luck.
  assert.equal((await at("tokyo-makers", "user_yuki")).kind, "through");
  assert.equal((await at("tokyo-makers", "user_ren")).kind, "through");
  assert.equal((await at("tokyo-makers", "user_ana")).kind, "not-found");
  assert.equal((await at("tokyo-makers", "user_sam")).kind, "not-found");
});

test('the 404 for "not your team" and for "no such team" are byte-identical', async () => {
  const answers: Record<string, Awaited<ReturnType<typeof at>>> = {
    "another team's lead at a team that exists": await at("film-club", "user_yuki"),
    "a removed member at their old team": await at("film-club", "user_rex"),
    "a person on no team at a team that exists": await at("film-club", "user_nobody"),
    "a lead at a team that does not exist": await at("no-such-team", "user_ana"),
    "a person on no team at a team that does not exist": await at("no-such-team", "user_nobody"),
    "a lead at an address with no slug": await at(undefined, "user_ana"),
    "a lead at an empty slug": await at("", "user_ana"),
    "a lead at their own slug in other letters": await at("Film-Club", "user_ana"),
    "a lead at a slug that is SQL": await at("film-club' OR '1'='1", "user_ana"),
  };
  const reference = answers["a lead at a team that does not exist"];
  assert.equal(reference.kind, "not-found");
  if (reference.kind !== "not-found") return;
  const wanted = await bytesOf(reference.response);
  assert.deepEqual(wanted, { status: 404, statusText: "Not Found", headers: [["cache-control", "private, no-store"]], body: "" });
  for (const [what, answer] of Object.entries(answers)) {
    assert.equal(answer.kind, "not-found", what);
    if (answer.kind === "not-found") assert.deepEqual(await bytesOf(answer.response), wanted, what);
  }
});

test("the gate makes no call to WorkOS, or to anything else", async (t) => {
  const asked = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("the gate asked another server");
  });
  for (const slug of ["film-club", "tokyo-makers", "no-such-team"]) {
    for (const userId of ["user_ana", "user_sam", "user_yuki", "user_rex", "user_nobody", undefined]) await at(slug, userId);
  }
  // A session from a planned key change is sealed again without asking anyone either.
  const old = pair(await sessionCookie({ userId: "user_ana", email: "ana@example.com", sessionId: "s" }, PREVIOUS, new URL(ORIGIN), DEPLOYED));
  const changed = await outcome(gate(asking("/o/film-club", old), "film-club", { ...env, WORKOS_COOKIE_PASSWORD_PREVIOUS: PREVIOUS }, DEPLOYED));
  assert.equal(changed.kind, "through");
  assert.equal(asked.mock.callCount(), 0);
  // And the file has no way to: it imports the session reader, the store and the log line's note (m1-22a), and names
  // no fetch. The log file imports only React Router's context and names no fetch either.
  const source = readFileSync(new URL("../app/lib/gate.ts", import.meta.url), "utf8");
  assert.deepEqual([...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).sort(), ["./auth.ts", "./log.ts", "./store.ts", "./store.ts"]);
  assert.doesNotMatch(source.replace(/^\s*\/\/.*$/gm, ""), /fetch|workos\.com/i);
  const log = readFileSync(new URL("../app/lib/log.ts", import.meta.url), "utf8");
  assert.deepEqual([...log.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["react-router"]);
  assert.doesNotMatch(log.replace(/^\s*\/\/.*$/gm, ""), /fetch|workos\.com/i);
});

test("a request with no session, or one that does not open, goes to /sign-in before the database is asked anything", async () => {
  const good = await cookieFor("user_ana", PASSWORD);
  const [name, sealed] = good.split("=");
  const cookies: Record<string, string | undefined> = {
    "no cookie": undefined,
    "another cookie": "theme=dark",
    "an empty session cookie": `${name}=`,
    "a garbled session cookie": `${name}=not-a-sealed-session`,
    "a session with one character changed": `${name}=${sealed.slice(0, 30)}${sealed[30] === "A" ? "B" : "A"}${sealed.slice(31)}`,
    "a session sealed with another key": await cookieFor("user_ana", randomBytes(32).toString("base64url")),
    "a session past its seven days": await cookieFor("user_ana", PASSWORD, Date.now() - 8 * 24 * 60 * 60 * 1000),
  };
  for (const [what, cookie] of Object.entries(cookies)) {
    for (const slug of ["film-club", "no-such-team"]) {
      counted.reset();
      const answer = await outcome(gate(asking(`/o/${slug}`, cookie), slug, env, DEPLOYED));
      assert.equal(answer.kind, "sign-in", `${what} at /o/${slug}`);
      assert.equal(counted.queries(), 0, `${what} at /o/${slug} reached the database`);
      if (answer.kind === "sign-in") assert.deepEqual(answer.response.headers.getSetCookie(), [], `${what} was handed a cookie`);
    }
  }
  // The control: the cookie these were made from passes, with one query, the membership row.
  counted.reset();
  assert.equal((await outcome(gate(asking("/o/film-club", good), "film-club", env, DEPLOYED))).kind, "through");
  assert.equal(counted.queries(), 1);
});

test("a member who is removed is refused on their very next request, with the session they already hold (finding 3)", async () => {
  await db.batch([memberInsert(db, FILM, "user_kim", "member", "Kim"), changeInsert(db, FILM, "user_kim", "added", "member")]);
  const cookie = await cookieFor("user_kim", PASSWORD);
  const click = () => outcome(gate(asking("/o/film-club", cookie), "film-club", env, DEPLOYED));
  assert.equal((await click()).kind, "through");
  await db.batch(removal(db, FILM, "user_kim"));
  const next = await click();
  assert.equal(next.kind, "not-found");
  const stranger = await at("no-such-team", "user_kim");
  if (next.kind === "not-found" && stranger.kind === "not-found") assert.deepEqual(await bytesOf(next.response), await bytesOf(stranger.response));
  // The session itself is still good: it is the row that decides.
  assert.equal((await readSession(asking("/o/film-club", cookie), PASSWORD, DEPLOYED))?.userId, "user_kim");
  // Added again, the same session passes again.
  await db.batch([memberInsert(db, FILM, "user_kim", "member", "Kim")]);
  assert.equal((await click()).kind, "through");
});

test("a role this release does not know is no access, the same 404", async () => {
  await db.batch([memberInsert(db, FILM, "user_owner", "owner", "Olu")]);
  const refused = await at("film-club", "user_owner");
  const stranger = await at("no-such-team", "user_owner");
  assert.equal(refused.kind, "not-found");
  if (refused.kind === "not-found" && stranger.kind === "not-found") assert.deepEqual(await bytesOf(refused.response), await bytesOf(stranger.response));
});

test("during a key change the gate hands back the session sealed with the current key, on the answer of a request it lets through", async () => {
  const twoKeys = { ...env, WORKOS_COOKIE_PASSWORD_PREVIOUS: PREVIOUS };
  const session = { userId: "user_ana", email: "ana@example.com", sessionId: "session_ana" };
  const old = pair(await sessionCookie(session, PREVIOUS, new URL(ORIGIN), DEPLOYED));
  const through = await outcome(gate(asking("/o/film-club", old), "film-club", twoKeys, DEPLOYED));
  assert.equal(through.kind, "through");
  if (through.kind !== "through") return;
  const [resealed, ...more] = through.gated.headers.getSetCookie();
  assert.deepEqual(more, []);
  assert.match(pair(resealed ?? ""), /^crea-session=v1\.[\w-]+$/);
  assert.notEqual(pair(resealed), old);
  // The current key alone opens the new cookie, and the previous key alone does not.
  assert.deepEqual(await readSession(asking("/o/film-club", pair(resealed)), PASSWORD, DEPLOYED), session);
  assert.equal(await readSession(asking("/o/film-club", pair(resealed)), PREVIOUS, DEPLOYED), null);
  // The next request carries the new cookie and is given no further one.
  const next = await outcome(gate(asking("/o/film-club", pair(resealed)), "film-club", twoKeys, DEPLOYED));
  assert.equal(next.kind, "through");
  if (next.kind === "through") assert.deepEqual([...next.gated.headers], []);

  // A session from the old key is still only as good as its row: another team's page is the same 404, with no cookie on it.
  const elsewhere = await outcome(gate(asking("/o/tokyo-makers", old), "tokyo-makers", twoKeys, DEPLOYED));
  const reference = await at("no-such-team", "user_ana");
  assert.equal(elsewhere.kind, "not-found");
  if (elsewhere.kind === "not-found" && reference.kind === "not-found") assert.deepEqual(await bytesOf(elsewhere.response), await bytesOf(reference.response));
  // With no previous key set, as after the leak procedure, the old session is signed out.
  assert.equal((await outcome(gate(asking("/o/film-club", old), "film-club", env, DEPLOYED))).kind, "sign-in");
  // A bad previous key is an error on every request, as in auth.ts, never a pass.
  await assert.rejects(gate(asking("/o/film-club", old), "film-club", { ...env, WORKOS_COOKIE_PASSWORD_PREVIOUS: "short" }, DEPLOYED), /WORKOS_COOKIE_PASSWORD_PREVIOUS/);
});

// The matrix again, over made-up histories. Three people and three teams start with no memberships. fast-check makes
// up a run of changes (a person is added as a lead or a member, or under a role this release does not know, or is
// removed) and the kind of cookie each person holds. After every change, every person is tried at every team, and at
// a team that does not exist. A model that holds nothing but "who has a row with which role" says what each must get.
const PEOPLE = ["p0", "p1", "p2"] as const;
const TEAMS = ["t0", "t1", "t2"] as const;
const change = fc.record({
  person: fc.constantFrom(...PEOPLE),
  team: fc.constantFrom(...TEAMS),
  to: fc.constantFrom("lead", "member", "owner", "removed"),
});
const holding = fc.constantFrom("a session", "no cookie", "a session sealed with another key", "an expired session");
let run = 0;

test("for any history of adding and removing, a request passes exactly when it has a session and a current row with a role this release knows", async () => {
  const strangerKey = randomBytes(32).toString("base64url");
  await fc.assert(
    fc.asyncProperty(fc.array(change, { minLength: 1, maxLength: 6 }), fc.tuple(holding, holding, holding), async (changes, cookies) => {
      // Each run gets its own teams and people, so runs share one database without sharing rows.
      const prefix = `r${run++}`;
      const org = (team: string) => `${prefix}-${team}`;
      const user = (person: string) => `${prefix}-${person}`;
      await db.batch(TEAMS.map((team) => organizationInsert(db, org(team), org(team), `Team ${team}`)));
      const held = new Map<string, string | undefined>();
      for (const [i, person] of PEOPLE.entries()) {
        const kind = cookies[i];
        const sealed =
          kind === "a session" ? await cookieFor(user(person), PASSWORD)
          : kind === "a session sealed with another key" ? await cookieFor(user(person), strangerKey)
          : kind === "an expired session" ? await cookieFor(user(person), PASSWORD, Date.now() - 8 * 24 * 60 * 60 * 1000)
          : undefined;
        held.set(person, sealed);
      }
      const rows = new Map<string, string>();
      for (const { person, team, to } of changes) {
        const key = `${person}@${team}`;
        if (to === "removed") {
          await db.batch(removal(db, org(team), user(person)));
          rows.delete(key);
        } else if (!rows.has(key)) {
          await db.batch([memberInsert(db, org(team), user(person), to), changeInsert(db, org(team), user(person), "added", to)]);
          rows.set(key, to);
        }
        for (const [i, who] of PEOPLE.entries()) {
          for (const where of [...TEAMS, "nowhere"]) {
            const slug = org(where);
            const got = await outcome(gate(asking(`/o/${slug}`, held.get(who)), slug, env, DEPLOYED));
            const role = rows.get(`${who}@${where}`);
            const want = cookies[i] !== "a session" ? "sign-in" : role === "lead" || role === "member" ? "through" : "not-found";
            assert.equal(got.kind, want, `${who} holding ${cookies[i]}, ${role ? `a ${role}` : "with no row"} at ${where}, after ${JSON.stringify(changes)}`);
            if (got.kind === "through") {
              // The access is for this person in this team and no other.
              assert.deepEqual([got.gated.access.organization.id, got.gated.access.member.workos_user_id, got.gated.access.member.role], [slug, user(who), role]);
            }
          }
        }
      }
    }),
    { numRuns: 25 },
  );
  assert.ok((await count(db, "membership_changes", "action = 'removed'")) > 0, "no made-up history removed anyone, so the removed case was never tried");
});

// Independent evaluator, P2-3: the gate must hand the build flag to the session reader, so a deployed build refuses a
// session sealed with a placeholder password, which anyone can read in checks.yml.
test("in a deployed build the gate refuses a placeholder cookie password, and in a development build it uses it", async () => {
  const placeholder = "a-placeholder-cookie-password-of-32-chars";
  const session = { userId: "user_ana", email: "ana@example.com", sessionId: "session_ana" };
  // Sealed as the local runner seals it: a development build.
  const cookie = pair(await sessionCookie(session, placeholder, new URL(ORIGIN), true));
  const placeholderEnv = { ...env, WORKOS_COOKIE_PASSWORD: placeholder };
  await assert.rejects(gate(asking("/o/film-club", cookie), "film-club", placeholderEnv, false), /placeholder/);
  const passed = await gate(asking("/o/film-club", cookie), "film-club", placeholderEnv, true);
  assert.equal(passed.access.member.role, "lead");
});
