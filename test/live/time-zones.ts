// node test/live/time-zones.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// One wall time in two zones, in a real browser ("m1-17-time-zones" in PLAN-m1.md, the boxes marked 11). It makes its
// teams and people through the store, seals a session for each lead here with WORKOS_COOKIE_PASSWORD, and files
// every event through the New event form.
//   1. Film Society's lead (New York) and Tokyo Crafts' lead (Tokyo) each file an event for 19:00 on 20 December
//      2026. The form names each team's own zone beside the time. A lead's filing is published at once.
//   2. A guest reads both public pages. Pass predicate, in the plan's words: each page names its own zone, "7:00 PM
//      Eastern Time" and "7:00 PM Japan Standard Time", and the two `datetime` attributes differ by 14 hours. The
//      store holds 2026-12-21T00:00:00Z and 2026-12-20T10:00:00Z (finding 6).
//   3. Film Society's lead picks Tokyo's zone in the picker for an event held there: its page reads Tokyo's time.
//   4. A time the clocks skip (02:30 on 14 March 2027 in New York) and a time that happens twice (01:30 on
//      7 November 2027) each return the form with a message under the time, the typed time kept, and nothing saved.
//
// It adds no page, so the design checks for the form and the host view run in test/live/propose.ts and the public
// page's in test/live/public-page.ts.
//
// If CREA_EVIDENCE_DIR is set, it saves there both public pages as a guest got them and a screenshot of each at
// 375 px, and of the form with the message for the skipped time.
import { randomBytes } from "node:crypto";
import { type Browser, chromium } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { ask, cookieFor, served } from "./lib/gate-runner.ts";
import { eventsOf, fill, PHONE, save, sendAndLand, sendAndStay, store, tab, typedIn, visit } from "./lib/propose-form.ts";
import { PEOPLE, slugOf, TEAMS } from "./lib/propose-store.ts";
import { checkThenCleanUp } from "./lib/cleanup.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- time-zones";

// The plan's wall time, and what it is in each zone (finding 6; R17's words).
const WALL_TIME = "2026-12-20T19:00";
const WANT = {
  film: { instant: "2026-12-21T00:00:00.000Z", words: "7:00 PM Eastern Time", zoneWords: "Eastern Time (America/New_York)", title: "Winter screening" },
  tokyo: { instant: "2026-12-20T10:00:00.000Z", words: "7:00 PM Japan Standard Time", zoneWords: "Japan Standard Time (Asia/Tokyo)", title: "冬の上映会" },
} as const;
const FOURTEEN_HOURS = 14 * 60 * 60 * 1000;
const SKIPPED = { starts: "2027-03-14T02:30", message: "The clocks go forward at that time, so it does not exist on that day. Pick another time." };
const REPEATED = { starts: "2027-11-07T01:30", message: "The clocks go back at that time, so it happens twice on that day. Pick another time." };

// A public page's time as a guest's browser shows it.
type PublicTime = { status: number | undefined; title: string; datetime: string | null; when: string };

async function flow(base: string, stateDir: string, password: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  const facts: Record<string, unknown> = {};
  const tag = randomBytes(4).toString("hex");
  await store(stateDir, "seed", tag);
  const leads = { film: await cookieFor(PEOPLE.filmLead, password, base), tokyo: await cookieFor(PEOPLE.tokyoLead, password, base) };

  // ---------- 1. One event per team at the same wall time, through the form ----------
  const ids = {} as Record<"film" | "tokyo", string>;
  for (const team of ["film", "tokyo"] as const) {
    const lead = await tab(browser, base, leads[team], PHONE);
    try {
      await visit(lead.page, `${base}/o/${slugOf(team, tag)}/events/new`);
      // The form names the team's zone beside the time.
      const zone = await lead.page.evaluate(() => ({ value: (document.getElementById("time_zone") as HTMLSelectElement | null)?.value, words: document.querySelector("#time_zone option:checked")?.textContent }));
      if (zone.value !== TEAMS[team].time_zone || zone.words !== WANT[team].zoneWords) problems.push(`${TEAMS[team].name}'s form names the zone "${zone.words}" (${zone.value}), not "${WANT[team].zoneWords}"`);
      await fill(lead.page, { title: WANT[team].title, starts: WALL_TIME });
      ids[team] = await sendAndLand(lead.page, "Publish");
    } finally {
      await lead.close();
    }
  }

  // ---------- 2. A guest reads both public pages ----------
  const guest = await tab(browser, base, undefined, PHONE);
  const pages = {} as Record<"film" | "tokyo", PublicTime>;
  try {
    for (const team of ["film", "tokyo"] as const) {
      const path = `/o/${slugOf(team, tag)}/e/${ids[team]}`;
      await ask(base, path, "a guest", undefined, evidence, `public-page-${team}.txt`);
      const status = await visit(guest.page, `${base}${path}`);
      pages[team] = await guest.page.evaluate(
        (status) => ({
          status,
          title: document.querySelector("main h1")?.textContent ?? "",
          datetime: document.querySelector("main time")?.getAttribute("datetime") ?? null,
          when: (document.querySelector("main time") as HTMLElement | null)?.innerText.replace(/\s+/g, " ").trim() ?? "",
        }),
        status,
      );
      save(evidence, `time-zones-${team}-375.png`, await guest.page.screenshot({ fullPage: true }));
      const page = pages[team];
      if (page.status !== 200 || page.title !== WANT[team].title) problems.push(`a guest at ${TEAMS[team].name}'s event got ${page.status} and the heading "${page.title}"`);
      // Each page names its own zone.
      if (!page.when.endsWith(WANT[team].words)) problems.push(`${TEAMS[team].name}'s public page reads "${page.when}", which does not end "${WANT[team].words}"`);
      if (!/December 20, 2026/.test(page.when)) problems.push(`${TEAMS[team].name}'s public page reads "${page.when}", not 20 December 2026`);
      if (page.datetime !== WANT[team].instant) problems.push(`${TEAMS[team].name}'s public page has datetime ${page.datetime}, not ${WANT[team].instant}`);
    }
  } finally {
    await guest.close();
  }
  facts.pages = pages;
  // The two datetime attributes differ by 14 hours.
  const apart = Date.parse(pages.film.datetime ?? "") - Date.parse(pages.tokyo.datetime ?? "");
  facts.hoursApart = apart / (60 * 60 * 1000);
  if (apart !== FOURTEEN_HOURS) problems.push(`the two datetime attributes are ${apart / 3_600_000} hours apart, not 14`);
  // Each is stored as the right instant, with its own zone beside it.
  for (const team of ["film", "tokyo"] as const) {
    const stored = (await eventsOf(stateDir, tag, team)).find((e) => e.id === ids[team]);
    if (stored?.starts_at !== WANT[team].instant || stored.time_zone !== TEAMS[team].time_zone || stored.status !== "published") problems.push(`${TEAMS[team].name}'s event is stored as ${JSON.stringify(stored)}`);
  }

  // ---------- 3 and 4. Another zone picked, and two times New York's clocks do not show once ----------
  const lead = await tab(browser, base, leads.film, PHONE);
  try {
    const form = `${base}/o/${slugOf("film", tag)}/events/new`;
    await visit(lead.page, form);
    await fill(lead.page, { title: "Exchange night in Tokyo", starts: WALL_TIME, time_zone: TEAMS.tokyo.time_zone });
    const awayId = await sendAndLand(lead.page, "Publish");
    const away = (await eventsOf(stateDir, tag, "film")).find((e) => e.id === awayId);
    const awayPage = await ask(base, `/o/${slugOf("film", tag)}/e/${awayId}`, "a guest", undefined, evidence, "public-page-film-in-tokyo.txt");
    facts.pickedZone = { starts_at: away?.starts_at, time_zone: away?.time_zone };
    if (away?.starts_at !== WANT.tokyo.instant || away.time_zone !== TEAMS.tokyo.time_zone) problems.push(`an event filed with Tokyo's zone picked is stored as ${JSON.stringify(away)}`);
    if (awayPage.status !== 200 || !awayPage.body.includes(WANT.tokyo.words)) problems.push(`the public page of an event filed with Tokyo's zone picked does not read "${WANT.tokyo.words}"`);

    const before = (await eventsOf(stateDir, tag, "film")).length;
    const messages: Record<string, unknown> = {};
    for (const [name, odd] of [
      ["skipped", SKIPPED],
      ["repeated", REPEATED],
    ] as const) {
      await visit(lead.page, form);
      await fill(lead.page, { title: "Clock change night", starts: odd.starts });
      // A form that is saved instead never shows a message: that is this step's failure, said beside the others.
      const said = await sendAndStay(lead.page, "Publish").catch((err: Error) => ({ none: `no message came back (${err.message.split("\n")[0]}); the page is ${lead.page.url().replace(base, "")}` }));
      const kept = await typedIn(lead.page);
      messages[name] = { said, kept: kept.starts };
      if (JSON.stringify(said) !== JSON.stringify({ starts: odd.message })) problems.push(`${odd.starts} in New York returned ${JSON.stringify(said)}, not the message "${odd.message}"`);
      if (kept.starts !== odd.starts || kept.title !== "Clock change night" || kept.time_zone !== TEAMS.film.time_zone) problems.push(`the form came back holding ${JSON.stringify(kept)} after ${odd.starts}`);
      if (name === "skipped") save(evidence, "time-zones-skipped-time-375.png", await lead.page.screenshot({ fullPage: true }));
    }
    facts.messages = messages;
    const after = (await eventsOf(stateDir, tag, "film")).length;
    if (after !== before) problems.push(`a time the clocks skip or repeat saved ${after - before} events`);
  } finally {
    await lead.close();
  }

  const result = { tag, ids, ...facts };
  if (problems.length === 0) return { ok: true, ...result };
  return { ok: false, error: `${problems.join("; ")}, run ${NEXT} and open the screenshots in its evidence folder`, ...result };
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  if (!cookiePassword) return { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed, run doppler run -p crea -c dev -- ${NEXT}` };
  const runner = await served(given);
  let browser: Browser | undefined;
  // The check's result or first error stays first; the browser is closed and the runner stopped even when one fails.
  return checkThenCleanUp(
    async () => {
      browser = await chromium.launch();
      return { ...(await flow(runner.base, runner.stateDir, cookiePassword, browser)), runner: runner.own ? "own" : "given" };
    },
    [
      ["closing the browser", () => browser?.close()],
      ["stopping the script's own runner", () => runner.stop()],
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
