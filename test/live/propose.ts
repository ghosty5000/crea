// node test/live/propose.ts, with CREA_URL set (npm run live does this). Prints one JSON object.
// Proposing an event, from start to finish in a real browser ("m1-11-propose" in PLAN-m1.md; finding 9; this is the
// `live-file` script docs/plans/finished/PLAN-login.md named). It makes three teams and their people through the
// store, seals a session for each person here with WORKOS_COOKIE_PASSWORD, and files nothing itself: every event is
// filed through the page.
//   1. A member of Film Society opens New event from the top bar. The button says Propose. They press it with no
//      title and no time: the form comes back with one message under each of those two fields and everything else
//      they typed. They fill the four fields and press Propose, and land on the event's host view, which says
//      "Sent to a lead". The event is on their Events page under "Your proposals", and its row opens the host view.
//      A guest gets a 404 at its public address.
//   2. The team's lead sees it under "Needs your approval", and opens it. The lead's own New event says Publish:
//      they file an event, land on a host view that says "Published", and its link opens the public page, which a
//      guest with no cookie gets too.
//   3. In Print Shop only leads may propose. Its member's New event page says so, with no form, and answers 403; a
//      form posted by hand as that member is refused the same way, and the team still has no event. Its lead's form
//      says Publish.
//   4. One form sent twice, by a double press in the browser and by the same request sent three times, makes one
//      event each.
//   5. A 65 KB body answers 413 inside the shell, and saves nothing.
//   6. The design checks pass on the form, the form with its messages, both host views and the "only leads" page.
//
// The rows go to the database of the runner that serves the pages (test/live/lib/gate-runner.ts says which that is).
// Nothing here is asked of WorkOS.
//
// If CREA_EVIDENCE_DIR is set, it saves there each page it read over HTTP, a screenshot of each page at 375 px and
// at 1280 px (2 device pixels to each CSS pixel), and a recording of steps 1 and 2 on a phone.
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "@playwright/test";
import type { LiveResult } from "../../scripts/live.ts";
import { designChecks } from "./lib/design-checks.ts";
import { ask, browserCookie, cookieFor, served } from "./lib/gate-runner.ts";
import { eventsHeading, eventsOf, fill, follow, formButton, hostView, LAPTOP, PHONE, save, sendAndLand, sendAndStay, statusLine, store, tab, typedIn, visit } from "./lib/propose-form.ts";
import { PEOPLE, slugOf, TEAMS } from "./lib/propose-store.ts";
import type { PersonKey, TeamKey } from "./lib/propose-store.ts";
import { checkThenCleanUp } from "./lib/cleanup.ts";

const evidence = process.env.CREA_EVIDENCE_DIR;
const cookiePassword = process.env.WORKOS_COOKIE_PASSWORD;
const NEXT = "npm run live -- propose";

// docs/ui.md's awkward fixtures: the 90-character title, and an event with every optional field left empty.
const PROPOSAL = {
  title: "Winter screening of the restored 1962 print, with a talk by the archivists and a reception",
  starts: "2026-12-20T19:00",
  place: "Student center room 1",
  summary: "One public screening of a student film.\nDoors open at 6:30 PM.",
};
const LEADS_OWN = { title: "عرض أفلام الشتاء", starts: "2027-01-15T18:30" };
// 19:00 on 20 December 2026 in New York, in the plan's words and as the moment it is.
const PROPOSAL_WHEN = { words: "7:00 PM Eastern Time", instant: "2026-12-21T00:00:00.000Z" };
// The plan's words.
const SENT = "Sent to a lead";
const PUBLISHED = "Published";
const NOT_ALLOWED = "Only leads can add events in this team.";
const TOO_LONG = "This form was too long to send.";
const MESSAGES = { title: "Enter a title.", starts: "Enter a date and time." };

// The rows of one section of the Events page: each title, and where its row leads.
function rowsUnder(page: Page, heading: string): Promise<{ title: string; href: string | null; status: string }[] | null> {
  return page.evaluate((heading) => {
    const section = [...document.querySelectorAll("main section")].find((s) => s.querySelector("h2")?.textContent?.trim() === heading);
    if (!section) return null;
    return [...section.querySelectorAll("li")].map((li) => ({
      title: li.querySelector("p")?.textContent?.trim() ?? "",
      href: li.querySelector("a")?.getAttribute("href") ?? null,
      status: li.querySelector("[data-status]")?.textContent?.trim() ?? "",
    }));
  }, heading);
}

// The form's one button, and whether the page holds a form at all.
const formOn = (page: Page) =>
  page.evaluate(() => ({
    forms: document.querySelectorAll("main form").length,
    button: document.querySelector('main form button[type="submit"]')?.textContent?.trim() ?? null,
    zone: (document.getElementById("time_zone") as HTMLInputElement | null)?.value ?? null,
    zoneWords: document.querySelector("#time_zone option:checked")?.textContent ?? null,
    // The page's words without the picker's list of every zone.
    text: [...document.querySelectorAll("main h1, main p, main label, main button, main a")].map((el) => el.textContent?.replace(/\s+/g, " ").trim()).join(" "),
    primaries: [...document.querySelectorAll(".btn-primary")].map((el) => el.textContent?.trim()),
  }));

async function flow(base: string, stateDir: string, password: string, browser: Browser): Promise<LiveResult> {
  const problems: string[] = [];
  const facts: Record<string, unknown> = {};
  const tag = randomBytes(4).toString("hex");
  await store(stateDir, "seed", tag);
  const slug = (team: TeamKey) => slugOf(team, tag);
  const cookies = {} as Record<PersonKey, string>;
  for (const key of Object.keys(PEOPLE) as PersonKey[]) cookies[key] = await cookieFor(PEOPLE[key], password, base);
  const film = `${base}/o/${slug("film")}`;
  const print = `${base}/o/${slug("print")}`;
  const videoDir = evidence ? join(evidence, "video") : undefined;

  // ---------- 1. A member proposes, on a phone, recorded ----------
  const member = await tab(browser, base, cookies.filmMember, PHONE, videoDir);
  let proposalId = "";
  try {
    await visit(member.page, film);
    await follow(member.page, member.page.getByRole("link", { name: "New event" }).first(), `${film}/events/new`, formButton(member.page));
    const empty = await formOn(member.page);
    facts.memberForm = empty;
    if (empty.button !== "Propose") problems.push(`the member's button says "${empty.button}", not Propose`);
    if (JSON.stringify(empty.primaries) !== '["Propose"]') problems.push(`the member's form has the primaries ${JSON.stringify(empty.primaries)}, not Propose alone`);
    // The picker starts on the team's zone and names it in the public page's words.
    if (empty.zone !== TEAMS.film.time_zone || empty.zoneWords !== `Eastern Time (${TEAMS.film.time_zone})`) problems.push(`the time zone starts on "${empty.zone}", shown as "${empty.zoneWords}"`);
    save(evidence, "new-event-375.png", await member.page.screenshot({ fullPage: true }));

    // No title and no time: the form comes back with one message under each, and the rest as typed.
    await fill(member.page, { place: PROPOSAL.place, summary: PROPOSAL.summary });
    const messages = await sendAndStay(member.page, "Propose");
    facts.messages = messages;
    if (JSON.stringify(messages) !== JSON.stringify(MESSAGES)) problems.push(`the form with no title and no time says ${JSON.stringify(messages)}, not ${JSON.stringify(MESSAGES)}`);
    const kept = await typedIn(member.page);
    if (kept.place !== PROPOSAL.place || kept.summary !== PROPOSAL.summary || kept.time_zone !== TEAMS.film.time_zone) problems.push(`the form came back holding ${JSON.stringify(kept)}, not what was typed`);
    // The first field at fault has the focus, and names its message for a screen reader. In a browser that runs the
    // app's scripts the focus moves just after the messages are drawn.
    await member.page.waitForFunction(() => document.activeElement?.getAttribute("aria-invalid") === "true", undefined, { timeout: 5_000 }).catch(() => undefined);
    const focus = await member.page.evaluate(() => ({ id: document.activeElement?.id, invalid: document.activeElement?.getAttribute("aria-invalid"), describedBy: document.activeElement?.getAttribute("aria-describedby") }));
    if (focus.id !== "title" || focus.invalid !== "true" || focus.describedBy !== "title-error") problems.push(`after the messages the focus is on ${JSON.stringify(focus)}, not the title`);
    save(evidence, "new-event-errors-375.png", await member.page.screenshot({ fullPage: true }));
    if ((await eventsOf(stateDir, tag, "film")).length !== 0) problems.push("a form sent with no title saved an event");
    await member.page.waitForTimeout(800);

    // The four fields, then Propose.
    await fill(member.page, PROPOSAL);
    save(evidence, "new-event-filled-375.png", await member.page.screenshot({ fullPage: true }));
    proposalId = await sendAndLand(member.page, "Propose");
    const landed = await hostView(member.page);
    facts.memberLanded = { ...landed, text: undefined, address: member.page.url().replace(base, "") };
    if (landed.status !== SENT) problems.push(`the member's host view says "${landed.status}", not "${SENT}"`);
    if (landed.title !== PROPOSAL.title || landed.titleDir !== "auto") problems.push(`the host view's heading is "${landed.title}" with dir ${landed.titleDir}`);
    if (landed.datetime !== PROPOSAL_WHEN.instant || !landed.when.endsWith(PROPOSAL_WHEN.words)) problems.push(`the host view's time is ${landed.datetime}, "${landed.when}"`);
    for (const words of [PROPOSAL.place, ...PROPOSAL.summary.split("\n")]) if (!landed.text.includes(words)) problems.push(`the host view does not show "${words}"`);
    if (landed.publicLink !== null) problems.push("a proposal that waits for a lead links to a public page");
    await member.page.waitForTimeout(600);
    save(evidence, "host-view-sent-375.png", await member.page.screenshot({ fullPage: true }));

    // It is under "Your proposals", and its row opens the host view.
    await follow(member.page, member.page.getByRole("link", { name: "Events", exact: true }), film, eventsHeading(member.page));
    const yours = await rowsUnder(member.page, "Your proposals");
    facts.yourProposals = yours;
    if (JSON.stringify(yours) !== JSON.stringify([{ title: PROPOSAL.title, href: `/o/${slug("film")}/events/${proposalId}`, status: SENT }])) problems.push(`the member's "Your proposals" holds ${JSON.stringify(yours)}`);
    save(evidence, "events-member-375.png", await member.page.screenshot({ fullPage: true }));
    await follow(member.page, member.page.getByRole("link", { name: PROPOSAL.title }), `${film}/events/${proposalId}`, statusLine(member.page));
    if ((await hostView(member.page)).status !== SENT) problems.push("the row of the Events page did not open the event's host view");
    await member.page.waitForTimeout(600);
  } finally {
    const video = member.page.video();
    await member.close();
    if (video && evidence) await video.saveAs(join(evidence, "propose-member-flow.webm")).then(() => video.delete());
  }
  // What was saved is what was typed, as the right moment, by the member, waiting for a lead. Not public.
  const afterProposal = await eventsOf(stateDir, tag, "film");
  facts.saved = afterProposal;
  const saved = afterProposal[0];
  const wantSaved = { id: proposalId, status: "pending_approval", created_by: PEOPLE.filmMember.id, revisions: 1, title: PROPOSAL.title, starts_at: PROPOSAL_WHEN.instant, time_zone: TEAMS.film.time_zone, place: PROPOSAL.place, summary: PROPOSAL.summary, history: [`proposed by ${PEOPLE.filmMember.id}`] };
  if (afterProposal.length !== 1 || JSON.stringify(saved) !== JSON.stringify(wantSaved)) problems.push(`the store holds ${JSON.stringify(afterProposal)}, not ${JSON.stringify([wantSaved])}`);
  const hidden = await ask(base, `/o/${slug("film")}/e/${proposalId}`, "a guest", undefined, evidence, "1-proposal-public-address.txt");
  if (hidden.status !== 404 || hidden.body.includes(PROPOSAL.title)) problems.push(`a guest at the proposal's public address got ${hidden.status}`);

  // ---------- 2. The lead sees it waiting, then files their own, which publishes at once ----------
  const lead = await tab(browser, base, cookies.filmLead, PHONE, videoDir);
  let publishedId = "";
  try {
    await visit(lead.page, film);
    const waiting = await rowsUnder(lead.page, "Needs your approval");
    facts.needsApproval = waiting;
    if (JSON.stringify(waiting) !== JSON.stringify([{ title: PROPOSAL.title, href: `/o/${slug("film")}/events/${proposalId}`, status: "" }])) problems.push(`the lead's "Needs your approval" holds ${JSON.stringify(waiting)}`);
    await follow(lead.page, lead.page.getByRole("link", { name: PROPOSAL.title }), `${film}/events/${proposalId}`, statusLine(lead.page));
    const opened = await hostView(lead.page);
    if (opened.status !== SENT || opened.title !== PROPOSAL.title) problems.push(`the lead's host view of the proposal says "${opened.status}" over "${opened.title}"`);
    await lead.page.waitForTimeout(800);

    await follow(lead.page, lead.page.getByRole("link", { name: "New event" }).first(), `${film}/events/new`, formButton(lead.page));
    const form = await formOn(lead.page);
    facts.leadForm = form;
    if (form.button !== "Publish") problems.push(`the lead's button says "${form.button}", not Publish`);
    await fill(lead.page, LEADS_OWN);
    save(evidence, "new-event-lead-375.png", await lead.page.screenshot({ fullPage: true }));
    publishedId = await sendAndLand(lead.page, "Publish");
    const landed = await hostView(lead.page);
    facts.leadLanded = { ...landed, text: undefined, address: lead.page.url().replace(base, "") };
    if (landed.status !== PUBLISHED) problems.push(`the lead's host view says "${landed.status}", not "${PUBLISHED}"`);
    if (landed.title !== LEADS_OWN.title || landed.titleDir !== "auto") problems.push(`the lead's host view heading is "${landed.title}" with dir ${landed.titleDir}`);
    if (landed.publicLink !== `/o/${slug("film")}/e/${publishedId}`) problems.push(`the published host view links to ${landed.publicLink}`);
    await lead.page.waitForTimeout(600);
    save(evidence, "host-view-published-375.png", await lead.page.screenshot({ fullPage: true }));

    // The link opens the public page, and a guest with no cookie gets the same event.
    await follow(lead.page, lead.page.getByRole("link", { name: "Open the public page" }), `${film}/e/${publishedId}`, lead.page.getByText("Hosted by"));
    const publicTitle = await lead.page.evaluate(() => document.querySelector("main h1")?.textContent ?? "");
    if (publicTitle !== LEADS_OWN.title) problems.push(`the public page's heading is "${publicTitle}"`);
    save(evidence, "public-page-after-publish-375.png", await lead.page.screenshot({ fullPage: true }));
    await lead.page.waitForTimeout(1_000);
  } finally {
    const video = lead.page.video();
    await lead.close();
    if (video && evidence) await video.saveAs(join(evidence, "propose-lead-flow.webm")).then(() => video.delete());
    if (videoDir) rmSync(videoDir, { recursive: true, force: true });
  }
  const guest = await ask(base, `/o/${slug("film")}/e/${publishedId}`, "a guest", undefined, evidence, "2-published-public-page.txt");
  if (guest.status !== 200 || !guest.body.includes(LEADS_OWN.title)) problems.push(`a guest at the lead's event got ${guest.status}`);
  const leadsEvent = (await eventsOf(stateDir, tag, "film")).find((e) => e.id === publishedId);
  facts.published = leadsEvent;
  if (leadsEvent?.status !== "published" || leadsEvent.created_by !== PEOPLE.filmLead.id || JSON.stringify(leadsEvent.history) !== JSON.stringify([`published by ${PEOPLE.filmLead.id}`]) || leadsEvent.place !== "" || leadsEvent.summary !== "") {
    problems.push(`the lead's filing is stored as ${JSON.stringify(leadsEvent)}`);
  }

  // ---------- 3. A team where only leads may propose ----------
  const refusedPage = await ask(base, `/o/${slug("print")}/events/new`, "the Print Shop member", cookies.printMember, evidence, "3-leads-only-member.txt");
  const outsider = await tab(browser, base, cookies.printMember, PHONE);
  try {
    const status = await visit(outsider.page, `${print}/events/new`);
    const shown = await formOn(outsider.page);
    facts.leadsOnly = { status, ...shown };
    if (status !== 403 || refusedPage.status !== 403) problems.push(`the member of a "leads only" team got ${status} and ${refusedPage.status} at New event, not 403`);
    if (!shown.text.includes(NOT_ALLOWED)) problems.push(`the member of a "leads only" team reads "${shown.text}", not "${NOT_ALLOWED}"`);
    if (shown.forms !== 0 || shown.primaries.length !== 0 || /name="token"/.test(refusedPage.body)) problems.push(`the "only leads" page holds a form, a primary button or a form token: ${JSON.stringify(shown)}`);
    save(evidence, "leads-only-375.png", await outsider.page.screenshot({ fullPage: true }));
  } finally {
    await outsider.close();
  }
  // A form posted by hand as that member, with a token the lead's form was given, is refused and saves nothing.
  const printLeadForm = await ask(base, `/o/${slug("print")}/events/new`, "the Print Shop lead", cookies.printLead, evidence, "3-leads-only-lead.txt");
  const leadsToken = /name="token" value="([a-z0-9]{32})"/.exec(printLeadForm.body)?.[1] ?? "";
  if (printLeadForm.status !== 200 || !leadsToken || !/<button[^>]*type="submit"[^>]*>Publish<\/button>/.test(printLeadForm.body)) problems.push(`the lead of the "leads only" team got ${printLeadForm.status} without a Publish button or a token`);
  const post = (path: string, cookie: string, fields: Record<string, string>) =>
    fetch(`${base}${path}`, { method: "POST", redirect: "manual", headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields), signal: AbortSignal.timeout(30_000) });
  const byHand = { title: "Slipped past the form", starts: "2026-12-20T19:00", time_zone: TEAMS.print.time_zone, place: "", summary: "" };
  for (const token of [leadsToken, "", "nosuchtoken"]) {
    const refused = await post(`/o/${slug("print")}/events/new`, cookies.printMember, { ...byHand, token });
    const body = await refused.text();
    if (refused.status !== 403 || !body.includes(NOT_ALLOWED) || refused.headers.get("Location")) problems.push(`a form posted by hand as the "leads only" member answered ${refused.status}`);
  }
  const printEvents = await eventsOf(stateDir, tag, "print");
  facts.leadsOnlyEvents = printEvents.length;
  if (printEvents.length !== 0) problems.push(`the "leads only" team holds ${printEvents.length} events after its member's tries`);

  // ---------- 4. One form sent twice makes one event ----------
  // A double press in the browser: two clicks on the button, one after the other, before the page has moved on.
  const twice = await tab(browser, base, cookies.filmMember, LAPTOP);
  const DOUBLE = { title: "Double-pressed quiz night", starts: "2027-02-04T19:00" };
  try {
    await visit(twice.page, `${film}/events/new`);
    await fill(twice.page, DOUBLE);
    await twice.page.getByRole("button", { name: "Propose", exact: true }).dblclick();
    await twice.page.waitForURL(/\/events\/[a-z0-9]{16}/, { timeout: 30_000 });
    await statusLine(twice.page).waitFor({ state: "visible", timeout: 30_000 });
    await twice.page.waitForLoadState("networkidle");
  } finally {
    await twice.close();
  }
  // The same request three times with one token, two of them at the same moment, as a browser that sends a form
  // again does. Each is answered with the same event.
  const THRICE = { title: "Sent three times", starts: "2027-03-12T18:00", time_zone: TEAMS.film.time_zone, place: "", summary: "" };
  const formPage = await ask(base, `/o/${slug("film")}/events/new`, "the Film Society member", cookies.filmMember, evidence, "4-form.txt");
  const token = /name="token" value="([a-z0-9]{32})"/.exec(formPage.body)?.[1] ?? "";
  if (!token) problems.push("the form holds no token");
  const sends = await Promise.all([post(`/o/${slug("film")}/events/new`, cookies.filmMember, { ...THRICE, token }), post(`/o/${slug("film")}/events/new`, cookies.filmMember, { ...THRICE, token })]);
  sends.push(await post(`/o/${slug("film")}/events/new`, cookies.filmMember, { ...THRICE, token }));
  const landings = sends.map((answer) => `${answer.status} ${(answer.headers.get("Location") ?? "").replace(/\?.*$/, "")}`);
  facts.sentThrice = landings;
  if (new Set(landings).size !== 1 || !/^302 \/o\/[^/]+\/events\/[a-z0-9]{16}$/.test(landings[0])) problems.push(`one form sent three times answered ${JSON.stringify(landings)}, not the same event each time`);
  const filmEvents = await eventsOf(stateDir, tag, "film");
  const made = (title: string) => filmEvents.filter((e) => e.title === title).length;
  facts.doubles = { doublePress: made(DOUBLE.title), sentThrice: made(THRICE.title), events: filmEvents.length };
  if (made(DOUBLE.title) !== 1) problems.push(`a double press made ${made(DOUBLE.title)} events, not 1`);
  if (made(THRICE.title) !== 1) problems.push(`one form sent three times made ${made(THRICE.title)} events, not 1`);
  if (filmEvents.length !== 4) problems.push(`Film Society holds ${filmEvents.length} events, not the 4 this script filed`);

  // ---------- 5. A body over 64 KB ----------
  const big = await post(`/o/${slug("film")}/events/new`, cookies.filmMember, { ...THRICE, title: "Too long to read", summary: "a".repeat(65 * 1024), token: "" });
  const bigBody = await big.text();
  save(evidence, "5-too-long.txt", `${big.status} POST /o/${slug("film")}/events/new with a 65 KB body\n${bigBody}\n`);
  facts.tooLong = big.status;
  if (big.status !== 413 || !bigBody.includes(TOO_LONG) || !bigBody.includes(TEAMS.film.name) || !bigBody.includes("Sign out")) problems.push(`a 65 KB body answered ${big.status} without "${TOO_LONG}" inside the shell`);
  if ((await eventsOf(stateDir, tag, "film")).length !== 4) problems.push("a 65 KB body saved an event");

  // ---------- Screenshots on a laptop ----------
  if (evidence) {
    const wide = await tab(browser, base, cookies.filmMember, LAPTOP);
    try {
      await visit(wide.page, `${film}/events/new`);
      save(evidence, "new-event-1280.png", await wide.page.screenshot({ fullPage: true }));
      await fill(wide.page, { place: PROPOSAL.place, summary: PROPOSAL.summary });
      await sendAndStay(wide.page, "Propose");
      save(evidence, "new-event-errors-1280.png", await wide.page.screenshot({ fullPage: true }));
      await visit(wide.page, `${film}/events/${proposalId}`);
      save(evidence, "host-view-sent-1280.png", await wide.page.screenshot({ fullPage: true }));
      await visit(wide.page, film);
      save(evidence, "events-member-1280.png", await wide.page.screenshot({ fullPage: true }));
    } finally {
      await wide.close();
    }
    const wideLead = await tab(browser, base, cookies.filmLead, LAPTOP);
    try {
      await visit(wideLead.page, `${film}/events/${publishedId}`);
      save(evidence, "host-view-published-1280.png", await wideLead.page.screenshot({ fullPage: true }));
    } finally {
      await wideLead.close();
    }
    const wideRefused = await tab(browser, base, cookies.printMember, LAPTOP);
    try {
      await visit(wideRefused.page, `${print}/events/new`);
      save(evidence, "leads-only-1280.png", await wideRefused.page.screenshot({ fullPage: true }));
    } finally {
      await wideRefused.close();
    }
  }

  // ---------- 6. Design checks ----------
  // The form with its messages has no address of its own, so the check presses the button on the empty form first.
  const withMessages = async (page: Page) => {
    const messages = await sendAndStay(page, "Propose");
    if (!messages.title || !messages.starts) throw new Error(`the empty form came back with ${JSON.stringify(messages)}`);
  };
  const design = {
    form: await designChecks(`${base}/o/${slug("film")}/events/new`, browserCookie(cookies.filmMember, base)),
    formWithMessages: await designChecks(`${base}/o/${slug("film")}/events/new`, browserCookie(cookies.filmMember, base), withMessages),
    leadsOnly: await designChecks(`${base}/o/${slug("print")}/events/new`, browserCookie(cookies.printMember, base)),
    hostViewSent: await designChecks(`${base}/o/${slug("film")}/events/${proposalId}`, browserCookie(cookies.filmMember, base)),
    hostViewPublished: await designChecks(`${base}/o/${slug("film")}/events/${publishedId}`, browserCookie(cookies.filmLead, base)),
    eventsWithLinks: await designChecks(`${base}/o/${slug("film")}`, browserCookie(cookies.filmMember, base)),
  };
  for (const [page, failures] of Object.entries(design)) if (failures.length > 0) problems.push(`the design checks failed ${page}: ${failures.join("; ")}`);
  if ((await eventsOf(stateDir, tag, "film")).length !== 4) problems.push("the design checks' empty forms saved an event");

  const result = { tag, proposalId, publishedId, ...facts, design };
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
