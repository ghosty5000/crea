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
  assert.deepEqual(headings(html), ["Needs your approval", "Your proposals", "Published"]);
  const text = mainText(html);
  // The proposal is the first row: its title comes right after the section's name and count, before any other section.
  assert.ok(text.indexOf("Needs your approval") < text.indexOf(LONG_TITLE), text);
  assert.ok(text.indexOf(LONG_TITLE) < text.indexOf("Your proposals"), text);
  // Each row is the title, when, and status.
  assert.match(text, new RegExp(`${LONG_TITLE} Sun, Dec 20, 2026 · 7:00 PM Eastern Time Waiting for approval`));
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
  assert.match(text, /Waiting for approval/);
});

test("a lead with nothing to approve sees no Needs your approval section, and the other two with None yet. where empty", async () => {
  await db.batch([
    organizationInsert(db, "org_quiet", "quiet-club", "Quiet Club"),
    memberInsert(db, "org_quiet", "user_kenji", "lead", "Kenji"),
    memberInsert(db, "org_quiet", "user_mo", "member", "Mo"),
    ...eventInserts(db, { id: "quiet_published", organization_id: "org_quiet", created_by: "user_mo", status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted", title: "Quiet reading hour" }] }),
  ]);
  const { data, html } = await eventsPage("quiet-club", "user_kenji");
  assert.deepEqual(data.needsApproval, []);
  assert.deepEqual(headings(html), ["Your proposals", "Published"]);
  assert.match(mainText(html), /Your proposals 0 None yet\. Published 1 Quiet reading hour/);
});

test("a team with no events renders the empty sentence and one primary button, New event", async () => {
  const { data, html } = await eventsPage("empty-club", "user_eve");
  assert.equal(data.teamHasNone, true);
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

test("a row's time is short, in the event's own zone, with the zone named", () => {
  assert.deepEqual(showShortTime("2026-12-21T00:00:00.000Z", "America/New_York"), { instant: "2026-12-21T00:00:00.000Z", text: "Sun, Dec 20, 2026 · 7:00 PM Eastern Time" });
  assert.equal(showShortTime("2026-12-20T10:00:00.000Z", "Asia/Tokyo").text, "Sun, Dec 20, 2026 · 7:00 PM Japan Standard Time");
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
  list.map((e, i) => ({ id: `e${String(i).padStart(2, "0")}`, status: e.status, published_revision: null, created_by: e.created_by, created_at: "2026-12-01T00:00:00.000Z", latest: revision(e.title, e.starts_at) })),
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
      assert.equal(s.teamHasNone, list.length === 0);
    }),
    { numRuns: 2000 },
  );
});
