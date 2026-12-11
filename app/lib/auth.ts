// Sign-in through WorkOS's hosted page, and the cookie that remembers who signed in.
// WorkOS is asked once, in the callback. After that the sealed cookie alone says who a request is from,
// so no page load waits on WorkOS and a live script can seal its own session from the cookie password.
// The routes hand in the keys from `cloudflare:workers` and devBuild from Vite's import.meta.env.DEV (true under
// `react-router dev`, false in a `react-router build`), which keeps this file loadable by the unit tests.
//
// A Worker holds one cookie key, or two during a planned key change (docs/runbook.md, "Changing the cookie key").
// WORKOS_COOKIE_PASSWORD seals every session. WORKOS_COOKIE_PASSWORD_PREVIOUS, when it is set, only opens: a
// session it opens is handed back sealed with the current key, so nobody is signed out by the change.

import type { Reason } from "./log.ts";

const WORKOS = "https://api.workos.com";
const SESSION_COOKIE = "crea-session";
const SIGN_IN_COOKIE = "crea-sign-in";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
// Starts every sealed session, and is sealed in with it. A cookie with another mark, or none, is signed out,
// and one whose mark was swapped does not open, so changing what is sealed and this mark together retires
// every older cookie.
const SESSION_VERSION = "v1.";
// WorkOS's codes last ten minutes, so the cookie that pairs a browser with its sign-in does too.
const SIGN_IN_SECONDS = 600;

export type Keys = { WORKOS_API_KEY: string; WORKOS_CLIENT_ID: string; WORKOS_COOKIE_PASSWORD: string; WORKOS_COOKIE_PASSWORD_PREVIOUS?: string };

// A signed-in request. sessionId is WorkOS's id for this sign-in, which its logout address asks for.
// A signed-out request is null.
export type Session = { userId: string; email: string; sessionId: string };

// A signed-in request as openSession reads it. resealed is null when the current key opened the cookie. When the
// previous key did, it is the Set-Cookie value that gives the browser the same session sealed with the current
// key, and the caller puts it on its answer.
export type Opened = { session: Session; resealed: string | null };

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
}

function randomToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

// An unset secret would otherwise become a key anyone can derive, and with it a session anyone can seal.
// So would the placeholder that checks.yml gives the local runner, which anyone can read: only a
// development build seals or opens with it, or with any password that says placeholder in any letter case.
// `name` is the secret the password came from, so the error says which one to fix.
async function sealingKey(cookiePassword: string, devBuild: boolean, name = "WORKOS_COOKIE_PASSWORD"): Promise<CryptoKey> {
  if (typeof cookiePassword !== "string" || cookiePassword.length < 32) {
    throw new Error(`${name} must be set to at least 32 characters`);
  }
  if (!devBuild && cookiePassword.toLowerCase().includes("placeholder")) {
    throw new Error(`${name} is a placeholder, which only the local runner may use`);
  }
  const secret = await crypto.subtle.importKey("raw", encoder.encode(cookiePassword), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encoder.encode(SESSION_COOKIE) },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// The previous key, or null when none is set. A previous key opens sessions, so it is held to the rules of the
// current one: a short one or a placeholder is an error, never a key. Only undefined counts as not set, so an
// empty secret is an error too.
async function previousKey(previousPassword: string | undefined, devBuild: boolean): Promise<CryptoKey | null> {
  return previousPassword === undefined ? null : sealingKey(previousPassword, devBuild, "WORKOS_COOKIE_PASSWORD_PREVIOUS");
}

// Both cookie keys, checked as a request that seals or opens a session would check them. Throws for a bad one.
async function checkKeys(keys: Keys, devBuild: boolean): Promise<void> {
  await sealingKey(keys.WORKOS_COOKIE_PASSWORD, devBuild);
  await previousKey(keys.WORKOS_COOKIE_PASSWORD_PREVIOUS, devBuild);
}

function cookieFlags(address: URL, maxAge: number): string {
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${address.protocol === "https:" ? "; Secure" : ""}`;
}

function cookieValue(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

// The Set-Cookie value for `session` sealed with `key`, to end at `exp`, in seconds since 1970. The browser is
// told to keep it until then and no longer.
async function seal(session: Session, exp: number, key: CryptoKey, address: URL, now: number): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const record = { userId: session.userId, email: session.email, sessionId: session.sessionId, exp };
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(SESSION_VERSION) }, key, encoder.encode(JSON.stringify(record))));
  return `${SESSION_COOKIE}=${SESSION_VERSION}${toBase64Url(new Uint8Array([...iv, ...sealed]))}; ${cookieFlags(address, exp - Math.floor(now / 1000))}`;
}

// The session in a cookie value and the second it ends, when `key` opens the value and that second has not come.
// A value this key does not open, one that was changed, one sealed under another mark, one whose record is not a
// session, and one past its end are all null.
async function open(sealed: string, key: CryptoKey, now: number): Promise<{ session: Session; exp: number } | null> {
  try {
    const text = sealed.slice(SESSION_VERSION.length);
    const bytes = fromBase64Url(text);
    // Only the exact text seal() wrote opens. The decoder forgives white space, padding, the other base64 alphabet
    // and spare bits in the last character, so without this line a cookie could be changed or made longer and still open.
    if (toBase64Url(bytes) !== text) return null;
    const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: encoder.encode(SESSION_VERSION) }, key, bytes.subarray(12));
    const record: unknown = JSON.parse(new TextDecoder().decode(opened));
    if (typeof record !== "object" || record === null) return null;
    const { userId, email, sessionId, exp } = record as Record<string, unknown>;
    if (typeof userId !== "string" || typeof email !== "string" || typeof sessionId !== "string" || typeof exp !== "number") return null;
    if (exp * 1000 <= now) return null;
    return { session: { userId, email, sessionId }, exp };
  } catch {
    return null;
  }
}

// The Set-Cookie value that signs `session` in on `address` for seven days from `now`.
export async function sessionCookie(session: Session, cookiePassword: string, address: URL, devBuild: boolean, now = Date.now()): Promise<string> {
  const key = await sealingKey(cookiePassword, devBuild);
  return seal(session, Math.floor(now / 1000) + SESSION_SECONDS, key, address, now);
}

// The one place a request becomes signed in or signed out. No cookie, a cookie without this version's mark,
// one that neither key opens, one that was changed, and one past its seven days are all signed out.
// Both keys are checked on every request, cookie or not, so a bad one is an error on the first request after
// it is pushed and never waits for the cookie that would use it.
// A session the previous key opens is sealed again with the current key and keeps the end it had, so a key
// change gives nobody a longer session. An end further off than seven days from now is one this file never
// sealed, and it is cut to seven days, so nothing sealed with the previous key outlasts that key by more. The
// end is kept as a whole second, which is all a cookie's Max-Age can say.
export async function openSession(request: Request, cookiePassword: string, previousPassword: string | undefined, devBuild: boolean, now = Date.now()): Promise<Opened | null> {
  const current = await sealingKey(cookiePassword, devBuild);
  const previous = await previousKey(previousPassword, devBuild);
  const sealed = cookieValue(request, SESSION_COOKIE);
  if (!sealed?.startsWith(SESSION_VERSION)) return null;
  const byCurrent = await open(sealed, current, now);
  if (byCurrent) return { session: byCurrent.session, resealed: null };
  const byPrevious = previous && (await open(sealed, previous, now));
  if (!byPrevious) return null;
  const exp = Math.floor(Math.min(byPrevious.exp, Math.floor(now / 1000) + SESSION_SECONDS));
  return { session: byPrevious.session, resealed: await seal(byPrevious.session, exp, current, new URL(request.url), now) };
}

// Who a request is from, for a caller that sets no cookie. A caller that answers a page uses openSession, so
// the browser gets the cookie sealed with the current key. With no previous password, only the current key opens.
export async function readSession(request: Request, cookiePassword: string, devBuild: boolean, now = Date.now(), previousPassword?: string): Promise<Session | null> {
  return (await openSession(request, cookiePassword, previousPassword, devBuild, now))?.session ?? null;
}

// GET /sign-in. Sends the browser to WorkOS's hosted page, which sends it back to /callback on the
// address this request came in on, so one Worker serves the local runner, every preview and the live site.
// Every answer of /sign-in and /callback carries one browser's cookies, so each tells caches to keep nothing.
// A bad cookie key, current or previous, stops sign-in here, before the browser is sent to WorkOS, so nobody signs in
// at WorkOS only to be refused when they come back.
export async function startSignIn(request: Request, keys: Keys, devBuild: boolean): Promise<Response> {
  await checkKeys(keys, devBuild);
  const address = new URL(request.url);
  const state = randomToken();
  const verifier = randomToken();
  const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));
  const to = new URL(`${WORKOS}/user_management/authorize`);
  to.search = new URLSearchParams({
    response_type: "code",
    client_id: keys.WORKOS_CLIENT_ID,
    redirect_uri: new URL("/callback", address).href,
    provider: "authkit",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return new Response(null, {
    status: 302,
    headers: { Location: to.href, "Cache-Control": "no-store", "Set-Cookie": `${SIGN_IN_COOKIE}=${state}.${verifier}; ${cookieFlags(address, SIGN_IN_SECONDS)}` },
  });
}

function refused(address: URL): Response {
  return new Response("Sign-in did not finish. Open /sign-in to try again.\n", {
    status: 400,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": `${SIGN_IN_COOKIE}=; ${cookieFlags(address, 0)}` },
  });
}

// The person WorkOS says signed in: the session to seal, and the name WorkOS holds for them, which is empty when
// WorkOS holds none. The name is not sealed into the cookie. The callback hands it to `arrive`.
export type SignedIn = { session: Session; name: string };

// WorkOS's answer comes from outside, so it is read as unknown and only an id, an email, the session id and
// the person's first and last name are taken from it. WorkOS gives the session id in one place, the sid claim
// of the access token. That token is not kept, and neither is the refresh token. Its signature is not checked:
// it arrived over TLS from WorkOS itself, in answer to Crea's own key, as the user beside it did.
async function personFrom(answer: Response): Promise<SignedIn | null> {
  if (!answer.ok) return null;
  try {
    const { user, access_token } = (await answer.json()) as { user?: Record<string, unknown>; access_token?: unknown };
    if (typeof user?.id !== "string" || typeof user.email !== "string" || !user.id || !user.email) return null;
    if (typeof access_token !== "string") return null;
    const { sid } = JSON.parse(new TextDecoder().decode(fromBase64Url(access_token.split(".")[1]))) as { sid?: unknown };
    if (typeof sid !== "string" || !sid) return null;
    const name = [user.first_name, user.last_name].flatMap((part) => (typeof part === "string" && part.trim() ? [part.trim()] : [])).join(" ");
    return { session: { userId: user.id, email: user.email, sessionId: sid }, name };
  } catch {
    return null;
  }
}

// GET /callback. WorkOS sends the browser here with a one-time code. The code is accepted only with the
// state this browser was given at /sign-in, then swapped at WorkOS for the person, once.
// `arrive` is the caller's part, run once WorkOS has said who signed in: it copies the person's WorkOS memberships
// and answers with the address on this site to land on (app/lib/landing.ts). It is never run for a refused
// sign-in. If it throws, the sign-in is an error and no session is set.
// `note` hears a fixed reason when WorkOS fails (app/lib/log.ts), for the request's one log line; nothing is printed.
export async function finishSignIn(
  request: Request,
  keys: Keys,
  devBuild: boolean,
  arrive: (person: SignedIn) => Promise<string>,
  note: (reason: Reason) => void = () => {},
): Promise<Response> {
  // Checked before WorkOS is asked anything, so a bad key never uses up the person's one-time code.
  await checkKeys(keys, devBuild);
  const address = new URL(request.url);
  const code = address.searchParams.get("code");
  const state = address.searchParams.get("state");
  const [expected, verifier] = (cookieValue(request, SIGN_IN_COOKIE) ?? "").split(".");
  if (!code || !state || !verifier || state !== expected) return refused(address);

  let answer: Response;
  try {
    answer = await fetch(`${WORKOS}/user_management/authenticate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: keys.WORKOS_CLIENT_ID,
        client_secret: keys.WORKOS_API_KEY,
        code,
        code_verifier: verifier,
      }),
      // 10 s: long enough for one slow answer to a single small request, short enough that the person is still
      // at the page to try again. The signal also ends a stalled read of the answer's body in personFrom.
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Not sent again: WorkOS may have used the code before the connection failed or the deadline passed.
    note("workos_unreachable");
    return refused(address);
  }
  const person = await personFrom(answer);
  if (!person) {
    note("workos_no_person");
    return refused(address);
  }
  const headers = new Headers({ Location: await arrive(person), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", await sessionCookie(person.session, keys.WORKOS_COOKIE_PASSWORD, address, devBuild));
  headers.append("Set-Cookie", `${SIGN_IN_COOKIE}=; ${cookieFlags(address, 0)}`);
  return new Response(null, { status: 302, headers });
}

// POST /sign-out, the top bar's Sign out button. It clears this browser's session cookie. When the cookie held a
// session it sends the browser to WorkOS's logout address, which ends WorkOS's own session, so the next sign-in
// asks for the password again, and then sends the browser to /sign-in on the address this request came in on.
// The Worker itself asks WorkOS nothing. The redirect is a 303 because it answers a POST and the next request
// must be a GET. Any other method is refused and changes nothing: a link, an image or a prefetch on any page
// can make a browser send a GET with the cookie. A session that only the previous key opens is signed out at
// WorkOS as well, and is not sealed again.
export async function signOut(request: Request, cookiePassword: string, devBuild: boolean, previousPassword?: string): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Sign out with the Sign out button.\n", {
      status: 405,
      headers: { Allow: "POST", "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const address = new URL(request.url);
  const session = await readSession(request, cookiePassword, devBuild, Date.now(), previousPassword);
  let to = "/sign-in";
  if (session) {
    const logout = new URL(`${WORKOS}/user_management/sessions/logout`);
    logout.search = new URLSearchParams({ session_id: session.sessionId, return_to: new URL("/sign-in", address).href }).toString();
    to = logout.href;
  }
  return new Response(null, {
    status: 303,
    headers: { Location: to, "Cache-Control": "no-store", "Set-Cookie": `${SESSION_COOKIE}=; ${cookieFlags(address, 0)}` },
  });
}
