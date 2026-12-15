// node test/live/gate.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// The team gate over HTTP ("m1-08-membership-gate" in PLAN-m1.md). It puts two teams and their people in the
// runner's database, seals a session for each person here with WORKOS_COOKIE_PASSWORD, and asks for the team pages
// as each of them: a lead and a member of the team get the page with the team's and their own name in the top bar;
// a lead of another team, a person on no team, a removed member and a made-up team all get one and the same 404;
// a request with no session, or a garbled one, goes to /sign-in. Then /teams, where a person on several teams
// lands after sign-in, and the design check on both pages and on the 404.
//
// The rows go to the database of the runner that serves the pages (test/live/lib/gate-runner.ts says which that is).
// Nothing here is asked of WorkOS, and the gate itself never asks it anything.
//
// If CREA_EVIDENCE_DIR is set, it saves there each answer it read, without any cookie value, and a screenshot of the
// team page, the list and the 404 at 375 px and at 1280 px.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { checkThenCleanUp } from "./lib/cleanup.ts";
import { designChecks } from "./lib/design-checks.ts";
import type { Got } from "./lib/gate-runner.ts";
import { ask, browserCookie, cookieFor, served, store } from "./lib/gate-runner.ts";
import { FILM_CLUB, PEOPLE, TOKYO_MAKERS } from "./lib/gate-store.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- gate";
const NO_STORE = "private, no-store";
// A team nobody made.
const NO_SUCH_TEAM = "no-such-team";
// The words the shell shows where it knows no team and no person. A team page must never show them.
const PLACEHOLDERS = ["Your team", "Your name"];
const WIDTHS = [375, 1280];

type Who = keyof typeof PEOPLE | "signedOut" | "garbled";
type Want = "page" | "not found" | "sign-in";

// The plan's matrix, and around it the rows that show the gate reads the row for this person and this team, not a
// rule of thumb: the other team's lead does get their own team's page, and the person on both teams gets both.
// `leaving` is on Film Club when these are asked and is asked again after the removal, below.
const MATRIX: [who: Who, slug: string, want: Want][] = [
  ["lead", FILM_CLUB.slug, "page"],
  ["member", FILM_CLUB.slug, "page"],
  ["otherLead", FILM_CLUB.slug, "not found"],
  ["nobody", FILM_CLUB.slug, "not found"],
  ["signedOut", FILM_CLUB.slug, "sign-in"],
  ["garbled", FILM_CLUB.slug, "sign-in"],
  ["leaving", FILM_CLUB.slug, "page"],
  ["both", FILM_CLUB.slug, "page"],
  ["lead", TOKYO_MAKERS.slug, "not found"],
  ["member", TOKYO_MAKERS.slug, "not found"],
  ["otherLead", TOKYO_MAKERS.slug, "page"],
  ["both", TOKYO_MAKERS.slug, "page"],
  ["signedOut", TOKYO_MAKERS.slug, "sign-in"],
  ["lead", NO_SUCH_TEAM, "not found"],
  ["nobody", NO_SUCH_TEAM, "not found"],
  ["signedOut", NO_SUCH_TEAM, "sign-in"],
];

const TEAM_NAMES: Record<string, string> = { [FILM_CLUB.slug]: FILM_CLUB.name, [TOKYO_MAKERS.slug]: TOKYO_MAKERS.name };

// A 404 with everything that may differ between two refusals: the status, the headers a browser or a cache acts on,
// and the body. The local runner's page links its stylesheet by the address asked for, so that address is taken out
// of the body before two pages are compared; the data answer holds no address and is compared as it came.
function refusal(got: Got, path: string): string {
  const body = got.body.replaceAll(encodeURIComponent(path), "<address>").replaceAll(path, "<address>");
  return JSON.stringify({ status: got.status, location: got.location, cookies: got.cookies, cacheControl: got.cacheControl, body });
}

async function flow(base: string, stateDir: string, password: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  await store(stateDir, "seed");

  const cookies: Record<string, string | undefined> = { signedOut: undefined, garbled: "crea-session=not-a-sealed-session" };
  for (const [key, person] of Object.entries(PEOPLE)) cookies[key] = await cookieFor(person, password, base);
  const nameOf = (who: Who) => (who in PEOPLE ? PEOPLE[who as keyof typeof PEOPLE].name : undefined);

  // Every 404 the gate gave, for the page and for its data, to be compared with each other at the end.
  const refusals: { what: string; page: string; data: string }[] = [];
  let asked = 0;
  // One row of the matrix: the page a browser opens, and the data address React Router asks for on a click.
  const row = async (who: Who, slug: string, want: Want, when = ""): Promise<Record<string, number>> => {
    asked += 1;
    const what = `${who} at /o/${slug}${when}`;
    const file = `gate-${String(asked).padStart(2, "0")}-${who}-at-${slug}`;
    const page = await ask(base, `/o/${slug}`, who, cookies[who], evidence, `${file}.txt`);
    const data = await ask(base, `/o/${slug}.data`, who, cookies[who], evidence, `${file}-data.txt`);
    for (const [kind, got] of [["page", page], ["data", data]] as const) {
      if (got.cacheControl !== NO_STORE) problems.push(`${what}: the ${kind} answered with Cache-Control ${got.cacheControl ?? "unset"}, not ${NO_STORE}`);
      if (got.cookies.length > 0) problems.push(`${what}: the ${kind} set a cookie`);
    }
    if (want === "page") {
      const team = TEAM_NAMES[slug];
      const name = nameOf(who) as string;
      if (page.status !== 200 || data.status !== 200) problems.push(`${what}: the page answered ${page.status} and its data ${data.status}, not 200`);
      // The top bar: the team's name links to the team's page, and the person's own name stands beside Sign out.
      if (!page.body.includes(`href="/o/${slug}"`) || !page.body.includes(`>${team}<`)) problems.push(`${what}: the page does not show the team's name, ${team}, as a link to /o/${slug}`);
      if (!page.body.includes(`>${name}<`)) problems.push(`${what}: the page does not show the person's name, ${name}`);
      for (const words of PLACEHOLDERS) if (page.body.includes(words)) problems.push(`${what}: the page still shows "${words}"`);
      if (!data.body.includes(team) || !data.body.includes(name)) problems.push(`${what}: the data does not hold ${team} and ${name}`);
    } else if (want === "not found") {
      if (page.status !== 404 || data.status !== 404) problems.push(`${what}: the page answered ${page.status} and its data ${data.status}, not 404`);
      // Nothing in a refusal may say whether the team exists.
      for (const team of Object.values(TEAM_NAMES)) {
        if (page.body.includes(team) || data.body.includes(team)) problems.push(`${what}: the 404 names the team ${team}`);
      }
      refusals.push({ what, page: refusal(page, `/o/${slug}`), data: refusal(data, `/o/${slug}.data`) });
    } else {
      for (const [kind, got] of [["page", page], ["data", data]] as const) {
        // React Router answers a data request's redirect with 202 and the address in its body, for its own script to follow.
        const sent = kind === "page" ? got.status === 302 && got.location === "/sign-in" : got.status === 202 && got.body.includes('"redirect","/sign-in"');
        if (!sent) problems.push(`${what}: the ${kind} answered ${got.status} to ${got.location}, not a redirect to /sign-in`);
        for (const team of Object.values(TEAM_NAMES)) if (got.body.includes(team)) problems.push(`${what}: the redirect names the team ${team}`);
      }
    }
    return { page: page.status, data: data.status };
  };

  const matrix: Record<string, Record<string, number>> = {};
  for (const [who, slug, want] of MATRIX) matrix[`${who} at ${slug}`] = await row(who, slug, want);

  // The operator removes a member: the row goes, a `removed` row is written. Their next request, with the session
  // they already hold, gets the same 404. Nothing was restarted.
  const removed = await store(stateDir, "remove", FILM_CLUB.slug, PEOPLE.leaving.id);
  if (removed.removed !== 1) problems.push(`removing ${PEOPLE.leaving.id} from ${FILM_CLUB.slug} deleted ${String(removed.removed)} rows, not 1`);
  matrix[`leaving at ${FILM_CLUB.slug}, after removal`] = await row("leaving", FILM_CLUB.slug, "not found", " after removal");
  // The removal took one person off one team: everyone else is where they were.
  matrix[`member at ${FILM_CLUB.slug}, after the other's removal`] = await row("member", FILM_CLUB.slug, "page", " after the other's removal");

  // "Not your team", "no such team", "on no team" and "removed" are one answer.
  for (const kind of ["page", "data"] as const) {
    const different = refusals.filter((r) => r[kind] !== refusals[0][kind]).map((r) => r.what);
    if (different.length > 0) problems.push(`the 404 ${kind} for ${different.join(", ")} is not the same as the one for ${refusals[0].what}`);
  }
  if (refusals.length < 6) problems.push(`only ${refusals.length} refusals were compared`);

  // /teams, where sign-in sends a person who is not on exactly one team. Each name sits in its own dir="auto" span.
  const list = await ask(base, "/teams", "both", cookies.both, evidence, "gate-teams-both.txt");
  const links = [...list.body.matchAll(/<a[^>]*href="(\/o\/[^"]+)"[^>]*><span dir="auto">([^<]*)<\/span><\/a>/g)].map((m) => `${m[1]} ${m[2]}`);
  const wantLinks = [`/o/${FILM_CLUB.slug} ${FILM_CLUB.name}`, `/o/${TOKYO_MAKERS.slug} ${TOKYO_MAKERS.name}`];
  if (list.status !== 200 || JSON.stringify(links) !== JSON.stringify(wantLinks)) problems.push(`/teams for a person on both teams answered ${list.status} with the links ${JSON.stringify(links)}, not ${JSON.stringify(wantLinks)}`);
  const oneTeam = await ask(base, "/teams", "lead", cookies.lead, evidence, "gate-teams-lead.txt");
  if (oneTeam.status !== 302 || oneTeam.location !== `/o/${FILM_CLUB.slug}`) problems.push(`/teams for a person on one team answered ${oneTeam.status} to ${oneTeam.location}, not a 302 to /o/${FILM_CLUB.slug}`);
  const noTeam = await ask(base, "/teams", "nobody", cookies.nobody, evidence, "gate-teams-nobody.txt");
  if (noTeam.status !== 200 || !noTeam.body.includes("You are not on a team yet.") || /href="\/o\//.test(noTeam.body)) problems.push(`/teams for a person on no team answered ${noTeam.status} without "You are not on a team yet." or with a team link`);
  // The removed member's list no longer holds the team.
  const afterRemoval = await ask(base, "/teams", "leaving", cookies.leaving, evidence, "gate-teams-leaving.txt");
  if (afterRemoval.status !== 200 || /href="\/o\//.test(afterRemoval.body) || afterRemoval.body.includes(FILM_CLUB.name)) problems.push(`/teams for the removed member answered ${afterRemoval.status} and still names a team`);
  const listSignedOut = await ask(base, "/teams", "signedOut", undefined, evidence, "gate-teams-signed-out.txt");
  if (listSignedOut.status !== 302 || listSignedOut.location !== "/sign-in") problems.push(`/teams with no session answered ${listSignedOut.status} to ${listSignedOut.location}, not a 302 to /sign-in`);
  // The list's bar says who is signed in, since no team's top bar is there to say it.
  for (const [who, got] of [["both", list], ["nobody", noTeam]] as const) {
    if (!got.body.includes(`>${PEOPLE[who].email}<`)) problems.push(`/teams as ${who} does not show their email, ${PEOPLE[who].email}`);
  }
  for (const [what, got] of [["both", list], ["lead", oneTeam], ["nobody", noTeam], ["leaving", afterRemoval], ["signedOut", listSignedOut]] as const) {
    if (got.cacheControl !== NO_STORE) problems.push(`/teams as ${what} answered with Cache-Control ${got.cacheControl ?? "unset"}, not ${NO_STORE}`);
  }

  // What the plan's Result says, in a real browser: a Film Club lead opens their team, then types Tokyo Makers'
  // address and sees "not found"; the person on both teams picks a team from the list.
  const seen: Record<string, unknown> = {};
  for (const width of WIDTHS) {
    const shot = async (page: { screenshot: (options: { fullPage: boolean }) => Promise<Buffer> }, file: string) => {
      if (!evidence) return;
      mkdirSync(evidence, { recursive: true });
      writeFileSync(join(evidence, file), await page.screenshot({ fullPage: true }));
    };
    const asLead = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
    await asLead.addCookies(browserCookie(cookies.lead as string, base));
    const tab = await asLead.newPage();
    const own = await tab.goto(`${base}/o/${FILM_CLUB.slug}`, { waitUntil: "networkidle" });
    await tab.evaluate(() => document.fonts.ready.then(() => undefined));
    const bar = (await tab.locator("header").first().innerText()).replace(/\s+/g, " ").trim();
    if (own?.status() !== 200 || !bar.includes(FILM_CLUB.name) || !bar.includes(PEOPLE.lead.name) || !bar.includes("Sign out")) problems.push(`at ${width} px the lead's team page answered ${own?.status()} with the top bar "${bar}", not ${FILM_CLUB.name}, ${PEOPLE.lead.name} and Sign out`);
    await shot(tab, `gate-team-page-${width}.png`);
    const other = await tab.goto(`${base}/o/${TOKYO_MAKERS.slug}`, { waitUntil: "networkidle" });
    const words = (await tab.locator("body").innerText()).replace(/\s+/g, " ").trim();
    if (other?.status() !== 404 || !/not found/i.test(words) || words.includes(TOKYO_MAKERS.name)) problems.push(`at ${width} px the lead at the other team's address got ${other?.status()} and the words "${words.slice(0, 80)}", not a 404 that says "not found" and names no team`);
    await shot(tab, `gate-not-found-${width}.png`);
    seen[`${width}`] = { topBar: bar, otherTeam: words.slice(0, 40) };
    await asLead.close();

    const asBoth = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
    await asBoth.addCookies(browserCookie(cookies.both as string, base));
    const listTab = await asBoth.newPage();
    await listTab.goto(`${base}/teams`, { waitUntil: "networkidle" });
    await listTab.evaluate(() => document.fonts.ready.then(() => undefined));
    await shot(listTab, `gate-teams-${width}.png`);
    await listTab.getByRole("link", { name: TOKYO_MAKERS.name }).click();
    await listTab.waitForURL(`${base}/o/${TOKYO_MAKERS.slug}`);
    // The page's script changes the address first and draws the team's page when its data arrives.
    await listTab.locator("header", { hasText: TOKYO_MAKERS.name }).waitFor({ timeout: 30_000 }).catch(() => {});
    const picked = (await listTab.locator("header").first().innerText()).replace(/\s+/g, " ").trim();
    if (!picked.includes(TOKYO_MAKERS.name) || !picked.includes(PEOPLE.both.name)) problems.push(`at ${width} px the team picked from the list shows the top bar "${picked}", not ${TOKYO_MAKERS.name} and ${PEOPLE.both.name}`);
    await asBoth.close();
  }

  const slug = FILM_CLUB.slug;
  const design = {
    teamPage: await designChecks(`${base}/o/${slug}`, browserCookie(cookies.lead as string, base)),
    teams: await designChecks(`${base}/teams`, browserCookie(cookies.both as string, base)),
    noTeams: await designChecks(`${base}/teams`, browserCookie(cookies.nobody as string, base)),
    // The gate's refusal, which the root ErrorBoundary draws: a Film Club lead at Tokyo Makers' address.
    notFound: await designChecks(`${base}/o/${TOKYO_MAKERS.slug}`, browserCookie(cookies.lead as string, base)),
  };
  for (const [page, failures] of Object.entries(design)) if (failures.length > 0) problems.push(`the design checks failed on ${page}: ${failures.join("; ")}`);

  const facts = { matrix, refusalsCompared: refusals.length, teams: { both: links, oneTeam: oneTeam.location, noTeam: noTeam.status, signedOut: listSignedOut.location }, seen, design };
  if (problems.length === 0) return { ok: true, ...facts };
  return { ok: false, error: `${problems.join("; ")}, run ${NEXT}`, ...facts };
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  if (!cookiePassword) return { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed, run doppler run -p crea -c dev -- ${NEXT}` };
  const runner = await served(given);
  let browser: Browser | undefined;
  // The browser is closed and the runner stopped whatever the checks did, each on its own, and the checks' error
  // comes before either's (test/live/lib/cleanup.ts).
  return checkThenCleanUp(
    async () => {
      browser = await chromium.launch();
      return { ...(await flow(runner.base, runner.stateDir, cookiePassword, browser)), runner: runner.own ? "own" : "given" };
    },
    [
      ["closing the browser", () => browser?.close()],
      ["stopping the runner", () => runner.stop()],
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
