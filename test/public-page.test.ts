// The public page, /o/<slug>/e/<id> ("m1-12-public-page" in PLAN-m1.md). Each request goes through React Router's own
// request handling with the route's real loader and page, over a real local D1 whose rows are put in place with plain
// SQL, so no read here is proven with the store write it depends on. The expected words come from the plan.
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createStaticHandler, createStaticRouter, StaticRouterProvider, useLoaderData } from "react-router";
import { createServer, type Plugin, type ViteDevServer } from "vite";
import { sessionCookie } from "../app/lib/auth.ts";
import { eventInserts, freshDatabase, memberInsert, organizationInsert, type TestDatabase } from "./lib/database.ts";

const repo = fileURLToPath(new URL("..", import.meta.url));
const NOT_AVAILABLE = "This event is not available.";
const COOKIE_PASSWORD = "a-cookie-password-of-at-least-32-characters";

// The Worker's bindings, as `cloudflare:workers` hands them to the route. Node has no such module, so Vite, which
// compiles the .tsx route as it does for the app, is given one that reads them from here.
const bindings: { DB?: D1Database } = {};
const workersModule: Plugin = {
  name: "test-cloudflare-workers",
  resolveId: (id) => (id === "cloudflare:workers" ? "\0cloudflare:workers" : undefined),
  load: (id) => (id === "\0cloudflare:workers" ? "export const env = globalThis.__creaTestBindings;" : undefined),
};

type Answer = { status: number; body: string };
let vite: ViteDevServer;
let database: TestDatabase;
let open: (path: string, headers?: Record<string, string>) => Promise<Answer>;
// The tab title the route names for a path, from its meta and the data its loader gave.
let titleOf: (path: string) => Promise<string | undefined>;

// Film Club and Tokyo Makers, each with a lead, and Film Club's events in every state the plan names.
const FILM = "org_film";
const TOKYO = "org_tokyo";
const PUBLISHED = { id: "publishedevent01", title: "Winter screening", place: "Student center room 1", summary: "One public screening of a student film." };
const HIDDEN = [
  { id: "pendingevent0001", status: "pending_approval", title: "Pending title", revisions: [{ number: 1, state: "proposed" }] },
  { id: "takendownevent01", status: "taken_down", title: "Taken down title", revisions: [{ number: 1, state: "accepted" }], published_revision: 1 },
  { id: "unknownstatus001", status: "archived", title: "Archived title", revisions: [{ number: 1, state: "accepted" }], published_revision: 1 },
];

test.before(async () => {
  database = await freshDatabase();
  bindings.DB = database.db;
  Object.assign(globalThis, { __creaTestBindings: bindings });
  const { db } = database;
  await db.batch([
    organizationInsert(db, FILM, "film-club", "Film Club"),
    organizationInsert(db, TOKYO, "tokyo-makers", "Tokyo Makers"),
    memberInsert(db, FILM, "user_film_lead", "lead", "Ana"),
    ...eventInserts(db, {
      id: PUBLISHED.id,
      organization_id: FILM,
      status: "published",
      published_revision: 1,
      revisions: [{ number: 1, state: "accepted", title: PUBLISHED.title, starts_at: "2026-12-21T00:00:00.000Z", time_zone: "America/New_York", place: PUBLISHED.place, summary: PUBLISHED.summary }],
    }),
    ...HIDDEN.flatMap((e) =>
      eventInserts(db, { id: e.id, organization_id: FILM, status: e.status, published_revision: e.published_revision ?? null, revisions: e.revisions.map((r) => ({ ...r, title: e.title })) }),
    ),
  ]);

  vite = await createServer({ root: repo, configFile: false, appType: "custom", server: { middlewareMode: true }, logLevel: "silent", plugins: [workersModule] });
  const route = (await vite.ssrLoadModule("/app/routes/public-event.tsx")) as typeof import("../app/routes/public-event.tsx");
  // The framework hands a route's page its loader's data as a prop; a plain data router does not, so this does.
  const Page = route.default as (props: { loaderData: unknown }) => React.ReactNode;
  const Component = () => createElement(Page, { loaderData: useLoaderData() });
  const routes = [{ id: "public-event", path: "/o/:slug/e/:id", loader: route.loader as never, Component }];
  const handler = createStaticHandler(routes);
  open = async (path, headers = {}) => {
    const context = await handler.query(new Request(`http://crea.test${path}`, { headers }));
    if (context instanceof Response) return { status: context.status, body: await context.text() };
    const router = createStaticRouter(handler.dataRoutes, context);
    return { status: context.statusCode, body: renderToString(createElement(StaticRouterProvider, { router, context, hydrate: false })) };
  };
  titleOf = async (path) => {
    const context = await handler.query(new Request(`http://crea.test${path}`));
    if (context instanceof Response) return undefined;
    const tags = route.meta({ loaderData: context.loaderData["public-event"] } as never) as { title?: string }[];
    return tags.find((tag) => tag.title !== undefined)?.title;
  };
});

test.after(async () => {
  await vite?.close();
  await database?.dispose();
});

// Film Club's published event with a new revision put in place, for the tests that need one of their own.
async function publishWith(
  id: string,
  title: string,
  extra: { number: number; state: string; title: string }[] = [],
  shown: { summary?: string; place?: string } = {},
): Promise<void> {
  const { db } = database;
  await db.batch(eventInserts(db, { id, organization_id: FILM, status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted", title, ...shown }] }));
  for (const r of extra) {
    await db
      .prepare(
        `INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, created_at)
         VALUES (?, ?, ?, ?, 1, ?, '2027-01-10T00:00:00.000Z', 'America/New_York', 'Somewhere new', 'A new summary.', 'author', '2026-12-10T00:00:00.000Z')`,
      )
      .bind(FILM, id, r.number, r.state, r.title)
      .run();
  }
}

test("a published event answers 200 with its name, when and where, summary and hosting organization, in that order", async () => {
  const { status, body } = await open(`/o/film-club/e/${PUBLISHED.id}`);
  assert.equal(status, 200);
  // "7:00 PM Eastern Time" is R17's example: 19:00 on 20 December 2026 in New York is 2026-12-21T00:00:00Z.
  const fields = [PUBLISHED.title, "7:00 PM Eastern Time", PUBLISHED.place, PUBLISHED.summary, "Film Club"];
  const at = fields.map((field) => body.indexOf(field));
  assert.ok(at.every((i) => i >= 0), `a guest field is missing: ${fields.filter((_, i) => at[i] < 0).join(", ")} in ${body}`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), `the fields are out of order in ${body}`);
  assert.match(body, /<time datetime="2026-12-21T00:00:00\.000Z"[^>]*>[^<]*December 20, 2026/i);
});

test("pending, taken down, an unknown status, an unknown id and a right id under the wrong team all answer the same 404 without the title", async () => {
  const paths = [
    ...HIDDEN.map((e) => `/o/film-club/e/${e.id}`),
    "/o/film-club/e/nosucheventid001",
    `/o/tokyo-makers/e/${PUBLISHED.id}`,
    `/o/no-such-team/e/${PUBLISHED.id}`,
  ];
  const answers = await Promise.all(paths.map((path) => open(path)));
  for (const [i, { status, body }] of answers.entries()) {
    assert.equal(status, 404, paths[i]);
    assert.ok(body.includes(NOT_AVAILABLE), `${paths[i]} does not say "${NOT_AVAILABLE}": ${body}`);
    for (const title of [PUBLISHED.title, ...HIDDEN.map((e) => e.title)]) assert.ok(!body.includes(title), `${paths[i]} shows "${title}"`);
    assert.equal(body, answers[0].body, `${paths[i]} is not the same page as ${paths[0]}`);
  }
});

test("a title of <script>alert(1)</script> appears escaped", async () => {
  await publishWith("scripttitleevent", "<script>alert(1)</script>");
  const { status, body } = await open("/o/film-club/e/scripttitleevent");
  assert.equal(status, 200);
  assert.ok(body.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), body);
  assert.ok(!body.includes("<script>alert(1)"), body);
});

test("the page is the same with and without a session cookie, for a published event and for a hidden one", async () => {
  const person = { userId: "user_film_lead", email: "ana@example.com", sessionId: "session_1" };
  const cookie = (await sessionCookie(person, COOKIE_PASSWORD, new URL("http://crea.test/"), false)).split(";")[0];
  for (const path of [`/o/film-club/e/${PUBLISHED.id}`, `/o/film-club/e/${HIDDEN[0].id}`]) {
    const guest = await open(path);
    const signedIn = await open(path, { cookie });
    assert.equal(signedIn.status, guest.status, path);
    assert.equal(signedIn.body, guest.body, path);
  }
});

test("a published event with a newer proposed revision still shows the published one", async () => {
  await publishWith("newerproposal001", "The published title", [{ number: 2, state: "proposed", title: "The proposed title" }]);
  const { status, body } = await open("/o/film-club/e/newerproposal001");
  assert.equal(status, 200);
  assert.ok(body.includes("The published title"), body);
  assert.ok(!body.includes("The proposed title") && !body.includes("Somewhere new") && !body.includes("A new summary."), body);
});

test("Arabic, Japanese and Cyrillic titles render as typed inside an element with dir=auto", async () => {
  // The three titles of "m1-18-any-text" in PLAN-m1.md.
  for (const [id, title] of [["arabictitleevent", "عرض الشتاء"], ["japanesetitleevt", "冬の上映会"], ["cyrillictitleevt", "Зимний показ"]]) {
    await publishWith(id, title);
    const { status, body } = await open(`/o/film-club/e/${id}`);
    assert.equal(status, 200);
    assert.match(body, new RegExp(`<h1 dir="auto"[^>]*>${title}</h1>`), body);
  }
});

// WCAG 2.4.2: a page's title says what the page is. The 404 title is one for every hidden event, like its sentence.
test("the tab title names the event and its host, and every 404 shares one title that names no event", async () => {
  assert.equal(await titleOf(`/o/film-club/e/${PUBLISHED.id}`), `${PUBLISHED.title} · Film Club · Crea`);
  for (const path of [`/o/film-club/e/${HIDDEN[0].id}`, "/o/film-club/e/nosucheventid001", `/o/tokyo-makers/e/${PUBLISHED.id}`]) {
    assert.equal(await titleOf(path), "Event not available · Crea", path);
  }
});

// "m1-18-any-text": each line of a summary takes its own direction, so an Arabic line under an English one reads
// right to left. One paragraph with dir="auto" would take the first line's direction for both.
test("each line of a summary is its own dir=auto block, blank lines kept", async () => {
  await publishWith("mixedsummaryevt1", "Mixed summary", [], { summary: "Doors open at seven.\r\n\nعرض الشتاء للطلاب" });
  const { status, body } = await open("/o/film-club/e/mixedsummaryevt1");
  assert.equal(status, 200);
  assert.match(body, /<p dir="auto"[^>]*>Doors open at seven\.<\/p><p dir="auto"[^>]*><\/p><p dir="auto"[^>]*>عرض الشتاء للطلاب<\/p>/, body);
});

// Codex review: the store accepts an empty place and an empty summary, so the page must still show the rest.
test("an event with no place, or no summary, still answers 200 with the other fields and no empty block", async () => {
  await publishWith("noplaceevent0001", "No place given", [], { place: "" });
  const noPlace = await open("/o/film-club/e/noplaceevent0001");
  assert.equal(noPlace.status, 200);
  for (const field of ["No place given", "7:00 PM Eastern Time", "Film Club"]) assert.ok(noPlace.body.includes(field), `${field} missing: ${noPlace.body}`);
  // The time block holds the <time> and nothing after it.
  assert.match(noPlace.body, /<\/time><\/div>/, noPlace.body);

  await publishWith("nosummaryevent01", "No summary given", [], { summary: "" });
  const noSummary = await open("/o/film-club/e/nosummaryevent01");
  assert.equal(noSummary.status, 200);
  for (const field of ["No summary given", "7:00 PM Eastern Time", "Film Club"]) assert.ok(noSummary.body.includes(field), `${field} missing: ${noSummary.body}`);
  assert.doesNotMatch(noSummary.body, /max-w-prose/, noSummary.body);
});

test("the page has no host controls", async () => {
  for (const path of [`/o/film-club/e/${PUBLISHED.id}`, `/o/film-club/e/${HIDDEN[0].id}`]) {
    const { body } = await open(path);
    for (const control of ["<form", "<button", "<input", "Sign out", "New event", "Approve", "Propose"]) assert.ok(!body.includes(control), `${path} has ${control}: ${body}`);
  }
});
