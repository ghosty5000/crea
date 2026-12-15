// node test/live/any-text.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// Text in any script, typed into the New event form in a real browser and read back on the public page
// ("m1-18-any-text" in PLAN-m1.md, the boxes marked 11). It makes its team and people through the store, seals a
// session for the lead here with WORKOS_COOKIE_PASSWORD, and files every event through the form.
//   1. Film Society's lead files "冬の上映会", "Зимний показ", "عرض الشتاء" and "Café ☕ night". Each is published.
//   2. A guest reads each public page. Pass predicate, in the plan's words: the title appears byte-for-byte, in the
//      page as the server sent it and in the heading the browser drew, and the Arabic heading carries dir="auto".
//      The browser lays the Arabic heading out right to left and the others left to right.
//   3. A 460-character Japanese summary, over 1,300 bytes, is saved whole. A 5,001-character summary returns the
//      form holding all 5,001 characters and the other fields, with a message under the summary, and saves nothing.
//
// It adds no page, so the design checks for the form and the host view run in test/live/propose.ts and the public
// page's in test/live/public-page.ts.
//
// If CREA_EVIDENCE_DIR is set, it saves there each public page as a guest got it, a screenshot of each at 375 px
// and of the Arabic one at 1280 px, and of the form holding the summary that is too long.
import { randomBytes } from "node:crypto";
import { type Browser, chromium } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { ask, cookieFor, served } from "./lib/gate-runner.ts";
import { eventsOf, fill, LAPTOP, PHONE, save, sendAndLand, sendAndStay, store, tab, typedIn, visit } from "./lib/propose-form.ts";
import { PEOPLE, slugOf } from "./lib/propose-store.ts";
import { checkThenCleanUp } from "./lib/cleanup.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- any-text";

// The plan's titles (finding 5), with the direction a browser must lay each out in.
const TITLES = [
  { key: "japanese", title: "冬の上映会", direction: "ltr" },
  { key: "russian", title: "Зимний показ", direction: "ltr" },
  { key: "arabic", title: "عرض الشتاء", direction: "rtl" },
  { key: "cafe", title: "Café ☕ night", direction: "ltr" },
] as const;
const STARTS = "2026-12-20T19:00";
// 460 characters, three bytes each.
const JAPANESE_SUMMARY = "冬の上映会のご案内です。どなたでもご参加いただけます。".repeat(20).slice(0, 460);
const TOO_LONG_SUMMARY = `${"é".repeat(2500)}\n${"冬".repeat(2500)}`;
const TOO_LONG_MESSAGE = "Shorten the summary to 5,000 characters or fewer. It has 5,001.";

const bytes = (text: string) => Buffer.from(text, "utf8").toString("hex");
// The text of the page's first <h1> as the server sent it, with the five characters HTML escapes put back.
function headingSent(body: string): { text: string; dir: string | null } {
  const heading = /<h1([^>]*)>([^<]*)<\/h1>/.exec(body);
  const text = (heading?.[2] ?? "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return { text, dir: /\bdir="([^"]*)"/.exec(heading?.[1] ?? "")?.[1] ?? null };
}

async function flow(base: string, stateDir: string, password: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  const facts: Record<string, unknown> = {};
  const tag = randomBytes(4).toString("hex");
  await store(stateDir, "seed", tag);
  const cookie = await cookieFor(PEOPLE.filmLead, password, base);
  const team = `${base}/o/${slugOf("film", tag)}`;

  // ---------- 1. The lead files each title through the form ----------
  const lead = await tab(browser, base, cookie, PHONE);
  const ids: Record<string, string> = {};
  try {
    for (const { key, title } of TITLES) {
      await visit(lead.page, `${team}/events/new`);
      await fill(lead.page, { title, starts: STARTS, ...(key === "japanese" ? { summary: JAPANESE_SUMMARY } : {}) });
      ids[key] = await sendAndLand(lead.page, "Publish");
    }

    // ---------- 3. A summary one character too long ----------
    const before = (await eventsOf(stateDir, tag, "film")).length;
    await visit(lead.page, `${team}/events/new`);
    await fill(lead.page, { title: "عرض الشتاء: الجزء الثاني", starts: STARTS, place: "講堂", summary: TOO_LONG_SUMMARY });
    const said = await sendAndStay(lead.page, "Publish");
    const kept = await typedIn(lead.page);
    facts.tooLong = { said, summaryCharacters: [...kept.summary].length, title: kept.title, place: kept.place, starts: kept.starts };
    if (JSON.stringify(said) !== JSON.stringify({ summary: TOO_LONG_MESSAGE })) problems.push(`a 5,001-character summary returned ${JSON.stringify(said)}, not "${TOO_LONG_MESSAGE}" under the summary`);
    if (kept.summary !== TOO_LONG_SUMMARY) problems.push(`the form came back holding ${[...kept.summary].length} characters of the 5,001-character summary`);
    if (kept.title !== "عرض الشتاء: الجزء الثاني" || kept.place !== "講堂" || kept.starts !== STARTS) problems.push(`the form came back holding ${JSON.stringify({ ...kept, summary: undefined })} beside the summary`);
    save(evidence, "any-text-summary-too-long-375.png", await lead.page.screenshot());
    const after = (await eventsOf(stateDir, tag, "film")).length;
    if (after !== before) problems.push(`a 5,001-character summary saved ${after - before} events`);
  } finally {
    await lead.close();
  }

  // ---------- 2. A guest reads each public page ----------
  const stored = await eventsOf(stateDir, tag, "film");
  const read: Record<string, unknown> = {};
  const guest = await tab(browser, base, undefined, PHONE);
  try {
    for (const { key, title, direction } of TITLES) {
      const path = `/o/${slugOf("film", tag)}/e/${ids[key]}`;
      const sent = await ask(base, path, "a guest", undefined, evidence, `any-text-${key}.txt`);
      const heading = headingSent(sent.body);
      await visit(guest.page, `${base}${path}`);
      const drawn = await guest.page.evaluate(() => {
        const h1 = document.querySelector("main h1");
        return { text: h1?.textContent ?? "", dir: h1?.getAttribute("dir") ?? null, direction: h1 ? getComputedStyle(h1).direction : null, tab: document.title };
      });
      save(evidence, `any-text-${key}-375.png`, await guest.page.screenshot({ fullPage: true }));
      const saved = stored.find((e) => e.id === ids[key]);
      read[key] = { status: sent.status, sent: heading, drawn, stored: saved?.title };
      if (sent.status !== 200) problems.push(`a guest at "${title}" got ${sent.status}`);
      // Byte for byte: as stored, as the server sent it, and as the browser drew it.
      if (bytes(saved?.title ?? "") !== bytes(title)) problems.push(`"${title}" is stored as "${saved?.title}"`);
      if (bytes(heading.text) !== bytes(title)) problems.push(`the server sent the heading "${heading.text}" for "${title}"`);
      if (bytes(drawn.text) !== bytes(title)) problems.push(`the browser drew the heading "${drawn.text}" for "${title}"`);
      if (!sent.body.includes(title)) problems.push(`the page for "${title}" does not hold the title's bytes`);
      // The heading takes its direction from the text.
      if (heading.dir !== "auto" || drawn.dir !== "auto") problems.push(`the heading of "${title}" carries dir ${heading.dir} as sent and ${drawn.dir} as drawn, not auto`);
      if (drawn.direction !== direction) problems.push(`the browser lays "${title}" out ${drawn.direction}, not ${direction}`);
      if (saved?.status !== "published") problems.push(`"${title}" is stored with status ${saved?.status}`);
    }
    // The Japanese summary is on its page whole.
    const japanese = stored.find((e) => e.id === ids.japanese);
    const shown = await ask(base, `/o/${slugOf("film", tag)}/e/${ids.japanese}`, "a guest", undefined, undefined, "");
    facts.japaneseSummary = { characters: [...(japanese?.summary ?? "")].length, bytes: Buffer.byteLength(japanese?.summary ?? "") };
    if (japanese?.summary !== JAPANESE_SUMMARY || Buffer.byteLength(JAPANESE_SUMMARY) <= 1300) problems.push(`the 460-character Japanese summary is stored as ${[...(japanese?.summary ?? "")].length} characters`);
    if (!shown.body.includes(JAPANESE_SUMMARY)) problems.push("the public page does not show the 460-character Japanese summary whole");
  } finally {
    await guest.close();
  }
  facts.read = read;
  if (evidence) {
    const wide = await tab(browser, base, undefined, LAPTOP);
    try {
      await visit(wide.page, `${team}/e/${ids.arabic}`);
      save(evidence, "any-text-arabic-1280.png", await wide.page.screenshot({ fullPage: true }));
    } finally {
      await wide.close();
    }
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
