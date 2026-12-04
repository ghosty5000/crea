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

// Copies of the root page, each with HTML added at the top of <main>, and what the design check must report on each.
// Each broken copy breaks one of the check's seven conditions (PLAN-m1.md, "Design checks"), so switching any one of
// them off turns this script red. The fine copy holds things that look wrong but are not, and must pass.
const COPIES: { id: string; main: string; reports: RegExp[] }[] = [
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
      '<label for="off" style="position:absolute;left:-9999px">Moved away</label><input id="off" name="off-screen" class="h-11">',
    reports: [/name=unlabelled has no visible label/, /name=reader-only has no visible label/, /name=off-screen has no visible label/],
  },
  {
    id: "focus",
    main:
      '<button type="button" class="inline-flex h-11 items-center" style="outline:none">No ring</button>' +
      '<a href="#top" class="inline-flex h-11 items-center" style="position:absolute;left:-9999px">Skip to content</a>',
    reports: [/focus is not visible on <button> "No ring"/, /focus is not visible on <a> "Skip to content"/],
  },
  {
    id: "colour-and-weight",
    main: '<p style="color:#333333">Grey words</p><p style="font-weight:600">Heavy words</p>',
    reports: [/rgb\(51, 51, 51\) on <p> "Grey words" is not a Crea Blue token/, /<p> "Heavy words" is set at weight 600, above 500/],
  },
  {
    id: "primary",
    main: '<button type="button" class="inline-flex h-11 items-center rounded-ctl px-4 btn-primary">Propose</button>',
    reports: [/2 primary buttons/],
  },
  { id: "accessibility", main: "<ul><div>Not a list item</div></ul>", reports: [/accessibility: list,/] },
  {
    id: "fine",
    main:
      '<p id="title-label">Title</p><input aria-labelledby="title-label" name="title" class="h-11">' +
      '<p>Read <a href="/health" style="text-decoration:underline">the health page</a>.</p>',
    reports: [],
  },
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

// Serves copies of the root page beside the runner: /copy/<id> adds that copy's HTML to <main>, and /names puts the
// org and member query values in the top bar. Their scripts are dropped so hydration cannot undo the change; everything
// else is fetched from the runner.
async function withCopies<T>(use: (local: string) => Promise<T>): Promise<T> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const copy = COPIES.find(({ id }) => url.pathname === `/copy/${id}`);
    const names = url.pathname === "/names";
    const upstream = await fetch(copy || names ? `${base}/` : `${base}${req.url}`);
    let body = Buffer.from(await upstream.arrayBuffer());
    if (copy || names) {
      let html = body.toString().replace(/<script\b[\s\S]*?<\/script>/g, "");
      if (copy) html = html.replace(/<main([^>]*)>/, `<main$1>${copy.main}`);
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
    for (const { id } of COPIES) copies[id] = await designChecks(`${local}/copy/${id}`);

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
