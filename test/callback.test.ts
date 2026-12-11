// The sign-in callback from end to end ("m1-08-membership-gate" in PLAN-m1.md): auth.ts's finishSignIn with the
// `arrive` the route gives it (app/lib/landing.ts), over a real local D1, with a stand-in for WorkOS's two
// addresses. The plan's rules: the callback copies the person's WorkOS memberships into memberships and writes a
// membership_changes row for each one it adds; it never adds a person whose latest membership_changes row in that
// organization is `removed`; and the person lands on their team's page, or on a short list when on several teams.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { finishSignIn, readSession, startSignIn } from "../app/lib/auth.ts";
import { gate } from "../app/lib/gate.ts";
import { arrive, homeOf } from "../app/lib/landing.ts";
import { changeInsert, count, freshDatabase, memberInsert, organizationInsert, removal } from "./lib/database.ts";
import { asking, DEPLOYED, ORIGIN, outcome, pair } from "./lib/people.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

const keys = { WORKOS_API_KEY: "sk_test_not_a_key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: randomBytes(32).toString("base64url") };
const env = { DB: db, ...keys };

const FILM = { id: "id_film", slug: "film-club", workos: "org_01FILM" };
const TOKYO = { id: "id_tokyo", slug: "tokyo-makers", workos: "org_01TOKYO" };
await db.batch([
  organizationInsert(db, FILM.id, FILM.slug, "Film Club"),
  organizationInsert(db, TOKYO.id, TOKYO.slug, "Tokyo Makers"),
  db.prepare("UPDATE organizations SET workos_org_id = ? WHERE id = ?").bind(FILM.workos, FILM.id),
  db.prepare("UPDATE organizations SET workos_org_id = ? WHERE id = ?").bind(TOKYO.workos, TOKYO.id),
]);

type Held = { organization_id: unknown; role?: unknown; status?: unknown; user_id?: unknown };
type Person = { id: string; email: string; first_name?: unknown; last_name?: unknown };
const AUTHENTICATE = "https://api.workos.com/user_management/authenticate";
const MEMBERSHIPS = "https://api.workos.com/user_management/organization_memberships";
const accessToken = (claims: unknown) => `${btoa(JSON.stringify({ alg: "RS256" }))}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.a-signature`;
// A membership as WorkOS lists it, for `userId` unless the test says otherwise.
const item = (userId: string, held: Held) => ({ object: "organization_membership", id: "om_01", user_id: userId, status: "active", role: { slug: "member" }, ...held, ...(typeof held.role === "string" ? { role: { slug: held.role } } : {}) });

// Stands in for WorkOS: the code is swapped for `person`, and the list of memberships is answered by `list`, which
// is given the request and by default answers with `held` in one page. Records every request made.
function workos(t: test.TestContext, person: Person, held: Held[], list?: (url: URL, init: RequestInit | undefined) => Response | Promise<Response>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.href === AUTHENTICATE) return Response.json({ user: { object: "user", ...person }, access_token: accessToken({ sub: person.id, sid: `session_${person.id}` }), refresh_token: "a-refresh-token" });
    if (url.origin + url.pathname === MEMBERSHIPS) return list ? list(url, init) : Response.json({ object: "list", data: held.map((h) => item(person.id, h)), list_metadata: { before: null, after: null } });
    throw new Error(`the callback asked ${url.origin}${url.pathname}, which is not one of WorkOS's two addresses`);
  });
  return calls;
}

// One whole sign-in, as a browser makes it. Answers with where it landed, the session cookie it was given, and the
// fixed reasons the sign-in gave for its log line (app/lib/log.ts).
async function signIn(): Promise<{ status: number; location: string | null; cookie: string | undefined; heard: string[] }> {
  const heard: string[] = [];
  const note = (reason: string) => void heard.push(reason);
  const begun = await startSignIn(new Request(`${ORIGIN}/sign-in`), keys, DEPLOYED);
  const state = new URL(begun.headers.get("Location") ?? "").searchParams.get("state");
  const request = new Request(`${ORIGIN}/callback?code=the-code&state=${state}`, { headers: { Cookie: pair(begun.headers.get("Set-Cookie") ?? "") } });
  const res = await finishSignIn(request, keys, DEPLOYED, (person) => arrive(env, person, note), note);
  const session = res.headers.getSetCookie().find((c) => c.startsWith("crea-session=v1."));
  return { status: res.status, location: res.headers.get("Location"), cookie: session ? pair(session) : undefined, heard };
}

const rowsOf = async (userId: string) =>
  (await db.prepare("SELECT organization_id, role, name FROM memberships WHERE workos_user_id = ? ORDER BY organization_id").bind(userId).all<{ organization_id: string; role: string; name: string }>()).results;
const changesOf = async (userId: string) =>
  (await db.prepare("SELECT organization_id, action, role, actor_kind, actor_id FROM membership_changes WHERE workos_user_id = ? ORDER BY id").bind(userId).all()).results;
const atTeam = (slug: string, cookie?: string) => outcome(gate(asking(`/o/${slug}`, cookie), slug, env, DEPLOYED));

test("the callback copies each WorkOS membership into memberships and writes a membership_changes row for each one it adds", async (t) => {
  const lee = { id: "user_lee", email: "lee@example.com", first_name: "Lee", last_name: "Park" };
  const calls = workos(t, lee, [{ organization_id: FILM.workos, role: "lead" }, { organization_id: TOKYO.workos, role: "member" }]);
  const first = await signIn();
  assert.equal(first.status, 302);
  assert.deepEqual(await rowsOf("user_lee"), [
    { organization_id: FILM.id, role: "lead", name: "Lee Park" },
    { organization_id: TOKYO.id, role: "member", name: "Lee Park" },
  ]);
  assert.deepEqual(await changesOf("user_lee"), [
    { organization_id: FILM.id, action: "added", role: "lead", actor_kind: "person", actor_id: "user_lee" },
    { organization_id: TOKYO.id, action: "added", role: "member", actor_kind: "person", actor_id: "user_lee" },
  ]);
  // On two teams, so the short list.
  assert.equal(first.location, "/teams");
  // The session the callback set opens both teams at the gate.
  assert.equal((await atTeam(FILM.slug, first.cookie)).kind, "through");
  assert.equal((await atTeam(TOKYO.slug, first.cookie)).kind, "through");

  // WorkOS was asked twice: for the person, then for their memberships, with Crea's key and for this person only.
  assert.deepEqual(calls.map((c) => c.url.origin + c.url.pathname), [AUTHENTICATE, MEMBERSHIPS]);
  assert.deepEqual(Object.fromEntries(calls[1].url.searchParams), { user_id: "user_lee", limit: "100" });
  assert.equal(new Headers(calls[1].init?.headers).get("Authorization"), `Bearer ${keys.WORKOS_API_KEY}`);
  assert.ok(calls[1].init?.signal instanceof AbortSignal, "the request for the memberships has no deadline");

  // Signing in again adds nothing: one row for each membership added, not one for each sign-in.
  await signIn();
  assert.equal((await rowsOf("user_lee")).length, 2);
  assert.equal((await changesOf("user_lee")).length, 2);
});

test("a person on one team lands on that team's page, and that team's only", async (t) => {
  workos(t, { id: "user_ana", email: "ana@example.com", first_name: "Ana" }, [{ organization_id: FILM.workos, role: "lead" }]);
  const landed = await signIn();
  assert.equal(landed.location, "/o/film-club");
  assert.deepEqual(await rowsOf("user_ana"), [{ organization_id: FILM.id, role: "lead", name: "Ana" }]);
  const own = await atTeam(FILM.slug, landed.cookie);
  assert.equal(own.kind, "through");
  if (own.kind === "through") assert.deepEqual([own.gated.access.member.role, own.gated.access.member.name], ["lead", "Ana"]);
  assert.equal((await atTeam(TOKYO.slug, landed.cookie)).kind, "not-found");
});

test("a person removed in D1 whose WorkOS membership is still there signs in again: no row, and their team page answers 404; after a later `invited` row, signing in adds the row", async (t) => {
  // Rex was a Film Club member. The operator's remove-member deleted his row, and its WorkOS step failed.
  await db.batch([memberInsert(db, FILM.id, "user_rex", "member", "Rex"), changeInsert(db, FILM.id, "user_rex", "added", "member"), ...removal(db, FILM.id, "user_rex")]);
  workos(t, { id: "user_rex", email: "rex@example.com", first_name: "Rex" }, [{ organization_id: FILM.workos, role: "member" }]);

  const back = await signIn();
  assert.equal(back.status, 302, "he can still sign in to WorkOS");
  assert.deepEqual(await rowsOf("user_rex"), [], "the callback added a row for a removed person");
  assert.deepEqual((await changesOf("user_rex")).map((c) => c.action), ["added", "removed"]);
  assert.equal(back.location, "/teams");
  const refused = await atTeam(FILM.slug, back.cookie);
  assert.equal(refused.kind, "not-found");
  // The same 404 a team that does not exist gets.
  const unknown = await atTeam("no-such-team", back.cookie);
  if (refused.kind === "not-found" && unknown.kind === "not-found") {
    assert.deepEqual([refused.response.status, [...refused.response.headers], await refused.response.text()], [unknown.response.status, [...unknown.response.headers], await unknown.response.text()]);
  }

  // The operator invites him again.
  await db.batch([changeInsert(db, FILM.id, "user_rex", "invited", "member")]);
  const invited = await signIn();
  assert.deepEqual(await rowsOf("user_rex"), [{ organization_id: FILM.id, role: "member", name: "Rex" }]);
  assert.deepEqual((await changesOf("user_rex")).map((c) => c.action), ["added", "removed", "invited", "added"]);
  assert.equal(invited.location, "/o/film-club");
  assert.equal((await atTeam(FILM.slug, invited.cookie)).kind, "through");
});

test("only an active membership of this person, in a team Crea holds, with the role lead or member, is copied", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const held: Held[] = [
    { organization_id: FILM.workos, role: "member", status: "pending" },
    { organization_id: FILM.workos, role: "member", status: "inactive" },
    { organization_id: FILM.workos, role: "member", user_id: "user_someone_else" },
    { organization_id: "org_01CREA_DOES_NOT_HOLD", role: "member" },
    { organization_id: FILM.workos, role: "admin" },
    { organization_id: FILM.workos, role: "Lead" },
    { organization_id: FILM.workos, role: "__proto__" },
    { organization_id: FILM.workos, role: "toString" },
    { organization_id: FILM.workos, role: { slug: 7 } },
    { organization_id: FILM.workos, role: null },
    { organization_id: 7, role: "member" },
    { organization_id: "", role: "member" },
    { organization_id: "o".repeat(201), role: "member" },
  ];
  workos(t, { id: "user_odd", email: "odd@example.com" }, held, () =>
    Response.json({ object: "list", data: [null, "a membership", 7, ...held.map((h) => item("user_odd", h))], list_metadata: {} }),
  );
  const landed = await signIn();
  assert.equal(landed.status, 302);
  assert.deepEqual(await rowsOf("user_odd"), []);
  assert.deepEqual(await changesOf("user_odd"), []);
  assert.equal(landed.location, "/teams");
  assert.equal((await atTeam(FILM.slug, landed.cookie)).kind, "not-found");
  // The four roles that are text but not Crea's are each reported, as a fixed reason for the request's log line,
  // and nothing is printed.
  assert.deepEqual(landed.heard, Array(4).fill("workos_role_unknown"));
  assert.equal(logged.mock.callCount(), 0);

  // The control: the same person with one good membership among the bad ones gets that one.
  workos(t, { id: "user_odd", email: "odd@example.com" }, [...held, { organization_id: TOKYO.workos, role: "lead" }]);
  assert.equal((await signIn()).location, "/o/tokyo-makers");
  assert.deepEqual(await rowsOf("user_odd"), [{ organization_id: TOKYO.id, role: "lead", name: "odd@example.com" }]);
});

test("the name saved is the one WorkOS holds, or the email when it holds none, and never over 200 characters", async (t) => {
  const cases: [Partial<Person>, string][] = [
    [{ first_name: "Paweł", last_name: "Śliwiński-Żółć" }, "Paweł Śliwiński-Żółć"],
    [{ first_name: "  Mononym  ", last_name: null }, "Mononym"],
    [{ first_name: null, last_name: "Park" }, "Park"],
    [{ first_name: "", last_name: "   " }, "EMAIL"],
    [{ first_name: 7, last_name: ["Park"] }, "EMAIL"],
    [{}, "EMAIL"],
    [{ first_name: "名".repeat(150), last_name: "😀".repeat(150) }, `${"名".repeat(150)} ${"😀".repeat(49)}`],
  ];
  for (const [i, [names, want]] of cases.entries()) {
    const person = { id: `user_named_${i}`, email: `named${i}@example.com`, ...names };
    workos(t, person, [{ organization_id: FILM.workos, role: "member" }]);
    await signIn();
    const [row] = await rowsOf(person.id);
    assert.equal(row?.name, want === "EMAIL" ? person.email : want, JSON.stringify(names));
    assert.ok([...(row?.name ?? "")].length <= 200);
    t.mock.restoreAll();
  }
});

test("a long list of memberships is read page by page", async (t) => {
  const pages: Record<string, { data: Held[]; after: string | null }> = {
    first: { data: [{ organization_id: "org_01CREA_DOES_NOT_HOLD", role: "member" }], after: "om_page_2" },
    om_page_2: { data: [{ organization_id: FILM.workos, role: "member" }], after: "om_page_3" },
    om_page_3: { data: [{ organization_id: TOKYO.workos, role: "lead" }], after: null },
  };
  const calls = workos(t, { id: "user_paged", email: "paged@example.com" }, [], (url) => {
    const page = pages[url.searchParams.get("after") ?? "first"];
    return Response.json({ object: "list", data: page.data.map((h) => item("user_paged", h)), list_metadata: { after: page.after } });
  });
  assert.equal((await signIn()).location, "/teams");
  assert.deepEqual((await rowsOf("user_paged")).map((r) => [r.organization_id, r.role]), [[FILM.id, "member"], [TOKYO.id, "lead"]]);
  assert.deepEqual(calls.slice(1).map((c) => c.url.searchParams.get("after")), [null, "om_page_2", "om_page_3"]);
});

test("when WorkOS cannot list the memberships the person still signs in, on the rows Crea already holds, and the failure is logged", async (t) => {
  await db.batch([memberInsert(db, TOKYO.id, "user_yuki", "lead", "Yuki")]);
  const yuki = { id: "user_yuki", email: "yuki@example.com", first_name: "Yuki" };
  // The third column is the message each failure throws inside workosMemberships, which never reaches the log.
  const failures: [string, () => Response | Promise<Response>, RegExp][] = [
    ["a 500", () => new Response("<html>bad gateway</html>", { status: 502 }), /WorkOS answered 502/],
    ["a refusal of the key", () => Response.json({ message: "Unauthorized" }, { status: 401 }), /WorkOS answered 401/],
    ["an answer that is not JSON", () => new Response("not json"), /SyntaxError/],
    ["an answer with no list", () => Response.json({ object: "list" }), /without a list/],
    ["a list that is not a list", () => Response.json({ data: { organization_id: FILM.workos } }), /without a list/],
    ["a connection that fails", () => Promise.reject(new TypeError("fetch failed")), /fetch failed/],
    // Six pages that each name a next one: more than the five the callback will read.
    ["a list that never ends", () => Response.json({ data: [item("user_yuki", { organization_id: FILM.workos, role: "lead" })], list_metadata: { after: "om_again" } }), /more than 500 memberships/],
  ];
  for (const [what, list] of failures) {
    const logged = t.mock.method(console, "error", () => {});
    const calls = workos(t, yuki, [], list);
    const landed = await signIn();
    assert.equal(landed.status, 302, what);
    assert.equal(landed.location, "/o/tokyo-makers", what);
    assert.equal((await readSession(asking("/o/tokyo-makers", landed.cookie), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED))?.userId, "user_yuki", what);
    assert.deepEqual(await rowsOf("user_yuki"), [{ organization_id: TOKYO.id, role: "lead", name: "Yuki" }], `${what}: nothing is copied from a list that failed part-way`);
    // The failure reaches the request's log line as one fixed reason, holding none of what WorkOS said, and nothing
    // is printed beside it. The message each failure throws stays in workosMemberships, never in the log.
    assert.deepEqual(landed.heard, ["workos_memberships_failed"], what);
    assert.equal(logged.mock.callCount(), 0, what);
    assert.ok(calls.length <= 6, `${what}: WorkOS was asked ${calls.length} times`);
    t.mock.restoreAll();
  }
});

test("the request for the memberships carries a 10 s deadline, and a WorkOS that never answers it does not hold the sign-in open", async (t) => {
  await db.batch([memberInsert(db, FILM.id, "user_sam", "member", "Sam")]);
  // The deadlines are signals this test aborts, so no test waits ten seconds. The first is the code's, the second the list's.
  const deadlines = [new AbortController(), new AbortController()];
  let made = 0;
  const timeouts = t.mock.method(AbortSignal, "timeout", () => deadlines[made++].signal);
  let reached = () => {};
  const listing = new Promise<void>((resolve) => (reached = resolve));
  const logged = t.mock.method(console, "error", () => {});
  workos(t, { id: "user_sam", email: "sam@example.com" }, [], (_url, init) => {
    reached();
    const signal = init?.signal;
    if (!signal) return Promise.reject(new Error("the request for the memberships has no signal, so it would wait for good"));
    return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  const landing = signIn();
  await listing;
  assert.deepEqual(timeouts.mock.calls.map((call) => call.arguments), [[10_000], [10_000]]);
  deadlines[1].abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  const landed = await landing;
  assert.equal(landed.location, "/o/film-club");
  assert.deepEqual(landed.heard, ["workos_memberships_failed"]);
  assert.equal(logged.mock.callCount(), 0);
});

test("a sign-in is an error and sets no session when the database cannot be read or written", async (t) => {
  workos(t, { id: "user_ana", email: "ana@example.com" }, [{ organization_id: FILM.workos, role: "lead" }]);
  const broken = new Proxy(db, {
    get: (target, key) => (key === "prepare" ? () => { throw new Error("D1_ERROR: the database is down"); } : Reflect.get(target, key)),
  });
  const begun = await startSignIn(new Request(`${ORIGIN}/sign-in`), keys, DEPLOYED);
  const state = new URL(begun.headers.get("Location") ?? "").searchParams.get("state");
  const request = new Request(`${ORIGIN}/callback?code=the-code&state=${state}`, { headers: { Cookie: pair(begun.headers.get("Set-Cookie") ?? "") } });
  await assert.rejects(finishSignIn(request, keys, DEPLOYED, (person) => arrive({ ...env, DB: broken }, person)), /the database is down/);
});

test("a person on no team, or on several, lands on the short list; a person on one lands on its page", async (t) => {
  assert.equal(homeOf([]), "/teams");
  assert.equal(homeOf([{ slug: "film-club" }]), "/o/film-club");
  assert.equal(homeOf([{ slug: "film-club" }, { slug: "tokyo-makers" }]), "/teams");
  // A slug is checked when a team is made. One that got in another way still makes one path segment of this site.
  assert.equal(homeOf([{ slug: "a/b?c#d" }]), "/o/a%2Fb%3Fc%23d");
  assert.equal(homeOf([{ slug: "/evil.example" }]), "/o/%2Fevil.example");
  assert.equal(await count(db, "memberships", "workos_user_id = ?", "user_on_no_team"), 0);
  workos(t, { id: "user_on_no_team", email: "none@example.com" }, []);
  assert.equal(await arrive(env, { session: { userId: "user_on_no_team", email: "none@example.com", sessionId: "s" }, name: "" }), "/teams");
});
