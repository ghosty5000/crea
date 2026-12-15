// node test/live/sign-in.ts [--bench], with CREA_URL set (npm run live does this), under `doppler run`.
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves each page it fetched there, without any
// cookie value, code or password.
//
// It always checks Crea's own half of sign-in: signed-out and garbled requests for a team's page go to /sign-in,
// /sign-in sends the browser to WorkOS with this runner's own callback address, /callback refuses a state it did
// not hand out, and a session sealed here with WORKOS_COOKIE_PASSWORD makes the person's team page, /o/film-club,
// show the team's and the person's name in its top bar and pass the design check (DESIGN.md). Then it presses
// Sign out with that session: POST /sign-out clears the cookie and sends the browser to WorkOS's logout address,
// which this script does not follow, and the same POST with no cookie lands on /sign-in.
// Then a planned key change (docs/runbook.md, "Changing the cookie key"), on a second runner that holds two cookie
// keys: a session sealed here with the previous key still opens the team page, and comes back sealed with the
// current key, which signs the next request in. A browser that holds only the old cookie then opens the team page
// on that runner: it stores the new cookie in place of the old one by itself, and a reload sends it and still shows
// the team page. A session sealed with a made-up key goes to /sign-in. The first runner holds no previous key, as
// after the leak procedure, and there the same old session goes to /sign-in.
// The team page is behind the team gate, which reads the memberships table, so the script first puts its person on
// Film Club in the database of each runner it asks (test/live/lib/gate-runner.ts says which runner that is).
// With WORKOS_TEST_EMAIL and WORKOS_TEST_PASSWORD set (Doppler config dev) it also asks WorkOS staging
// two things: does it accept this runner's callback address, and does it know the test person's password.
// Typing that password into WorkOS's hosted page needs a real browser, which this script does not drive.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { readSession, sessionCookie } from "../../app/lib/auth.ts";
import type { LiveResult } from "../../scripts/live.ts";
import { designChecks } from "./lib/design-checks.ts";
import type { Served } from "./lib/gate-runner.ts";
import { served, store } from "./lib/gate-runner.ts";
import { FILM_CLUB } from "./lib/gate-store.ts";
import { driveThenStop, startTwoKeyRunner } from "./lib/two-key-runner.ts";
import { workThenClose } from "./lib/cleanup.ts";

// The runner asked: the one npm run live or verify.ts drive gave, or this script's own when the given one came
// without its state folder. Set once, before the first request.
let base = process.env.CREA_URL;
const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const testEmail = process.env.WORKOS_TEST_EMAIL;
const testPassword = process.env.WORKOS_TEST_PASSWORD;
const NEXT = "doppler run -p crea -c dev -- npm run live -- sign-in";
const AUTHORIZE = "https://api.workos.com/user_management/authorize";
const LOGOUT = "https://api.workos.com/user_management/sessions/logout";
// A documentation address (RFC 5737), as in health.ts: the Worker sees a request for a public https host.
const PUBLIC = "192.0.2.1";
// sessionCookie's devBuild: this script only ever runs against the local runner, where the placeholder password of checks.yml is allowed.
const LOCAL_RUNNER = true;
// A session sealed here never came from WorkOS, so its session id is a stand-in. The team page does not use it, and
// /sign-out puts it in the logout address, which is never followed.
const SESSION_ID = "session_live_script";
const NOT_DRIVEN = "not driven: typing the password into WorkOS's hosted page needs a real browser";
// The page that shows who is signed in: the person's own team's page. It took over from /whoami.
const TEAM_PAGE = `/o/${FILM_CLUB.slug}`;
// The name the script's person has on the team, which the top bar shows.
const NAME = "Live Script";

// Puts the script's person on Film Club in the database kept in `stateDir`, so the team gate lets them through.
// Returns the name the team's row holds for them, which the team page shows. On a runner this script was given, the
// person may already be on the team under another name, and the store keeps the row it has.
async function onTheTeam(stateDir: string, person: Person): Promise<string> {
  await store(stateDir, "seed");
  const { name: stored } = await store(stateDir, "add", FILM_CLUB.slug, person.userId, "member", NAME);
  if (typeof stored !== "string") throw new Error(`test/live/lib/gate-store.ts add did not say which name ${FILM_CLUB.name} holds for the person`);
  return stored;
}

type Got = { status: number; body: string; location: string | null; cookies: string[]; cacheControl: string | null };

function save(file: string, got: Got, line: string): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  const lines = [`${got.status} ${line}`];
  if (got.location) lines.push(`< Location: ${got.location}`);
  if (got.cacheControl) lines.push(`< Cache-Control: ${got.cacheControl}`);
  // The name and the flags of each cookie, never its value.
  for (const cookie of got.cookies) lines.push(`< Set-Cookie: ${name(cookie)}=<not saved>; ${flags(cookie).join("; ")}`);
  writeFileSync(join(evidence, file), `${[...lines, got.body].join("\n")}\n`);
}

const pair = (setCookie: string) => setCookie.split(";")[0];
const name = (setCookie: string) => pair(setCookie).split("=")[0];
const flags = (setCookie: string) => setCookie.split("; ").slice(1);

// `origin` is the runner asked: the one npm run live started, unless a check names another.
async function get(path: string, file: string, cookie?: string, method = "GET", origin = base): Promise<Got> {
  const res = await fetch(`${origin}${path}`, { method, redirect: "manual", headers: cookie ? { Cookie: cookie } : {} });
  const got = { status: res.status, body: await res.text(), location: res.headers.get("Location"), cookies: res.headers.getSetCookie(), cacheControl: res.headers.get("Cache-Control") };
  save(file, got, `${method} ${path.split("?")[0]}${cookie ? ` with the cookie ${cookie.split("=")[0]}` : ""}`);
  return got;
}

// The top bar's Sign out button, as a browser sends it. The redirect is read, never followed.
const post = (path: string, file: string, cookie?: string) => get(path, file, cookie, "POST");

// fetch does not send a Host header of the caller's choosing, so a request posing as a public https host uses node:http.
function getAsPublic(path: string, file: string): Promise<Got> {
  return new Promise((resolve, reject) => {
    request(`${base}${path}`, { headers: { Host: PUBLIC, "X-Forwarded-Proto": "https" } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        const got = { status: res.statusCode ?? 0, body, location: res.headers.location ?? null, cookies: res.headers["set-cookie"] ?? [], cacheControl: res.headers["cache-control"] ?? null };
        save(file, got, `GET ${path} as https://${PUBLIC}`);
        resolve(got);
      });
    })
      .on("error", reject)
      .end();
  });
}

// These answers carry one browser's cookies or one person's email, so no cache may keep them.
function cacheProblems(got: Got, what: string, wanted: "no-store" | "private, no-store"): string[] {
  return got.cacheControl === wanted ? [] : [`${what} answered with Cache-Control ${got.cacheControl ?? "unset"}, not ${wanted}`];
}

// What /sign-in must answer for a browser that came in on `origin`.
function signInProblems(got: Got, origin: string): string[] {
  const problems = cacheProblems(got, `GET /sign-in on ${origin}`, "no-store");
  const to = got.location ? new URL(got.location) : undefined;
  if (got.status !== 302 || !to || to.origin + to.pathname !== AUTHORIZE) {
    return [...problems, `GET /sign-in on ${origin} returned ${got.status} to ${to ? to.origin + to.pathname : "nowhere"}, not a 302 to ${AUTHORIZE}`];
  }
  if (to.searchParams.get("redirect_uri") !== `${origin}/callback`) {
    problems.push(`GET /sign-in on ${origin} asked WorkOS to come back to ${to.searchParams.get("redirect_uri")}, not ${origin}/callback`);
  }
  const cookie = got.cookies.find((c) => pair(c).split("=")[1].startsWith(`${to.searchParams.get("state")}.`));
  const secure = origin.startsWith("https:");
  if (!cookie || !flags(cookie).includes("HttpOnly") || !flags(cookie).includes("SameSite=Lax") || flags(cookie).includes("Secure") !== secure) {
    problems.push(`GET /sign-in on ${origin} set the cookie flags ${cookie ? flags(cookie).join("; ") : "of no cookie"}, not HttpOnly, SameSite=Lax and ${secure ? "Secure" : "no Secure"}`);
  }
  return problems;
}

// Whether the answer tells the browser to drop crea-session, with the flags it was set with.
function clearsSession(got: Got): boolean {
  const cleared = got.cookies.filter((c) => name(c) === "crea-session");
  return cleared.length === 1 && pair(cleared[0]) === "crea-session=" && ["Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"].every((flag) => flags(cleared[0]).includes(flag));
}

// What POST /sign-out must answer: a 303 that clears the session cookie and goes to WorkOS's logout address with
// the session's id and this runner's own /sign-in when the request was signed in, and to /sign-in when it was not.
function signOutProblems(got: Got, signedIn: boolean): string[] {
  const what = `POST /sign-out ${signedIn ? "with a session sealed here" : "with no cookie"}`;
  const problems = cacheProblems(got, what, "no-store");
  if (!clearsSession(got)) problems.push(`${what} set the cookies ${got.cookies.map((c) => `${name(c)} (${flags(c).join("; ")})`).join(", ") || "none"}, not one empty crea-session with Max-Age=0`);
  if (!signedIn) {
    if (got.status !== 303 || got.location !== "/sign-in") problems.push(`${what} returned ${got.status} to ${got.location}, not a 303 to /sign-in`);
    return problems;
  }
  const to = got.location ? new URL(got.location, base) : undefined;
  if (got.status !== 303 || !to || to.origin + to.pathname !== LOGOUT) {
    return [...problems, `${what} returned ${got.status} to ${to ? to.origin + to.pathname : "nowhere"}, not a 303 to ${LOGOUT}`];
  }
  if (to.searchParams.get("session_id") !== SESSION_ID) problems.push(`${what} gave WorkOS the session id ${to.searchParams.get("session_id")}, not the one in the cookie`);
  if (to.searchParams.get("return_to") !== `${base}/sign-in`) problems.push(`${what} asked WorkOS to come back to ${to.searchParams.get("return_to")}, not ${base}/sign-in`);
  return problems;
}

type Person = { userId: string; email: string };

// Asks WorkOS's API, not its page, whether the test person's password is right. The answer holds tokens, so only its status, id and email leave this function.
async function testPerson(): Promise<{ status: number; code?: string; person?: Person }> {
  const res = await fetch("https://api.workos.com/user_management/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "password",
      client_id: process.env.WORKOS_CLIENT_ID,
      client_secret: process.env.WORKOS_API_KEY,
      email: testEmail,
      password: testPassword,
    }),
  });
  const answer = (await res.json().catch(() => ({}))) as { code?: unknown; user?: { id?: unknown; email?: unknown } };
  const code = typeof answer.code === "string" ? answer.code : undefined;
  const { id, email } = answer.user ?? {};
  const person = res.ok && typeof id === "string" && typeof email === "string" ? { userId: id, email } : undefined;
  if (evidence) {
    mkdirSync(evidence, { recursive: true });
    writeFileSync(join(evidence, "workos-password.txt"), `${res.status} POST https://api.workos.com/user_management/authenticate (grant_type password, as ${testEmail})\ncode: ${code}\nuser.email: ${person?.email}\n`);
  }
  return { status: res.status, code, person };
}

// Text as React writes it into a page.
const inPage = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c] as string);
// The team page as its member sees it: the team's name and their own, as the team's row holds it, in the top bar.
const shows = (got: Got, memberName: string) => got.status === 200 && got.body.includes(`>${inPage(FILM_CLUB.name)}<`) && got.body.includes(`>${inPage(memberName)}<`);
const shown = (memberName: string) => `${FILM_CLUB.name} and ${memberName} in the top bar`;
const sessionCookies = (got: Got) => got.cookies.filter((c) => name(c) === "crea-session");

// A planned key change in a real browser, which keeps and sends its own cookies: nothing here copies a Set-Cookie
// into a request. The browser starts with `old`, the session cookie sealed with the previous key, and opens the
// team page on the runner with two keys, where the person is on the team as `memberName`. Its cookie jar must then
// hold one crea-session that is not the old one and that the current key alone opens. A reload must send that
// cookie, show the team page, and be handed no further one.
async function keyChangeInBrowser(origin: string, old: string, person: Person, memberName: string, currentPassword: string, previousPassword: string): Promise<KeyChange> {
  const problems: string[] = [];
  const oldValue = old.slice(old.indexOf("=") + 1);
  const browser = await chromium.launch();
  return workThenClose(async () => {
    const context = await browser.newContext();
    await context.addCookies([{ name: name(old), value: oldValue, url: origin }]);
    const page = await context.newPage();
    const stored = async () => (await context.cookies(origin)).filter((c) => c.name === "crea-session");
    // The team page as the browser shows it: the team's name and the person's, as the top bar holds them.
    const signedIn = async () => {
      const text = (await page.textContent("body")) ?? "";
      return page.url() === `${origin}${TEAM_PAGE}` && text.includes(FILM_CLUB.name) && text.includes(memberName);
    };
    // The Set-Cookie headers of an answer, as the browser itself received them.
    const handed = async (res: Awaited<ReturnType<typeof page.goto>>) =>
      res ? (await res.headersArray()).filter((h) => h.name.toLowerCase() === "set-cookie" && h.value.startsWith("crea-session=")).length : 0;

    const first = await page.goto(`${origin}${TEAM_PAGE}`, { waitUntil: "networkidle" });
    const firstShows = first?.status() === 200 && (await signedIn());
    if (!firstShows) problems.push(`a browser holding a session sealed with the previous key opened ${TEAM_PAGE} and got ${first?.status()} at ${page.url()} without ${shown(memberName)}`);
    const [kept, ...others] = await stored();
    let replaced = false;
    if (!kept || others.length > 0 || kept.value === oldValue) {
      problems.push(`after ${TEAM_PAGE} the browser held ${kept ? (others.length > 0 ? `${others.length + 1} crea-session cookies` : "the old crea-session still") : "no crea-session"}, not one new crea-session in place of the old one`);
    } else {
      const asking = new Request(origin, { headers: { Cookie: `crea-session=${kept.value}` } });
      const byCurrent = await readSession(asking, currentPassword, LOCAL_RUNNER);
      const byPrevious = await readSession(asking, previousPassword, LOCAL_RUNNER);
      const lasts = kept.expires - Date.now() / 1000;
      replaced = byCurrent?.email === person.email && byCurrent.userId === person.userId && byCurrent.sessionId === SESSION_ID && byPrevious === null;
      if (!replaced) problems.push(`the crea-session the browser stored after ${TEAM_PAGE} ${byCurrent ? "opens" : "does not open"} with WORKOS_COOKIE_PASSWORD and ${byPrevious ? "opens" : "does not open"} with the previous key, so the browser does not hold the session sealed with the current key`);
      // A session cookie, with no end, has expires -1.
      if (!kept.httpOnly || kept.sameSite !== "Lax" || !(lasts > 0 && lasts <= 7 * 24 * 60 * 60)) {
        problems.push(`the crea-session the browser stored after ${TEAM_PAGE} is ${kept.httpOnly ? "" : "not "}HttpOnly, SameSite=${kept.sameSite} and ends in ${Math.round(lasts)} seconds, not HttpOnly, SameSite=Lax and within 7 days`);
      }
    }

    const again = await page.reload({ waitUntil: "networkidle" });
    const sent = (await again?.request().allHeaders())?.cookie ?? "";
    const againShows = again?.status() === 200 && (await signedIn());
    if (!againShows) problems.push(`the browser reloaded ${TEAM_PAGE} after the key change and got ${again?.status()} at ${page.url()} without ${shown(memberName)}`);
    if (kept && !sent.split("; ").includes(`crea-session=${kept.value}`)) problems.push(`the browser's reload of ${TEAM_PAGE} did not send the crea-session it stored after the first visit`);
    if (sent.split("; ").includes(old)) problems.push(`the browser's reload of ${TEAM_PAGE} still sent the crea-session sealed with the previous key`);
    const handedAgain = await handed(again);
    if (handedAgain > 0) problems.push(`the browser's reload of ${TEAM_PAGE}, with the cookie sealed with the current key, was handed another session cookie`);
    const [after, ...extra] = await stored();
    if (!after || extra.length > 0 || after.value !== kept?.value) problems.push(`the browser's crea-session changed again on the reload of ${TEAM_PAGE}`);
    return {
      problems,
      facts: { keyChangeBrowserFirstVisit: first?.status(), keyChangeBrowserStoredCurrentKeyCookie: replaced, keyChangeBrowserReload: again?.status(), keyChangeBrowserReloadSetCookies: handedAgain },
    };
  }, () => browser.close(), "closing the key-change browser");
}

// A planned key change and the leak procedure, as a signed-in person meets them. The made-up previous key lives
// only for this run. Nothing here is asked of WorkOS.
type KeyChange = { problems: string[]; facts: Record<string, unknown> };

async function keyChange(person: Person, currentPassword: string): Promise<KeyChange> {
  const problems: string[] = [];
  const session = { ...person, sessionId: SESSION_ID };
  const previousPassword = randomBytes(32).toString("base64url");
  const twoKeys = await startTwoKeyRunner(previousPassword);
  const drive = async (): Promise<KeyChange> => {
    const memberName = await onTheTeam(twoKeys.stateDir, person);
    const address = new URL(twoKeys.url);
    const old = pair(await sessionCookie(session, previousPassword, address, LOCAL_RUNNER));

    // The person's next click after the change: the previous key opens their session.
    const first = await get(TEAM_PAGE, "11-key-change-previous-key.txt", old, "GET", twoKeys.url);
    if (!shows(first, memberName)) problems.push(`GET ${TEAM_PAGE} with a session sealed with the previous key returned ${first.status} without ${shown(memberName)}, on a runner that holds that key as WORKOS_COOKIE_PASSWORD_PREVIOUS`);
    problems.push(...cacheProblems(first, `GET ${TEAM_PAGE} with a session sealed with the previous key`, "private, no-store"));
    const [fresh, ...more] = sessionCookies(first);
    const age = fresh ? Number(/^Max-Age=(\d+)$/.exec(flags(fresh).find((flag) => flag.startsWith("Max-Age=")) ?? "")?.[1]) : NaN;
    let sealedWithCurrent = false;
    let next: Got | undefined;
    if (!fresh || more.length > 0 || pair(fresh) === old || !["Path=/", "HttpOnly", "SameSite=Lax"].every((flag) => flags(fresh).includes(flag)) || !(age >= 1 && age <= 7 * 24 * 60 * 60)) {
      problems.push(
        `GET ${TEAM_PAGE} with a session sealed with the previous key set ${sessionCookies(first).map((c) => `crea-session (${flags(c).join("; ")})`).join(", ") || "no session cookie"}, not one new crea-session that is HttpOnly, SameSite=Lax and lasts at most 7 days`,
      );
    } else {
      // The new cookie is sealed with the current key: that key alone opens it here, and the previous key alone does not.
      const asking = new Request(address, { headers: { Cookie: pair(fresh) } });
      const byCurrent = await readSession(asking, currentPassword, LOCAL_RUNNER);
      const byPrevious = await readSession(asking, previousPassword, LOCAL_RUNNER);
      sealedWithCurrent = byCurrent?.email === person.email && byCurrent.userId === person.userId && byCurrent.sessionId === SESSION_ID && byPrevious === null;
      if (!sealedWithCurrent) problems.push(`the cookie ${TEAM_PAGE} handed back ${byCurrent ? "opens" : "does not open"} with WORKOS_COOKIE_PASSWORD and ${byPrevious ? "opens" : "does not open"} with the previous key, so it was not sealed again with the current key`);

      // The next request carries the new cookie, and is still signed in. It is given no further cookie.
      next = await get(TEAM_PAGE, "12-key-change-next-request.txt", pair(fresh), "GET", twoKeys.url);
      if (!shows(next, memberName)) problems.push(`the next GET ${TEAM_PAGE}, with the cookie sealed with the current key, returned ${next.status} without ${shown(memberName)}`);
      if (sessionCookies(next).length > 0) problems.push(`the next GET ${TEAM_PAGE}, with the cookie sealed with the current key, was handed another session cookie`);
      problems.push(...cacheProblems(next, `the next GET ${TEAM_PAGE} after a key change`, "private, no-store"));
    }

    // The same change in a browser that starts with the old cookie and is handed nothing by this script.
    const inBrowser = await keyChangeInBrowser(twoKeys.url, old, person, memberName, currentPassword, previousPassword);
    problems.push(...inBrowser.problems);

    const madeUp = pair(await sessionCookie(session, randomBytes(32).toString("base64url"), address, LOCAL_RUNNER));
    const stranger = await get(TEAM_PAGE, "13-key-change-made-up-key.txt", madeUp, "GET", twoKeys.url);
    if (stranger.status !== 302 || stranger.location !== "/sign-in" || sessionCookies(stranger).length > 0) {
      problems.push(`GET ${TEAM_PAGE} with a session sealed with a made-up key returned ${stranger.status} to ${stranger.location} and set ${stranger.cookies.map(name).join(", ") || "no cookie"}, not a 302 to /sign-in without a session`);
    }

    // The leak procedure leaves a Worker with a new current key and no previous key. The first runner is one:
    // it never held the key this session was sealed with.
    const afterLeak = await get(TEAM_PAGE, "14-no-previous-key.txt", old);
    if (afterLeak.status !== 302 || afterLeak.location !== "/sign-in" || sessionCookies(afterLeak).length > 0) {
      problems.push(`GET ${TEAM_PAGE} with a session sealed with a key the runner does not hold returned ${afterLeak.status} to ${afterLeak.location} and set ${afterLeak.cookies.map(name).join(", ") || "no cookie"}, not a 302 to /sign-in without a session`);
    }
    return {
      problems,
      facts: { keyChangeOldSession: first.status, keyChangeSealedAgainWithCurrentKey: sealedWithCurrent, keyChangeNextRequest: next?.status, ...inBrowser.facts, keyChangeMadeUpKey: stranger.status, noPreviousKeyOldSession: afterLeak.status },
    };
  };
  // The runner is stopped whatever the checks found, and a failure to stop it is added to what they found.
  return driveThenStop(twoKeys, drive);
}

async function check(stateDir: string): Promise<LiveResult> {
  const problems: string[] = [];

  const signedOut = await get(TEAM_PAGE, "1-team-page-signed-out.txt");
  if (signedOut.status !== 302 || signedOut.location !== "/sign-in") {
    problems.push(`GET ${TEAM_PAGE} with no cookie returned ${signedOut.status} to ${signedOut.location}, not a 302 to /sign-in`);
  }
  problems.push(...cacheProblems(signedOut, `GET ${TEAM_PAGE} with no cookie`, "private, no-store"));
  const garbled = await get(TEAM_PAGE, "2-team-page-garbled-cookie.txt", "crea-session=not-a-sealed-session");
  if (garbled.status !== 302 || garbled.location !== "/sign-in") {
    problems.push(`GET ${TEAM_PAGE} with a garbled cookie returned ${garbled.status} to ${garbled.location}, not a 302 to /sign-in`);
  }
  problems.push(...cacheProblems(garbled, `GET ${TEAM_PAGE} with a garbled cookie`, "private, no-store"));

  const signIn = await get("/sign-in", "3-sign-in.txt");
  problems.push(...signInProblems(signIn, base as string));
  const overHttps = await getAsPublic("/sign-in", "4-sign-in-https.txt");
  problems.push(...signInProblems(overHttps, `https://${PUBLIC}`));

  const signInCookie = signIn.cookies.map(pair).join("; ");
  const refused = await get("/callback?code=not-a-code&state=not-the-state-this-browser-was-given", "5-callback-wrong-state.txt", signInCookie);
  if (refused.status !== 400 || refused.cookies.some((c) => name(c) === "crea-session")) {
    problems.push(`GET /callback with a state it did not hand out returned ${refused.status} and set ${refused.cookies.map(name).join(", ") || "no cookie"}, not a 400 without a session`);
  }
  problems.push(...cacheProblems(refused, "GET /callback with a state it did not hand out", "no-store"));

  let person: Person = { userId: "user_live_script", email: "live-script@example.com" };
  let workos: Record<string, unknown>;
  if (!testEmail || !testPassword) {
    const notice = "skipped: WORKOS_TEST_EMAIL and WORKOS_TEST_PASSWORD are not set, so nothing was asked of WorkOS";
    console.error(`sign-in: the WorkOS round trip was ${notice}. Run ${NEXT} to include it.`);
    workos = { roundTrip: notice };
  } else {
    // WorkOS answers an address it does not allow with a redirect to its own /redirect-uri-invalid page.
    const res = await fetch(signIn.location ?? AUTHORIZE, { redirect: "manual" });
    await res.arrayBuffer();
    const to = res.headers.get("Location");
    const hosted = to ? new URL(to) : undefined;
    const accepted = res.status >= 300 && res.status < 400 && hosted !== undefined && !hosted.pathname.includes("redirect-uri-invalid");
    save("6-workos-authorize.txt", { status: res.status, body: "", location: hosted ? hosted.origin + hosted.pathname : null, cookies: [], cacheControl: null }, `GET ${AUTHORIZE} with redirect_uri ${base}/callback`);
    if (!accepted) {
      problems.push(
        `WorkOS staging does not allow the callback address ${base}/callback (it answered ${res.status} to ${hosted ? hosted.origin + hosted.pathname : "nowhere"}); add http://127.0.0.1:*/callback to the staging environment's redirect URIs in the WorkOS dashboard`,
      );
    }
    const known = await testPerson();
    if (!known.person || known.person.email !== testEmail) {
      problems.push(
        `WorkOS staging answered ${known.status}${known.code ? ` ${known.code}` : ""} when asked for WORKOS_TEST_EMAIL with WORKOS_TEST_PASSWORD; check both in Doppler config dev and that the person's email is verified in WorkOS`,
      );
    } else {
      person = known.person;
    }
    workos = {
      roundTrip: NOT_DRIVEN,
      callbackAddressAllowed: accepted,
      hostedPage: hosted ? hosted.origin + hosted.pathname : null,
      passwordAcceptedByApi: known.person !== undefined,
    };
  }

  let teamPage: Got | undefined;
  let memberName: string | undefined;
  let signOut: Got | undefined;
  let keyChangeFacts: Record<string, unknown> = {};
  if (!cookiePassword) {
    problems.push("WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed and the Worker has no password to open one with");
  } else {
    memberName = await onTheTeam(stateDir, person);
    const cookie = pair(await sessionCookie({ ...person, sessionId: SESSION_ID }, cookiePassword, new URL(base as string), LOCAL_RUNNER));
    teamPage = await get(TEAM_PAGE, "7-team-page-signed-in.txt", cookie);
    if (!shows(teamPage, memberName)) {
      problems.push(`GET ${TEAM_PAGE} with a session sealed here returned ${teamPage.status} without ${shown(memberName)}; the Worker did not open it with the same WORKOS_COOKIE_PASSWORD, or the person is not on the team`);
    }
    problems.push(...cacheProblems(teamPage, `GET ${TEAM_PAGE} with a session sealed here`, "private, no-store"));
    const slug = FILM_CLUB.slug;
    const design = await designChecks(`${base}/o/${slug}`, [{ name: name(cookie), value: cookie.slice(cookie.indexOf("=") + 1), url: base as string }]);
    if (design.length > 0) problems.push(`the design checks failed on ${TEAM_PAGE} signed in: ${design.join("; ")}`);

    const byLink = await get("/sign-out", "8-sign-out-get.txt", cookie);
    if (byLink.status !== 405 || byLink.cookies.length > 0) {
      problems.push(`GET /sign-out with a session sealed here returned ${byLink.status} and set ${byLink.cookies.map(name).join(", ") || "no cookie"}, not a 405 that leaves the session alone`);
    }
    problems.push(...cacheProblems(byLink, "GET /sign-out with a session sealed here", "no-store"));
    signOut = await post("/sign-out", "9-sign-out-signed-in.txt", cookie);
    problems.push(...signOutProblems(signOut, true));

    const changed = await keyChange(person, cookiePassword);
    problems.push(...changed.problems);
    keyChangeFacts = changed.facts;
  }
  const signOutSignedOut = await post("/sign-out", "10-sign-out-signed-out.txt");
  problems.push(...signOutProblems(signOutSignedOut, false));

  const result = {
    signedOut: signedOut.status,
    garbled: garbled.status,
    signIn: signIn.status,
    callbackAddress: signIn.location ? new URL(signIn.location).searchParams.get("redirect_uri") : null,
    wrongState: refused.status,
    teamPage: teamPage?.status,
    // The person the session was sealed for, once their team page opened for them.
    email: teamPage && memberName !== undefined && shows(teamPage, memberName) ? person.email : null,
    signOut: signOut?.status,
    signOutAddress: signOut?.location ? signOut.location.split("?")[0] : null,
    signOutReturnTo: signOut?.location ? new URL(signOut.location, base).searchParams.get("return_to") : null,
    signOutSignedOut: signOutSignedOut.location,
    ...keyChangeFacts,
    ...workos,
  };
  if (problems.length === 0) return { ok: true, ...result };
  return { ok: false, error: `${problems.join("; ")}, run ${NEXT}`, ...result };
}

// 1 warmup and 10 timed GET of the team page with a valid session cookie.
async function bench(stateDir: string): Promise<LiveResult> {
  const person = { userId: "user_live_script", email: "live-script@example.com" };
  const memberName = await onTheTeam(stateDir, person);
  const cookie = pair(await sessionCookie({ ...person, sessionId: SESSION_ID }, cookiePassword as string, new URL(base as string), LOCAL_RUNNER));
  const once = async () => {
    const res = await fetch(`${base}${TEAM_PAGE}`, { redirect: "manual", headers: { Cookie: cookie } });
    return shows({ status: res.status, body: await res.text(), location: null, cookies: [], cacheControl: null }, memberName);
  };
  await once();
  const times: number[] = [];
  let errors = 0;
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    const ok = await once();
    times.push(performance.now() - start);
    if (!ok) errors += 1;
  }
  times.sort((a, b) => a - b);
  const round = (n: number) => Number(n.toFixed(3));
  const numbers = { median: round((times[4] + times[5]) / 2), range: round(times[9] - times[0]), min: round(times[0]), max: round(times[9]), errors, n: 10 };
  if (errors === 0) return { ok: true, ...numbers };
  return { ok: false, error: `${errors} of 10 GET ${TEAM_PAGE} with a session cookie did not show ${shown(memberName)}, run ${NEXT}`, ...numbers };
}

let result: LiveResult;
if (!base) {
  result = { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
} else {
  let runner: Served | undefined;
  try {
    if (process.argv.includes("--bench") && !cookiePassword) {
      result = { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, run ${NEXT} --bench` };
    } else {
      runner = await served(base);
      base = runner.base;
      result = { ...(process.argv.includes("--bench") ? await bench(runner.stateDir) : await check(runner.stateDir)), runner: runner.own ? "own" : "given" };
    }
  } catch (err) {
    result = { ok: false, error: `${(err as Error).message} for ${base}, run ${NEXT}` };
  }
  // The first error is the one to report; a runner that did not stop is printed beside it.
  // A runner that did not stop fails a run that otherwise passed, so the leftover is never missed.
  await runner?.stop().catch((err) => {
    const stopped = `the script's own runner did not stop (${(err as Error).message})`;
    if (result.ok) result = { ok: false, error: `${stopped}, stop it and run ${NEXT}` };
    else console.error(`sign-in: ${stopped}`);
  });
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
