import assert from "node:assert/strict";
import test from "node:test";
import { finishSignIn, readSession, sessionCookie, startSignIn } from "../app/lib/auth.ts";

const keys = {
  WORKOS_API_KEY: "placeholder-not-a-key",
  WORKOS_CLIENT_ID: "client_placeholder",
  WORKOS_COOKIE_PASSWORD: "a-cookie-password-for-the-unit-tests-only",
};
const OTHER_PASSWORD = "another-password-that-sealed-this-cookie";
const person = { userId: "user_01TEST", email: "lead@example.com" };
const HTTPS = new URL("https://crea.amuir8274.workers.dev/callback");
const LOCAL = new URL("http://127.0.0.1:5173/callback");

// What a browser sends back for one Set-Cookie value: its name and value, without the flags.
const pair = (setCookie: string) => setCookie.split(";")[0];
const flags = (setCookie: string) => setCookie.split("; ").slice(1);
const asking = (cookie?: string) => new Request("https://crea.amuir8274.workers.dev/whoami", { headers: cookie ? { Cookie: cookie } : {} });

test("the session cookie is HttpOnly and SameSite=Lax, and Secure when the address is https (finding 8)", async () => {
  const secure = flags(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS));
  for (const flag of ["HttpOnly", "SameSite=Lax", "Secure", "Path=/"]) assert.ok(secure.includes(flag), `${flag} missing from ${secure}`);
  const local = flags(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, LOCAL));
  for (const flag of ["HttpOnly", "SameSite=Lax", "Path=/"]) assert.ok(local.includes(flag), `${flag} missing from ${local}`);
  assert.ok(!local.includes("Secure"), "a browser would drop a Secure cookie set over http on the local runner");
});

test("a request with the session cookie is signed in as that person, and the cookie does not show the email", async () => {
  const cookie = await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS);
  assert.deepEqual(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD), person);
  assert.deepEqual(await readSession(asking(`theme=dark; ${pair(cookie)}; other=1`), keys.WORKOS_COOKIE_PASSWORD), person);
  assert.ok(!cookie.includes("lead@example.com") && !cookie.includes(btoa("lead@example.com")));
});

test("a request with no cookie is signed out", async () => {
  assert.equal(await readSession(asking(), keys.WORKOS_COOKIE_PASSWORD), null);
  assert.equal(await readSession(asking("theme=dark"), keys.WORKOS_COOKIE_PASSWORD), null);
});

test("a request with a garbled cookie is signed out", async () => {
  const [name, sealed] = pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS)).split("=");
  const flipped = sealed.slice(0, -1) + (sealed.endsWith("A") ? "B" : "A");
  const forged = btoa(JSON.stringify({ ...person, exp: 9999999999 }));
  for (const garbled of ["", "x", "not base64 !!", sealed.slice(0, 20), sealed.slice(4), flipped, `${sealed}AAAA`, forged]) {
    assert.equal(await readSession(asking(`${name}=${garbled}`), keys.WORKOS_COOKIE_PASSWORD), null, `cookie value ${garbled}`);
  }
});

test("a request with a cookie sealed with another password is signed out", async () => {
  const cookie = await sessionCookie(person, OTHER_PASSWORD, HTTPS);
  assert.deepEqual(await readSession(asking(pair(cookie)), OTHER_PASSWORD), person);
  assert.equal(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD), null);
});

test("a session cookie stops working when its seven days are over, whatever the browser does with it", async () => {
  const sealedAt = Date.parse("2026-12-05T12:00:00Z");
  const cookie = await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS, sealedAt);
  assert.ok(flags(cookie).includes("Max-Age=604800"));
  const day = 24 * 60 * 60 * 1000;
  assert.deepEqual(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD, sealedAt + 7 * day - 1000), person);
  assert.equal(await readSession(asking(pair(cookie)), keys.WORKOS_COOKIE_PASSWORD, sealedAt + 7 * day + 1000), null);
});

test("a missing or short cookie password is an error, never a session anyone could seal", async () => {
  const cookie = pair(await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, HTTPS));
  for (const bad of [undefined, "", "short"]) {
    await assert.rejects(sessionCookie(person, bad as string, HTTPS), /WORKOS_COOKIE_PASSWORD/);
    await assert.rejects(readSession(asking(cookie), bad as string), /WORKOS_COOKIE_PASSWORD/);
  }
});

// The first leg of sign-in, as a browser sees it: where it is sent, and the cookie it is given to bring back.
async function begin(address: string) {
  const res = await startSignIn(new Request(address), keys);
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
const signedIn = () => Response.json({ user: workosUser, access_token: "an-access-token", refresh_token: "a-refresh-token" });

test("the callback swaps the code for the person at WorkOS, sets the session cookie and lands on /whoami", async (t) => {
  for (const origin of ["https://crea.amuir8274.workers.dev", "http://127.0.0.1:61234"]) {
    const { to, cookie } = await begin(`${origin}/sign-in`);
    const state = to.searchParams.get("state");
    const calls = workos(t, signedIn);
    const res = await finishSignIn(new Request(`${origin}/callback?code=the-code&state=${state}`, { headers: { Cookie: pair(cookie) } }), keys);

    const verifier = pair(cookie).split(".")[1];
    assert.deepEqual(calls, [
      {
        url: "https://api.workos.com/user_management/authenticate",
        method: "POST",
        body: { grant_type: "authorization_code", client_id: keys.WORKOS_CLIENT_ID, client_secret: keys.WORKOS_API_KEY, code: "the-code", code_verifier: verifier },
      },
    ]);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("Location"), "/whoami");
    const [session, used] = res.headers.getSetCookie();
    assert.deepEqual(await readSession(new Request(`${origin}/whoami`, { headers: { Cookie: pair(session) } }), keys.WORKOS_COOKIE_PASSWORD), person);
    for (const flag of ["HttpOnly", "SameSite=Lax"]) assert.ok(flags(session).includes(flag));
    assert.equal(flags(session).includes("Secure"), origin.startsWith("https:"));
    assert.ok(!session.includes("an-access-token") && !session.includes("a-refresh-token"));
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
  for (const request of refused) {
    const calls = workos(t, signedIn);
    const res = await finishSignIn(request, keys);
    assert.equal(res.status, 400, request.url);
    assert.deepEqual(calls, []);
    assert.ok(res.headers.getSetCookie().every((c) => flags(c).includes("Max-Age=0")), "no session cookie is set");
    t.mock.restoreAll();
  }
});

test("the callback sets no session when WorkOS refuses the code or answers without a person", async (t) => {
  const answers = [
    () => Response.json({ error: "invalid_grant", error_description: "The code has expired." }, { status: 400 }),
    () => Response.json({ access_token: "an-access-token" }),
    () => Response.json({ user: { id: "user_01TEST" } }),
    () => Response.json({ user: { id: "", email: "lead@example.com" } }),
    () => Response.json({ user: { id: 7, email: ["lead@example.com"] } }),
    () => new Response("<html>bad gateway</html>", { status: 502 }),
    () => new Response("not json"),
  ];
  for (const answer of answers) {
    const { to, cookie } = await begin("https://crea.amuir8274.workers.dev/sign-in");
    const calls = workos(t, answer);
    const res = await finishSignIn(
      new Request(`https://crea.amuir8274.workers.dev/callback?code=the-code&state=${to.searchParams.get("state")}`, { headers: { Cookie: pair(cookie) } }),
      keys,
    );
    assert.equal(calls.length, 1);
    assert.equal(res.status, 400);
    assert.ok(res.headers.getSetCookie().every((c) => flags(c).includes("Max-Age=0")), "no session cookie is set");
    t.mock.restoreAll();
  }
});
