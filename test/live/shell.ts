// node test/live/shell.ts [--bench], with CREA_URL set (npm run live does this).
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves the root page and screenshots there.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { designChecks } from "./lib/design-checks.ts";

const base = process.env.CREA_URL ?? "";
const evidence = process.env.CREA_EVIDENCE_DIR;
const NEXT = "npm run live -- shell";
const TOP_BAR = ["Your team", "Events", "New event", "Your name", "Sign out"];
// The perf box's fail number: total compressed bytes of CSS and fonts on a first load.
const BUDGET = 250_000;

const PLAIN = "inline-flex h-11 items-center t-sub font-medium";
const PRIMARY = `${PLAIN} rounded-ctl px-4 btn-primary`;
const FORM = `<form method="post"><label for="title">Title</label><input id="title" name="title" class="h-11"><button type="submit" class="${PLAIN}">Propose</button></form>`;
// What a signed-in copy's request must carry; the copy server sends any other request to /sign-in.
const SESSION = { name: "session", value: "copy" };

// Copies of the root page, each with HTML added at the top of <main>, and what the design check must report on each.
// Each broken copy breaks one of the check's seven conditions (PLAN-m1.md, "Design checks"), or one of the ways a
// condition can fail, so switching any one of them off turns this script red. A copy with no reports holds things that
// look wrong but are not, and must pass. mainAction draws the top bar as Shell's pageHasMainAction does. session puts
// the copy behind sign-in and says whether the check sends the session cookie.
const COPIES: { id: string; main: string; reports: RegExp[]; mainAction?: true; session?: "sent" | "not sent" }[] = [
  { id: "scroll", main: '<div style="width:520px;height:8px"></div>', reports: [/^375 px: the page scrolls sideways/] },
  {
    id: "height",
    // A link painted with a fill is a link-button even when laid out inline, and a disabled button is still a button.
    main:
      '<button type="button" style="height:30px">Too small</button><button type="button" disabled style="height:30px">Disabled</button>' +
      '<p><a href="/x" style="background:#f4f4f4">Painted link</a></p>',
    reports: [/<button> "Too small" is 30 px tall, under 44/, /<button> "Disabled" is 30 px tall, under 44/, /<a> "Painted link" is \d+ px tall, under 44/],
  },
  {
    id: "label",
    // Screen-reader-only and off-screen labels are read aloud but not seen.
    main:
      '<input name="unlabelled" class="h-11">' +
      '<label for="sr" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap">Hidden</label>' +
      '<input id="sr" name="reader-only" class="h-11">' +
      '<label for="off" style="position:absolute;left:-9999px">Moved away</label><input id="off" name="off-screen" class="h-11">' +
      '<label for="clear" style="opacity:0">Clear</label><input id="clear" name="transparent" class="h-11">',
    reports: [
      /name=unlabelled has no visible label/,
      /name=reader-only has no visible label/,
      /name=off-screen has no visible label/,
      /name=transparent has no visible label/,
    ],
  },
  {
    id: "focus",
    // Tab stops on each part of a date-and-time field, so "No ring" after it is still checked. A tabindex of -1 takes
    // a control out of the Tab order.
    main:
      '<label for="when">When</label><input id="when" name="when" type="datetime-local" class="h-11">' +
      '<button type="button" class="inline-flex h-11 items-center" style="outline:none">No ring</button>' +
      '<a href="#top" class="inline-flex h-11 items-center" style="position:absolute;left:-9999px">Skip to content</a>' +
      '<button type="button" tabindex="-1" class="inline-flex h-11 items-center">Skipped by Tab</button>',
    reports: [
      /focus is not visible on <button> "No ring"/,
      /focus is not visible on <a> "Skip to content"/,
      /1 of \d+ controls cannot be reached with Tab \(<button> "Skipped by Tab"\)/,
    ],
  },
  {
    id: "colour-and-weight",
    main:
      '<p style="color:#333333">Grey words</p><p style="font-weight:600">Heavy words</p>' +
      '<p style="background:linear-gradient(#333333, #333333)">Grey band</p>',
    reports: [
      /rgb\(51, 51, 51\) on <p> "Grey words" is not a Crea Blue token/,
      /<p> "Heavy words" is set at weight 600, above 500/,
      /rgb\(51, 51, 51\) on <p> "Grey band" is not a Crea Blue token/,
    ],
  },
  { id: "primary", main: `<button type="button" class="${PRIMARY}">Propose</button>`, reports: [/2 primary buttons/] },
  // A form needs its own primary in <main>, whether the top bar's New event is a primary or not.
  { id: "form", main: FORM, reports: [/the page has a form in <main> but no primary button there/] },
  { id: "form-main-action", main: FORM, mainAction: true, reports: [/the page has a form in <main> but no primary button there/] },
  { id: "accessibility", main: "<ul><div>Not a list item</div></ul>", reports: [/accessibility: list,/] },
  // The check sees the signed-in page only when it sends the cookie, and fails when it is sent to sign in instead.
  { id: "signed-in", main: `<button type="button" class="${PRIMARY}">Propose</button>`, session: "sent", reports: [/2 primary buttons/] },
  { id: "signed-out", main: "", session: "not sent", reports: [/\/copy\/signed-out went to http:\/\/127\.0\.0\.1:\d+\/sign-in, so it was not checked/] },
  {
    id: "fine",
    // Tab stops on each part of a date or time field and enters a radio group once; neither leaves a control unchecked.
    // The title field is autofocused, and the top bar's links before it still count as reached.
    main:
      '<p id="title-label">Title</p><input aria-labelledby="title-label" name="title" class="h-11" autofocus>' +
      '<p>Read <a href="/health" style="text-decoration:underline">the health page</a>.</p>' +
      '<label for="when">When</label><input id="when" name="when" type="datetime-local" class="h-11">' +
      `<button type="button" class="${PLAIN}">Clear</button>` +
      `<button type="button" class="${PLAIN}" disabled tabindex="0">Not yet</button>` +
      '<p style="background:linear-gradient(var(--color-quiet), var(--color-quiet))">Quiet band</p>' +
      '<label for="day">Day</label><input id="day" name="day" type="date" class="h-11">' +
      '<label for="time">Time</label><input id="time" name="time" type="time" class="h-11">' +
      `<fieldset><legend>Who approves</legend>${["A lead", "Nobody", "An operator"]
        .map((who) => `<label class="${PLAIN}"><input type="radio" name="approver" class="h-11">${who}</label>`)
        .join("")}</fieldset>`,
    reports: [],
  },
  // A page with its own main action has no primary in the top bar, and the bar's Sign out form needs none.
  { id: "main-action", main: "", mainAction: true, reports: [] },
];

// The narrowest phone is 320 px wide; a name with no spaces must wrap there, not push the page sideways.
const LONG_NAMES = { org: "NorthernVirginiaCommunityFilmSocietyClub", member: "AlexandraCatherineMontgomeryWhitfieldIII" };
// Polish letters such as Ł, ś and ż are outside Latin-1, so only the latin-ext font files draw them.
const POLISH_NAMES = { org: "Łódzki Klub Filmowy", member: "Paweł Śliwiński-Żółć" };

function save(file: string, data: string | Buffer): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), data);
}

// How many rows the top bar's items sit on, and which of them are not fully on screen.
async function topBar(page: Page, width: number): Promise<{ items: string[]; rows: number; hidden: string[] }> {
  await page.setViewportSize({ width, height: 800 });
  const boxes = [];
  for (const item of await page.locator("header").locator("span, a, button").all()) {
    boxes.push({ text: await item.innerText(), box: await item.boundingBox() });
  }
  save(`shell-${width}.png`, await page.screenshot({ fullPage: true }));
  const centres = boxes.flatMap(({ box }) => (box ? [box.y + box.height / 2] : [])).sort((a, b) => a - b);
  return {
    items: boxes.map(({ text }) => text),
    rows: centres.filter((centre, i) => i === 0 || centre - centres[i - 1] > 8).length,
    hidden: boxes.filter(({ box }) => !box || box.width === 0 || box.x < 0 || box.x + box.width > width).map(({ text }) => text),
  };
}

// Serves copies of the root page beside the runner: /copy/<id> adds that copy's HTML to <main>, /names puts the org
// and member query values in the top bar, and /sign-in is the root page as it is. Their scripts are dropped so
// hydration cannot undo the change; everything else is fetched from the runner.
async function withCopies<T>(use: (local: string) => Promise<T>): Promise<T> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const copy = COPIES.find(({ id }) => url.pathname === `/copy/${id}`);
    const names = url.pathname === "/names";
    if (copy?.session && !req.headers.cookie?.includes(`${SESSION.name}=${SESSION.value}`)) {
      res.writeHead(302, { location: "/sign-in" });
      res.end();
      return;
    }
    const served = copy || names || url.pathname === "/sign-in";
    const upstream = await fetch(served ? `${base}/` : `${base}${req.url}`);
    let body = Buffer.from(await upstream.arrayBuffer());
    if (served) {
      let html = body.toString().replace(/<script\b[\s\S]*?<\/script>/g, "");
      if (copy) html = html.replace(/<main([^>]*)>/, `<main$1>${copy.main}`);
      // pageHasMainAction gives New event the look of Events (test/shell.test.ts).
      if (copy?.mainAction) html = html.replace(/class="[^"]*"([^>]*>New event<)/, `class="${html.match(/class="([^"]*)"[^>]*>Events</)?.[1]}"$1`);
      if (names) html = html.replace(">Your team<", `>${url.searchParams.get("org")}<`).replace(">Your name<", `>${url.searchParams.get("member")}<`);
      body = Buffer.from(html);
    }
    res.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "text/plain" });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

// What the design check reports on each copy, how wide long names make the page at 320 px, and which fonts draw the
// Polish names in the top bar ("(device)" marks a font the page did not serve).
async function onCopies(browser: Browser): Promise<{ copies: Record<string, string[]>; longNamesWidth: number; polish: string[][]; polishServed: boolean }> {
  return withCopies(async (local) => {
    const copies: Record<string, string[]> = {};
    for (const { id, session } of COPIES) {
      copies[id] = await designChecks(`${local}/copy/${id}`, session === "sent" ? [{ ...SESSION, url: local }] : undefined);
    }

    const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
    await page.goto(`${local}/names?${new URLSearchParams(LONG_NAMES)}`, { waitUntil: "networkidle" });
    const longNamesWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    save("long-names-320.png", await page.screenshot({ fullPage: true }));

    await page.goto(`${local}/names?${new URLSearchParams(POLISH_NAMES)}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    save("polish-names-320.png", await page.screenshot({ fullPage: true }));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "header span" });
    // The organization's name is in Host Grotesk and the member's in Inter, every letter from a served file.
    const families = ["Host Grotesk", "Inter"];
    const polish = [];
    let polishServed = nodeIds.length === families.length;
    for (const [i, nodeId] of nodeIds.entries()) {
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      polish.push(fonts.map((font) => `${font.familyName}${font.isCustomFont ? "" : " (device)"}`));
      polishServed &&= fonts.every((font) => font.isCustomFont && font.familyName.startsWith(families[i]));
    }
    await page.close();
    return { copies, longNamesWidth, polish, polishServed };
  });
}

async function check(browser: Browser): Promise<LiveResult> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));
  page.on("websocket", (socket) => requested.push(socket.url()));
  const res = await page.goto(base, { waitUntil: "networkidle" });
  save("shell.txt", `${res?.status()} GET /\n${await res?.text()}\n`);
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    const h1 = document.querySelector("h1");
    return {
      heading: h1 ? getComputedStyle(h1).fontFamily : "",
      loaded: [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replace(/"/g, "")),
    };
  });
  const host = new URL(base).host;
  const elsewhere = requested.filter((url) => new URL(url).host !== "" && new URL(url).host !== host);
  const extended = requested.filter((url) => url.includes("latin-ext"));
  const laptop = await topBar(page, 1280);
  const phone = await topBar(page, 375);
  const design = await designChecks(base);
  const { copies, longNamesWidth, polish, polishServed } = await onCopies(browser);

  const problems = [];
  if (res?.status() !== 200) problems.push(`GET / returned ${res?.status()}`);
  if (elsewhere.length > 0) problems.push(`the page requested ${elsewhere.join(", ")}, which is not Crea's own host`);
  if (extended.length > 0) problems.push(`the page fetched ${extended.join(", ")}, which only text outside Latin-1 needs`);
  if (!fonts.heading.startsWith('"Host Grotesk"') || !fonts.loaded.includes("Host Grotesk")) {
    problems.push(`the heading is in ${fonts.heading} and the loaded fonts are ${fonts.loaded.join(", ") || "none"}`);
  }
  for (const [width, bar, rows] of [[1280, laptop, 1], [375, phone, 2]] as const) {
    if (bar.items.join("|") !== TOP_BAR.join("|")) problems.push(`at ${width} px the top bar reads ${bar.items.join(", ")}`);
    if (bar.rows !== rows) problems.push(`at ${width} px the top bar is on ${bar.rows} rows, not ${rows}`);
    if (bar.hidden.length > 0) problems.push(`at ${width} px ${bar.hidden.join(", ")} is not fully on screen`);
  }
  if (design.length > 0) problems.push(`the design checks failed: ${design.join("; ")}`);
  for (const { id, reports } of COPIES) {
    const missed = reports.filter((reason) => !copies[id].some((failure) => reason.test(failure)));
    if (missed.length > 0) problems.push(`the design checks did not report ${missed.join(" or ")} on the ${id} copy: ${copies[id].join("; ") || "it passed"}`);
    if (reports.length === 0 && copies[id].length > 0) problems.push(`the design checks failed the ${id} copy: ${copies[id].join("; ")}`);
  }
  if (longNamesWidth > 320) problems.push(`at 320 px two 40-character names make the page ${longNamesWidth} px wide`);
  if (!polishServed) problems.push(`the Polish names in the top bar are drawn in ${polish.map((used) => used.join(" + ")).join(" and ")}`);
  const facts = {
    status: res?.status(),
    requests: requested.length,
    elsewhere,
    fonts,
    rows: { 1280: laptop.rows, 375: phone.rows },
    design,
    copies,
    longNamesWidth,
    polish,
  };
  if (problems.length === 0) return { ok: true, ...facts };
  return { ok: false, error: `${problems.join(", ")}, run ${NEXT} and open the screenshots in its evidence folder`, ...facts };
}

// One first load with an empty cache: CSS counted gzipped, as it is sent compressed; woff2 fonts are compressed already.
async function firstLoadBytes(browser: Browser): Promise<{ status?: number; css: number; fonts: number; fontFiles: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const sizes: Promise<{ type: string; path: string; bytes: number }>[] = [];
  page.on("response", (response) => {
    const type = response.request().resourceType();
    if (type !== "stylesheet" && type !== "font") return;
    const path = new URL(response.url()).pathname;
    sizes.push(response.body().then((body) => ({ type, path, bytes: type === "font" ? body.length : gzipSync(body).length })));
  });
  const res = await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const files = await Promise.all(sizes);
  await context.close();
  const of = (type: string) => files.filter((file) => file.type === type);
  const total = (type: string) => of(type).reduce((sum, file) => sum + file.bytes, 0);
  return { status: res?.status(), css: total("stylesheet"), fonts: total("font"), fontFiles: of("font").map((file) => file.path) };
}

async function bench(browser: Browser): Promise<LiveResult> {
  await firstLoadBytes(browser);
  const runs = [];
  for (let i = 0; i < 10; i++) runs.push(await firstLoadBytes(browser));
  const totals = runs.map((run) => run.css + run.fonts).sort((a, b) => a - b);
  const errors = runs.filter((run) => run.status !== 200).length;
  const numbers = {
    median: (totals[4] + totals[5]) / 2,
    range: totals[9] - totals[0],
    min: totals[0],
    max: totals[9],
    css: runs[0].css,
    fonts: runs[0].fonts,
    fontFiles: runs[0].fontFiles,
    errors,
    n: 10,
  };
  if (errors === 0 && numbers.median <= BUDGET) return { ok: true, ...numbers };
  return { ok: false, error: `${errors} of 10 loads failed or the median is over ${BUDGET} bytes, run ${NEXT} --bench`, ...numbers };
}

let result: LiveResult;
if (!base) {
  result = { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
} else {
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    result = process.argv.includes("--bench") ? await bench(browser) : await check(browser);
  } catch (err) {
    result = { ok: false, error: `${(err as Error).message} for ${base}, run ${NEXT}` };
  } finally {
    await browser?.close();
  }
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
