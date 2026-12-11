// What test/live/propose.ts, test/live/time-zones.ts and test/live/any-text.ts share: the store helper's commands,
// a browser tab signed in as one person, and the New event form filled and sent the way a person does it.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { repo } from "../../../scripts/live.ts";
import { browserCookie } from "./gate-runner.ts";

// An iPhone SE's screen, the smallest phone in common use, and a laptop's.
export const PHONE = { width: 375, height: 667 };
export const LAPTOP = { width: 1280, height: 800 };

export function save(evidence: string | undefined, file: string, data: string | Buffer): void {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, file), data);
}

// One run of test/live/lib/propose-store.ts in its own process. Returns the JSON line it printed last.
export function store(stateDir: string, ...args: string[]): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(repo, "test/live/lib/propose-store.ts"), stateDir, ...args], { cwd: repo, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) => {
      const last = stdout.trim().split("\n").at(-1) ?? "";
      try {
        if (err) throw err;
        resolve(JSON.parse(last) as Record<string, unknown>);
      } catch {
        reject(new Error(`test/live/lib/propose-store.ts ${args.join(" ")} failed: ${(stderr || stdout || String(err)).slice(-500)}`));
      }
    });
  });
}

// An event as `events` prints it.
export type Stored = { id: string; status: string; created_by: string; revisions: number; title: string; starts_at: string; time_zone: string; place: string; summary: string; history: string[] };
export const eventsOf = async (stateDir: string, tag: string, team: string) => (await store(stateDir, "events", tag, team)).events as Stored[];

export type Tab = { context: BrowserContext; page: Page; close: () => Promise<void> };

// A browser window of one size, signed in with `cookie`, or a guest's with none. With `video`, it is recorded there.
export async function tab(browser: Browser, base: string, cookie: string | undefined, viewport: { width: number; height: number }, video?: string): Promise<Tab> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...(video ? { recordVideo: { dir: video, size: viewport } } : {}) });
  if (cookie) await context.addCookies(browserCookie(cookie, base));
  const page = await context.newPage();
  return { context, page, close: () => context.close() };
}

export async function visit(page: Page, address: string): Promise<number | undefined> {
  const answer = await page.goto(address, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return answer?.status();
}

// Presses a link inside the app and waits for the page it leads to: its address, and then the part of it that only
// that page has. In a browser that runs the app's scripts the address changes a moment before the new page is drawn,
// so the address alone does not say the page is there.
export async function follow(page: Page, link: Locator, address: string | RegExp, shows: Locator): Promise<void> {
  await link.click();
  await page.waitForURL(address, { timeout: 30_000 });
  await shows.first().waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

// What only each page has: the form's button, the host view's status line, the Events page's heading.
export const formButton = (page: Page) => page.locator('main form button[type="submit"]');
export const statusLine = (page: Page) => page.locator('main [role="status"]');
export const eventsHeading = (page: Page) => page.getByRole("heading", { name: "Events", exact: true, level: 1 });

export type Typed = { title?: string; starts?: string; time_zone?: string; place?: string; summary?: string };

// Types into the form's fields by their visible labels, as a person finds them. A field left out is left as it is.
export async function fill(page: Page, typed: Typed): Promise<void> {
  if (typed.title !== undefined) await page.getByLabel("Title", { exact: true }).fill(typed.title);
  if (typed.starts !== undefined) await page.getByLabel("Date and time").fill(typed.starts);
  if (typed.time_zone !== undefined) await page.getByLabel("Time zone").selectOption(typed.time_zone);
  if (typed.place !== undefined) await page.getByLabel("Place (optional)").fill(typed.place);
  if (typed.summary !== undefined) await page.getByLabel("Summary (optional)").fill(typed.summary);
}

// What the form holds now, as a person would read it back.
export function typedIn(page: Page): Promise<Required<Typed>> {
  return page.evaluate(() => {
    const value = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? "";
    return { title: value("title"), starts: value("starts"), time_zone: value("time_zone"), place: value("place"), summary: value("summary") };
  });
}

const HOST_VIEW = /\/o\/[^/]+\/events\/([a-z0-9]{16})(\?.*)?$/;

// Presses the form's one button and waits for the event's host view. Returns the new event's id.
export async function sendAndLand(page: Page, button: string): Promise<string> {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.waitForURL(HOST_VIEW, { timeout: 30_000 });
  await statusLine(page).waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return HOST_VIEW.exec(page.url())?.[1] ?? "";
}

// Presses the form's one button and waits for the form to come back with a message. Returns each message with the
// id of the field it sits under, or "form" for the one above the fields.
export async function sendAndStay(page: Page, button: string): Promise<Record<string, string>> {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.locator('main [role="alert"]').first().waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  return page.evaluate(() => Object.fromEntries([...document.querySelectorAll('main [role="alert"]')].map((el) => [el.id ? el.id.replace(/-error$/, "") : "form", (el.textContent ?? "").trim()])));
}

// The host view as a person reads it: the status line, the name, the time, and the rest of the page's words.
export function hostView(page: Page): Promise<{ status: string; title: string; titleDir: string | null; datetime: string | null; when: string; text: string; publicLink: string | null }> {
  return page.evaluate(() => ({
    status: document.querySelector('main [role="status"]')?.textContent?.trim() ?? "",
    title: document.querySelector("main h1")?.textContent ?? "",
    titleDir: document.querySelector("main h1")?.getAttribute("dir") ?? null,
    datetime: document.querySelector("main time")?.getAttribute("datetime") ?? null,
    when: (document.querySelector("main time") as HTMLElement | null)?.innerText.replace(/\s+/g, " ").trim() ?? "",
    text: document.querySelector("main")?.innerText ?? "",
    publicLink: [...document.querySelectorAll("main a")].find((a) => a.textContent?.trim() === "Open the public page")?.getAttribute("href") ?? null,
  }));
}
