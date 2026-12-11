import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { finishSignIn, openSession, readSession, sessionCookie, signOut, startSignIn } from "../app/lib/auth.ts";
import type { SignedIn } from "../app/lib/auth.ts";

const keys = {
  WORKOS_API_KEY: "placeholder-not-a-key",
  WORKOS_CLIENT_ID: "client_placeholder",
  // Made new on every run, so this file holds no cookie password that a deployed build would accept.
  WORKOS_COOKIE_PASSWORD: randomBytes(32).toString("base64url"),
};
const OTHER_PASSWORD = randomBytes(32).toString("base64url");
// The one cookie password written in this repository: GitHub's checks and anyone's local runner may use it.
const PLACEHOLDER = /WORKOS_COOKIE_PASSWORD: (\S+)/.exec(readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8"))?.[1] ?? "";
const person = { userId: "user_01TEST", email: "lead@example.com", sessionId: "session_01TEST" };
// The build argument of auth.ts is import.meta.env.DEV: true under `react-router dev`, false in a deployed build.
const DEV = true;
const DEPLOYED = false;
const HTTPS = new URL("https://crea.amuir8274.workers.dev/callback");
const LOCAL = new URL("http://127.0.0.1:5173/callback");

// Where a signed-in request is read since `m1-08-membership-gate` deleted /whoami: a team's page.
const TEAM_PAGE = "/o/film-club";
// The callback's `arrive`, which the route gives it (app/lib/landing.ts): it is told who signed in and names the
// address to land on. This one keeps what it was told, so a test can see that it ran, and for whom.
const arrivals: SignedIn[] = [];
const arrive = async (who: SignedIn) => {
  arrivals.push(who);
  return TEAM_PAGE;
};

// What a browser sends back for one Set-Cookie value: its name and value, without the flags.
const pair = (setCookie: string) => setCookie.split(";")[0];
const flags = (setCookie: string) => setCookie.split("; ").slice(1);
const asking = (cookie?: string) => new Request(`https://crea.amuir8274.workers.dev${TEAM_PAGE}`, { headers: cookie ? { Cookie: cookie } : {} });

// auth.ts's key and cipher, rebuilt here so a test can hold cookies auth.ts would never make: one from before
// the mark, one sealed under another mark, or one whose record is missing a field.
async function sealingKey(cookiePassword: string): Promise<CryptoKey> {
  const text = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw", text.encode(cookiePassword), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: text.encode("crea-session") },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// Seals any record under `mark` and leaves the mark off the front. An empty mark seals under none.
async function seal(record: unknown, cookiePassword: string, mark = "v1."): Promise<string> {
  const text = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(mark) }, await sealingKey(cookiePassword), text.encode(JSON.stringify(record)));
  return Buffer.concat([iv, new Uint8Array(box)]).toString("base64url");
}

// Whether sealed bytes, without a mark in front, open under `mark`.
async function opens(sealed: string, cookiePassword: string, mark: string): Promise<boolean> {
  const bytes = Buffer.from(sealed, "base64url");
  const cipher = { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(mark) };
  return crypto.subtle.decrypt(cipher, await sealingKey(cookiePassword), bytes.subarray(12)).then(
    () => true,
    () => false,
  );
}
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

test("the session cookie is HttpOnly and SameSite=Lax, and Secure when the address is https (finding 8)", async () => {
  const secure = flags(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED));
  for (const flag of ["HttpOnly", "SameSite=Lax", "Secure", "Path=/"]) assert.ok(secure.includes(flag), `${flag} missing from ${secure}`);
  const local = flags(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, LOCAL, DEPLOYED));
  for (const flag of ["HttpOnly", "SameSite=Lax", "Path=/"]) assert.ok(local.includes(flag), `${flag} missing from ${local}`);
  assert.ok(!local.includes("Secure"), "a browser would drop a Secure cookie set over http on the local runner");
});

test("a request with the session cookie is signed in as that person, and the cookie does not show the email", async () => {
  const cookie = await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED);
  assert.deepEqual(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);
  assert.deepEqual(await readSession(asking(`theme=dark; ${pair(cookie)}; other=1`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);
  assert.ok(!cookie.includes("lead@example.com") && !cookie.includes(btoa("lead@example.com")));
});

test("a request with no cookie is signed out", async () => {
  assert.equal(await readSession(asking(), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null);
  assert.equal(await readSession(asking("theme=dark"), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null);
});

test("a request with a garbled cookie is signed out", async () => {
  const [name, sealed] = pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED)).split("=");
  // A character in the middle, because the last one can carry bits that are not part of the sealed bytes.
  const flipped = sealed.slice(0, 30) + (sealed[30] === "A" ? "B" : "A") + sealed.slice(31);
  const forged = btoa(JSON.stringify({ ...person, exp: 9999999999 }));
  for (const garbled of ["", "x", "v1.", "not base64 !!", sealed.slice(0, 20), sealed.slice(4), flipped, `${sealed}AAAA`, forged, `v1.${forged}`]) {
    assert.equal(await readSession(asking(`${name}=${garbled}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, `cookie value ${garbled}`);
  }
});

test("a request with a cookie sealed with another password is signed out", async () => {
  const cookie = await sessionCookie(person, OTHER_PASSWORD, HTTPS, DEPLOYED);
  assert.deepEqual(await readSession(asking(pair(cookie)), OTHER_PASSWORD, DEPLOYED), person);
  assert.equal(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null);
});

test("a session cookie stops working when its seven days are over, whatever the browser does with it", async () => {
  const sealedAt = Date.parse("2026-12-05T12:00:00Z");
  const cookie = await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED, sealedAt);
  assert.ok(flags(cookie).includes("Max-Age=604800"));
  const day = 24 * 60 * 60 * 1000;
  assert.deepEqual(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, sealedAt + 7 * day - 1000), person);
  assert.equal(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, sealedAt + 7 * day + 1000), null);
});

test("a missing or short cookie password is an error, never a session anyone could seal", async () => {
  const cookie = pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED));
  for (const build of [DEPLOYED, DEV]) {
    for (const bad of [undefined, "", "short"]) {
      await assert.rejects(sessionCookie(person, bad as string, HTTPS, build), /WORKOS_COOKIE_PASSWORD/);
      await assert.rejects(readSession(asking(cookie), bad as string, build), /WORKOS_COOKIE_PASSWORD/);
    }
  }
});

test("a deployed build refuses the placeholder cookie password of checks.yml, which the local runner accepts", async () => {
  assert.ok(PLACEHOLDER.length >= 32, "checks.yml no longer names a cookie password this test can read");
  await assert.rejects(sessionCookie(person, PLACEHOLDER, HTTPS, DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
  const cookie = await sessionCookie(person, PLACEHOLDER, LOCAL, DEV);
  await assert.rejects(readSession(asking(pair(cookie)), PLACEHOLDER, DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
  await assert.rejects(readSession(asking(), PLACEHOLDER, DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
  assert.deepEqual(await readSession(asking(pair(cookie)), PLACEHOLDER, DEV), person);
});

test("a deployed build refuses a placeholder cookie password in any letter case, which the local runner accepts (review finding 4)", async () => {
  for (const password of [PLACEHOLDER.toUpperCase(), PLACEHOLDER.replace("placeholder", "Placeholder"), `${randomBytes(32).toString("hex")}-plAceHolder`]) {
    assert.ok(password.length >= 32 && !password.includes("placeholder"), "this test needs a long password with no lower-case placeholder in it");
    await assert.rejects(sessionCookie(person, password, HTTPS, DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
    await assert.rejects(readSession(asking(), password, DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
    const cookie = await sessionCookie(person, password, LOCAL, DEV);
    assert.deepEqual(await readSession(asking(pair(cookie)), password, DEV), person);
  }
});

test("a cookie with no version mark, or with another one, is signed out even though the password opens it", async () => {
  const old = await seal({ ...person, exp: inAnHour() }, keys.WORKOS_COOKIE_PASSWORD);
  assert.equal(await readSession(asking(`crea-session=${old}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, "no version mark");
  for (const mark of ["v0.", "v2.", "V1.", "v1", "."]) {
    assert.equal(await readSession(asking(`crea-session=${mark}${old}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, `the mark ${mark}`);
  }
  // The same sealed bytes under v1 are a session, so the lines above were refused for their mark alone.
  assert.deepEqual(await readSession(asking(`crea-session=v1.${old}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);
  assert.match(pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED)), /^crea-session=v1\.[\w-]+$/);
});

test("the version mark is sealed in: bytes sealed under another mark, or under none, do not open as v1 (review finding 1)", async () => {
  const record = { ...person, exp: inAnHour() };
  for (const mark of ["v2.", "v0.", "V1.", "v1", ""]) {
    const other = await seal(record, keys.WORKOS_COOKIE_PASSWORD, mark);
    assert.equal(await readSession(asking(`crea-session=v1.${other}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, `sealed under the mark "${mark}"`);
  }
  assert.deepEqual(await readSession(asking(`crea-session=v1.${await seal(record, keys.WORKOS_COOKIE_PASSWORD, "v1.")}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);

  // The cookie auth.ts makes today: a later reader that expects v2 will not open it, whatever mark is put in front.
  const made = pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED)).slice("crea-session=v1.".length);
  assert.equal(await opens(made, keys.WORKOS_COOKIE_PASSWORD, "v1."), true, "auth.ts's own cookie opens under v1");
  for (const mark of ["v2.", ""]) assert.equal(await opens(made, keys.WORKOS_COOKIE_PASSWORD, mark), false, `auth.ts's own cookie opens under the mark "${mark}"`);
});

test("a session with no session id from WorkOS is signed out", async () => {
  const { sessionId, ...withoutIt } = person;
  for (const record of [withoutIt, { ...withoutIt, sessionId: 7 }, { ...withoutIt, sessionId: null }, { ...withoutIt, sessionId: [sessionId] }]) {
    const cookie = `crea-session=v1.${await seal({ ...record, exp: inAnHour() }, keys.WORKOS_COOKIE_PASSWORD)}`;
    assert.equal(await readSession(asking(cookie), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, JSON.stringify(record));
  }
});

test("a sealed record that is not an object, or has a field of the wrong type, is signed out", async () => {
  const valid = { ...person, exp: inAnHour() };
  const cookieFor = async (record: unknown) => `crea-session=v1.${await seal(record, keys.WORKOS_COOKIE_PASSWORD)}`;
  assert.deepEqual(await readSession(asking(await cookieFor(valid)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person, "the control record opens");
  const malformed = [null, 1, "user_01TEST", true, [valid], { ...valid, userId: 7 }, { ...valid, email: null }, { ...valid, exp: String(valid.exp) }];
  for (const record of malformed) {
    assert.equal(await readSession(asking(await cookieFor(record)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, JSON.stringify(record));
  }
});

// The first leg of sign-in, as a browser sees it: where it is sent, and the cookie it is given to bring back.
async function begin(address: string) {
  const res = await startSignIn(new Request(address), keys, DEPLOYED);
  const to = new URL(res.headers.get("Location") ?? "");
  const cookie = res.headers.get("Set-Cookie") ?? "";
  return { res, to, cookie };
}

test("sign-in sends the browser to WorkOS with this address's own callback, a state and a PKCE challenge", async () => {
  for (const origin of ["https://crea.amuir8274.workers.dev", "https://m1-02-sign-in-proof-crea.amuir8274.workers.dev", "http://127.0.0.1:61234"]) {
    const { res, to, cookie } = await begin(`${origin}/sign-in`);
    assert.equal(res.status, 302);
    assert.equal(to.origin + to.pathname, "https://api.workos.com/user_management/authorize");
    assert.equal(to.searchParams.get("client_id"), keys.WORKOS_CLIENT_ID);
    assert.equal(to.searchParams.get("redirect_uri"), `${origin}/callback`);
    assert.equal(to.searchParams.get("response_type"), "code");
    assert.equal(to.searchParams.get("provider"), "authkit");
    assert.equal(to.searchParams.get("code_challenge_method"), "S256");
    const [state, verifier] = pair(cookie).split("=")[1].split(".");
    assert.equal(to.searchParams.get("state"), state);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    assert.equal(to.searchParams.get("code_challenge"), Buffer.from(digest).toString("base64url"));
    assert.ok(!to.href.includes(verifier) && !to.href.includes(keys.WORKOS_API_KEY));
    for (const flag of ["HttpOnly", "SameSite=Lax", "Max-Age=600"]) assert.ok(flags(cookie).includes(flag), `${flag} missing from ${cookie}`);
    assert.equal(flags(cookie).includes("Secure"), origin.startsWith("https:"));
  }
  const first = await begin("https://crea.amuir8274.workers.dev/sign-in");
  const second = await begin("https://crea.amuir8274.workers.dev/sign-in");
  assert.notEqual(first.to.searchParams.get("state"), second.to.searchParams.get("state"));
});

// Stands in for WorkOS's token address and records what the callback sent it.
function workos(t: test.TestContext, answer: () => Response) {
  const calls: { url: string; method?: string; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) });
    return answer();
  });
  return calls;
}

const workosUser = { object: "user", id: "user_01TEST", email: "lead@example.com", email_verified: true, first_name: "Lee" };
// WorkOS's access token is a JWT. Its sid claim is the session id, which the answer carries nowhere else.
const accessToken = (claims: unknown) => `${btoa(JSON.stringify({ alg: "RS256" }))}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.a-signature`;
const signedIn = () =>
  Response.json({ user: workosUser, access_token: accessToken({ sub: "user_01TEST", sid: "session_01TEST", exp: inAnHour() }), refresh_token: "a-refresh-token" });

test("the callback swaps the code for the person at WorkOS, sets the session cookie and lands where `arrive` says, which is told who signed in", async (t) => {
  for (const origin of ["https://crea.amuir8274.workers.dev", "http://127.0.0.1:61234"]) {
    const { to, cookie } = await begin(`${origin}/sign-in`);
    const state = to.searchParams.get("state");
    const calls = workos(t, signedIn);
    arrivals.length = 0;
    const res = await finishSignIn(new Request(`${origin}/callback?code=the-code&state=${state}`, { headers: { Cookie: pair(cookie) } }), keys, DEPLOYED, arrive);

    const verifier = pair(cookie).split(".")[1];
    assert.deepEqual(calls, [
      {
        url: "https://api.workos.com/user_management/authenticate",
        method: "POST",
        body: { grant_type: "authorization_code", client_id: keys.WORKOS_CLIENT_ID, client_secret: keys.WORKOS_API_KEY, code: "the-code", code_verifier: verifier },
      },
    ]);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("Location"), TEAM_PAGE);
    // `arrive` ran once, for the person WorkOS named, with the first name WorkOS holds for them.
    assert.deepEqual(arrivals, [{ session: person, name: "Lee" }]);
    const [session, used] = res.headers.getSetCookie();
    assert.deepEqual(await readSession(new Request(`${origin}${TEAM_PAGE}`, { headers: { Cookie: pair(session) } }), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);
    for (const flag of ["HttpOnly", "SameSite=Lax"]) assert.ok(flags(session).includes(flag));
    assert.equal(flags(session).includes("Secure"), origin.startsWith("https:"));
    // Sealing hides what is inside, so its size is the proof: the same as a cookie made from the person alone, with no token.
    const fromThePersonAlone = await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, new URL(`${origin}/callback`), DEPLOYED);
    assert.equal(pair(session).length, pair(fromThePersonAlone).length, "the cookie holds more than the person, the session id and its end time");
    assert.equal(pair(used), `${pair(cookie).split("=")[0]}=`);
    assert.ok(flags(used).includes("Max-Age=0"), "the one-time sign-in cookie is cleared");
    t.mock.restoreAll();
  }
});

test("the callback refuses, without asking WorkOS and without a session, when the state is not the one this browser was given", async (t) => {
  const mine = await begin("https://crea.amuir8274.workers.dev/sign-in");
  const theirs = await begin("https://crea.amuir8274.workers.dev/sign-in");
  const state = mine.to.searchParams.get("state");
  const address = "https://crea.amuir8274.workers.dev/callback";
  const refused = [
    new Request(`${address}?code=the-code&state=${state}`),
    new Request(`${address}?code=the-code&state=${state}`, { headers: { Cookie: pair(theirs.cookie) } }),
    new Request(`${address}?code=the-code&state=${state}`, { headers: { Cookie: `${pair(mine.cookie).split(".")[0]}` } }),
    new Request(`${address}?code=the-code`, { headers: { Cookie: pair(mine.cookie) } }),
    new Request(`${address}?state=${state}`, { headers: { Cookie: pair(mine.cookie) } }),
    new Request(`${address}?error=access_denied&state=${state}`, { headers: { Cookie: pair(mine.cookie) } }),
    new Request(`${address}?code=the-code&state=`, { headers: { Cookie: `${pair(mine.cookie).split("=")[0]}=.` } }),
  ];
  arrivals.length = 0;
  for (const request of refused) {
    const calls = workos(t, signedIn);
    const res = await finishSignIn(request, keys, DEPLOYED, arrive);
    assert.equal(res.status, 400, request.url);
    assert.deepEqual(calls, []);
    assert.deepEqual(arrivals, [], "`arrive` ran for a sign-in that was refused");
    assert.ok(res.headers.getSetCookie().every((c) => flags(c).includes("Max-Age=0")), "no session cookie is set");
    t.mock.restoreAll();
  }
});

test("the callback sets no session when WorkOS refuses the code or answers without a person and a session id", async (t) => {
  const withToken = (access_token: unknown) => () => Response.json({ user: workosUser, access_token, refresh_token: "a-refresh-token" });
  const answers = [
    () => Response.json({ user: workosUser, refresh_token: "a-refresh-token" }),
    withToken("an-access-token"),
    withToken(7),
    withToken("a.b.c"),
    withToken(accessToken("session_01TEST")),
    withToken(accessToken({ sub: "user_01TEST" })),
    withToken(accessToken({ sid: 7 })),
    withToken(accessToken({ sid: "" })),
    () => Response.json({ error: "invalid_grant", error_description: "The code has expired." }, { status: 400 }),
    () => Response.json({ access_token: "an-access-token" }),
    () => Response.json({ user: { id: "user_01TEST" } }),
    () => Response.json({ user: { id: "", email: "lead@example.com" } }),
    () => Response.json({ user: { id: 7, email: ["lead@example.com"] } }),
    () => new Response("<html>bad gateway</html>", { status: 502 }),
    () => new Response("not json"),
  ];
  arrivals.length = 0;
  for (const answer of answers) {
    const { to, cookie } = await begin("https://crea.amuir8274.workers.dev/sign-in");
    const calls = workos(t, answer);
    const res = await finishSignIn(
      new Request(`https://crea.amuir8274.workers.dev/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), keys, DEPLOYED, arrive,
    );
    assert.equal(calls.length, 1);
    assert.equal(res.status, 400);
    assert.ok(res.headers.getSetCookie().every((c) => flags(c).includes("Max-Age=0")), "no session cookie is set");
    t.mock.restoreAll();
  }
  assert.deepEqual(arrivals, [], "`arrive` ran for a sign-in that WorkOS refused");
});

test("the callback gives the retry answer, clears the sign-in cookie and asks once when WorkOS cannot be reached (CodeRabbit 4808237693)", async (t) => {
  const { to, cookie } = await begin("https://crea.amuir8274.workers.dev/sign-in");
  const asked = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  const logged = t.mock.method(console, "error", () => {});
  const res = await finishSignIn(
    new Request(`https://crea.amuir8274.workers.dev/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), keys, DEPLOYED, arrive,
  );
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Open \/sign-in to try again/);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  const [used, ...more] = res.headers.getSetCookie();
  assert.deepEqual(more, [], "no session cookie is set");
  assert.equal(pair(used), `${pair(cookie).split("=")[0]}=`);
  assert.ok(flags(used).includes("Max-Age=0"), "the one-time sign-in cookie is cleared");
  assert.equal(asked.mock.callCount(), 1, "WorkOS may already have used the code, so it is not sent again");
  assert.equal(logged.mock.callCount(), 1);
  const line = logged.mock.calls[0].arguments.join(" ");
  assert.match(line, /fetch failed/);
  for (const secret of ["the-code", keys.WORKOS_API_KEY, pair(cookie).split(".")[1]]) assert.ok(!line.includes(secret), "the log line holds the code, the key or the verifier");
});

test("the callback asks WorkOS with a deadline, and gives the retry answer and asks once when the deadline passes", async (t) => {
  const { to, cookie } = await begin("https://crea.amuir8274.workers.dev/sign-in");
  // The deadline is a signal this test aborts, so no test waits ten seconds.
  const deadline = new AbortController();
  const timeouts = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  let reached = () => {};
  const asking = new Promise<void>((resolve) => (reached = resolve));
  // A WorkOS that never answers: fetch settles only when its signal aborts, with the signal's reason, as fetch does.
  const asked = t.mock.method(globalThis, "fetch", (_input: RequestInfo | URL, init?: RequestInit) => {
    reached();
    const signal = init?.signal;
    if (!signal) return Promise.reject(new Error("the request to WorkOS has no signal, so it would wait for good"));
    return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  const logged = t.mock.method(console, "error", () => {});
  const answer = finishSignIn(
    new Request(`https://crea.amuir8274.workers.dev/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), keys, DEPLOYED, arrive,
  );
  await asking;
  assert.deepEqual(
    timeouts.mock.calls.map((call) => call.arguments),
    [[10_000]],
    "the request to WorkOS carries a 10 s deadline, so a server that never answers cannot hold /callback open",
  );
  deadline.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  const res = await answer;
  assert.equal(asked.mock.callCount(), 1, "WorkOS may already have used the code, so it is not sent again");
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Open \/sign-in to try again/);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  const [used, ...more] = res.headers.getSetCookie();
  assert.deepEqual(more, [], "no session cookie is set");
  assert.equal(pair(used), `${pair(cookie).split("=")[0]}=`);
  assert.ok(flags(used).includes("Max-Age=0"), "the one-time sign-in cookie is cleared");
  assert.equal(logged.mock.callCount(), 1);
  const line = logged.mock.calls[0].arguments.join(" ");
  assert.match(line, /TimeoutError/);
  for (const secret of ["the-code", keys.WORKOS_API_KEY, pair(cookie).split(".")[1]]) assert.ok(!line.includes(secret), "the log line holds the code, the key or the verifier");
});

test("no cache may keep an answer of /sign-in or /callback, which carry one browser's cookies (review finding 2)", async (t) => {
  const origin = "https://crea.amuir8274.workers.dev";
  const callback = async (answer: () => Response, state?: string) => {
    const { res, to, cookie } = await begin(`${origin}/sign-in`);
    workos(t, answer);
    const back = await finishSignIn(new Request(`${origin}/callback?code=the-code&state=${state ?? to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), keys, DEPLOYED, arrive);
    t.mock.restoreAll();
    return { signIn: res, back };
  };
  const signedInNow = await callback(signedIn);
  assert.equal(signedInNow.back.status, 302);
  const wrongState = await callback(signedIn, "not-the-state-this-browser-was-given");
  assert.equal(wrongState.back.status, 400);
  const refusedByWorkos = await callback(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
  assert.equal(refusedByWorkos.back.status, 400);

  assert.equal(signedInNow.signIn.headers.get("Cache-Control"), "no-store", "/sign-in");
  assert.equal(signedInNow.back.headers.get("Cache-Control"), "no-store", "/callback that signs in");
  assert.equal(wrongState.back.headers.get("Cache-Control"), "no-store", "/callback with a state it did not hand out");
  assert.equal(refusedByWorkos.back.headers.get("Cache-Control"), "no-store", "/callback when WorkOS refuses the code");
});

test("the callback on a deployed build with the placeholder cookie password is an error and sets no session; the local runner signs in", async (t) => {
  const placeholderKeys = { ...keys, WORKOS_COOKIE_PASSWORD: PLACEHOLDER };
  const callback = async (origin: string, build: boolean) => {
    const { to, cookie } = await begin(`${origin}/sign-in`);
    return finishSignIn(new Request(`${origin}/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), placeholderKeys, build, arrive);
  };
  workos(t, signedIn);
  await assert.rejects(callback("https://crea.amuir8274.workers.dev", DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
  const res = await callback("http://127.0.0.1:61234", DEV);
  assert.equal(res.status, 302);
  assert.deepEqual(await readSession(new Request(`http://127.0.0.1:61234${TEAM_PAGE}`, { headers: { Cookie: pair(res.headers.getSetCookie()[0]) } }), PLACEHOLDER, DEV), person);
});

const LOGOUT = "https://api.workos.com/user_management/sessions/logout";
const ORIGINS = ["https://crea.amuir8274.workers.dev", "https://m1-02-sign-in-proof-crea.amuir8274.workers.dev", "http://127.0.0.1:61234"];
// The top bar's Sign out button, as a browser sends it: a POST to /sign-out with whatever cookies it holds.
const pressing = (origin: string, cookie?: string, method = "POST") => new Request(`${origin}/sign-out`, { method, headers: cookie ? { Cookie: cookie } : {} });
const sealedFor = async (session: typeof person, origin: string, build = DEPLOYED, password = keys.WORKOS_COOKIE_PASSWORD) =>
  pair(await sessionCookie(session, password, new URL(`${origin}/callback`), build));

// The answer tells the browser to drop crea-session: one Set-Cookie, empty, over at once, with the path and flags it was set with.
function assertSessionCleared(res: Response, origin: string, what: string) {
  const cookies = res.headers.getSetCookie();
  assert.equal(cookies.length, 1, `${what}: ${cookies.length} cookies set`);
  assert.equal(pair(cookies[0]), "crea-session=", what);
  for (const flag of ["Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"]) assert.ok(flags(cookies[0]).includes(flag), `${what}: ${flag} missing from ${cookies[0]}`);
  assert.equal(flags(cookies[0]).includes("Secure"), origin.startsWith("https:"), what);
}

test("signing out clears the session cookie and sends the browser to WorkOS's logout address with this session's id and this address's own /sign-in", async (t) => {
  const asked = t.mock.method(globalThis, "fetch", async () => new Response(null));
  for (const origin of ORIGINS) {
    for (const sessionId of ["session_01TEST", "session_01OTHER"]) {
      const res = await signOut(pressing(origin, `theme=dark; ${await sealedFor({ ...person, sessionId }, origin)}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED);
      assert.equal(res.status, 303);
      const to = new URL(res.headers.get("Location") ?? "");
      assert.equal(to.origin + to.pathname, LOGOUT);
      assert.deepEqual(Object.fromEntries(to.searchParams), { session_id: sessionId, return_to: `${origin}/sign-in` });
      assertSessionCleared(res, origin, `${origin} signed in`);
    }
  }
  assert.equal(asked.mock.callCount(), 0, "the browser goes to WorkOS; the Worker asks it nothing");
});

test("signing out while signed out, or with a cookie that does not open, clears the cookie and goes to /sign-in, never to WorkOS", async (t) => {
  const asked = t.mock.method(globalThis, "fetch", async () => new Response(null));
  const origin = ORIGINS[0];
  const sealed = (await sealedFor(person, origin)).split("=")[1];
  const longAgo = pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED, Date.parse("2026-11-01T12:00:00Z")));
  const cookies = [
    undefined,
    "theme=dark",
    "crea-session=",
    "crea-session=not-a-sealed-session",
    `crea-session=${sealed.slice(0, 30)}${sealed[30] === "A" ? "B" : "A"}${sealed.slice(31)}`,
    `crea-session=v1.${btoa(JSON.stringify({ ...person, exp: 9999999999 }))}`,
    await sealedFor(person, origin, DEPLOYED, OTHER_PASSWORD),
    longAgo,
  ];
  for (const where of [origin, ORIGINS[2]]) {
    for (const cookie of cookies) {
      const res = await signOut(pressing(where, cookie), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED);
      assert.equal(res.status, 303, `cookie ${cookie}`);
      assert.equal(res.headers.get("Location"), "/sign-in", `cookie ${cookie}`);
      assertSessionCleared(res, where, `cookie ${cookie}`);
    }
  }
  assert.equal(asked.mock.callCount(), 0);
});

test("only a POST signs out: a GET, which any link or image can make a browser send, is refused and leaves the session alone", async () => {
  const origin = ORIGINS[0];
  const cookie = await sealedFor(person, origin);
  for (const method of ["GET", "HEAD", "PUT", "DELETE"]) {
    for (const sent of [cookie, undefined]) {
      const res = await signOut(pressing(origin, sent, method), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED);
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get("Allow"), "POST", method);
      assert.equal(res.headers.get("Location"), null, method);
      assert.deepEqual(res.headers.getSetCookie(), [], `${method} set a cookie`);
    }
  }
  assert.deepEqual(await readSession(asking(cookie), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);
});

test("no cache may keep an answer of /sign-out, which clears one browser's cookie and can carry its session id", async () => {
  const origin = ORIGINS[0];
  const cookie = await sealedFor(person, origin);
  const answers = {
    "signed in": await signOut(pressing(origin, cookie), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED),
    "signed out": await signOut(pressing(origin), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED),
    "a garbled cookie": await signOut(pressing(origin, "crea-session=not-a-sealed-session"), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED),
    "a GET": await signOut(pressing(origin, cookie, "GET"), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED),
  };
  assert.deepEqual([answers["signed in"].status, answers["signed out"].status, answers["a garbled cookie"].status, answers["a GET"].status], [303, 303, 303, 405]);
  for (const [what, res] of Object.entries(answers)) assert.equal(res.headers.get("Cache-Control"), "no-store", `/sign-out ${what}`);
});

test("signing out on a deployed build with a placeholder, missing or short cookie password is an error; the local runner signs out", async () => {
  const cookie = await sealedFor(person, ORIGINS[2], DEV, PLACEHOLDER);
  for (const sent of [cookie, undefined]) {
    await assert.rejects(signOut(pressing(ORIGINS[0], sent), PLACEHOLDER, DEPLOYED), /WORKOS_COOKIE_PASSWORD is a placeholder/);
    for (const bad of [undefined, "", "short"]) await assert.rejects(signOut(pressing(ORIGINS[0], sent), bad as string, DEPLOYED), /WORKOS_COOKIE_PASSWORD/);
  }
  const res = await signOut(pressing(ORIGINS[2], cookie), PLACEHOLDER, DEV);
  assert.equal(res.status, 303);
  assert.equal(new URL(res.headers.get("Location") ?? "").searchParams.get("session_id"), person.sessionId);
  assertSessionCleared(res, ORIGINS[2], "the local runner");
});

// m1-25-session-hardening: two cookie keys for a planned key change. The current key seals. The previous key,
// while it is set, still opens what was sealed before the change. Every test above runs with no previous key,
// which is how a Worker runs outside the seven days of a change.
const PREVIOUS = randomBytes(32).toString("base64url");
const NEITHER = randomBytes(32).toString("base64url");
const DAY = 24 * 60 * 60 * 1000;

test("a session sealed with the previous key opens, and comes back sealed with the current key", async () => {
  for (const origin of [ORIGINS[0], ORIGINS[2]]) {
    const old = await sealedFor(person, origin, DEPLOYED, PREVIOUS);
    const opened = await openSession(new Request(`${origin}${TEAM_PAGE}`, { headers: { Cookie: `theme=dark; ${old}` } }), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED);
    assert.deepEqual(opened?.session, person);
    const resealed = opened?.resealed ?? "";
    assert.match(pair(resealed), /^crea-session=v1\.[\w-]+$/);
    assert.notEqual(pair(resealed), old);
    for (const flag of ["Path=/", "HttpOnly", "SameSite=Lax"]) assert.ok(flags(resealed).includes(flag), `${flag} missing from ${resealed}`);
    assert.equal(flags(resealed).includes("Secure"), origin.startsWith("https:"), origin);
    // The current key alone opens the new cookie, and the previous key alone does not.
    assert.deepEqual(await readSession(asking(pair(resealed)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person);
    assert.equal(await readSession(asking(pair(resealed)), PREVIOUS, DEPLOYED), null);
    assert.deepEqual(await readSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, Date.now(), PREVIOUS), person);
  }
  // A session the current key opens is left as it is, so a browser is sent a new cookie once and not on every request.
  const current = await sealedFor(person, ORIGINS[0]);
  assert.deepEqual(await openSession(asking(current), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED), { session: person, resealed: null });
  assert.deepEqual(await openSession(asking(current), keys.WORKOS_COOKIE_PASSWORD, undefined, DEPLOYED), { session: person, resealed: null });
});

test("a session sealed with a key that is neither does not open, and with no previous key set a session sealed with the old key does not open", async () => {
  const stranger = await sealedFor(person, ORIGINS[0], DEPLOYED, NEITHER);
  assert.equal(await openSession(asking(stranger), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED), null);
  assert.equal(await readSession(asking(stranger), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, Date.now(), PREVIOUS), null);
  for (const garbled of ["crea-session=", "crea-session=v1.", "crea-session=not-a-sealed-session", "theme=dark"]) {
    assert.equal(await openSession(asking(garbled), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED), null, garbled);
  }

  // The leak procedure: a new current key and no previous key. A session sealed with the old key is signed out,
  // though the same cookie opens for as long as the old key is kept as the previous one.
  const leaked = PREVIOUS;
  const old = await sealedFor(person, ORIGINS[0], DEPLOYED, leaked);
  assert.equal(await openSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, undefined, DEPLOYED), null);
  assert.equal(await readSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null);
  assert.deepEqual((await openSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, leaked, DEPLOYED))?.session, person);
});

test("a session sealed again in a key change ends when it would have, and the browser is told to keep it no longer", async () => {
  const sealedAt = Date.parse("2026-12-05T12:00:00Z");
  const old = pair(await sessionCookie(person, PREVIOUS, HTTPS, DEPLOYED, sealedAt));
  const opened = await openSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED, sealedAt + 6 * DAY);
  const resealed = opened?.resealed ?? "";
  assert.ok(flags(resealed).includes("Max-Age=86400"), `one day is left, and the new cookie says ${flags(resealed)}`);
  assert.deepEqual(await readSession(asking(pair(resealed)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, sealedAt + 7 * DAY - 1000), person);
  assert.equal(await readSession(asking(pair(resealed)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, sealedAt + 7 * DAY + 1000), null);
  // Past its seven days the old cookie is signed out, not sealed again.
  assert.equal(await openSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED, sealedAt + 7 * DAY + 1000), null);
});

test("a previous-key session that claims to end later than seven days from now comes back cut to seven days", async () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  // auth.ts never seals such a session. Someone who held the previous key could, and without the cut the current
  // key would vouch for it long after the previous key is deleted.
  for (const exp of [now / 1000 + 30 * 24 * 60 * 60, 9999999999]) {
    const old = `crea-session=v1.${await seal({ ...person, exp }, PREVIOUS)}`;
    const opened = await openSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED, now);
    assert.deepEqual(opened?.session, person);
    const resealed = opened?.resealed ?? "";
    assert.ok(flags(resealed).includes("Max-Age=604800"), `${exp}: the new cookie says ${flags(resealed)}`);
    assert.deepEqual(await readSession(asking(pair(resealed)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, now + 7 * DAY - 1000), person);
    assert.equal(await readSession(asking(pair(resealed)), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, now + 7 * DAY + 1000), null, `${exp}: the new cookie outlasts seven days`);
  }
  // An end that is not a whole second comes back as one, so the browser is given a Max-Age it can read.
  const between = `crea-session=v1.${await seal({ ...person, exp: now / 1000 + 100.5 }, PREVIOUS)}`;
  const halfway = (await openSession(asking(between), keys.WORKOS_COOKIE_PASSWORD, PREVIOUS, DEPLOYED, now))?.resealed ?? "";
  assert.ok(flags(halfway).includes("Max-Age=100"), `the new cookie says ${flags(halfway)}`);
});

test("a previous key that is too short or a placeholder is refused the way the current one is", async () => {
  const origin = ORIGINS[0];
  // Refused on every request: with a session the current key opens, with one the previous key would, and with none.
  const sent = [await sealedFor(person, origin), await sealedFor(person, ORIGINS[2], DEV, PLACEHOLDER), undefined];
  const refused = async (previous: string, build: boolean, message: RegExp) => {
    for (const cookie of sent) {
      await assert.rejects(openSession(asking(cookie), keys.WORKOS_COOKIE_PASSWORD, previous, build), message);
      await assert.rejects(readSession(asking(cookie), keys.WORKOS_COOKIE_PASSWORD, build, Date.now(), previous), message);
      await assert.rejects(signOut(pressing(origin, cookie), keys.WORKOS_COOKIE_PASSWORD, build, previous), message);
    }
  };
  for (const build of [DEPLOYED, DEV]) {
    for (const short of ["", "short", "x".repeat(31), null as unknown as string]) await refused(short, build, /WORKOS_COOKIE_PASSWORD_PREVIOUS must be set to at least 32 characters/);
  }
  for (const placeholder of [PLACEHOLDER, PLACEHOLDER.toUpperCase(), `${randomBytes(32).toString("hex")}-plAceHolder`]) {
    assert.ok(placeholder.length >= 32, "this test needs placeholders long enough to pass the length rule");
    await refused(placeholder, DEPLOYED, /WORKOS_COOKIE_PASSWORD_PREVIOUS is a placeholder/);
    // The local runner accepts a placeholder as the previous key, as it does for the current one.
    const old = await sealedFor(person, ORIGINS[2], DEV, placeholder);
    assert.deepEqual((await openSession(asking(old), keys.WORKOS_COOKIE_PASSWORD, placeholder, DEV))?.session, person);
  }
  // The shortest previous key that is accepted.
  const shortest = "x".repeat(32);
  assert.deepEqual((await openSession(asking(await sealedFor(person, origin, DEPLOYED, shortest)), keys.WORKOS_COOKIE_PASSWORD, shortest, DEPLOYED))?.session, person);
});

test("signing out with a session that only the previous key opens ends it at WorkOS too, and sets no new session", async (t) => {
  const asked = t.mock.method(globalThis, "fetch", async () => new Response(null));
  for (const origin of [ORIGINS[0], ORIGINS[2]]) {
    const old = await sealedFor(person, origin, DEPLOYED, PREVIOUS);
    const res = await signOut(pressing(origin, old), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED, PREVIOUS);
    assert.equal(res.status, 303);
    const to = new URL(res.headers.get("Location") ?? "");
    assert.equal(to.origin + to.pathname, LOGOUT);
    assert.deepEqual(Object.fromEntries(to.searchParams), { session_id: person.sessionId, return_to: `${origin}/sign-in` });
    assertSessionCleared(res, origin, `${origin} signed in under the previous key`);

    // With no previous key set the same cookie does not open, so the browser goes straight to /sign-in.
    const after = await signOut(pressing(origin, old), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED);
    assert.equal(after.headers.get("Location"), "/sign-in");
    assertSessionCleared(after, origin, `${origin} after the previous key is gone`);
  }
  assert.equal(asked.mock.callCount(), 0);
});

test("during a key change the callback seals with the current key, and a bad previous key is an error that sets no session", async (t) => {
  const origin = ORIGINS[0];
  const callback = async (previous: string, build: boolean) => {
    const { to, cookie } = await begin(`${origin}/sign-in`);
    return finishSignIn(new Request(`${origin}/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), { ...keys, WORKOS_COOKIE_PASSWORD_PREVIOUS: previous }, build, arrive);
  };
  workos(t, signedIn);
  const res = await callback(PREVIOUS, DEPLOYED);
  assert.equal(res.status, 302);
  const session = pair(res.headers.getSetCookie()[0]);
  assert.deepEqual(await readSession(asking(session), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), person, "the current key alone opens the new session");
  assert.equal(await readSession(asking(session), PREVIOUS, DEPLOYED), null, "the new session was sealed with the previous key");

  for (const short of ["", "short", "x".repeat(31)]) await assert.rejects(callback(short, DEPLOYED), /WORKOS_COOKIE_PASSWORD_PREVIOUS must be set to at least 32 characters/);
  await assert.rejects(callback(PLACEHOLDER, DEPLOYED), /WORKOS_COOKIE_PASSWORD_PREVIOUS is a placeholder/);
  assert.equal((await callback(PLACEHOLDER, DEV)).status, 302, "the local runner accepts a placeholder as the previous key");
});

test("a bad cookie key stops sign-in before WorkOS is asked anything, so no one-time code is used up (m1-25 evaluator finding)", async (t) => {
  const origin = ORIGINS[0];
  const { to, cookie } = await begin(`${origin}/sign-in`);
  const calls = workos(t, signedIn);
  for (const bad of [{ WORKOS_COOKIE_PASSWORD_PREVIOUS: "short" }, { WORKOS_COOKIE_PASSWORD_PREVIOUS: PLACEHOLDER }, { WORKOS_COOKIE_PASSWORD: "short" }]) {
    const badKeys = { ...keys, ...bad };
    await assert.rejects(startSignIn(new Request(`${origin}/sign-in`), badKeys, DEPLOYED), /WORKOS_COOKIE_PASSWORD/);
    await assert.rejects(
      finishSignIn(new Request(`${origin}/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }), badKeys, DEPLOYED, arrive),
      /WORKOS_COOKIE_PASSWORD/,
    );
  }
  assert.equal(calls.length, 0, "WorkOS was asked to swap a code while a cookie key was bad");
});

test("a cookie value spelled another way than auth.ts spelled it does not open, though it decodes to the same sealed bytes (m1-25 finding)", async () => {
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const tried = new Set<string>();
  // Three emails one character apart, so the sealed text comes in each of the three lengths base64 can end on.
  for (const email of ["lead@example.com", "lead1@example.com", "lead12@example.com"]) {
    const who = { ...person, email };
    let text = "";
    // A new seal each time until the text holds a - or a _, which the other base64 alphabet writes as + and /.
    while (!/[-_]/.test(text)) text = pair(await sessionCookie(who, keys.WORKOS_COOKIE_PASSWORD, HTTPS, DEPLOYED)).slice("crea-session=v1.".length);
    assert.deepEqual(await readSession(asking(`crea-session=v1.${text}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), who, "the cookie opens as auth.ts spelled it");
    const spare = text.length % 4;
    const last = ALPHABET[ALPHABET.indexOf(text.at(-1) ?? "") ^ 1];
    const respelled: Record<string, string> = {
      "a tab in front": `\t${text}`,
      "a space inside": `${text.slice(0, 10)} ${text.slice(10)}`,
      "the other base64 alphabet": text.replaceAll("-", "+").replaceAll("_", "/"),
      // The decoder takes padding only where the length calls for it, and a last character has spare bits only then too.
      ...(spare === 0 ? {} : { padding: text + "=".repeat(4 - spare), "spare bits in the last character": text.slice(0, -1) + last }),
    };
    for (const [how, other] of Object.entries(respelled)) {
      assert.notEqual(other, text, how);
      assert.deepEqual(Buffer.from(other, "base64"), Buffer.from(text, "base64url"), `${how}: this test meant to keep the sealed bytes as they were`);
      assert.equal(await readSession(asking(`crea-session=v1.${other}`), keys.WORKOS_COOKIE_PASSWORD, DEPLOYED), null, `${how}: ${other}`);
      tried.add(how);
    }
  }
  assert.deepEqual([...tried].sort(), ["a space inside", "a tab in front", "padding", "spare bits in the last character", "the other base64 alphabet"]);
});
