// node test/live/public-page.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// The public page from start to finish ("m1-12-public-page" in PLAN-m1.md): a member files an event through the store,
// a guest's request for its page answers 404, a lead approves it through the store, and the same request answers 200
// with the five guest fields. Then a real browser opens the page as a guest on a phone and on a laptop, and the design
// check runs on the public page and on the "not available" page.
//
// The store writes go to the database of the runner that serves the page. verify.ts drive passes that runner's state
// folder as CREA_STATE_DIR. npm run live does not pass it, so the script then starts a runner of its own beside the one
// it was given, and serves and writes there.
//
// If CREA_EVIDENCE_DIR is set, it saves there each page it fetched, a screenshot of both pages at 375 px and at
// 1280 px (2 device pixels to each CSS pixel), and a recording of the flow on a phone.
import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { LiveResult, Runner } from "../../scripts/live.ts";
import { repo, startRunner, stopRunner } from "../../scripts/live.ts";
import { designChecks } from "./lib/design-checks.ts";
import { EVENT, FILM_CLUB } from "./lib/public-page-store.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- public-page";
// The plan's words for every event a guest may not see.
const NOT_AVAILABLE = "This event is not available.";
// 19:00 on 20 December 2026 in New York, in R17's words.
const WHEN = "7:00 PM Eastern Time";
// The five guest fields, in the order the plan gives them: event name, when and where, summary, hosting organization.
const FIELDS = [EVENT.title, WHEN, EVENT.place, EVENT.summary.split("\n")[0], FILM_CLUB.name];
// An iPhone SE's screen, the smallest phone in common use: the name, time and place must fit on it without scrolling.
const PHONE = { width: 375, height: 667 };
const LAPTOP = { width: 1280, height: 800 };

function save(file: string, data: string | Buffer): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), data);
}

// One store write, made by test/live/lib/public-page-store.ts in its own process. Returns the JSON line it printed last.
function store(stateDir: string, ...args: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(repo, "test/live/lib/public-page-store.ts"), stateDir, ...args], { cwd: repo, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) => {
      const last = stdout.trim().split("\n").at(-1) ?? "";
      try {
        if (err) throw err;
        resolve(JSON.parse(last) as Record<string, unknown>);
      } catch {
        reject(new Error(`test/live/lib/public-page-store.ts ${args.join(" ")} failed: ${(stderr || stdout || String(err)).slice(-500)}`));
      }
    });
  });
}

async function get(address: string, file: string, cookie?: string): Promise<{ status: number; body: string }> {
  const res = await fetch(address, { headers: cookie ? { cookie } : {}, signal: AbortSignal.timeout(30_000) });
  const body = await res.text();
  save(file, `${res.status} GET ${new URL(address).pathname}${cookie ? " with a session cookie" : ""}\n${body}\n`);
  return { status: res.status, body };
}

// Where the name, the time and the place end on the screen, and whether the heading carries dir="auto".
async function layout(page: Page): Promise<{ bottoms: Record<string, number>; headingDir: string | null; scrollWidth: number }> {
  return page.evaluate(() => {
    const bottom = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY;
    return {
      bottoms: { name: bottom("h1"), time: bottom("time"), place: bottom("time + p") },
      headingDir: document.querySelector("h1")?.getAttribute("dir") ?? null,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
}

async function flow(base: string, stateDir: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  const filed = await store(stateDir, "file");
  const id = String(filed.id);
  const address = `${base}/o/${FILM_CLUB.slug}/e/${id}`;
  if (filed.status !== "pending_approval") problems.push(`the filing is ${filed.status}, not pending_approval`);

  // Before approval: 404, the plan's words, and nothing of the event.
  const before = await get(address, "1-pending.txt");
  if (before.status !== 404) problems.push(`the pending event answered ${before.status}, not 404`);
  if (!before.body.includes(NOT_AVAILABLE)) problems.push(`the pending event's page does not say "${NOT_AVAILABLE}"`);
  if (before.body.includes(EVENT.title)) problems.push("the pending event's page shows its title");

  // A guest on a phone opens the link while the event waits for a lead, and again after the lead approves it.
  const phone = await browser.newContext({
    viewport: PHONE,
    deviceScaleFactor: 2,
    ...(evidence ? { recordVideo: { dir: join(evidence, "video"), size: PHONE } } : {}),
  });
  const tab = await phone.newPage();
  const first = await tab.goto(address, { waitUntil: "networkidle" });
  if (first?.status() !== 404) problems.push(`the phone's first visit answered ${first?.status()}, not 404`);
  // The tab title, as the browser shows it from the whole document; one <title> in the head, so no other one wins.
  const titles = async () => ({ shown: await tab.title(), count: await tab.locator("head title").count() });
  const hiddenTitle = await titles();
  if (hiddenTitle.shown !== "Event not available · Crea" || hiddenTitle.count !== 1) problems.push(`the hidden page's tab title is ${JSON.stringify(hiddenTitle)}`);
  save("not-available-375.png", await tab.screenshot({ fullPage: true }));
  await tab.waitForTimeout(1_000);

  const approved = await store(stateDir, "approve", id);
  if (approved.ok !== true || approved.status !== "published") problems.push(`the approval answered ${JSON.stringify(approved)}`);

  // After approval: 200 with the five guest fields, in order, and the time as a <time datetime>.
  const after = await get(address, "2-published.txt");
  if (after.status !== 200) problems.push(`the published event answered ${after.status}, not 200`);
  // Read from the page itself: the tab title in the head names the event and its host too.
  const page = after.body.slice(Math.max(0, after.body.indexOf("<main")));
  const at = FIELDS.map((field) => page.indexOf(field));
  const missing = FIELDS.filter((_, i) => at[i] < 0);
  if (missing.length > 0) problems.push(`the published page does not show ${missing.join(", ")}`);
  else if (at.some((place, i) => i > 0 && place < at[i - 1])) problems.push("the published page shows the five guest fields out of order");
  if (!/<time datetime="2026-12-21T00:00:00\.000Z"/i.test(after.body)) problems.push('the published page has no <time datetime="2026-12-21T00:00:00.000Z">');

  // The page reads no cookie: a signed-in person's request gets the same page.
  const withCookie = await get(address, "3-published-with-cookie.txt", "session=not-read-by-this-page");
  if (withCookie.status !== after.status || withCookie.body !== after.body) problems.push("the page is different with a session cookie");

  const shown = await tab.reload({ waitUntil: "networkidle" });
  if (shown?.status() !== 200) problems.push(`the phone's second visit answered ${shown?.status()}, not 200`);
  const shownTitle = await titles();
  const wantTitle = `${EVENT.title} · ${FILM_CLUB.name} · Crea`;
  if (shownTitle.shown !== wantTitle || shownTitle.count !== 1) problems.push(`the published page's tab title is ${JSON.stringify(shownTitle)}, not "${wantTitle}" once`);
  await tab.evaluate(() => document.fonts.ready.then(() => undefined));
  const onPhone = await layout(tab);
  for (const [field, bottom] of Object.entries(onPhone.bottoms)) {
    if (bottom > PHONE.height) problems.push(`at ${PHONE.width} x ${PHONE.height} the ${field} ends ${Math.round(bottom)} px down, below the screen`);
  }
  if (onPhone.headingDir !== "auto") problems.push(`the heading's dir is ${onPhone.headingDir}, not auto`);
  save("public-page-375.png", await tab.screenshot({ fullPage: true }));
  await tab.waitForTimeout(1_500);
  const video = tab.video();
  await phone.close();
  if (video && evidence) {
    await video.saveAs(join(evidence, "public-page-flow.webm"));
    await video.delete();
    rmSync(join(evidence, "video"), { recursive: true, force: true });
  }

  // The same two pages on a laptop. The "not available" page is the same for any hidden event, so an id that does not
  // exist shows it now that this event is public.
  const missingAddress = `${base}/o/${FILM_CLUB.slug}/e/nosucheventid000`;
  const laptop = await browser.newContext({ viewport: LAPTOP, deviceScaleFactor: 2 });
  const wide = await laptop.newPage();
  await wide.goto(address, { waitUntil: "networkidle" });
  await wide.evaluate(() => document.fonts.ready.then(() => undefined));
  save("public-page-1280.png", await wide.screenshot({ fullPage: true }));
  const gone = await wide.goto(missingAddress, { waitUntil: "networkidle" });
  if (gone?.status() !== 404) problems.push(`an unknown id answered ${gone?.status()}, not 404`);
  save("not-available-1280.png", await wide.screenshot({ fullPage: true }));
  await laptop.close();

  const design = {
    public: await designChecks(`${base}/o/${FILM_CLUB.slug}/e/${id}`),
    notAvailable: await designChecks(`${base}/o/${FILM_CLUB.slug}/e/nosucheventid000`),
  };
  if (design.public.length > 0) problems.push(`the design checks failed the public page: ${design.public.join("; ")}`);
  if (design.notAvailable.length > 0) problems.push(`the design checks failed the "not available" page: ${design.notAvailable.join("; ")}`);

  const facts = { id, before: before.status, after: after.status, approved, phone: onPhone, design };
  if (problems.length === 0) return { ok: true, ...facts };
  return { ok: false, error: `${problems.join("; ")}, run ${NEXT} and open the screenshots in its evidence folder`, ...facts };
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  let own: Runner | undefined;
  let browser: Browser | undefined;
  try {
    let [base, stateDir] = [given, process.env.CREA_STATE_DIR];
    if (!stateDir) {
      own = await startRunner("ignore");
      [base, stateDir] = [own.url, own.stateDir];
    }
    browser = await chromium.launch();
    return { ...(await flow(base, stateDir, browser)), runner: own ? "own" : "given" };
  } finally {
    await browser?.close();
    if (own) await stopRunner(own);
  }
}

let result: LiveResult;
try {
  result = await main();
} catch (err) {
  result = { ok: false, error: `${(err as Error).message}, run ${NEXT}` };
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
