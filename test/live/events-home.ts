// node test/live/events-home.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// The Events page ("m1-10-events-home" in PLAN-m1.md). It seeds two teams with events in every status through the
// store, and a third team with none, seals a session for each person here with WORKOS_COOKIE_PASSWORD, and opens
// /o/<slug> in a real browser as each of the four people of the two teams, and as a second Film Society member.
// Pass: each sees only their own team's rows, and a member never another member's proposal, in the plan's section
// order: "Needs your approval" (leads only), "Your proposals", "Published", each hidden when empty, soonest first in
// each. The lead's first row on a phone, without scrolling, is the proposal waiting for them. The empty team's page
// says "No events yet. Propose the first one." with New event as its one primary. Then a lead approves one proposal
// through the store, and it moves from the lead's approval section to Published. The design check runs on the page
// with rows, as a lead and as a member, and on the empty page.
//
// The rows go to the database of the runner that serves the pages (test/live/lib/gate-runner.ts says which that is).
// Nothing here is asked of WorkOS.
//
// If CREA_EVIDENCE_DIR is set, it saves there each page it read over HTTP, a screenshot of the lead's, the member's
// and the empty page at 375 px and at 1280 px (2 device pixels to each CSS pixel), and a recording on a phone.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { repo } from "../../scripts/live.ts";
import { withCleanup } from "./lib/cleanup.ts";
import { designChecks } from "./lib/design-checks.ts";
import { EVENTS, PEOPLE, slugOf } from "./lib/events-home-store.ts";
import type { EventKey, PersonKey, TeamKey } from "./lib/events-home-store.ts";
import { ask, browserCookie, cookieFor, served } from "./lib/gate-runner.ts";
import { shortWhen } from "./lib/when.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- events-home";
const PHONE = { width: 375, height: 667 };
const LAPTOP = { width: 1280, height: 800 };
const NO_EVENTS = "No events yet. Propose the first one.";

type Seen = { heading: string; rows: { title: string; when: string; status: string }[] }[];

// What each person must see, section by section, from the plan's rules and the fixtures' statuses, written out by
// hand: a member's proposal waits for a lead; the lead's own filing and the approved ones are published; the poster
// workshop was approved and then taken down, so only Zoë, who filed it, sees it, under her proposals. Priya's quiz
// night waits for a lead, so Zoë never sees it, and Priya never sees Zoë's. An empty section is not shown.
type Viewer = "filmLead" | "filmMember" | "filmMember2" | "tokyoLead" | "tokyoMember";
const WANT: Record<Viewer, [string, EventKey[]][]> = {
  filmLead: [
    ["Needs your approval", ["winter", "quiz"]],
    ["Published", ["arabic", "spring"]],
  ],
  filmMember: [
    ["Your proposals", ["winter", "poster"]],
    ["Published", ["arabic", "spring"]],
  ],
  filmMember2: [
    ["Your proposals", ["quiz"]],
    ["Published", ["arabic", "spring"]],
  ],
  tokyoLead: [
    ["Needs your approval", ["kintsugi"]],
    ["Published", ["lantern"]],
  ],
  tokyoMember: [
    ["Your proposals", ["kintsugi"]],
    ["Published", ["lantern"]],
  ],
};
// The status words a row shows under "Your proposals". The other sections' names say the status, so their rows show
// none.
const STATUS: Record<EventKey, string> = {
  winter: "Sent to a lead",
  arabic: "Published",
  spring: "Published",
  poster: "Taken down",
  quiz: "Sent to a lead",
  kintsugi: "Sent to a lead",
  lantern: "Published",
};
const statusIn = (heading: string, key: EventKey) => (heading === "Your proposals" ? STATUS[key] : "");
// Each event's row time, in its team's zone, with the zone named. A row leaves out the year it is now, so the
// expected words drop it too when the run falls in that year.
const WHEN_IN_FULL: Record<EventKey, string> = {
  winter: "Sun, Dec 20, 2026 · 7:00 PM Eastern Time",
  arabic: "Fri, Dec 18, 2026 · 7:00 PM Eastern Time",
  spring: "Fri, Mar 12, 2027 · 6:00 PM Eastern Time",
  poster: "Fri, Jan 15, 2027 · 6:30 PM Eastern Time",
  quiz: "Thu, Feb 4, 2027 · 7:00 PM Eastern Time",
  kintsugi: "Sun, Dec 20, 2026 · 7:00 PM Japan Standard Time",
  lantern: "Sat, Jan 9, 2027 · 3:00 PM Japan Standard Time",
};
const WHEN = (key: EventKey) => shortWhen(WHEN_IN_FULL[key]);

function save(file: string, data: string | Buffer): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), data);
}

function store(stateDir: string, ...args: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(repo, "test/live/lib/events-home-store.ts"), stateDir, ...args], { cwd: repo, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) => {
      const last = stdout.trim().split("\n").at(-1) ?? "";
      try {
        if (err) throw err;
        resolve(JSON.parse(last) as Record<string, unknown>);
      } catch {
        reject(new Error(`test/live/lib/events-home-store.ts ${args.join(" ")} failed: ${(stderr || stdout || String(err)).slice(-500)}`));
      }
    });
  });
}

// The page's sections as a person sees them: each heading, then each row's title, time and status words.
function sectionsOn(page: Page): Promise<Seen> {
  return page.evaluate(() =>
    [...document.querySelectorAll("main section")].map((section) => ({
      heading: section.querySelector("h2")?.textContent?.trim() ?? "",
      rows: [...section.querySelectorAll("li")].map((li) => ({
        title: li.querySelector("p")?.textContent?.trim() ?? "",
        when: li.querySelector("time")?.textContent?.trim() ?? "",
        status: li.querySelector("[data-status]")?.textContent?.trim() ?? "",
      })),
    })),
  );
}

async function open(browser: Browser, base: string, cookie: string, slug: string, width: number, video?: string): Promise<{ page: Page; close: () => Promise<void>; status: number | undefined }> {
  const context = await browser.newContext({
    viewport: width === PHONE.width ? PHONE : LAPTOP,
    deviceScaleFactor: 2,
    ...(video ? { recordVideo: { dir: video, size: PHONE } } : {}),
  });
  await context.addCookies(browserCookie(cookie, base));
  const page = await context.newPage();
  const answer = await page.goto(`${base}/o/${slug}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, close: () => context.close(), status: answer?.status() };
}

async function flow(base: string, stateDir: string, password: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  const tag = randomBytes(4).toString("hex");
  await store(stateDir, "seed", tag);
  const slug = (team: TeamKey) => slugOf(team, tag);
  const cookies = {} as Record<PersonKey, string>;
  for (const key of Object.keys(PEOPLE) as PersonKey[]) cookies[key] = await cookieFor(PEOPLE[key], password, base);
  const allTitles = Object.values(EVENTS).map((e) => e.title);

  // Each of the four people, in a real browser on a phone: their own team's rows only, in the plan's section order.
  const seen: Record<string, Seen> = {};
  for (const who of Object.keys(WANT) as (keyof typeof WANT)[]) {
    const team = PEOPLE[who].team;
    const http = await ask(base, `/o/${slug(team)}`, who, cookies[who], evidence, `events-${who}.txt`);
    if (http.status !== 200 || http.cacheControl !== "private, no-store") problems.push(`${who}'s page answered ${http.status} with Cache-Control ${http.cacheControl}`);
    const tab = await open(browser, base, cookies[who], slug(team), PHONE.width);
    try {
      const got = await sectionsOn(tab.page);
      seen[who] = got;
      const want: Seen = WANT[who].map(([heading, keys]) => ({ heading, rows: keys.map((key) => ({ title: EVENTS[key].title, when: WHEN(key), status: statusIn(heading, key) })) }));
      if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${who} sees ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
      // No other title anywhere in the page or in the HTML the server sent, which holds the loader's data: not the
      // other team's, and not another member's proposal.
      const shown = new Set(WANT[who].flatMap(([, keys]) => keys.map((key) => EVENTS[key].title)));
      const body = await tab.page.content();
      for (const title of allTitles) if (!shown.has(title) && (body.includes(title) || http.body.includes(title))) problems.push(`${who}'s page holds "${title}", which is not theirs to see`);
      // The other team's page is a 404 for them.
      const other = team === "film" ? "tokyo" : "film";
      const refused = await ask(base, `/o/${slug(other)}`, who, cookies[who], evidence, `events-${who}-at-other-team.txt`);
      if (refused.status !== 404) problems.push(`${who} at the other team's page got ${refused.status}, not 404`);
    } finally {
      await tab.close();
    }
  }

  // The plan's Result: a lead signs in and the first thing on the page is the proposal waiting for them, on a phone
  // without scrolling.
  const first: Record<string, unknown> = {};
  const lead = await open(browser, base, cookies.filmLead, slug("film"), PHONE.width);
  try {
    const top = await lead.page.evaluate(() => {
      const section = document.querySelector("main section");
      const row = section?.querySelector("li p");
      return { heading: section?.querySelector("h2")?.textContent ?? "", title: row?.textContent ?? "", bottom: row?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY, scrollWidth: document.documentElement.scrollWidth };
    });
    Object.assign(first, top);
    if (top.heading !== "Needs your approval" || top.title !== EVENTS.winter.title) problems.push(`the lead's first section and row are "${top.heading}" and "${top.title}"`);
    if (top.bottom > PHONE.height) problems.push(`the lead's waiting proposal ends ${Math.round(top.bottom)} px down, below a ${PHONE.height} px phone screen`);
  } finally {
    await lead.close();
  }

  // The empty team: the plan's sentence and New event as the one primary, inside the page.
  const empty = await open(browser, base, cookies.emptyLead, slug("empty"), PHONE.width);
  try {
    const shown = await empty.page.evaluate(() => ({
      text: document.querySelector("main")?.innerText.replace(/\s+/g, " ").trim() ?? "",
      primaries: [...document.querySelectorAll(".btn-primary")].map((el) => ({ words: el.textContent?.trim(), inMain: !!el.closest("main"), href: el.getAttribute("href") })),
    }));
    first.empty = shown;
    if (!shown.text.includes(NO_EVENTS)) problems.push(`the empty team's page says "${shown.text}", not "${NO_EVENTS}"`);
    if (shown.primaries.length !== 1 || shown.primaries[0].words !== "New event" || !shown.primaries[0].inMain) problems.push(`the empty team's page has the primaries ${JSON.stringify(shown.primaries)}, not New event alone in the page`);
  } finally {
    await empty.close();
  }

  // Screenshots: the lead's, the member's and the empty page, at both widths.
  if (evidence) {
    for (const width of [PHONE.width, LAPTOP.width]) {
      for (const [who, team, file] of [
        ["filmLead", "film", "events-lead"],
        ["filmMember", "film", "events-member"],
        ["emptyLead", "empty", "events-empty"],
      ] as const) {
        const tab = await open(browser, base, cookies[who], slug(team), width);
        save(`${file}-${width}.png`, await tab.page.screenshot({ fullPage: true }));
        await tab.close();
      }
    }
  }

  // Design checks, while the lead still has a proposal waiting, so every kind of row is on the pages checked.
  const design = {
    lead: await designChecks(`${base}/o/${slug("film")}`, browserCookie(cookies.filmLead, base)),
    member: await designChecks(`${base}/o/${slug("film")}`, browserCookie(cookies.filmMember, base)),
    empty: await designChecks(`${base}/o/${slug("empty")}`, browserCookie(cookies.emptyLead, base)),
  };
  for (const [page, failures] of Object.entries(design)) if (failures.length > 0) problems.push(`the design checks failed the ${page} page: ${failures.join("; ")}`);

  // A recording on a phone, as the Film Society lead: the page with two proposals waiting, then, after the lead
  // approves the winter screening through the store (the Approve button comes with m1-13-approve), the same page
  // again: only the quiz night still waits, and the screening is under Published, soonest first.
  const videoDir = evidence ? join(evidence, "video") : undefined;
  const recorded = await open(browser, base, cookies.filmLead, slug("film"), PHONE.width, videoDir);
  let afterApproval: Seen = [];
  try {
    await recorded.page.waitForTimeout(1_500);
    await recorded.page.mouse.wheel(0, 400);
    await recorded.page.waitForTimeout(1_000);
    await recorded.page.mouse.wheel(0, -400);
    const approved = await store(stateDir, "approve", tag, "winter");
    if (approved.ok !== true) problems.push(`approving the winter screening answered ${JSON.stringify(approved)}`);
    await recorded.page.reload({ waitUntil: "networkidle" });
    await recorded.page.waitForTimeout(1_500);
    afterApproval = await sectionsOn(recorded.page);
    const headings = afterApproval.map((s) => s.heading);
    const published = afterApproval.find((s) => s.heading === "Published")?.rows.map((r) => r.title);
    const waiting = afterApproval.find((s) => s.heading === "Needs your approval")?.rows.map((r) => r.title);
    if (JSON.stringify(headings) !== JSON.stringify(["Needs your approval", "Published"])) problems.push(`after the approval the lead sees the sections ${JSON.stringify(headings)}, not Needs your approval and Published`);
    if (JSON.stringify(waiting) !== JSON.stringify([EVENTS.quiz.title])) problems.push(`after the approval Needs your approval holds ${JSON.stringify(waiting)}, not the quiz night alone`);
    const wantPublished = [EVENTS.arabic.title, EVENTS.winter.title, EVENTS.spring.title];
    if (JSON.stringify(published) !== JSON.stringify(wantPublished)) problems.push(`after the approval Published holds ${JSON.stringify(published)}, not ${JSON.stringify(wantPublished)}`);
    if (evidence) save("events-lead-after-approval-375.png", await recorded.page.screenshot({ fullPage: true }));
  } finally {
    const video = recorded.page.video();
    await recorded.close();
    if (video && evidence && videoDir) {
      await video.saveAs(join(evidence, "events-home-flow.webm"));
      await video.delete();
      rmSync(videoDir, { recursive: true, force: true });
    }
  }

  const facts = { tag, seen, first, afterApproval, design };
  if (problems.length === 0) return { ok: true, ...facts };
  return { ok: false, error: `${problems.join("; ")}, run ${NEXT} and open the screenshots in its evidence folder`, ...facts };
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  if (!cookiePassword) return { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed, run doppler run -p crea -c dev -- ${NEXT}` };
  const runner = await served(given);
  let browser: Browser | undefined;
  // The first error is the one to report; the browser is closed and the runner stopped even when the other fails.
  return withCleanup(
    async () => {
      browser = await chromium.launch();
      return { ...(await flow(runner.base, runner.stateDir, cookiePassword, browser)), runner: runner.own ? "own" : "given" };
    },
    [
      { name: "closing the browser", run: async () => browser?.close() },
      { name: "stopping the script's own runner", run: () => runner.stop() },
    ],
    (line) => console.error(`events-home: ${line}`),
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
