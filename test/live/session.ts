// node test/live/session.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// Two things about a session and the team it opens ("m1-08-membership-gate" in PLAN-m1.md).
//
// A removed member is refused on their very next request (finding 3). A person signs in and lands on their team's
// page in a real browser. The operator's removal happens in the database: the memberships row is deleted and a
// `removed` row is written. The person's next click, with the session they still hold, shows "404 Not Found", the
// same answer a made-up team gets. The runner is not restarted in between: it is the same process before and after.
//
// A session outlives a restart (H2). A runner is stopped, so its address stops answering, and started again on the
// same database. The cookie sealed before the restart still opens the person's team page, because the session
// lives in the cookie and the membership in the database, and nothing lives in the runner's memory. A removal made
// before the restart still stands after it.
//
// "Signs in" here is a session sealed by this script with WORKOS_COOKIE_PASSWORD, as test/live/sign-in.ts does:
// WorkOS's hosted page is not driven. The rows go to the database of the runner that serves the pages
// (test/live/lib/gate-runner.ts says which that is); the restart is always made on a runner of this script's own.
//
// If CREA_EVIDENCE_DIR is set, it saves there each answer it read, without any cookie value, a screenshot before
// and after the removal, and a recording of the flow on a phone.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { checkThenCleanUp } from "./lib/cleanup.ts";
import { ask, browserCookie, cookieFor, restartable, store } from "./lib/gate-runner.ts";
import { FILM_CLUB, PEOPLE } from "./lib/gate-store.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- session";
const NO_STORE = "private, no-store";
const PHONE = { width: 375, height: 667 };
// This script's own person, so the removal here and the one in test/live/gate.ts do not meet on a shared runner.
const MO = { id: "user_session_removed", email: "mo@example.com", name: "Mo Farouk" };
const TEAM = `/o/${FILM_CLUB.slug}`;

function save(file: string, data: Buffer): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), data);
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// The removal, as one signed-in person meets it. `pid` is the runner's process when this script started it.
async function removal(base: string, stateDir: string, password: string, browser: Browser, pid: () => number | undefined): Promise<{ problems: string[]; facts: Record<string, unknown> }> {
  const problems: string[] = [];
  await store(stateDir, "seed");
  await store(stateDir, "add", FILM_CLUB.slug, MO.id, "member", MO.name);
  const cookie = await cookieFor(MO, password, base);
  const runnerBefore = pid();
  const releaseBefore = await ask(base, "/health", "anyone", undefined, undefined, "");

  const phone = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, ...(evidence ? { recordVideo: { dir: join(evidence, "session-video"), size: PHONE } } : {}) });
  await phone.addCookies(browserCookie(cookie, base));
  const tab = await phone.newPage();
  // Where sign-in sends a person: /teams, which sends a person on one team on to that team's page.
  const landed = await tab.goto(`${base}/teams`, { waitUntil: "networkidle" });
  await tab.evaluate(() => document.fonts.ready.then(() => undefined));
  const bar = oneLine(await tab.locator("header").first().innerText());
  const landedOn = new URL(tab.url()).pathname;
  if (landed?.status() !== 200 || tab.url() !== `${base}${TEAM}` || !bar.includes(FILM_CLUB.name) || !bar.includes(MO.name)) {
    problems.push(`after sign-in the person landed on ${tab.url()} (${landed?.status()}) with the top bar "${bar}", not on ${TEAM} with ${FILM_CLUB.name} and ${MO.name}`);
  }
  save("session-1-team-page.png", await tab.screenshot({ fullPage: true }));
  await tab.waitForTimeout(500);

  const removed = await store(stateDir, "remove", FILM_CLUB.slug, MO.id);
  if (removed.removed !== 1) problems.push(`removing ${MO.id} from ${FILM_CLUB.slug} deleted ${String(removed.removed)} rows, not 1`);

  // The next click: Events in the top bar. The page's script asks the runner for the team page's data again; a
  // browser whose script did not load asks for the page itself. Either way it is this person's next request.
  const [answer] = await Promise.all([
    tab.waitForResponse((res) => [TEAM, `${TEAM}.data`].includes(new URL(res.url()).pathname), { timeout: 30_000 }),
    tab.getByRole("link", { name: "Events", exact: true }).click(),
  ]);
  await tab.getByText("404").first().waitFor({ timeout: 30_000 }).catch(() => {});
  const afterClick = oneLine(await tab.locator("body").innerText());
  if (answer.status() !== 404 || !/404 Not Found/.test(afterClick) || afterClick.includes(FILM_CLUB.name) || afterClick.includes(MO.name)) {
    problems.push(`the removed member's next click answered ${answer.status()} and showed "${afterClick.slice(0, 80)}", not a 404 and "404 Not Found" with no team's or person's name`);
  }
  save("session-2-after-removal.png", await tab.screenshot({ fullPage: true }));
  // Typing the address again is the same.
  const reloaded = await tab.goto(`${base}${TEAM}`, { waitUntil: "networkidle" });
  const afterReload = oneLine(await tab.locator("body").innerText());
  if (reloaded?.status() !== 404 || !/404 Not Found/.test(afterReload) || afterReload.includes(FILM_CLUB.name)) problems.push(`the removed member's reload answered ${reloaded?.status()} and showed "${afterReload.slice(0, 80)}", not a 404 and "404 Not Found"`);
  await tab.waitForTimeout(1_000);
  const video = tab.video();
  await phone.close();
  if (video && evidence) {
    await video.saveAs(join(evidence, "session-removal-flow.webm"));
    await video.delete();
    rmSync(join(evidence, "session-video"), { recursive: true, force: true });
  }

  // Nothing tells the removed member the team exists: their 404 is the one a made-up team gets.
  const own = await ask(base, TEAM, "the removed member", cookie, evidence, "session-3-removed-own-team.txt");
  const madeUp = await ask(base, "/o/no-such-team", "the removed member", cookie, evidence, "session-4-removed-no-such-team.txt");
  const plain = (got: typeof own, path: string) => JSON.stringify({ ...got, body: got.body.replaceAll(encodeURIComponent(path), "<address>").replaceAll(path, "<address>") });
  if (own.status !== 404 || plain(own, TEAM) !== plain(madeUp, "/o/no-such-team")) problems.push(`the removed member's own team answered ${own.status}, and not the same as a made-up team's ${madeUp.status}`);
  if (own.cacheControl !== NO_STORE) problems.push(`the removed member's 404 answered with Cache-Control ${own.cacheControl ?? "unset"}, not ${NO_STORE}`);
  const list = await ask(base, "/teams", "the removed member", cookie, evidence, "session-5-removed-teams.txt");
  if (list.status !== 200 || !list.body.includes("You are not on a team yet.") || list.body.includes(FILM_CLUB.name)) problems.push(`/teams for the removed member answered ${list.status}, not 200 with "You are not on a team yet." and no team`);

  // The runner was not restarted: the same process, where this script knows it, serving the same build.
  const releaseAfter = await ask(base, "/health", "anyone", undefined, undefined, "");
  if (pid() !== runnerBefore || releaseAfter.status !== releaseBefore.status || releaseAfter.body !== releaseBefore.body) problems.push("the runner changed between the removal and the next request");
  return { problems, facts: { landedOn, nextClick: answer.status(), nextClickAsked: new URL(answer.url()).pathname, shown: afterClick.slice(0, 40), reload: reloaded?.status(), ownTeam: own.status, madeUpTeam: madeUp.status, teamsList: list.status } };
}

// The restart, on `runner`, which this script started and may stop.
async function restart(runner: Awaited<ReturnType<typeof restartable>>, password: string): Promise<{ problems: string[]; facts: Record<string, unknown> }> {
  const problems: string[] = [];
  const { url: base, stateDir } = runner;
  await store(stateDir, "seed");
  await store(stateDir, "remove", FILM_CLUB.slug, PEOPLE.leaving.id);
  const staying = await cookieFor(PEOPLE.member, password, base);
  const leaving = await cookieFor(PEOPLE.leaving, password, base);
  const shows = (got: { status: number; body: string }) => got.status === 200 && got.body.includes(`>${FILM_CLUB.name}<`) && got.body.includes(`>${PEOPLE.member.name}<`);

  const before = await ask(base, TEAM, "a member, before the restart", staying, evidence, "session-6-before-restart.txt");
  if (!shows(before)) problems.push(`before the restart the member's team page answered ${before.status} without ${FILM_CLUB.name} and ${PEOPLE.member.name}`);
  const firstPid = runner.pid();

  await runner.stop();
  // Stopped: nothing answers at the address.
  const down = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5_000) }).then(
    (res) => `answered ${res.status}`,
    () => "no answer",
  );
  if (down !== "no answer") problems.push(`the stopped runner still ${down} at ${base}`);
  await runner.start();
  const secondPid = runner.pid();
  if (secondPid === undefined || secondPid === firstPid) problems.push(`the runner after the restart is process ${secondPid}, the same as before`);

  const after = await ask(base, TEAM, "a member, after the restart", staying, evidence, "session-7-after-restart.txt");
  if (!shows(after)) problems.push(`after the restart the session sealed before it answered ${after.status} without ${FILM_CLUB.name} and ${PEOPLE.member.name}`);
  if (after.cookies.length > 0) problems.push("after the restart the session was handed another cookie");
  if (after.cacheControl !== NO_STORE) problems.push(`after the restart the team page answered with Cache-Control ${after.cacheControl ?? "unset"}, not ${NO_STORE}`);
  // The restart let nobody in: the member removed before it and a request with no session are refused as before.
  const stillRemoved = await ask(base, TEAM, "a removed member, after the restart", leaving, evidence, "session-8-removed-after-restart.txt");
  if (stillRemoved.status !== 404) problems.push(`after the restart the member removed before it got ${stillRemoved.status}, not 404`);
  const signedOut = await ask(base, TEAM, "nobody, after the restart", undefined, evidence, "session-9-signed-out-after-restart.txt");
  if (signedOut.status !== 302 || signedOut.location !== "/sign-in") problems.push(`after the restart a request with no session got ${signedOut.status} to ${signedOut.location}, not a 302 to /sign-in`);
  return { problems, facts: { beforeRestart: before.status, stopped: down, restartedAsNewProcess: secondPid !== undefined && secondPid !== firstPid, afterRestart: after.status, removedAfterRestart: stillRemoved.status, signedOutAfterRestart: signedOut.status } };
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  if (!cookiePassword) return { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed, run doppler run -p crea -c dev -- ${NEXT}` };
  const own = await restartable();
  let browser: Browser | undefined;
  // The browser is closed and the runner removed whatever the checks did, each on its own, and the checks' error
  // comes before either's (test/live/lib/cleanup.ts).
  return checkThenCleanUp(
    async () => {
      browser = await chromium.launch();
      // The removal is driven on the runner that was given when its state folder came with it, and on this script's
      // own otherwise. The restart is always on this script's own, after the removal.
      const givenState = process.env.CREA_STATE_DIR;
      const first = givenState ? await removal(given, givenState, cookiePassword, browser, () => undefined) : await removal(own.url, own.stateDir, cookiePassword, browser, own.pid);
      const second = await restart(own, cookiePassword);
      const problems = [...first.problems, ...second.problems];
      const facts = { ...first.facts, ...second.facts, removalRunner: givenState ? "given" : "own" };
      if (problems.length === 0) return { ok: true, ...facts };
      return { ok: false, error: `${problems.join("; ")}, run ${NEXT}`, ...facts };
    },
    [
      ["closing the browser", () => browser?.close()],
      ["removing the runner", () => own.remove()],
    ],
    NEXT,
  );
}

let result: LiveResult;
try {
  result = await main();
} catch (err) {
  result = { ok: false, error: `${(err as Error).message}, run ${NEXT}` };
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
