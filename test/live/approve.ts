// node test/live/approve.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// Approving an event, from start to finish in a real browser ("m1-13-approve" in PLAN-m1.md). It makes the teams of
// test/live/lib/propose-store.ts and their people through the store, seals a session for each person here with
// WORKOS_COOKIE_PASSWORD, and approves nothing itself: every approval is a press of the page's button, or the same
// POST sent by hand.
//   1. A member of Film Society proposes an event through the New event form. A guest gets a 404 at its public
//      address. The member's host view of it has no Approve button.
//   2. The team's lead opens it from "Needs your approval". The host view shows the status line, the details and one
//      Approve button, which is the page's one primary and carries revision 1. The lead presses it and lands on the
//      event's public page. A guest with no cookie now gets 200 there. The store holds one accepted history row.
//   3. The same POST sent again lands on the same public page and writes no second history row.
//   4. The member files a second event, which waits. The member's POST to its approve address is refused with 403.
//      Tokyo Crafts' lead posts to the same address, and to the same event under their own team's address: both get
//      404. The event stays pending, with no new history, and a guest still gets 404.
//   5. The member files a third event. The lead opens it; then its words change (test/live/lib/propose-store.ts,
//      `change`). The lead presses Approve on the page they still have open: nothing is approved, and they see the
//      event again with "This changed since you opened it." and the new words. They press Approve again and land
//      on the public page, which shows the new words.
//   6. The design checks pass on the host view with the Approve button and with the "changed" message.
//
// The rows go to the database of the runner that serves the pages (test/live/lib/gate-runner.ts says which that is).
// Nothing here is asked of WorkOS.
//
// If CREA_EVIDENCE_DIR is set, it saves there each answer it read over HTTP, a screenshot of each page at 375 px and
// at 1280 px (2 device pixels to each CSS pixel), and a recording of steps 2 and 5 on a phone.
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { checkThenCleanUp } from "./lib/cleanup.ts";
import { designChecks } from "./lib/design-checks.ts";
import { ask, browserCookie, cookieFor, served } from "./lib/gate-runner.ts";
import { eventsOf, fill, follow, formButton, hostView, LAPTOP, PHONE, save, sendAndLand, statusLine, store, tab, visit } from "./lib/propose-form.ts";
import type { Stored } from "./lib/propose-form.ts";
import { CHANGED_TITLE, PEOPLE, slugOf, TEAMS } from "./lib/propose-store.ts";
import type { PersonKey, TeamKey } from "./lib/propose-store.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- approve";

// docs/ui.md's awkward fixtures: the 90-character title, and an event with every optional field left empty.
const FIRST = {
  title: "Winter screening of the restored 1962 print, with a talk by the archivists and a reception",
  starts: "2026-12-20T19:00",
  place: "Student center room 1",
  summary: "One public screening of a student film.\nDoors open at 6:30 PM.",
};
const SECOND = { title: "عرض أفلام الشتاء", starts: "2027-01-15T18:30", place: "", summary: "" };
const THIRD = { title: "Winter screening", starts: "2027-02-04T19:00", place: "Room 2", summary: "Bring a friend." };
// The plan's words.
const CHANGED = "This changed since you opened it.";
const SENT = "Sent to a lead";

// What the host view holds besides the event: its forms, its Approve button, the revision the button carries, the
// page's primaries and its alerts.
const approveOn = (page: Page) =>
  page.evaluate(() => {
    const form = document.querySelector("main form");
    return {
      forms: document.querySelectorAll("main form").length,
      action: form?.getAttribute("action") ?? null,
      method: form?.getAttribute("method") ?? null,
      button: form?.querySelector('button[type="submit"]')?.textContent?.trim() ?? null,
      revision: (form?.querySelector('input[name="revision"]') as HTMLInputElement | null)?.value ?? null,
      primaries: [...document.querySelectorAll(".btn-primary")].map((el) => el.textContent?.trim()),
      alerts: [...document.querySelectorAll('main [role="alert"]')].map((el) => el.textContent?.trim()),
      // Where each part sits down the page, to read their order.
      order: ["[role=alert]", "[role=status]", "h1", "form"].map((selector) => [selector, document.querySelector(`main ${selector}`)?.getBoundingClientRect().top ?? null]),
    };
  });

// The public page as a guest reads it.
const publicPage = (page: Page) => page.evaluate(() => ({ title: document.querySelector("main h1")?.textContent ?? "", text: (document.querySelector("main") as HTMLElement | null)?.innerText ?? "" }));

const history = (event: Stored | undefined) => JSON.stringify(event?.history ?? null);

async function flow(base: string, stateDir: string, password: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  const facts: Record<string, unknown> = {};
  const tag = randomBytes(4).toString("hex");
  await store(stateDir, "seed", tag);
  const slug = (team: TeamKey) => slugOf(team, tag);
  const cookies = {} as Record<PersonKey, string>;
  for (const key of Object.keys(PEOPLE) as PersonKey[]) cookies[key] = await cookieFor(PEOPLE[key], password, base);
  const film = `${base}/o/${slug("film")}`;
  const filmPath = `/o/${slug("film")}`;
  const videoDir = evidence ? join(evidence, "video") : undefined;
  const stored = async (id: string) => (await eventsOf(stateDir, tag, "film")).find((event) => event.id === id);
  const post = (path: string, cookie: string | undefined, fields: Record<string, string>) =>
    fetch(`${base}${path}`, { method: "POST", redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields), signal: AbortSignal.timeout(30_000) });
  // Files one event as the member with the form's own token, the request the form sends. Returns the event's id.
  const fileByHand = async (fields: typeof SECOND): Promise<string> => {
    const form = await ask(base, `${filmPath}/events/new`, "the Film Society member", cookies.filmMember, undefined, "");
    const token = /name="token" value="([a-z0-9]{32})"/.exec(form.body)?.[1] ?? "";
    const filed = await post(`${filmPath}/events/new`, cookies.filmMember, { ...fields, time_zone: TEAMS.film.time_zone, token });
    const id = /\/events\/([a-z0-9]{16})\?filed=1$/.exec(filed.headers.get("Location") ?? "")?.[1];
    if (filed.status !== 302 || !id) throw new Error(`filing "${fields.title}" as the member answered ${filed.status} ${filed.headers.get("Location")}`);
    return id;
  };

  // ---------- 1. A member proposes, through the page ----------
  const member = await tab(browser, base, cookies.filmMember, PHONE);
  let firstId = "";
  try {
    await visit(member.page, film);
    await follow(member.page, member.page.getByRole("link", { name: "New event" }).first(), `${film}/events/new`, formButton(member.page));
    await fill(member.page, FIRST);
    firstId = await sendAndLand(member.page, "Propose");
    const landed = await hostView(member.page);
    const offered = await approveOn(member.page);
    facts.memberHostView = { status: landed.status, forms: offered.forms, button: offered.button, primaries: offered.primaries };
    if (landed.status !== SENT) problems.push(`the member's host view says "${landed.status}", not "${SENT}"`);
    // A member sees no Approve button: no form at all, and New event stays the one primary.
    if (offered.forms !== 0 || offered.button !== null || JSON.stringify(offered.primaries) !== '["New event"]') problems.push(`the member's host view offers ${JSON.stringify(offered)}`);
    if ((await member.page.locator("main").innerText()).includes("Approve")) problems.push("the member's host view says Approve");
    save(evidence, "host-view-member-375.png", await member.page.screenshot({ fullPage: true }));
  } finally {
    await member.close();
  }
  const before = await ask(base, `${filmPath}/e/${firstId}`, "a guest", undefined, evidence, "1-public-before-approve.txt");
  facts.guestBefore = before.status;
  if (before.status !== 404 || before.body.includes(FIRST.title)) problems.push(`a guest at the proposal's public address got ${before.status} before any approval`);
  const filed = await stored(firstId);
  if (filed?.status !== "pending_approval" || history(filed) !== JSON.stringify([`proposed by ${PEOPLE.filmMember.id}`])) problems.push(`before the approval the store holds ${JSON.stringify(filed)}`);

  // The two events the later steps need, filed while the first still waits.
  const secondId = await fileByHand(SECOND);
  const thirdId = await fileByHand(THIRD);

  // ---------- 2 and 5. The lead approves, on a phone, recorded ----------
  const lead = await tab(browser, base, cookies.filmLead, PHONE, videoDir);
  try {
    // 2. From "Needs your approval" to the host view, then Approve, then the public page.
    await visit(lead.page, film);
    await follow(lead.page, lead.page.getByRole("link", { name: FIRST.title }), `${film}/events/${firstId}`, statusLine(lead.page));
    const opened = await hostView(lead.page);
    const offered = await approveOn(lead.page);
    facts.leadHostView = { status: opened.status, title: opened.title, ...offered };
    if (opened.title !== FIRST.title || !opened.text.includes(FIRST.place)) problems.push(`the lead's host view shows "${opened.title}" without the details`);
    if (offered.forms !== 1 || offered.button !== "Approve" || offered.method?.toLowerCase() !== "post" || offered.action !== `${filmPath}/events/${firstId}/approve`) problems.push(`the lead's host view offers ${JSON.stringify(offered)}, not one Approve form for this event`);
    if (offered.revision !== "1") problems.push(`the Approve button carries revision "${offered.revision}", not 1`);
    if (JSON.stringify(offered.primaries) !== '["Approve"]') problems.push(`the lead's host view has the primaries ${JSON.stringify(offered.primaries)}, not Approve alone`);
    if (offered.alerts.length !== 0) problems.push(`a plain load of the host view says ${JSON.stringify(offered.alerts)}`);
    // In order: the status line, the details, the button.
    const tops = offered.order.filter(([selector]) => selector !== "[role=alert]").map(([, top]) => top as number | null);
    if (tops.some((top) => top === null) || !tops.every((top, i) => i === 0 || (tops[i - 1] as number) < (top as number))) problems.push(`the status line, the heading and the button sit at ${JSON.stringify(offered.order)}, not in that order`);
    await lead.page.waitForTimeout(800);
    save(evidence, "host-view-approve-375.png", await lead.page.screenshot({ fullPage: true }));

    await lead.page.getByRole("button", { name: "Approve", exact: true }).click();
    await lead.page.waitForURL(`${film}/e/${firstId}`, { timeout: 30_000 });
    await lead.page.getByText("Hosted by").waitFor({ state: "visible", timeout: 30_000 });
    await lead.page.waitForLoadState("networkidle");
    await lead.page.evaluate(() => document.fonts.ready.then(() => undefined));
    const landed = await publicPage(lead.page);
    facts.leadLanded = { address: lead.page.url().replace(base, ""), title: landed.title };
    if (landed.title !== FIRST.title || !landed.text.includes(TEAMS.film.name)) problems.push(`after Approve the lead reads "${landed.title}" at ${lead.page.url()}`);
    await lead.page.waitForTimeout(800);
    save(evidence, "public-page-after-approve-375.png", await lead.page.screenshot({ fullPage: true }));

    // 5. The lead opens the third event. Its words change while the page is open. Approve is refused as stale.
    await visit(lead.page, `${film}/events/${thirdId}`);
    const stale = await approveOn(lead.page);
    if (stale.revision !== "1" || (await hostView(lead.page)).title !== THIRD.title) problems.push(`before the change the lead's page of the third event carries revision "${stale.revision}"`);
    await store(stateDir, "change", tag, "film", thirdId);
    await lead.page.waitForTimeout(600);
    await lead.page.getByRole("button", { name: "Approve", exact: true }).click();
    await lead.page.waitForURL(`${film}/events/${thirdId}?changed=1`, { timeout: 30_000 });
    await lead.page.locator('main [role="alert"]').waitFor({ state: "visible", timeout: 30_000 });
    await lead.page.waitForLoadState("networkidle");
    await lead.page.evaluate(() => document.fonts.ready.then(() => undefined));
    const again = await hostView(lead.page);
    const changed = await approveOn(lead.page);
    facts.changed = { address: lead.page.url().replace(base, ""), status: again.status, title: again.title, alerts: changed.alerts, revision: changed.revision, primaries: changed.primaries };
    if (JSON.stringify(changed.alerts) !== JSON.stringify([CHANGED])) problems.push(`after a stale Approve the page says ${JSON.stringify(changed.alerts)}, not "${CHANGED}"`);
    if (again.title !== CHANGED_TITLE || again.status !== SENT) problems.push(`after a stale Approve the page shows "${again.title}", "${again.status}"`);
    if (changed.revision !== "2" || changed.button !== "Approve" || JSON.stringify(changed.primaries) !== '["Approve"]') problems.push(`after a stale Approve the page offers ${JSON.stringify(changed)}`);
    const [alertTop, statusTop] = [changed.order[0][1] as number | null, changed.order[1][1] as number | null];
    if (alertTop === null || statusTop === null || alertTop >= statusTop) problems.push(`the "changed" message sits at ${alertTop} and the status line at ${statusTop}`);
    const refused = await stored(thirdId);
    facts.afterStale = { status: refused?.status, history: refused?.history, revisions: refused?.revisions };
    if (refused?.status !== "pending_approval" || history(refused) !== JSON.stringify([`proposed by ${PEOPLE.filmMember.id}`]) || refused.revisions !== 2) problems.push(`a stale Approve left the store holding ${JSON.stringify(refused)}`);
    const hiddenStill = await ask(base, `${filmPath}/e/${thirdId}`, "a guest", undefined, evidence, "5-public-after-stale-approve.txt");
    if (hiddenStill.status !== 404) problems.push(`a guest got ${hiddenStill.status} at an event whose approval was refused as stale`);
    await lead.page.waitForTimeout(1_000);
    save(evidence, "host-view-changed-375.png", await lead.page.screenshot({ fullPage: true }));

    // The lead reads the new words and presses Approve again.
    await lead.page.getByRole("button", { name: "Approve", exact: true }).click();
    await lead.page.waitForURL(`${film}/e/${thirdId}`, { timeout: 30_000 });
    await lead.page.getByText("Hosted by").waitFor({ state: "visible", timeout: 30_000 });
    await lead.page.waitForLoadState("networkidle");
    const reapproved = await publicPage(lead.page);
    facts.afterSecondPress = { address: lead.page.url().replace(base, ""), title: reapproved.title };
    if (reapproved.title !== CHANGED_TITLE) problems.push(`after approving the changed event the public page is titled "${reapproved.title}"`);
    await lead.page.waitForTimeout(1_000);
  } finally {
    const video = lead.page.video();
    await lead.close();
    if (video && evidence) await video.saveAs(join(evidence, "approve-lead-flow.webm")).then(() => video.delete());
    if (videoDir) rmSync(videoDir, { recursive: true, force: true });
  }

  // A guest with no cookie gets the approved event, and the store holds who approved it.
  const guest = await ask(base, `${filmPath}/e/${firstId}`, "a guest", undefined, evidence, "2-public-after-approve.txt");
  facts.guestAfter = guest.status;
  if (guest.status !== 200 || !guest.body.includes(FIRST.title)) problems.push(`a guest with no cookie got ${guest.status} at the approved event`);
  const approved = await stored(firstId);
  const wantHistory = JSON.stringify([`proposed by ${PEOPLE.filmMember.id}`, `accepted by ${PEOPLE.filmLead.id}`]);
  facts.approved = { status: approved?.status, history: approved?.history };
  if (approved?.status !== "published" || history(approved) !== wantHistory) problems.push(`after the approval the store holds ${JSON.stringify(approved)}`);

  // ---------- 3. A second approve ----------
  const second = await post(`${filmPath}/events/${firstId}/approve`, cookies.filmLead, { revision: "1" });
  await second.body?.cancel();
  const afterSecond = await stored(firstId);
  facts.secondApprove = { status: second.status, location: second.headers.get("Location"), history: afterSecond?.history };
  if (second.status !== 302 || second.headers.get("Location") !== `${filmPath}/e/${firstId}`) problems.push(`a second approve answered ${second.status} ${second.headers.get("Location")}, not the same public page`);
  if (history(afterSecond) !== wantHistory) problems.push(`a second approve left the history ${history(afterSecond)}`);

  // ---------- 4. Who may not approve: a member, and another team's lead ----------
  const approveSecond = `${filmPath}/events/${secondId}/approve`;
  const tries: [string, string, string | undefined, number][] = [
    ["the member who filed it", approveSecond, cookies.filmMember, 403],
    ["Tokyo Crafts' lead at Film Society's address", approveSecond, cookies.tokyoLead, 404],
    ["Tokyo Crafts' lead under their own team's address", `/o/${slug("tokyo")}/events/${secondId}/approve`, cookies.tokyoLead, 404],
    ["Print Shop's member", approveSecond, cookies.printMember, 404],
  ];
  const refusals: Record<string, string> = {};
  for (const [who, path, cookie, want] of tries) {
    const answer = await post(path, cookie, { revision: "1" });
    const body = await answer.text();
    save(evidence, `4-approve-as-${who.replace(/[^a-z]+/gi, "-").toLowerCase()}.txt`, `${answer.status} POST ${path} as ${who}\n${body}\n`);
    refusals[who] = `${answer.status}${answer.headers.get("Location") ? ` to ${answer.headers.get("Location")}` : ""}`;
    if (answer.status !== want || answer.headers.get("Location") || body.includes(SECOND.title)) problems.push(`${who} posting the approve address got ${refusals[who]}, not ${want}`);
  }
  // With no session at all the POST is sent to sign in.
  const signedOut = await post(approveSecond, undefined, { revision: "1" });
  await signedOut.body?.cancel();
  refusals["nobody signed in"] = `${signedOut.status} to ${signedOut.headers.get("Location")}`;
  if (signedOut.status !== 302 || signedOut.headers.get("Location") !== "/sign-in") problems.push(`a POST with no session got ${refusals["nobody signed in"]}`);
  facts.refusals = refusals;
  const stillPending = await stored(secondId);
  facts.secondEvent = { status: stillPending?.status, history: stillPending?.history };
  if (stillPending?.status !== "pending_approval" || history(stillPending) !== JSON.stringify([`proposed by ${PEOPLE.filmMember.id}`])) problems.push(`after the refused approvals the second event is stored as ${JSON.stringify(stillPending)}`);
  const hidden = await ask(base, `${filmPath}/e/${secondId}`, "a guest", undefined, evidence, "4-public-second-event.txt");
  if (hidden.status !== 404) problems.push(`a guest got ${hidden.status} at the second event, which nobody approved`);
  // Tokyo Crafts' own events are as they were: none.
  if ((await eventsOf(stateDir, tag, "tokyo")).length !== 0) problems.push("Tokyo Crafts holds an event after its lead's tries");

  // ---------- Screenshots on a laptop ----------
  const secondAddress = `${film}/events/${secondId}`;
  if (evidence) {
    const wide = await tab(browser, base, cookies.filmLead, LAPTOP);
    try {
      await visit(wide.page, secondAddress);
      save(evidence, "host-view-approve-1280.png", await wide.page.screenshot({ fullPage: true }));
      await visit(wide.page, `${secondAddress}?changed=1`);
      save(evidence, "host-view-changed-1280.png", await wide.page.screenshot({ fullPage: true }));
    } finally {
      await wide.close();
    }
    // The second event's title is Arabic: the same two pages on a phone, for right-to-left text beside the button.
    const narrow = await tab(browser, base, cookies.filmLead, PHONE);
    try {
      await visit(narrow.page, secondAddress);
      save(evidence, "host-view-approve-arabic-375.png", await narrow.page.screenshot({ fullPage: true }));
    } finally {
      await narrow.close();
    }
  }

  // ---------- 6. Design checks ----------
  // The second event still waits, so the lead's host view of it has the button. With ?changed=1 it has the message
  // too, as on the arrival that follows a stale Approve.
  const leadCookie = browserCookie(cookies.filmLead, base);
  const present = (what: string, alerts: number) => async (page: Page) => {
    const shown = await approveOn(page);
    if (shown.button !== "Approve" || shown.alerts.length !== alerts) throw new Error(`the host view ${what} shows ${JSON.stringify(shown)}`);
  };
  const design = {
    hostViewWithApprove: await designChecks(`${base}/o/${slug("film")}/events/${secondId}`, leadCookie, present("with the Approve button", 0)),
    hostViewChanged: await designChecks(`${base}/o/${slug("film")}/events/${secondId}?changed=1`, leadCookie, present('with the "changed" message', 1)),
  };
  for (const [page, failures] of Object.entries(design)) if (failures.length > 0) problems.push(`the design checks failed ${page}: ${failures.join("; ")}`);
  if ((await stored(secondId))?.status !== "pending_approval") problems.push("the design checks approved the second event");

  const result = { tag, firstId, secondId, thirdId, ...facts, design };
  if (problems.length === 0) return { ok: true, ...result };
  return { ok: false, error: `${problems.join("; ")}, run ${NEXT} and open the screenshots in its evidence folder`, ...result };
}

async function main(): Promise<LiveResult> {
  const given = process.env.CREA_URL;
  if (!given) return { ok: false, error: `CREA_URL is not set, run ${NEXT}` };
  if (!cookiePassword) return { ok: false, error: `WORKOS_COOKIE_PASSWORD is not set, so no session could be sealed, run doppler run -p crea -c dev -- ${NEXT}` };
  const runner = await served(given);
  let browser: Browser | undefined;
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
