// The New event form at /o/<slug>/events/new and the host view at /o/<slug>/events/<id> ("m1-11-propose" in
// PLAN-m1.md, with the boxes marked 11 under "m1-17-time-zones" and "m1-18-any-text"), through their real route
// modules on a real local D1. What was saved is read back with plain SQL, never with the code that saved it.
//
// The expected values come from the plan: a lead's filing lands published and a member's pending (finding 1); the
// same title filed twice makes two events (finding 4); one form sent twice makes one; an empty title answers 400 with
// the form, the other three typed values and a role="alert" message; 19:00 on 20 December 2026 in New York is
// 2026-12-21T00:00:00Z and in Tokyo 2026-12-20T10:00:00Z (finding 6); 02:30 on 14 March 2027 in New York does not
// exist and 01:30 on 7 November 2027 happens twice; the limits are 200, 200 and 5,000 characters as a person sees
// them (finding 5); a 65 KB body answers 413 with the shell around it; and where only leads may propose, a member is
// refused (docs/plan-fixes.md).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { hostViewOf } from "../app/lib/host-view.ts";
import { checkForm, MAX_FORM_BYTES, outcomeFor, readForm } from "../app/lib/propose.ts";
import { accessFor, characters, newFormToken } from "../app/lib/store.ts";
import type { EventDetail, Revision } from "../app/lib/store.ts";
import { count, freshDatabase, memberInsert, organizationInsert } from "./lib/database.ts";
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

await db.batch([
  // A lead approves; every member may propose.
  organizationInsert(db, "org_film", "film-club", "Film Club"),
  memberInsert(db, "org_film", "user_ana", "lead", "Ana"),
  memberInsert(db, "org_film", "user_zoe", "member", "Zoë Núñez-Ångström"),
  memberInsert(db, "org_film", "user_mo", "member", "Mo"),
  // The same, nine time zones east.
  organizationInsert(db, "org_tokyo", "tokyo-makers", "Tokyo Makers"),
  db.prepare("UPDATE organizations SET time_zone = 'Asia/Tokyo' WHERE id = 'org_tokyo'"),
  memberInsert(db, "org_tokyo", "user_yuki", "lead", "佐藤 美咲"),
  // Nobody has to approve.
  organizationInsert(db, "org_open", "open-club", "Open Club", null),
  memberInsert(db, "org_open", "user_kai", "member", "Kai"),
  // Only leads may propose.
  organizationInsert(db, "org_print", "print-shop", "Print Shop", "lead", "leads"),
  memberInsert(db, "org_print", "user_owen", "lead", "Owen"),
  memberInsert(db, "org_print", "user_priya", "member", "Priya Raman"),
  // A team for the tests that count what one request saved.
  organizationInsert(db, "org_count", "count-club", "Count Club"),
  memberInsert(db, "org_count", "user_cy", "member", "Cy"),
  memberInsert(db, "org_count", "user_cleo", "lead", "Cleo"),
]);

// ---------- Asking the routes ----------

type Shown = { organization: { name: string; slug: string }; member: { name: string } };
type FormPage = Shown & { form: { token: string; outcome: "published" | "pending_approval"; zone: { value: string; name: string }; zones: string[] } | null };
type Problem = { kind: string; values?: Record<string, string>; errors?: Record<string, string>; notSent?: string; token?: string };
// What React Router's data() gives back: the data and the status it will be sent with.
type Answer<T> = { data: T; init: { status?: number; headers?: Headers } | null };

const formPath = (slug: string) => `/o/${slug}/events/new`;

async function formPage(slug: string, userId: string): Promise<{ status: number; data: FormPage }> {
  const module = await modules.load("routes/new-event.tsx");
  assert.ok(module.loader);
  const answer = (await module.loader({ request: asking(formPath(slug), await cookieFor(userId, PASSWORD)), params: { slug }, context: {} })) as Answer<FormPage>;
  return { status: answer.init?.status ?? 200, data: answer.data };
}

type Posted = { status: number; location: string | null; problem: Problem | null };

// Sends a body to the form's action as a browser sends a form, and reads the answer: a redirect, or a problem.
async function send(slug: string, userId: string, body: BodyInit, headers: Record<string, string> = {}): Promise<Posted> {
  const module = await modules.load("routes/new-event.tsx");
  assert.ok(module.action);
  const request = asking(formPath(slug), await cookieFor(userId, PASSWORD), {
    method: "POST",
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", ...headers },
    ...(typeof body === "string" ? {} : { duplex: "half" }),
  } as RequestInit);
  const answer = await module.action({ request, params: { slug }, context: {} });
  if (answer instanceof Response) return { status: answer.status, location: answer.headers.get("Location"), problem: null };
  const { data, init } = answer as Answer<Problem>;
  return { status: init?.status ?? 200, location: null, problem: data };
}

type Fields = { title?: string; starts?: string; time_zone?: string; place?: string; summary?: string; token?: string };
const WHEN = "2026-12-20T19:00";
const GOOD: Required<Omit<Fields, "token" | "time_zone">> = { title: "Winter screening", starts: WHEN, place: "Room 101, Main Hall", summary: "Doors at 6:30." };

// Opens the form as this person, as a browser does, and sends it back filled in. A field left out of `fields` is
// sent as GOOD has it; `time_zone` is sent only when given, so the team's own zone is used otherwise.
async function file(slug: string, userId: string, fields: Fields = {}): Promise<Posted & { token: string }> {
  const token = fields.token ?? (await formPage(slug, userId)).data.form?.token ?? "";
  const { token: _unused, ...typed } = fields;
  return { ...(await send(slug, userId, new URLSearchParams({ ...GOOD, ...typed, token }).toString())), token };
}

// The event's id, from the address a filing landed on.
function landedOn(posted: Posted, slug: string): { id: string; filed: boolean } {
  assert.equal(posted.status, 302, JSON.stringify(posted.problem));
  const match = posted.location?.match(new RegExp(`^/o/${slug}/events/([A-Za-z0-9_-]+)(\\?filed=1)?$`));
  assert.ok(match, `landed on ${posted.location}`);
  return { id: match[1], filed: match[2] !== undefined };
}

// What the database holds for one event, read around the store.
type Saved = { status: string; published_revision: number | null; created_by: string; title: string; starts_at: string; time_zone: string; place: string; summary: string; revisions: number };
async function saved(id: string): Promise<Saved | null> {
  return db
    .prepare(
      `SELECT e.status, e.published_revision, e.created_by, r.title, r.starts_at, r.time_zone, r.place, r.summary,
              (SELECT count(*) FROM event_revisions WHERE event_id = e.id) AS revisions
       FROM events e JOIN event_revisions r ON r.event_id = e.id AND r.number = 1 WHERE e.id = ?`,
    )
    .bind(id)
    .first<Saved>();
}
const eventsOf = (organizationId: string) => count(db, "events", "organization_id = ?", organizationId);

// The page as the server sends it, drawn by the route's own component inside a data router, which its <Form> needs.
async function draw(file: string, path: string, loaderData: unknown, actionData?: unknown): Promise<string> {
  const module = await modules.load(file);
  const Page = module.default as (props: { loaderData: unknown; actionData?: unknown }) => React.ReactNode;
  const router = createMemoryRouter([{ path: "*", element: createElement(Page, { loaderData, actionData }) }], { initialEntries: [path] });
  try {
    return renderToString(createElement(RouterProvider, { router }));
  } finally {
    router.dispose();
  }
}
const drawForm = async (slug: string, userId: string, problem?: Problem | null) => draw("routes/new-event.tsx", formPath(slug), (await formPage(slug, userId)).data, problem ?? undefined);

type HostPage = Shown & { event: { id: string; status: string; statusWords: string; title: string; place: string; summary: string }; justFiled: boolean };
// The host view's answer: the page's data, or the status it refused with.
async function hostView(slug: string, userId: string, id: string, query = ""): Promise<{ status: number; data: HostPage | null; html: string }> {
  const module = await modules.load("routes/event.tsx");
  assert.ok(module.loader);
  const path = `/o/${slug}/events/${id}${query}`;
  try {
    const answer = (await module.loader({ request: asking(path, await cookieFor(userId, PASSWORD)), params: { slug, id }, context: {} })) as Answer<HostPage>;
    return { status: answer.init?.status ?? 200, data: answer.data, html: await draw("routes/event.tsx", path, answer.data) };
  } catch (thrown) {
    if (!(thrown instanceof Response)) throw thrown;
    return { status: thrown.status, data: null, html: await thrown.text() };
  }
}

// A tag's attribute, read from the drawn page.
const tag = (html: string, pattern: RegExp) => html.match(pattern)?.[0] ?? "";
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
const unescaped = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const alerts = (html: string) => [...html.matchAll(/<p[^>]*role="alert"[^>]*>([^<]*)<\/p>/g)].map((m) => unescaped(m[1]));
// The page under the top bar, which has a form and a button of its own (Sign out).
const main = (html: string) => html.slice(html.indexOf("<main"));
const statusLine = (html: string) => text(tag(html, /<p role="status"[^>]*>.*?<\/p>/s)).trim();

// ---------- The plan's unit boxes for m1-11 ----------

test("a lead's filing lands as published and a member's as pending (finding 1)", async () => {
  const members = landedOn(await file("film-club", "user_zoe", { title: "Zoë's winter screening" }), "film-club");
  const leads = landedOn(await file("film-club", "user_ana", { title: "Ana's winter screening" }), "film-club");
  assert.ok(members.filed && leads.filed, "the landing after a filing carries its mark");

  const pending = await saved(members.id);
  assert.deepEqual({ status: pending?.status, published_revision: pending?.published_revision, created_by: pending?.created_by }, { status: "pending_approval", published_revision: null, created_by: "user_zoe" });
  const published = await saved(leads.id);
  assert.deepEqual({ status: published?.status, published_revision: published?.published_revision, created_by: published?.created_by }, { status: "published", published_revision: 1, created_by: "user_ana" });
  // One history row each, saying which it was.
  assert.deepEqual((await db.prepare("SELECT action FROM history WHERE event_id = ?").bind(members.id).all<{ action: string }>()).results, [{ action: "proposed" }]);
  assert.deepEqual((await db.prepare("SELECT action FROM history WHERE event_id = ? ORDER BY id").bind(leads.id).all<{ action: string }>()).results.at(-1), { action: "published" });

  // The host view each lands on says which, in the plan's words.
  const sent = await hostView("film-club", "user_zoe", members.id, "?filed=1");
  assert.equal(sent.status, 200);
  assert.equal(statusLine(sent.html), "Sent to a lead");
  assert.match(sent.html, /<h1[^>]*dir="auto"[^>]*>Zoë&#x27;s winter screening<\/h1>/);
  assert.ok(!sent.html.includes("Open the public page"), "a proposal has no public page to open");
  const live = await hostView("film-club", "user_ana", leads.id, "?filed=1");
  assert.equal(statusLine(live.html), "Published");
  assert.match(live.html, new RegExp(`<a [^>]*href="/o/film-club/e/${leads.id}"[^>]*>Open the public page</a>`));
});

test("where nobody has to approve, a member's filing is published at once", async () => {
  const { id } = landedOn(await file("open-club", "user_kai"), "open-club");
  assert.equal((await saved(id))?.status, "published");
  assert.equal(statusLine((await hostView("open-club", "user_kai", id)).html), "Published");
});

test('filing "Winter screening" twice makes two events with two addresses (finding 4)', async () => {
  const before = await eventsOf("org_count");
  const first = landedOn(await file("count-club", "user_cy", { title: "Winter screening" }), "count-club");
  const second = landedOn(await file("count-club", "user_cy", { title: "Winter screening" }), "count-club");
  assert.notEqual(first.id, second.id);
  assert.equal(await eventsOf("org_count"), before + 2);
  assert.equal((await saved(first.id))?.title, "Winter screening");
  assert.equal((await saved(second.id))?.title, "Winter screening");
  // Each address opens its own event.
  assert.equal((await hostView("count-club", "user_cy", first.id)).data?.event.id, first.id);
  assert.equal((await hostView("count-club", "user_cy", second.id)).data?.event.id, second.id);
});

test("the same form submitted twice with one token makes one event", async () => {
  const before = await eventsOf("org_count");
  const first = await file("count-club", "user_cy", { title: "Pressed twice" });
  const again = await file("count-club", "user_cy", { title: "Pressed twice", token: first.token });
  const third = await file("count-club", "user_cy", { title: "Pressed twice, then edited", token: first.token });
  const landed = landedOn(first, "count-club");
  assert.ok(landed.filed);
  // The second and third land on the event the first made, without the mark of a new filing.
  assert.deepEqual(landedOn(again, "count-club"), { id: landed.id, filed: false });
  assert.deepEqual(landedOn(third, "count-club"), { id: landed.id, filed: false });
  assert.equal(await eventsOf("org_count"), before + 1);
  const row = await saved(landed.id);
  assert.equal(row?.title, "Pressed twice");
  assert.equal(row?.revisions, 1);
  assert.equal(await count(db, "history", "event_id = ?", landed.id), 1);

  // Two presses that reach the server together make one event too.
  const { token } = (await formPage("count-club", "user_cy")).data.form!;
  const both = await Promise.all([file("count-club", "user_cy", { title: "Pressed at once", token }), file("count-club", "user_cy", { title: "Pressed at once", token })]);
  const ids = both.map((posted) => landedOn(posted, "count-club").id);
  assert.equal(ids[0], ids[1]);
  assert.equal(await eventsOf("org_count"), before + 2);
});

test('an empty title returns 400, the form, the other three typed values, and a role="alert" message', async () => {
  const before = await eventsOf("org_count");
  const typed = { title: "", starts: "2027-01-15T18:30", place: "Sala 2 & <the annex>", summary: 'Bring a "friend".\nDoors at six.' };
  const posted = await file("count-club", "user_cy", typed);
  assert.equal(posted.status, 400);
  assert.equal(posted.problem?.kind, "fields");
  // One message, on the one field at fault.
  assert.deepEqual(posted.problem?.errors, { title: "Enter a title." });
  assert.equal(await eventsOf("org_count"), before, "a refused form saved something");

  const html = await drawForm("count-club", "user_cy", posted.problem);
  assert.match(html, /<form[^>]*method="post"/);
  assert.deepEqual(alerts(html), ["Enter a title."]);
  // The message is tied to its field, which is marked wrong and takes the focus.
  const title = tag(html, /<input[^>]*id="title"[^>]*>/);
  assert.match(title, /aria-invalid="true"/);
  assert.match(title, /aria-describedby="title-error"/);
  assert.match(title, /autofocus/i);
  assert.match(html, /<p[^>]*id="title-error"[^>]*role="alert"/);
  // The other three typed values are in their fields, whole.
  assert.match(tag(html, /<input[^>]*id="starts"[^>]*>/), /value="2027-01-15T18:30"/);
  assert.equal(unescaped(tag(html, /<input[^>]*id="place"[^>]*>/).match(/value="([^"]*)"/)?.[1] ?? ""), typed.place);
  assert.equal(unescaped(html.match(/<textarea[^>]*id="summary"[^>]*>([^<]*)<\/textarea>/)?.[1] ?? ""), typed.summary);
  for (const id of ["starts", "time_zone", "place", "summary"]) assert.ok(!tag(html, new RegExp(`<(input|select|textarea)[^>]*id="${id}"[^>]*>`)).includes("aria-invalid"), `${id} is marked wrong`);
  // The form that came back can be sent: the token it holds files the event once the title is in.
  const token = tag(html, /<input[^>]*name="token"[^>]*>/).match(/value="([^"]+)"/)?.[1];
  assert.ok(token);
  const { id } = landedOn(await file("count-club", "user_cy", { ...typed, title: "Now with a title", token }), "count-club");
  assert.deepEqual([(await saved(id))?.place, (await saved(id))?.summary], [typed.place, typed.summary]);
  // The form comes back holding the very token it was sent with, unspent by the refusal (evaluator on #41: a newer
  // token handed out after an expired one must survive a later typing slip). So it is one filing: sending it again
  // lands on the same event and makes no second one.
  assert.equal(token, posted.token);
  assert.equal(landedOn(await file("count-club", "user_cy", { ...typed, title: "Now with a title, again", token: posted.token }), "count-club").id, id);
  assert.equal(await eventsOf("org_count"), before + 1);
});

test("every field at fault gets its own message, and the first one takes the focus", async () => {
  const posted = await file("count-club", "user_cy", { title: "", starts: "", place: "p".repeat(201), summary: "fine" });
  assert.equal(posted.status, 400);
  assert.deepEqual(posted.problem?.errors, { title: "Enter a title.", starts: "Enter a date and time.", place: "Shorten the place to 200 characters or fewer. It has 201." });
  const html = await drawForm("count-club", "user_cy", posted.problem);
  assert.equal(alerts(html).length, 3);
  assert.equal(html.match(/autofocus/gi)?.length, 1);
  assert.match(tag(html, /<input[^>]*id="title"[^>]*>/), /autofocus/i);
});

// ---------- The form itself ----------

test('the form has title, when, where, summary and one button, labelled "Propose" or "Publish" by the rule', async () => {
  for (const [slug, userId, button, zone] of [
    ["film-club", "user_zoe", "Propose", "Eastern Time (America/New_York)"],
    ["film-club", "user_ana", "Publish", "Eastern Time (America/New_York)"],
    ["open-club", "user_kai", "Publish", "Eastern Time (America/New_York)"],
    ["print-shop", "user_owen", "Publish", "Eastern Time (America/New_York)"],
    ["tokyo-makers", "user_yuki", "Publish", "Japan Standard Time (Asia/Tokyo)"],
  ] as const) {
    const page = await formPage(slug, userId);
    assert.equal(page.status, 200);
    const html = await draw("routes/new-event.tsx", formPath(slug), page.data);
    // One button in the form and one primary on the whole page, top bar included.
    const buttons = [...main(html).matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    assert.deepEqual(buttons, [button], `${slug} as ${userId}`);
    assert.equal(html.match(/btn-primary/g)?.length, 1, html);
    assert.match(tag(main(html), /<button[^>]*>/), /type="submit"/);
    // Each field has a label that names it.
    const labels = [...html.matchAll(/<label[^>]*for="([^"]*)"[^>]*>(.*?)<\/label>/gs)].map((m) => [m[1], text(m[2]).trim()]);
    assert.deepEqual(labels, [
      ["title", "Title"],
      ["starts", "Date and time"],
      ["time_zone", "Time zone"],
      ["place", "Place (optional)"],
      ["summary", "Summary (optional)"],
    ]);
    // The picker starts on the team's zone and names it the way the public page does.
    assert.equal(text(tag(html, /<option[^>]*selected=""[^>]*>[^<]*<\/option>/)).trim(), zone);
    assert.equal(html.match(/<option[^>]*selected=""/g)?.length, 1);
    // The token is in the form, and nothing is marked wrong on a form nobody has sent.
    assert.match(tag(html, /<input[^>]*name="token"[^>]*>/), new RegExp(`type="hidden"[^>]*value="${page.data.form?.token}"`));
    assert.deepEqual(alerts(html), []);
    assert.ok(!html.includes("aria-invalid"));
  }
});

test("each opening of the form gets its own token", async () => {
  const one = (await formPage("film-club", "user_zoe")).data.form?.token;
  const two = (await formPage("film-club", "user_zoe")).data.form?.token;
  assert.ok(one && two && one !== two);
});

// ---------- Who may propose (docs/plan-fixes.md) ----------

test("where only leads may propose, a member gets a 403 page with no form and no token, and a posted form saves nothing", async () => {
  const tokens = await count(db, "form_tokens");
  const page = await formPage("print-shop", "user_priya");
  assert.equal(page.status, 403);
  assert.equal(page.data.form, null);
  assert.equal(await count(db, "form_tokens"), tokens, "a token was made for a person who may not propose");
  const html = await draw("routes/new-event.tsx", formPath("print-shop"), page.data);
  assert.ok(text(html).includes("Only leads can add events in this team. Ask a lead to add your event."), text(html));
  assert.ok(!main(html).includes("<form") && !main(html).includes("<button") && !html.includes('name="token"'), html);
  assert.ok(!html.includes("btn-primary"), "the page that refuses still offers New event as its main action");
  // The shell is around it: the team's name and the way back.
  assert.ok(text(html).includes("Print Shop") && text(html).includes("Priya Raman"));
  assert.match(html, /<a [^>]*href="\/o\/print-shop"[^>]*>Back to events<\/a>/);

  // A form posted by hand: with no token, with a made-up one, and with a real one made for this very person.
  const access = await accessFor(db, "user_priya", "print-shop");
  assert.ok(access);
  for (const token of ["", "made-up-token", await newFormToken(access)]) {
    const posted = await file("print-shop", "user_priya", { token });
    assert.equal(posted.status, 403, `token ${JSON.stringify(token)}`);
    assert.deepEqual(posted.problem, { kind: "not_allowed" });
  }
  // Even a form with nothing readable in it is refused for who sent it, not for what it says.
  assert.equal((await send("print-shop", "user_priya", "x".repeat(70_000))).status, 403);
  assert.equal(await eventsOf("org_print"), 0);
  assert.equal(await count(db, "history", "organization_id = ?", "org_print"), 0);

  // The lead of the same team files, and it is published at once.
  const { id } = landedOn(await file("print-shop", "user_owen"), "print-shop");
  assert.equal((await saved(id))?.status, "published");
  assert.equal(await eventsOf("org_print"), 1);
});

test("for any policy and any role, the form's outcome is the plan's", () => {
  const policies = fc.oneof(fc.constantFrom("members", "leads", "lead", "everyone", "", null, undefined, 1), fc.string());
  const roles = fc.oneof(fc.constantFrom("lead", "member", "Lead", "leads", "owner", "", null, undefined), fc.string());
  fc.assert(
    fc.property(policies, fc.constantFrom("lead", null), roles, (propose, approve, role) => {
      const organization = { id: "org_x", who_may_propose: propose, who_must_approve: approve } as never;
      const outcome = outcomeFor(organization, { organization_id: "org_x", workos_user_id: "user_x", role } as never);
      // The plan: "members" lets every member file, "leads" only a lead, anything else nobody. What is filed is
      // published at once when a lead files it or when nobody has to approve, and waits for a lead otherwise.
      const allowed = propose === "members" || (propose === "leads" && role === "lead");
      const planned = !allowed ? "refused" : role === "lead" || approve === null ? "published" : "pending_approval";
      assert.equal(outcome, planned);
    }),
    { numRuns: 2000 },
  );
});

// ---------- Time zones (m1-17, the boxes marked 11) ----------

test("19:00 on 20 December 2026 is saved as 2026-12-21T00:00:00Z in New York and 2026-12-20T10:00:00Z in Tokyo (finding 6)", async () => {
  const film = landedOn(await file("film-club", "user_ana", { starts: "2026-12-20T19:00" }), "film-club");
  const tokyo = landedOn(await file("tokyo-makers", "user_yuki", { starts: "2026-12-20T19:00" }), "tokyo-makers");
  const [inNewYork, inTokyo] = [await saved(film.id), await saved(tokyo.id)];
  assert.deepEqual([inNewYork?.starts_at, inNewYork?.time_zone], ["2026-12-21T00:00:00.000Z", "America/New_York"]);
  assert.deepEqual([inTokyo?.starts_at, inTokyo?.time_zone], ["2026-12-20T10:00:00.000Z", "Asia/Tokyo"]);
  // 14 hours apart, and each host view names its own zone.
  assert.equal(Date.parse(inNewYork!.starts_at) - Date.parse(inTokyo!.starts_at), 14 * 60 * 60 * 1000);
  assert.match(text((await hostView("film-club", "user_ana", film.id)).html), /7:00 PM Eastern Time/);
  assert.match(text((await hostView("tokyo-makers", "user_yuki", tokyo.id)).html), /7:00 PM Japan Standard Time/);
});

test("a zone picked in the form is the zone the time is read in and saved with", async () => {
  const { id } = landedOn(await file("film-club", "user_ana", { starts: "2026-12-20T19:00", time_zone: "Asia/Tokyo" }), "film-club");
  const row = await saved(id);
  assert.deepEqual([row?.starts_at, row?.time_zone], ["2026-12-20T10:00:00.000Z", "Asia/Tokyo"]);
});

test("a time the clocks skip, a time that happens twice and a zone nobody knows each return the form with a message", async () => {
  const before = await eventsOf("org_film");
  const cases = [
    [{ starts: "2027-03-14T02:30" }, { starts: "The clocks go forward at that time, so it does not exist on that day. Pick another time." }],
    [{ starts: "2027-11-07T01:30" }, { starts: "The clocks go back at that time, so it happens twice on that day. Pick another time." }],
    [{ starts: "next Friday at seven" }, { starts: "Enter a date and time." }],
    [{ starts: "2027-02-30T10:00" }, { starts: "Enter a date and time." }],
    [{ starts: "2026-12-20T19:00", time_zone: "Mars/Olympus_Mons" }, { time_zone: "Pick a time zone from the list." }],
  ] as const;
  for (const [typed, errors] of cases) {
    const posted = await file("film-club", "user_zoe", typed);
    assert.equal(posted.status, 400, JSON.stringify(typed));
    assert.deepEqual(posted.problem?.errors, errors);
    const html = await drawForm("film-club", "user_zoe", posted.problem);
    assert.deepEqual(alerts(html), Object.values(errors));
    // Everything typed is still there: the time as typed, and the other three fields.
    assert.match(tag(html, /<input[^>]*id="starts"[^>]*>/), new RegExp(`value="${typed.starts}"`));
    assert.match(tag(html, /<input[^>]*id="title"[^>]*>/), /value="Winter screening"/);
    assert.match(tag(html, /<input[^>]*id="place"[^>]*>/), /value="Room 101, Main Hall"/);
    assert.match(html, /<textarea[^>]*>Doors at 6:30\.<\/textarea>/);
    if ("time_zone" in typed) assert.equal(text(tag(html, /<option[^>]*selected=""[^>]*>[^<]*<\/option>/)).trim(), typed.time_zone);
  }
  assert.equal(await eventsOf("org_film"), before);
  // The minute before the skipped hour and the first minute after it are real times, and are saved.
  for (const [starts, instant] of [
    ["2027-03-14T01:59", "2027-03-14T06:59:00.000Z"],
    ["2027-03-14T03:00", "2027-03-14T07:00:00.000Z"],
  ]) {
    const { id } = landedOn(await file("film-club", "user_zoe", { starts }), "film-club");
    assert.equal((await saved(id))?.starts_at, instant);
  }
});

// ---------- Any text (m1-18, the boxes marked 11) ----------

test('"冬の上映会", "Зимний показ", "عرض الشتاء" and "Café ☕ night" are accepted and stored unchanged (finding 5)', async () => {
  for (const title of ["冬の上映会", "Зимний показ", "عرض الشتاء", "Café ☕ night"]) {
    const { id } = landedOn(await file("film-club", "user_ana", { title, place: "講堂 / Зал 2 / القاعة", summary: "" }), "film-club");
    const row = await saved(id);
    assert.ok(Buffer.from(row?.title ?? "").equals(Buffer.from(title)), `${title} was stored as ${row?.title}`);
    assert.equal(row?.place, "講堂 / Зал 2 / القاعة");
    // The host view shows it as typed, in a heading that takes its direction from the text.
    const { html } = await hostView("film-club", "user_ana", id);
    assert.ok(html.includes(`<h1 dir="auto" class="t-title1 wrap-anywhere">${title}</h1>`), tag(html, /<h1[^>]*>[^<]*<\/h1>/));
  }
});

test("a 460-character Japanese summary is accepted: over 1,300 bytes and under the limit", async () => {
  const summary = "冬の上映会のご案内です。".repeat(40).slice(0, 460);
  assert.equal([...summary].length, 460);
  assert.ok(Buffer.byteLength(summary) > 1300, `${Buffer.byteLength(summary)} bytes`);
  const { id } = landedOn(await file("film-club", "user_zoe", { summary }), "film-club");
  assert.equal((await saved(id))?.summary, summary);
});

test("a 5,001-character summary returns the form containing all 5,001 characters and the other three fields", async () => {
  const before = await eventsOf("org_film");
  // Characters of one, two, three and four bytes, and line breaks as a browser sends them.
  const summary = `${"a".repeat(1000)}\r\n${"é".repeat(1000)}\r\n${"冬".repeat(1000)}\r\n${"🎬".repeat(1000)}\r\n${"z".repeat(997)}`;
  const asSeen = summary.replaceAll("\r\n", "\n");
  assert.equal([...asSeen].length, 5001);
  const posted = await file("film-club", "user_zoe", { summary });
  assert.equal(posted.status, 400);
  assert.deepEqual(posted.problem?.errors, { summary: "Shorten the summary to 5,000 characters or fewer. It has 5,001." });
  assert.equal(await eventsOf("org_film"), before);
  const html = await drawForm("film-club", "user_zoe", posted.problem);
  const shown = html.match(/<textarea[^>]*id="summary"[^>]*>([^<]*)<\/textarea>/)?.[1] ?? "";
  assert.equal([...shown].length, 5001);
  assert.equal(shown, asSeen);
  assert.match(tag(html, /<textarea[^>]*id="summary"[^>]*>/), /aria-invalid="true"[^>]*aria-describedby="summary-error"|aria-describedby="summary-error"[^>]*aria-invalid="true"/);
  assert.match(tag(html, /<input[^>]*id="title"[^>]*>/), /value="Winter screening"/);
  assert.match(tag(html, /<input[^>]*id="starts"[^>]*>/), new RegExp(`value="${WHEN}"`));
  assert.match(tag(html, /<input[^>]*id="place"[^>]*>/), /value="Room 101, Main Hall"/);
  assert.deepEqual(alerts(html), ["Shorten the summary to 5,000 characters or fewer. It has 5,001."]);

  // One character fewer is saved: 5,000 characters, of which a thousand are four bytes each.
  const fits = asSeen.slice(0, -1);
  const { id } = landedOn(await file("film-club", "user_zoe", { summary: fits.replaceAll("\n", "\r\n") }), "film-club");
  assert.equal((await saved(id))?.summary, fits);
});

test("the title and the place hold 200 characters as a person sees them, and no more", async () => {
  // 200 characters that are 800 bytes and 400 UTF-16 units: a limit counted in either would refuse them.
  const wide = "🎬".repeat(200);
  const { id } = landedOn(await file("film-club", "user_zoe", { title: wide, place: wide }), "film-club");
  const row = await saved(id);
  assert.equal(row?.title, wide);
  assert.equal(row?.place, wide);
  const over = await file("film-club", "user_zoe", { title: `${wide}!`, place: `${wide}!` });
  assert.equal(over.status, 400);
  assert.deepEqual(over.problem?.errors, { title: "Shorten the title to 200 characters or fewer. It has 201.", place: "Shorten the place to 200 characters or fewer. It has 201." });
  assert.equal(over.problem?.values?.title, `${wide}!`);
});

test("a letter with an accent mark, or a family emoji, counts as one character", async () => {
  // "e" + U+0301 shows as one é but is two code points; the family is five code points joined into one picture.
  for (const one of ["e\u0301", "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}"]) {
    const full = one.repeat(200);
    const { id } = landedOn(await file("film-club", "user_zoe", { title: full, place: full }), "film-club");
    assert.equal((await saved(id))?.title, full);
    const over = await file("film-club", "user_zoe", { title: `${full}${one}` });
    assert.equal(over.status, 400);
    assert.equal(over.problem?.errors?.title, "Shorten the title to 200 characters or fewer. It has 201.");
  }
});

test("a 65 KB body returns 413 with the shell around it", async () => {
  const before = await eventsOf("org_film");
  const { token } = (await formPage("film-club", "user_zoe")).data.form!;
  const body = new URLSearchParams({ ...GOOD, summary: "s".repeat(65 * 1024), token }).toString();
  assert.ok(Buffer.byteLength(body) > 65 * 1024);
  // As a browser sends it, with its length declared, and as a stream that declares none.
  const declared = await send("film-club", "user_zoe", body, { "Content-Length": String(Buffer.byteLength(body)) });
  const bytes = new TextEncoder().encode(body);
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(pulled, pulled + 4096));
      pulled += 4096;
    },
  });
  const streamed = await send("film-club", "user_zoe", stream);
  for (const posted of [declared, streamed]) {
    assert.equal(posted.status, 413);
    assert.deepEqual(posted.problem, { kind: "too_long" });
  }
  // The stream was dropped soon after the limit, not read to its end.
  assert.ok(pulled <= MAX_FORM_BYTES + 3 * 4096, `read ${pulled} bytes of ${bytes.length}`);
  assert.equal(await eventsOf("org_film"), before);

  const html = await drawForm("film-club", "user_zoe", declared.problem);
  const words = text(html);
  assert.ok(words.includes("This form was too long to send. Shorten the summary and send it again."), words);
  // The shell: the team's name, the way to its events, the person's name, Sign out, and the page's heading.
  assert.match(html, /<header[^>]*>.*<span[^>]*>Film Club<\/span>.*<a [^>]*href="\/o\/film-club"[^>]*>Events<\/a>.*<\/header>/s);
  assert.ok(words.includes("Zoë Núñez-Ångström") && words.includes("Sign out"), words);
  assert.match(html, /<h1[^>]*>New event<\/h1>/);
  assert.match(html, /<a [^>]*href="\/o\/film-club\/events\/new"[^>]*>Back to the form<\/a>/);
  assert.ok(!main(html).includes("<form"), "the too-long page still holds the form");

  // A form just under the limit is read, and refused for its summary with everything typed.
  const under = await send("film-club", "user_zoe", new URLSearchParams({ ...GOOD, summary: "s".repeat(60 * 1024), token }).toString());
  assert.equal(under.status, 400);
  assert.equal(under.problem?.values?.summary?.length, 60 * 1024);
});

test("a title that is only spaces or only control characters is rejected", async () => {
  const before = await eventsOf("org_film");
  const blanks = ["\u3164", "\u2800", "\u115F\u1160", "\uFFA0 ", " ", "     ", "\t", "\n", "\r\n", "\u0000", "\u0001\u0002\u0003", "\u007f", "\u0085", " \t \n ", " ", "　", "  ", "​", "‎‏", "﻿", "  "];
  for (const title of blanks) {
    const posted = await file("film-club", "user_zoe", { title });
    assert.equal(posted.status, 400, `title ${JSON.stringify(title)}`);
    assert.deepEqual(posted.problem?.errors, { title: "Enter a title." });
  }
  assert.equal(await eventsOf("org_film"), before);
});

test("a character that turns the text around is taken out of a title, a place and a summary", () => {
  const checked = checkForm(new URLSearchParams({ ...GOOD, title: "Film \u202Eabc", place: "Hall\u2066 B\u2069", summary: "One\u202D\nTwo" }), "America/New_York");
  assert.ok(checked.ok);
  assert.equal(checked.values.title, "Film abc");
  assert.equal(checked.values.place, "Hall B");
  assert.equal(checked.values.summary, "One\nTwo");
  // Only override characters is nothing to see.
  const only = checkForm(new URLSearchParams({ ...GOOD, title: "\u202E\u202D" }), "America/New_York");
  assert.ok(!only.ok && only.errors.title === "Enter a title.");
});

test("for any title, the form's check is the plan's: something to see, within 200 characters", () => {
  // Characters a person cannot see: spaces of every kind, control characters and the ones that draw nothing.
  const unseen = fc.constantFrom(" ", "\t", "\n", "\r", "\u0000", "\u001f", "\u007f", "\u0085", " ", " ", " ", " ", " ", " ", "　", "​", "‍", "‎", "⁠", "﻿", "­");
  const seen = fc.constantFrom("a", "Z", "7", "é", "冬", "Я", "ع", "🎬", "☕", "-", "'", "<", "&");
  const title = fc.array(fc.oneof(unseen, seen), { maxLength: 230 }).map((parts) => parts.join(""));
  fc.assert(
    fc.property(title, (typed) => {
      const checked = checkForm(new URLSearchParams({ ...GOOD, title: typed }), "America/New_York");
      const kept = checked.values.title;
      const hasSomethingToSee = /[aZ7é冬Яع🎬☕\-'<&]/u.test(typed);
      if (!hasSomethingToSee) {
        assert.ok(!checked.ok && checked.errors.title === "Enter a title.", JSON.stringify(typed));
      } else if (characters(kept) > 200) {
        assert.ok(!checked.ok && checked.errors.title?.startsWith("Shorten the title to 200 characters or fewer."), JSON.stringify(typed));
      } else {
        assert.ok(checked.ok, JSON.stringify(typed));
        assert.equal(checked.event.title, kept);
      }
      // What is kept is what was typed, less the space at its ends, with each run of control characters one space.
      assert.equal(kept, typed.replace(/\p{Cc}+/gu, " ").trim());
      // Every character a person can see is kept, in order.
      assert.equal(kept.replace(/[^aZ7é冬Яع🎬☕\-'<&]/gu, ""), typed.replace(/[^aZ7é冬Яع🎬☕\-'<&]/gu, ""));
    }),
    { numRuns: 1500 },
  );
});

test("a summary keeps its line breaks and tabs, however they were sent, and a title or a place is one line", () => {
  const checked = checkForm(new URLSearchParams({ ...GOOD, title: "  Winter\tscreening\r\n(part two)\u0000 ", place: " Room\n101 ", summary: "\r\none\r\ntwo\rthree\n\tfour\u0000\u0007\n\nfive  \r\n" }), "America/New_York");
  assert.ok(checked.ok);
  assert.equal(checked.event.summary, "one\ntwo\nthree\n\tfour\n\nfive");
  assert.equal(checked.event.title, "Winter screening (part two)");
  assert.equal(checked.event.place, "Room 101");
  // A field the form did not send at all is read as empty, and the zone falls back to the team's.
  const bare = checkForm(new URLSearchParams({ title: "Bare", starts: WHEN }), "Asia/Tokyo");
  assert.ok(bare.ok);
  assert.deepEqual(bare.event, { title: "Bare", starts_at: "2026-12-20T10:00:00.000Z", time_zone: "Asia/Tokyo", place: "", summary: "" });
  // A date the store cannot keep is not a date a person meant.
  const far = checkForm(new URLSearchParams({ title: "Far", starts: "9999-12-31T23:59" }), "Pacific/Honolulu");
  assert.ok(!far.ok && far.errors.starts === "Enter a date and time.");
});

test("whatever the form's check lets through, the store saves unchanged", async () => {
  const access = await accessFor(db, "user_cy", "count-club");
  assert.ok(access);
  const anyText = fc.string({ unit: "grapheme", maxLength: 220 });
  await fc.assert(
    fc.asyncProperty(anyText, anyText, fc.string({ unit: "grapheme", maxLength: 300 }), async (title, place, summary) => {
      const form = new URLSearchParams({ title, starts: WHEN, place, summary });
      const checked = checkForm(form, "America/New_York");
      const before = await eventsOf("org_count");
      const posted = await file("count-club", "user_cy", { title, place, summary });
      if (!checked.ok) {
        // The route answers what the check said, and nothing is saved.
        assert.equal(posted.status, 400);
        assert.deepEqual(posted.problem?.errors, checked.errors);
        assert.equal(await eventsOf("org_count"), before);
        return;
      }
      const row = await saved(landedOn(posted, "count-club").id);
      assert.deepEqual([row?.title, row?.place, row?.summary, row?.starts_at], [checked.event.title, checked.event.place, checked.event.summary, "2026-12-21T00:00:00.000Z"]);
    }),
    { numRuns: 40 },
  );
});

// ---------- A form that cannot be sent ----------

test("a form open for more than an hour, or with a token nobody made, is not saved and comes back ready to send again", async () => {
  const before = await eventsOf("org_count");
  const access = await accessFor(db, "user_cy", "count-club");
  assert.ok(access);
  const old = await newFormToken(access, new Date(Date.now() - 61 * 60 * 1000));
  const cases = [
    [old, "This form was open for more than an hour, so it was not sent. Press Propose again to send it."],
    ["a-token-nobody-made", "This form could not be sent. Press Propose again to send it."],
    ["", "This form could not be sent. Press Propose again to send it."],
  ] as const;
  for (const [token, words] of cases) {
    const posted = await file("count-club", "user_cy", { title: "Left open over lunch", token });
    assert.equal(posted.status, 400);
    assert.equal(posted.problem?.kind, "fields");
    assert.equal(posted.problem?.notSent, words);
    assert.deepEqual(posted.problem?.errors, {});
    assert.equal(await eventsOf("org_count"), before);
    // The form comes back with everything typed, the words above the fields, and a new token in place of the old.
    const html = await drawForm("count-club", "user_cy", posted.problem);
    assert.deepEqual(alerts(html), [words]);
    assert.match(tag(html, /<input[^>]*id="title"[^>]*>/), /value="Left open over lunch"/);
    const fresh = posted.problem?.token;
    assert.ok(fresh && fresh !== token);
    assert.match(tag(html, /<input[^>]*name="token"[^>]*>/), new RegExp(`value="${fresh}"`));
  }
  // Pressing the button again sends the new token, and the event is saved once.
  const again = await file("count-club", "user_cy", { title: "Left open over lunch", token: (await file("count-club", "user_cy", { title: "Left open over lunch", token: old })).problem?.token });
  landedOn(again, "count-club");
  assert.equal(await eventsOf("org_count"), before + 1);

  // Another person's token does not file for this one: a lead's token in a member's hands publishes nothing.
  const leads = (await formPage("count-club", "user_cleo")).data.form!.token;
  const borrowed = await file("count-club", "user_cy", { title: "Borrowed token", token: leads });
  assert.equal(borrowed.status, 400);
  assert.equal(await eventsOf("org_count"), before + 1);
});

test("a body that is not a form is answered 400 with the form, and saves nothing", async () => {
  const before = await eventsOf("org_count");
  const posted = await send("count-club", "user_cy", JSON.stringify({ title: "Not a form" }), { "Content-Type": "application/json" });
  assert.equal(posted.status, 400);
  assert.equal(posted.problem?.notSent, "This form could not be read, so nothing was saved. Press Propose again to send it.");
  assert.equal(await eventsOf("org_count"), before);
});

test("readForm reads a body up to its limit and no further", async () => {
  const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request("https://crea.test/x", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } });
  const read = await readForm(post("title=Caf%C3%A9+%E2%98%95&summary=a%0D%0Ab"));
  assert.ok(read instanceof URLSearchParams);
  assert.deepEqual([...read], [["title", "Café ☕"], ["summary", "a\r\nb"]]);
  assert.deepEqual([...((await readForm(post(null))) as URLSearchParams)], []);
  assert.equal(await readForm(post("a=1", { "Content-Type": "multipart/form-data; boundary=x" })), "unreadable");
  assert.equal(await readForm(post("a=1", { "Content-Type": "text/plain" })), "unreadable");
  // A declared length over the limit is refused before a byte is read.
  const unread = post("a=1", { "Content-Length": "999999" });
  assert.equal(await readForm(unread), "too_long");
  assert.equal(unread.bodyUsed, false);
  // For any body and any limit: too long exactly when it has more bytes than the limit, however it is cut up.
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 600 }), fc.integer({ min: 1, max: 400 }), fc.integer({ min: 1, max: 97 }), async (size, limit, chunk) => {
      const bytes = new TextEncoder().encode("a=".padEnd(size, "é")).slice(0, size);
      let at = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (at >= bytes.length) return controller.close();
          controller.enqueue(bytes.slice(at, at + chunk));
          at += chunk;
        },
      });
      const answer = await readForm(new Request("https://crea.test/x", { method: "POST", body: stream, duplex: "half", headers: { "Content-Type": "application/x-www-form-urlencoded" } } as RequestInit), limit);
      assert.equal(answer === "too_long", size > limit, `${size} bytes against a limit of ${limit}`);
    }),
    { numRuns: 300 },
  );
});

// ---------- The host view ----------

const revision = (number: number, state: Revision["state"], title: string): Revision =>
  ({ number, state, based_on: number > 1 ? number - 1 : null, title, starts_at: "2026-12-21T00:00:00.000Z", time_zone: "America/New_York", place: "", summary: "", created_by: "user_zoe", decided_by: null, decided_at: null, created_at: "2026-12-09T12:00:00.000Z" }) as Revision;
const detail = (status: string, created_by: string, published_revision: number | null, revisions: Revision[]): EventDetail => ({ id: "evt", status, published_revision, created_by, created_at: "2026-12-09T12:00:00.000Z", revisions });

test("the host view opens for a lead, for the person who filed, and for any member once published; never for another member before", () => {
  const lead = { workos_user_id: "user_ana", role: "lead" } as const;
  const filer = { workos_user_id: "user_zoe", role: "member" } as const;
  const other = { workos_user_id: "user_mo", role: "member" } as const;
  const pending = detail("pending_approval", "user_zoe", null, [revision(1, "proposed", "First words")]);
  assert.equal(hostViewOf(pending, lead)?.status, "pending_approval");
  assert.equal(hostViewOf(pending, filer)?.revision.title, "First words");
  assert.equal(hostViewOf(pending, other), null);
  const down = detail("taken_down", "user_zoe", 1, [revision(1, "accepted", "First words")]);
  assert.equal(hostViewOf(down, other), null);
  assert.equal(hostViewOf(down, filer)?.status, "taken_down");
  // A published event shows what guests see: the published revision, not a newer one that still waits.
  const changed = detail("published", "user_zoe", 1, [revision(1, "accepted", "Published words"), revision(2, "proposed", "Words still waiting")]);
  for (const viewer of [lead, filer, other]) assert.equal(hostViewOf(changed, viewer)?.revision.title, "Published words");
  // An event with nothing to show, or a published one whose revision is missing, opens for nobody.
  assert.equal(hostViewOf(detail("pending_approval", "user_zoe", null, []), lead), null);
  assert.equal(hostViewOf(detail("published", "user_zoe", 3, [revision(1, "accepted", "x")]), lead), null);
  // A status this release does not know is shown to a lead as such, and to no other member.
  assert.equal(hostViewOf(detail("archived", "user_zoe", null, [revision(1, "proposed", "x")]), lead)?.status, "other");
  assert.equal(hostViewOf(detail("archived", "user_zoe", null, [revision(1, "proposed", "x")]), other), null);
});

test("for any event and any member, the host view opens exactly when the Events page would list it for them", () => {
  const statuses = fc.constantFrom("pending_approval", "published", "taken_down", "archived");
  fc.assert(
    fc.property(statuses, fc.constantFrom("user_zoe", "user_mo", "user_ana"), fc.constantFrom("user_zoe", "user_mo", "user_ana"), fc.constantFrom("lead", "member"), (status, filer, viewer, role) => {
      const event = detail(status, filer, status === "published" || status === "taken_down" ? 1 : null, [revision(1, status === "pending_approval" ? "proposed" : "accepted", "Title")]);
      const view = hostViewOf(event, { workos_user_id: viewer, role } as never);
      const opens = role === "lead" || status === "published" || filer === viewer;
      assert.equal(view !== null, opens, `${status} filed by ${filer}, opened by ${viewer} as ${role}`);
    }),
    { numRuns: 500 },
  );
});

test("the host view answers 404 for another member's proposal, another team's event and an id nobody has", async () => {
  const mine = landedOn(await file("film-club", "user_zoe", { title: "Zoë's own" }), "film-club").id;
  const tokyo = landedOn(await file("tokyo-makers", "user_yuki", { title: "Tokyo open day" }), "tokyo-makers").id;
  // Zoë and a lead open her proposal; Mo, another member, is told there is no such event.
  assert.equal((await hostView("film-club", "user_zoe", mine)).status, 200);
  assert.equal((await hostView("film-club", "user_ana", mine)).status, 200);
  const refused = await hostView("film-club", "user_mo", mine);
  assert.equal(refused.status, 404);
  assert.ok(!refused.html.includes("Zoë"), "the refusal names the event");
  // Tokyo's published event does not open under Film Club's address, even for Film Club's lead.
  assert.equal((await hostView("film-club", "user_ana", tokyo)).status, 404);
  assert.equal((await hostView("tokyo-makers", "user_yuki", tokyo)).status, 200);
  assert.equal((await hostView("film-club", "user_ana", "no-such-event")).status, 404);
  // The same answer whether the event exists or not.
  assert.equal(refused.html, (await hostView("film-club", "user_mo", "no-such-event")).html);
});

test("the status line arrives once, on the landing that follows the filing", async () => {
  const { id } = landedOn(await file("film-club", "user_zoe", { title: "Arrives once", place: "", summary: "" }), "film-club");
  const landing = await hostView("film-club", "user_zoe", id, "?filed=1");
  const later = await hostView("film-club", "user_zoe", id);
  assert.match(tag(landing.html, /<p role="status"[^>]*>/), /class="[^"]*\barrive\b/);
  assert.ok(!/\barrive\b/.test(tag(later.html, /<p role="status"[^>]*>/)));
  assert.match(tag(later.html, /<p role="status"[^>]*>/), /data-status="pending_approval"/);
  // An event with no place and no summary shows its title and time, and no empty block.
  assert.ok(!later.html.includes("<p></p>") && !/<p[^>]*dir="auto"[^>]*><\/p>/.test(later.html), later.html);
  assert.match(later.html, /<time datetime="2026-12-21T00:00:00\.000Z"/i);
});
