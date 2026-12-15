// The Events page at /o/<slug> ("m1-10-events-home" in PLAN-m1.md), through its real route module on a real local
// D1, and the rule that sorts a team's events into the page's sections, checked for every case fast-check makes up.
// The expected words and the section order come from the plan: "Needs your approval" (leads only, hidden when empty),
// "Your proposals", "Published"; and for an empty team "No events yet. Propose the first one." with one primary.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { sectionsFor } from "../app/lib/events-home.ts";
import type { EventSummary, Revision } from "../app/lib/store.ts";
import { showShortTime } from "../app/lib/time.ts";
import { eventInserts, freshDatabase, memberInsert, organizationInsert } from "./lib/database.ts";
import { asking, cookieFor } from "./lib/people.ts";
import { routeModules } from "./lib/route-modules.ts";
import type { Bindings } from "./lib/route-modules.ts";

const { db, dispose } = await freshDatabase();
const PASSWORD = randomBytes(32).toString("base64url");
const bindings: Bindings = { DB: db, WORKOS_API_KEY: "not-a-key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: PASSWORD };
const modules = await routeModules(bindings);
test.after(async () => {
  await modules.close();
  await dispose();
});

// The year the page is shown in. A row drops the year of an event in the current year, so the expected words follow
// the clock the test runs on.
// Every event in these tests is in America/New_York, and a row drops the year by that zone's calendar (review finding
// on PR 36: a UTC year, or a fixed 2027, fails on New Year's Eve or all through 2027).
const THIS_YEAR = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric" }).format(new Date()));
const year = (y: number) => (y === THIS_YEAR ? "" : `, ${y}`);

const LONG_TITLE = "Winter screening of the restored 1962 print, with a talk by the archivists and a reception";
const TOKYO_TITLE = "Tokyo Makers secret soldering night";

await db.batch([
  organizationInsert(db, "org_film", "film-club", "Film Club"),
  organizationInsert(db, "org_tokyo", "tokyo-makers", "Tokyo Makers"),
  organizationInsert(db, "org_empty", "empty-club", "Empty Club"),
  memberInsert(db, "org_film", "user_ana", "lead", "Ana"),
  memberInsert(db, "org_film", "user_zoe", "member", "Zoë Núñez-Ångström"),
  memberInsert(db, "org_tokyo", "user_yuki", "lead", "佐藤 美咲"),
  memberInsert(db, "org_empty", "user_eve", "lead", "Eve"),
  // Zoë's proposal, waiting for a lead.
  ...eventInserts(db, { id: "film_pending", organization_id: "org_film", created_by: "user_zoe", status: "pending_approval", revisions: [{ number: 1, state: "proposed", title: LONG_TITLE, created_by: "user_zoe" }] }),
  // Ana's own filing, published at once.
  ...eventInserts(db, {
    id: "film_published",
    organization_id: "org_film",
    created_by: "user_ana",
    status: "published",
    published_revision: 1,
    revisions: [{ number: 1, state: "accepted", title: "عرض أفلام الشتاء", starts_at: "2026-12-18T23:00:00.000Z", created_by: "user_ana" }],
  }),
  // Zoë's poster workshop, approved and then taken down: only she sees it, under her proposals.
  ...eventInserts(db, { id: "film_down", organization_id: "org_film", created_by: "user_zoe", status: "taken_down", published_revision: 1, revisions: [{ number: 1, state: "accepted", title: "Poster workshop", starts_at: "2027-01-15T23:30:00.000Z" }] }),
  // Tokyo Makers' events, pending and published, which Film Club's page must never show.
  ...eventInserts(db, { id: "tokyo_pending", organization_id: "org_tokyo", created_by: "user_yuki", status: "pending_approval", revisions: [{ number: 1, state: "proposed", title: TOKYO_TITLE }] }),
  ...eventInserts(db, {
    id: "tokyo_published",
    organization_id: "org_tokyo",
    created_by: "user_yuki",
    status: "published",
    published_revision: 1,
    revisions: [{ number: 1, state: "accepted", title: "Tokyo Makers open day" }],
  }),
]);

type Loaded = { data: Record<string, unknown> & { needsApproval: unknown[] | null; yours: unknown[]; published: unknown[] }; html: string };

async function eventsPage(slug: string, userId: string): Promise<Loaded> {
  const module = await modules.load("routes/team.tsx");
  assert.ok(module.loader);
  const answer = (await module.loader({ request: asking(`/o/${slug}`, await cookieFor(userId, PASSWORD)), params: { slug }, context: {} })) as { data: Loaded["data"] };
  const Page = module.default as (props: { loaderData: unknown }) => React.ReactNode;
  const html = renderToString(createElement(MemoryRouter, null, createElement(Page, { loaderData: answer.data })));
  return { data: answer.data, html };
}

// The text of the page's <main>, tags taken out, so words can be found in the order a person reads them.
const mainText = (html: string) =>
  html
    .slice(html.indexOf("<main"))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]);

test("a lead with one pending proposal sees it under Needs your approval, first on the page", async () => {
  const { data, html } = await eventsPage("film-club", "user_ana");
  assert.deepEqual(
    data.needsApproval?.map((row) => (row as { title: string }).title),
    [LONG_TITLE],
  );
  // The lead has filed nothing that is not public, so "Your proposals" is empty and not shown.
  assert.deepEqual(headings(html), ["Needs your approval", "Published"]);
  const text = mainText(html);
  // The proposal is the first row: its title comes right after the section's name and count, before any other section.
  assert.ok(text.indexOf("Needs your approval") < text.indexOf(LONG_TITLE), text);
  assert.ok(text.indexOf(LONG_TITLE) < text.indexOf("Published"), text);
  // Each row is the title and when; the section's name says the status, so the row does not repeat it.
  assert.match(text, new RegExp(`${LONG_TITLE} Sun, Dec 20${year(2026)} · 7:00 PM Eastern Time Published`));
  assert.match(html, /<time datetime="2026-12-21T00:00:00\.000Z"/i);
  // The published event is under Published with its status, and people's text keeps its own direction.
  assert.ok(text.indexOf("Published") < text.indexOf("عرض أفلام الشتاء"));
  assert.match(html, /<p dir="auto"[^>]*>عرض أفلام الشتاء<\/p>/);
});

test("a member sees no Needs your approval section, and their own proposal under Your proposals with its status", async () => {
  const { data, html } = await eventsPage("film-club", "user_zoe");
  assert.equal(data.needsApproval, null);
  assert.ok(!html.includes("Needs your approval"), "the member's page names the approval section");
  assert.deepEqual(headings(html), ["Your proposals", "Published"]);
  const text = mainText(html);
  assert.ok(text.indexOf("Your proposals") < text.indexOf(LONG_TITLE) && text.indexOf(LONG_TITLE) < text.indexOf("Published"), text);
  assert.match(text, /Sent to a lead/);
});

test("a lead with nothing to approve sees no Needs your approval section, and no other empty section", async () => {
  await db.batch([
    organizationInsert(db, "org_quiet", "quiet-club", "Quiet Club"),
    memberInsert(db, "org_quiet", "user_kenji", "lead", "Kenji"),
    memberInsert(db, "org_quiet", "user_mo", "member", "Mo"),
    ...eventInserts(db, { id: "quiet_published", organization_id: "org_quiet", created_by: "user_mo", status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted", title: "Quiet reading hour" }] }),
  ]);
  const { data, html } = await eventsPage("quiet-club", "user_kenji");
  assert.deepEqual(data.needsApproval, []);
  assert.deepEqual(headings(html), ["Published"]);
  assert.match(mainText(html), /Published 1 Quiet reading hour/);
});

test("a team with no events renders the empty sentence and one primary button, New event", async () => {
  const { data, html } = await eventsPage("empty-club", "user_eve");
  assert.equal(data.noneShown, true);
  assert.ok(mainText(html).includes("No events yet. Propose the first one."), mainText(html));
  // One primary in the whole page, top bar included, and it is the New event link inside <main>.
  assert.equal(html.match(/btn-primary/g)?.length, 1, html);
  const primary = html.slice(html.indexOf("<main")).match(/<a [^>]*btn-primary[^>]*>New event<\/a>/)?.[0] ?? "";
  assert.match(primary, /href="\/o\/empty-club\/events\/new"/, html);
  // No section headings on an empty team's page.
  assert.deepEqual(headings(html), []);
});

test("a team with events keeps New event as the top bar's one primary, and no other", async () => {
  const { html } = await eventsPage("film-club", "user_ana");
  assert.equal(html.match(/btn-primary/g)?.length, 1);
  assert.match(html.slice(0, html.indexOf("</header>")), /btn-primary[^>]*>New event</);
  assert.ok(!html.includes("No events yet."));
});

test("the page for team A contains no title from team B, for its lead and its member", async () => {
  for (const userId of ["user_ana", "user_zoe"]) {
    const { data, html } = await eventsPage("film-club", userId);
    for (const title of [TOKYO_TITLE, "Tokyo Makers open day"]) {
      assert.ok(!html.includes(title), `${userId}'s Film Club page shows ${title}`);
      assert.ok(!JSON.stringify(data).includes(title), `${userId}'s Film Club data holds ${title}`);
    }
    assert.ok(!html.includes("tokyo_"), "a Tokyo Makers event id is on the page");
  }
  const tokyo = await eventsPage("tokyo-makers", "user_yuki");
  assert.ok(!tokyo.html.includes(LONG_TITLE) && !tokyo.html.includes("عرض أفلام الشتاء"));
});

// m1-11-propose (docs/plan-fixes.md): each event's title on the Events page links to its host view.
test("each row is one link to the event's host view, and every such link opens for the person who sees it", async () => {
  const host = await modules.load("routes/event.tsx");
  assert.ok(host.loader);
  for (const [userId, ids] of [
    ["user_ana", ["film_pending", "film_published"]],
    ["user_zoe", ["film_pending", "film_down", "film_published"]],
  ] as const) {
    const { html } = await eventsPage("film-club", userId);
    const rows = [...html.slice(html.indexOf("<main")).matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((m) => m[1]);
    const links = rows.map((row) => row.match(/^<a [^>]*href="([^"]*)"[^>]*>(.*)<\/a>$/s));
    // Every row is a link and nothing else, and the links are the host views of the events this person is shown.
    assert.ok(links.every(Boolean), html);
    assert.deepEqual(links.map((link) => link?.[1]).sort(), ids.map((id) => `/o/film-club/events/${id}`).sort());
    // The title is inside the link, so the title is what a person presses.
    const pending = links.find((link) => link?.[1] === "/o/film-club/events/film_pending");
    assert.match(pending?.[2] ?? "", new RegExp(`<p dir="auto"[^>]*>${LONG_TITLE}</p>`));
    // No link on the page leads to a refusal: the host view answers each one for this person.
    for (const link of links) {
      const id = link?.[1].split("/").at(-1);
      const answer = (await host.loader({ request: asking(link?.[1] ?? "", await cookieFor(userId, PASSWORD)), params: { slug: "film-club", id }, context: {} })) as { data: { event: { id: string } } };
      assert.equal(answer.data.event.id, id);
    }
  }
});

test("a row's time is short, in the event's own zone, with the zone named", () => {
  // Seen from another year, so the year is shown.
  const in2025 = new Date("2025-06-01T00:00:00.000Z");
  assert.deepEqual(showShortTime("2026-12-21T00:00:00.000Z", "America/New_York", in2025), { instant: "2026-12-21T00:00:00.000Z", text: "Sun, Dec 20, 2026 · 7:00 PM Eastern Time" });
  assert.equal(showShortTime("2026-12-20T10:00:00.000Z", "Asia/Tokyo", in2025).text, "Sun, Dec 20, 2026 · 7:00 PM Japan Standard Time");
  assert.doesNotMatch(showShortTime("2026-12-21T00:00:00.000Z", "UTC").text, /[  ]/);
});

// ---- The sorting rule, for any team's events and any viewer.

const STATUSES = ["pending_approval", "published", "taken_down", "archived"] as const;
const PEOPLE = ["user_a", "user_b", "user_c"] as const;

const revision = (title: string, starts_at: string): Revision => ({
  number: 1,
  state: "proposed",
  based_on: null,
  title,
  starts_at,
  time_zone: "America/New_York",
  place: "",
  summary: "",
  created_by: "x",
  decided_by: null,
  decided_at: null,
  created_at: "2026-12-01T00:00:00.000Z",
});

const anEvent = fc
  .record({
    status: fc.constantFrom(...STATUSES),
    created_by: fc.constantFrom(...PEOPLE),
    title: fc.string({ maxLength: 6 }),
    starts_at: fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2028, 0, 1) }).map((ms) => new Date(ms - (ms % 60_000)).toISOString()),
  })
  .map(({ status, created_by, title, starts_at }) => ({ status, created_by, title, starts_at }));

const events = fc.array(anEvent, { maxLength: 25 }).map((list): EventSummary[] =>
  list.map((e, i) => ({ id: `e${String(i).padStart(2, "0")}`, status: e.status, published_revision: e.status === "published" ? 1 : null, created_by: e.created_by, created_at: "2026-12-01T00:00:00.000Z", latest: revision(e.title, e.starts_at) })),
);
const viewer = fc.record({ workos_user_id: fc.constantFrom(...PEOPLE), role: fc.constantFrom("lead" as const, "member" as const) });

test("every event is in one section at most, the section that fits it first, and soonest first inside each", () => {
  fc.assert(
    fc.property(events, viewer, (list, who) => {
      const s = sectionsFor(list, who);
      const isLead = who.role === "lead";
      // Leads only: a member has no such section at all.
      assert.equal(s.needsApproval === null, !isLead);
      const ids = [...(s.needsApproval ?? []), ...s.yours, ...s.published].map((row) => row.id);
      assert.equal(new Set(ids).size, ids.length, "an event is in two sections");
      for (const event of list) {
        const mine = event.created_by === who.workos_user_id;
        const want =
          isLead && event.status === "pending_approval" ? "needsApproval" : event.status === "published" ? "published" : mine ? "yours" : "none";
        const where = s.needsApproval?.some((r) => r.id === event.id) ? "needsApproval" : s.yours.some((r) => r.id === event.id) ? "yours" : s.published.some((r) => r.id === event.id) ? "published" : "none";
        assert.equal(where, want, `${event.status} by ${event.created_by}, seen by a ${who.role} ${who.workos_user_id}`);
      }
      // A status outside the plan's list is never shown as published.
      for (const row of [...s.yours, ...s.published, ...(s.needsApproval ?? [])]) {
        const status = list.find((e) => e.id === row.id)?.status;
        assert.equal(row.status, status === "archived" ? "other" : status);
      }
      for (const rows of [s.needsApproval ?? [], s.yours, s.published]) {
        for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].starts_at <= rows[i].starts_at, "a later event comes before a sooner one");
      }
      // "No events yet." is said exactly when this person is shown nothing, whatever the team holds.
      assert.equal(s.noneShown, ids.length === 0);
    }),
    { numRuns: 2000 },
  );
});

// ---- Review fixes (the independent evaluator's P2-1 to P2-3, and the UI audit).

test("an event in a time zone the runtime does not know shows its time in UTC, with UTC named, and the page still loads", async () => {
  // A zone the store refuses to save, written by raw SQL as an operator might.
  await db.batch([
    organizationInsert(db, "org_mars", "mars-club", "Mars Club"),
    memberInsert(db, "org_mars", "user_mars", "lead", "Mars lead"),
    ...eventInserts(db, {
      id: "mars_published",
      organization_id: "org_mars",
      created_by: "user_mars",
      status: "published",
      published_revision: 1,
      revisions: [{ number: 1, state: "accepted", title: "Dust storm watch", starts_at: "2026-12-21T00:00:00.000Z", time_zone: "Mars/Olympus" }],
    }),
  ]);
  const { data, html } = await eventsPage("mars-club", "user_mars");
  assert.equal(data.published.length, 1);
  assert.match(mainText(html), new RegExp(`Dust storm watch Mon, Dec 21${year(2026)} · 12:00 AM UTC`));
  assert.deepEqual(showShortTime("2026-12-21T00:00:00.000Z", "Mars/Olympus", new Date("2026-06-01T00:00:00.000Z")), { instant: "2026-12-21T00:00:00.000Z", text: "Mon, Dec 21 · 12:00 AM UTC" });
});

test("a member whose team has only another member's proposal sees the empty team's page, so hidden events cannot be told apart from none", async () => {
  await db.batch([
    organizationInsert(db, "org_hidden", "hidden-club", "Hidden Club"),
    memberInsert(db, "org_hidden", "user_hl", "lead", "Hidden lead"),
    memberInsert(db, "org_hidden", "user_h1", "member", "First member"),
    memberInsert(db, "org_hidden", "user_h2", "member", "Second member"),
    ...eventInserts(db, { id: "hidden_pending", organization_id: "org_hidden", created_by: "user_h1", status: "pending_approval", revisions: [{ number: 1, state: "proposed", title: "A secret proposal" }] }),
    ...eventInserts(db, { id: "hidden_down", organization_id: "org_hidden", created_by: "user_h1", status: "taken_down", published_revision: 1, revisions: [{ number: 1, state: "accepted", title: "A taken-down evening" }] }),
  ]);
  const second = await eventsPage("hidden-club", "user_h2");
  const empty = await eventsPage("empty-club", "user_eve");
  assert.equal(second.data.noneShown, true);
  assert.ok(mainText(second.html).includes("No events yet."), mainText(second.html));
  assert.deepEqual(headings(second.html), []);
  // Nothing but the team's name and the person's name tells the two pages apart.
  const strip = (html: string) => mainText(html);
  assert.equal(strip(second.html), strip(empty.html));
  for (const title of ["A secret proposal", "A taken-down evening"]) assert.ok(!second.html.includes(title) && !JSON.stringify(second.data).includes(title));
  // The one who filed them still sees them.
  const first = await eventsPage("hidden-club", "user_h1");
  assert.equal(first.data.noneShown, false);
});

test("a published event shows its published revision, not a newer revision waiting for a lead", async () => {
  await db.batch([
    organizationInsert(db, "org_rev", "rev-club", "Rev Club"),
    memberInsert(db, "org_rev", "user_rl", "lead", "Rev lead"),
    memberInsert(db, "org_rev", "user_rm", "member", "Rev member"),
    ...eventInserts(db, {
      id: "rev_published",
      organization_id: "org_rev",
      created_by: "user_rm",
      status: "published",
      published_revision: 1,
      revisions: [
        { number: 1, state: "accepted", title: "The approved title", starts_at: "2026-12-21T00:00:00.000Z" },
        { number: 2, state: "proposed", based_on: 1, title: "An unapproved new title", starts_at: "2026-12-22T00:00:00.000Z" },
      ],
    }),
  ]);
  for (const who of ["user_rl", "user_rm"]) {
    const { data, html } = await eventsPage("rev-club", who);
    assert.deepEqual(
      data.published.map((row) => (row as { title: string; when: { instant: string } }).title),
      ["The approved title"],
    );
    assert.equal((data.published[0] as { when: { instant: string } }).when.instant, "2026-12-21T00:00:00.000Z");
    assert.ok(!html.includes("An unapproved new title") && !JSON.stringify(data).includes("An unapproved new title"), `${who} sees the unapproved revision`);
  }
});

test("the status word shows only under Your proposals, where the section does not say it, and a pending one reads Sent to a lead", async () => {
  const member = await eventsPage("film-club", "user_zoe");
  // One section's HTML, from its opening tag to its end; and its words, tags taken out.
  const section = (html: string, id: string) => html.slice(html.indexOf(`<section aria-labelledby="${id}"`), html.indexOf("</section>", html.indexOf(`aria-labelledby="${id}"`)));
  const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const yours = words(section(member.html, "your-proposals"));
  assert.match(yours, new RegExp(`${LONG_TITLE} Sun, Dec 20${year(2026)} · 7:00 PM Eastern Time Sent to a lead`));
  assert.match(yours, new RegExp(`Poster workshop Fri, Jan 15${year(2027)} · 6:30 PM Eastern Time Taken down`));
  assert.ok(!member.html.includes("Waiting for approval"));
  // Published says it in its heading, so its rows carry no status word and no dot.
  const published = section(member.html, "published");
  assert.ok(!published.includes("data-status"), published);
  assert.match(words(published), new RegExp(`عرض أفلام الشتاء Fri, Dec 18${year(2026)} · 6:00 PM Eastern Time $`));
  // The lead's approval section says it too.
  const lead = await eventsPage("film-club", "user_ana");
  assert.ok(section(lead.html, "needs-approval").includes(LONG_TITLE));
  assert.ok(!section(lead.html, "needs-approval").includes("data-status"));
  // A taken-down dot is in a colour DESIGN.md allows for information, never label-3.
  assert.ok(!member.html.includes("bg-label-3"), "a dot uses label-3");
  assert.match(section(member.html, "your-proposals"), /data-status="taken_down"[^>]*><span aria-hidden="true" class="[^"]*bg-label-2/);
});

test("an empty section is not shown at all, and nothing says None yet.", async () => {
  // Quiet Club (made above) has one published event and nothing else.
  const { html } = await eventsPage("quiet-club", "user_kenji");
  assert.deepEqual(headings(html), ["Published"]);
  assert.ok(!html.includes("None yet."));
});

test("the empty team's page is a title-sized sentence, a quiet line under it, then New event", async () => {
  const { html } = await eventsPage("empty-club", "user_eve");
  const main = html.slice(html.indexOf("<main"));
  assert.match(main, /<p class="t-title3">No events yet\.<\/p><p class="mt-1 t-sub text-label-2">Propose the first one\.<\/p><a [^>]*btn-primary[^>]*>New event<\/a>/);
});

test("a row's title sits at the start of its line whatever its direction, so a right-to-left title stays above its date", async () => {
  const { html } = await eventsPage("film-club", "user_ana");
  assert.match(html, /<p dir="auto" class="[^"]*\bself-start\b[^"]*">عرض أفلام الشتاء<\/p>/);
});

test("a row drops the year of an event in the current year, and keeps it for another year", () => {
  const in2026 = new Date("2026-12-11T12:00:00.000Z");
  assert.equal(showShortTime("2026-12-21T00:00:00.000Z", "America/New_York", in2026).text, "Sun, Dec 20 · 7:00 PM Eastern Time");
  assert.equal(showShortTime("2027-01-15T23:30:00.000Z", "America/New_York", in2026).text, "Fri, Jan 15, 2027 · 6:30 PM Eastern Time");
  // The year is the event's own zone's: 00:30 on 1 January in Tokyo is still 2026 in UTC.
  assert.equal(showShortTime("2026-12-31T15:30:00.000Z", "Asia/Tokyo", new Date("2027-01-02T00:00:00.000Z")).text, "Fri, Jan 1 · 12:30 AM Japan Standard Time");
});
