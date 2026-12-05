// Sign-in through WorkOS's hosted page, and the cookie that remembers who signed in.
// WorkOS is asked once, in the callback. After that the sealed cookie alone says who a request is from,
// so no page load waits on WorkOS and a live script can seal its own session from the cookie password.
// The routes hand in the keys from `cloudflare:workers` and devBuild from Vite's import.meta.env.DEV (true under
// `react-router dev`, false in a `react-router build`), which keeps this file loadable by the unit tests.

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

export type Keys = { WORKOS_API_KEY: string; WORKOS_CLIENT_ID: string; WORKOS_COOKIE_PASSWORD: string };

// A signed-in request. sessionId is WorkOS's id for this sign-in, which its logout address asks for.
// A signed-out request is null.
export type Session = { userId: string; email: string; sessionId: string };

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
async function sealingKey(cookiePassword: string, devBuild: boolean): Promise<CryptoKey> {
  if (typeof cookiePassword !== "string" || cookiePassword.length < 32) {
    throw new Error("WORKOS_COOKIE_PASSWORD must be set to at least 32 characters");
  }
  if (!devBuild && cookiePassword.toLowerCase().includes("placeholder")) {
    throw new Error("WORKOS_COOKIE_PASSWORD is a placeholder, which only the local runner may use");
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

// The Set-Cookie value that signs `session` in on `address` for seven days from `now`.
export async function sessionCookie(session: Session, cookiePassword: string, address: URL, devBuild: boolean, now = Date.now()): Promise<string> {
  const key = await sealingKey(cookiePassword, devBuild);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const record = { userId: session.userId, email: session.email, sessionId: session.sessionId, exp: Math.floor(now / 1000) + SESSION_SECONDS };
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(SESSION_VERSION) }, key, encoder.encode(JSON.stringify(record))));
  return `${SESSION_COOKIE}=${SESSION_VERSION}${toBase64Url(new Uint8Array([...iv, ...sealed]))}; ${cookieFlags(address, SESSION_SECONDS)}`;
}

// The one place a request becomes signed in or signed out. No cookie, a cookie without this version's mark,
// one that does not open with this password, one that was changed, and one past its seven days are all signed out.
export async function readSession(request: Request, cookiePassword: string, devBuild: boolean, now = Date.now()): Promise<Session | null> {
  const key = await sealingKey(cookiePassword, devBuild);
  const sealed = cookieValue(request, SESSION_COOKIE);
  if (!sealed?.startsWith(SESSION_VERSION)) return null;
  try {
    const bytes = fromBase64Url(sealed.slice(SESSION_VERSION.length));
    const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: encoder.encode(SESSION_VERSION) }, key, bytes.subarray(12));
    const record: unknown = JSON.parse(new TextDecoder().decode(opened));
    if (typeof record !== "object" || record === null) return null;
    const { userId, email, sessionId, exp } = record as Record<string, unknown>;
    if (typeof userId !== "string" || typeof email !== "string" || typeof sessionId !== "string" || typeof exp !== "number") return null;
    if (exp * 1000 <= now) return null;
    return { userId, email, sessionId };
  } catch {
    return null;
  }
}

// GET /sign-in. Sends the browser to WorkOS's hosted page, which sends it back to /callback on the
// address this request came in on, so one Worker serves the local runner, every preview and the live site.
// Every answer of /sign-in and /callback carries one browser's cookies, so each tells caches to keep nothing.
export async function startSignIn(request: Request, keys: Keys): Promise<Response> {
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

// WorkOS's answer comes from outside, so it is read as unknown and only an id, an email and the session id
// are taken from it. WorkOS gives the session id in one place, the sid claim of the access token. That token
// is not kept, and neither is the refresh token. Its signature is not checked: it arrived over TLS from
// WorkOS itself, in answer to Crea's own key, as the user beside it did.
async function personFrom(answer: Response): Promise<Session | null> {
  if (!answer.ok) return null;
  try {
    const { user, access_token } = (await answer.json()) as { user?: Record<string, unknown>; access_token?: unknown };
    if (typeof user?.id !== "string" || typeof user.email !== "string" || !user.id || !user.email) return null;
    if (typeof access_token !== "string") return null;
    const { sid } = JSON.parse(new TextDecoder().decode(fromBase64Url(access_token.split(".")[1]))) as { sid?: unknown };
    if (typeof sid !== "string" || !sid) return null;
    return { userId: user.id, email: user.email, sessionId: sid };
  } catch {
    return null;
  }
}

// GET /callback. WorkOS sends the browser here with a one-time code. The code is accepted only with the
// state this browser was given at /sign-in, then swapped at WorkOS for the person, once.
export async function finishSignIn(request: Request, keys: Keys, devBuild: boolean): Promise<Response> {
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
  } catch (err) {
    // Not sent again: WorkOS may have used the code before the connection failed or the deadline passed.
    console.error(`sign-in: WorkOS could not be reached with the code (${err instanceof Error ? `${err.name}: ${err.message}` : "not an Error"})`);
    return refused(address);
  }
  const person = await personFrom(answer);
  if (!person) {
    console.error(`sign-in: WorkOS answered the code with ${answer.status} and no person with a session id`);
    return refused(address);
  }
  const headers = new Headers({ Location: "/whoami", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", await sessionCookie(person, keys.WORKOS_COOKIE_PASSWORD, address, devBuild));
  headers.append("Set-Cookie", `${SIGN_IN_COOKIE}=; ${cookieFlags(address, 0)}`);
  return new Response(null, { status: 302, headers });
}

// POST /sign-out, the top bar's Sign out button. It clears this browser's session cookie. When the cookie held a
// session it sends the browser to WorkOS's logout address, which ends WorkOS's own session, so the next sign-in
// asks for the password again, and then sends the browser to /sign-in on the address this request came in on.
// The Worker itself asks WorkOS nothing. The redirect is a 303 because it answers a POST and the next request
// must be a GET. Any other method is refused and changes nothing: a link, an image or a prefetch on any page
// can make a browser send a GET with the cookie.
export async function signOut(request: Request, cookiePassword: string, devBuild: boolean): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Sign out with the Sign out button.\n", {
      status: 405,
      headers: { Allow: "POST", "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const address = new URL(request.url);
  const session = await readSession(request, cookiePassword, devBuild);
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
