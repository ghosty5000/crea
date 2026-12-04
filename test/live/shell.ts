// node test/live/shell.ts [--bench], with CREA_URL set (npm run live does this).
// Prints one JSON object. If CREA_EVIDENCE_DIR is set, saves the root page and a screenshot at each width there.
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

// A copy of the root page with one 30 px button and one unlabelled input, served beside the runner. Its scripts are
// dropped so hydration cannot remove the two additions; everything else is fetched from the runner.
async function brokenCopy(): Promise<string[]> {
  const server = createServer(async (req, res) => {
    const upstream = await fetch(`${base}${req.url}`);
    let body = Buffer.from(await upstream.arrayBuffer());
    if (req.url === "/") {
      const html = body
        .toString()
        .replace(/<script\b[\s\S]*?<\/script>/g, "")
        .replace(/<main([^>]*)>/, '<main$1><button type="button" style="height:30px">Too small</button><input name="unlabelled">');
      body = Buffer.from(html);
    }
    res.writeHead(upstream.status, { "content-type": upstream.headers.get("content-type") ?? "text/plain" });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await designChecks(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  } finally {
    server.close();
  }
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
  const laptop = await topBar(page, 1280);
  const phone = await topBar(page, 375);
  const design = await designChecks(base);
  const copy = await brokenCopy();

  const problems = [];
  if (res?.status() !== 200) problems.push(`GET / returned ${res?.status()}`);
  if (elsewhere.length > 0) problems.push(`the page requested ${elsewhere.join(", ")}, which is not Crea's own host`);
  if (!fonts.heading.startsWith('"Host Grotesk"') || !fonts.loaded.includes("Host Grotesk")) {
    problems.push(`the heading is in ${fonts.heading} and the loaded fonts are ${fonts.loaded.join(", ") || "none"}`);
  }
  for (const [width, bar, rows] of [[1280, laptop, 1], [375, phone, 2]] as const) {
    if (bar.items.join("|") !== TOP_BAR.join("|")) problems.push(`at ${width} px the top bar reads ${bar.items.join(", ")}`);
    if (bar.rows !== rows) problems.push(`at ${width} px the top bar is on ${bar.rows} rows, not ${rows}`);
    if (bar.hidden.length > 0) problems.push(`at ${width} px ${bar.hidden.join(", ")} is not fully on screen`);
  }
  if (design.length > 0) problems.push(`the design checks failed: ${design.join("; ")}`);
  if (!copy.some((failure) => failure.includes('"Too small" is 30 px tall'))) {
    problems.push(`the design checks missed the 30 px button in the broken copy: ${copy.join("; ")}`);
  }
  if (!copy.some((failure) => failure.includes("name=unlabelled has no visible label"))) {
    problems.push(`the design checks missed the unlabelled input in the broken copy: ${copy.join("; ")}`);
  }
  const facts = { status: res?.status(), requests: requested.length, elsewhere, fonts, rows: { 1280: laptop.rows, 375: phone.rows }, design, copy };
  if (problems.length === 0) return { ok: true, ...facts };
  return { ok: false, error: `${problems.join(", ")}, run ${NEXT} and open the screenshots in its evidence folder`, ...facts };
}

// One first load with an empty cache: CSS counted gzipped, as it is sent compressed; woff2 fonts are compressed already.
async function firstLoadBytes(browser: Browser): Promise<{ status?: number; css: number; fonts: number }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const sizes: Promise<{ type: string; bytes: number }>[] = [];
  page.on("response", (response) => {
    const type = response.request().resourceType();
    if (type !== "stylesheet" && type !== "font") return;
    sizes.push(response.body().then((body) => ({ type, bytes: type === "font" ? body.length : gzipSync(body).length })));
  });
  const res = await page.goto(base, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const files = await Promise.all(sizes);
  await context.close();
  const total = (type: string) => files.filter((file) => file.type === type).reduce((sum, file) => sum + file.bytes, 0);
  return { status: res?.status(), css: total("stylesheet"), fonts: total("font") };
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
