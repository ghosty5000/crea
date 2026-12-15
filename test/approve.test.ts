// Approving an event ("m1-13-approve" in PLAN-m1.md): the host view's Approve button at /o/<slug>/events/<id> and the
// address it posts to, /o/<slug>/events/<id>/approve, through their real route modules on a real local D1. The rows
// are put in place with plain SQL, and what an approval saved is read back with plain SQL, never with the code that
// saved it.
//
// The expected values come from the plan: a lead presses Approve and lands on the public page, which a guest can
// then open; a member sees no button and their POST is refused; a second approve lands on the same public page and
// writes no second history row; a stale revision number is refused with "This changed since you opened it."; and a
// lead of another team who posts to the same address gets "not found" and nothing changes.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { gate } from "../app/lib/gate.ts";
import { approvableRevision, hostViewOf } from "../app/lib/host-view.ts";
import { approve } from "../app/lib/rules.ts";
import type { Membership } from "../app/lib/rules.ts";
import type { EventDetail, Revision } from "../app/lib/store.ts";
import { count, eventInserts, freshDatabase, historyInsert, memberInsert, organizationInsert } from "./lib/database.ts";
import type { EventFixture } from "./lib/database.ts";
import { asking, bytesOf, cookieFor, counting, DEPLOYED } from "./lib/people.ts";
import { routeModules } from "./lib/route-modules.ts";
import type { Bindings } from "./lib/route-modules.ts";

const { db, dispose } = await freshDatabase();
const counted = counting(db);
const PASSWORD = randomBytes(32).toString("base64url");
const bindings: Bindings = { DB: counted.db, WORKOS_API_KEY: "not-a-key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: PASSWORD };
const modules = await routeModules(bindings);
test.after(async () => {
  await modules.close();
  await dispose();
});

const FILM = "org_film";
const TOKYO = "org_tokyo";
await db.batch([
  organizationInsert(db, FILM, "film-club", "Film Club"),
  memberInsert(db, FILM, "user_ana", "lead", "Ana"),
  memberInsert(db, FILM, "user_lee", "lead", "Lee"),
  memberInsert(db, FILM, "user_zoe", "member", "Zoë Núñez-Ångström"),
  memberInsert(db, FILM, "user_mo", "member", "Mo"),
  organizationInsert(db, TOKYO, "tokyo-makers", "Tokyo Makers"),
  memberInsert(db, TOKYO, "user_yuki", "lead", "佐藤 美咲"),
]);

// One event that waits for a lead, as a member's filing leaves it: one proposed revision and one history row.
let made = 0;
async function pending(organizationId: string, title: string, more: Partial<EventFixture> = {}): Promise<string> {
  const id = `approvetest${String(++made).padStart(5, "0")}`;
  await db.batch([
    ...eventInserts(db, { id, organization_id: organizationId, created_by: "user_zoe", status: "pending_approval", revisions: [{ number: 1, state: "proposed", title, created_by: "user_zoe" }], ...more }),
    historyInsert(db, organizationId, id, "proposed", 1, "user_zoe"),
  ]);
  return id;
}

// Everything the database holds about one event, read around the store, as one string two reads can be compared by.
async function rowsOf(id: string): Promise<string> {
  const answers = await db.batch([
    db.prepare("SELECT * FROM events WHERE id = ?").bind(id),
    db.prepare("SELECT * FROM event_revisions WHERE event_id = ? ORDER BY number").bind(id),
    db.prepare("SELECT * FROM history WHERE event_id = ? ORDER BY id").bind(id),
  ]);
  return JSON.stringify(answers.map((answer) => answer.results));
}
type Saved = { status: string; published_revision: number | null; state: string; decided_by: string | null; decided_at: string | null };
const saved = (id: string, revision = 1) =>
  db
    .prepare("SELECT e.status, e.published_revision, r.state, r.decided_by, r.decided_at FROM events e JOIN event_revisions r ON r.event_id = e.id AND r.number = ? WHERE e.id = ?")
    .bind(revision, id)
    .first<Saved>();
const historyOf = async (id: string) => (await db.prepare("SELECT action, revision_number, actor_kind, actor_id FROM history WHERE event_id = ? ORDER BY id").bind(id).all<Record<string, unknown>>()).results.map((row) => `${row.action} ${row.revision_number} by ${row.actor_kind} ${row.actor_id}`);

// ---------- Asking the routes ----------

type Posted = { status: number; location: string | null; cacheControl: string | null; body: string; queries: number };

// Sends the Approve button's form, or any other body, to the approve address as this person.
async function press(slug: string, userId: string | null, id: string, body: BodyInit | null, headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }): Promise<Posted> {
  const module = await modules.load("routes/approve.ts");
  assert.ok(module.action);
  const request = asking(`/o/${slug}/events/${id}/approve`, userId ? await cookieFor(userId, PASSWORD) : undefined, { method: "POST", ...(body === null ? {} : { body, headers }) });
  counted.reset();
  let answer: unknown;
  try {
    answer = await module.action({ request, params: { slug, id }, context: {} });
  } catch (thrown) {
    answer = thrown;
  }
  if (!(answer instanceof Response)) throw answer instanceof Error ? answer : new Error(`the approve address answered ${JSON.stringify(answer)}, not a Response`);
  return { status: answer.status, location: answer.headers.get("Location"), cacheControl: answer.headers.get("Cache-Control"), body: await answer.text(), queries: counted.queries() };
}
const approveAs = (slug: string, userId: string | null, id: string, revision: string | number = 1) => press(slug, userId, id, new URLSearchParams({ revision: String(revision) }).toString());

type HostPage = {
  organization: { name: string; slug: string };
  member: { name: string };
  event: { id: string; status: string; statusWords: string; title: string; place: string; summary: string; approve: number | null };
  justFiled: boolean;
  changed: boolean;
};

// The host view as the server sends it to this person: the page's data and the page drawn from it.
async function hostView(slug: string, userId: string, id: string, query = ""): Promise<{ status: number; data: HostPage | null; html: string }> {
  const module = await modules.load("routes/event.tsx");
  assert.ok(module.loader);
  const path = `/o/${slug}/events/${id}${query}`;
  try {
    const answer = (await module.loader({ request: asking(path, await cookieFor(userId, PASSWORD)), params: { slug, id }, context: {} })) as { data: HostPage; init: { status?: number } | null };
    const Page = module.default as unknown as (props: { loaderData: unknown }) => React.ReactNode;
    const router = createMemoryRouter([{ path: "*", element: createElement(Page, { loaderData: answer.data }) }], { initialEntries: [path] });
    try {
      return { status: answer.init?.status ?? 200, data: answer.data, html: renderToString(createElement(RouterProvider, { router })) };
    } finally {
      router.dispose();
    }
  } catch (thrown) {
    if (!(thrown instanceof Response)) throw thrown;
    return { status: thrown.status, data: null, html: await thrown.text() };
  }
}

// The public page's answer for a request with no cookie.
async function guest(slug: string, id: string): Promise<{ status: number; title: string | null }> {
  const module = await modules.load("routes/public-event.tsx");
  assert.ok(module.loader);
  const answer = (await module.loader({ request: asking(`/o/${slug}/e/${id}`), params: { slug, id }, context: {} })) as { data?: { event: null }; init?: { status?: number } | null; event?: { title: string } | null };
  if (answer.event) return { status: 200, title: answer.event.title };
  return { status: answer.init?.status ?? 200, title: null };
}

// The page under the top bar, which has a form and a button of its own (Sign out).
const main = (html: string) => html.slice(html.indexOf("<main"));
const forms = (html: string) => [...main(html).matchAll(/<form[^>]*>.*?<\/form>/gs)].map((m) => m[0]);
const primaries = (html: string) => [...html.matchAll(/<(a|button)[^>]*class="[^"]*\bbtn-primary\b[^"]*"[^>]*>([^<]*)</g)].map((m) => m[2]);
const alerts = (html: string) => [...html.matchAll(/<p[^>]*role="alert"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]);

const CHANGED = "This changed since you opened it.";

// ---------- The plan's boxes ----------

test("a lead sees, in order, the status line, the details and one Approve button that carries the revision number shown", async () => {
  const id = await pending(FILM, "Winter screening");
  const page = await hostView("film-club", "user_ana", id);
  assert.equal(page.status, 200);
  assert.equal(page.data?.event.approve, 1);
  const html = main(page.html);
  const [status, heading, form] = [html.indexOf('role="status"'), html.indexOf("<h1"), html.indexOf("<form")];
  assert.ok(status !== -1 && status < heading && heading < form, `the status line, the heading and the form sit at ${status}, ${heading}, ${form}`);
  // One form, which posts to this event's approve address with the revision number and one button.
  const [approveForm, ...others] = forms(page.html);
  assert.deepEqual(others, []);
  const opening = approveForm.slice(0, approveForm.indexOf(">") + 1);
  assert.match(opening, /\bmethod="post"/);
  assert.match(opening, new RegExp(`\\baction="/o/film-club/events/${id}/approve"`));
  assert.match(approveForm, /<input type="hidden" name="revision" value="1"\/>/);
  assert.deepEqual([...approveForm.matchAll(/<button[^>]*type="submit"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]), ["Approve"]);
  // Approve is the page's one primary: the top bar's New event stepped down to a plain word.
  assert.deepEqual(primaries(page.html), ["Approve"]);
  assert.deepEqual(alerts(page.html), [], "a plain load says nothing changed");
});

test("the button carries the number of the revision shown, not always 1", async () => {
  // The words were changed once before any lead approved: revision 1 was replaced by revision 2, which waits.
  const id = await pending(FILM, "First words", {
    revisions: [
      { number: 1, state: "replaced", title: "First words", created_by: "user_zoe" },
      { number: 2, state: "proposed", title: "Second words", created_by: "user_zoe" },
    ],
  });
  const page = await hostView("film-club", "user_ana", id);
  assert.equal(page.data?.event.title, "Second words");
  assert.equal(page.data?.event.approve, 2);
  assert.match(forms(page.html)[0], /name="revision" value="2"/);
});

test("a lead presses Approve and lands on the public page, which a guest with no cookie can then open", async () => {
  const id = await pending(FILM, "Spring screening");
  assert.deepEqual(await guest("film-club", id), { status: 404, title: null });
  const pressed = await approveAs("film-club", "user_ana", id);
  assert.deepEqual([pressed.status, pressed.location], [302, `/o/film-club/e/${id}`]);
  assert.equal(pressed.cacheControl, "private, no-store");
  assert.deepEqual(await guest("film-club", id), { status: 200, title: "Spring screening" });
  // The revision is accepted by this lead, the event points at it, and the history gained one accepted row.
  const after = await saved(id);
  assert.deepEqual([after?.status, after?.published_revision, after?.state, after?.decided_by], ["published", 1, "accepted", "user_ana"]);
  assert.ok(after?.decided_at);
  assert.deepEqual(await historyOf(id), ["proposed 1 by person user_zoe", "accepted 1 by person user_ana"]);
  // The host view now says Published, links to the public page and offers nothing more to approve.
  const page = await hostView("film-club", "user_ana", id);
  assert.equal(page.data?.event.status, "published");
  assert.equal(page.data?.event.approve, null);
  assert.deepEqual(forms(page.html), []);
});

test("a member sees no Approve button, and their POST is refused", async () => {
  const id = await pending(FILM, "Zoë's own proposal");
  // The member who filed it opens the host view: no form, no button, and New event stays the bar's primary.
  const page = await hostView("film-club", "user_zoe", id);
  assert.equal(page.status, 200);
  assert.equal(page.data?.event.approve, null);
  assert.deepEqual(forms(page.html), []);
  assert.ok(!main(page.html).includes("Approve"), main(page.html));
  assert.deepEqual(primaries(page.html), ["New event"]);
  // The same POST the button would send, by hand, as the filer and as another member.
  const before = await rowsOf(id);
  for (const member of ["user_zoe", "user_mo"]) {
    const refused = await approveAs("film-club", member, id);
    assert.deepEqual([refused.status, refused.location, refused.body], [403, null, ""], `${member} was answered ${refused.status}`);
    assert.equal(refused.cacheControl, "private, no-store");
    // The gate's one read of the membership row and nothing more: the event is never looked for.
    assert.equal(refused.queries, 1);
  }
  assert.equal(await rowsOf(id), before, "a member's POST changed the event");
  assert.deepEqual(await guest("film-club", id), { status: 404, title: null });
  // The same answer for an event nobody has, so a member learns nothing about events they may not open.
  const missing = await approveAs("film-club", "user_mo", "nosucheventid000");
  assert.deepEqual([missing.status, missing.body, missing.queries], [403, "", 1]);
});

test("a second approve redirects to the same public page and writes no second history row", async () => {
  const id = await pending(FILM, "Pressed twice");
  const first = await approveAs("film-club", "user_ana", id);
  const once = await rowsOf(id);
  const second = await approveAs("film-club", "user_ana", id);
  assert.deepEqual([second.status, second.location], [first.status, first.location]);
  assert.deepEqual([second.status, second.location], [302, `/o/film-club/e/${id}`]);
  assert.equal(await rowsOf(id), once, "the second approve changed a row");
  assert.equal(await count(db, "history", "event_id = ? AND action = 'accepted'", id), 1);
  // Another lead of the team who presses after the first lands there too, and the first lead stays the approver.
  const other = await approveAs("film-club", "user_lee", id);
  assert.deepEqual([other.status, other.location], [302, `/o/film-club/e/${id}`]);
  assert.equal(await rowsOf(id), once);
  assert.equal((await saved(id))?.decided_by, "user_ana");
});

test('a stale revision number is refused with "This changed since you opened it."', async () => {
  // The lead's page showed revision 1. Before they pressed, the words changed: revision 1 was replaced by revision 2.
  const id = await pending(FILM, "Words the lead read");
  assert.equal((await hostView("film-club", "user_ana", id)).data?.event.approve, 1);
  await db.batch([
    db.prepare("UPDATE event_revisions SET state = 'replaced' WHERE event_id = ? AND number = 1").bind(id),
    db
      .prepare(
        `INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at, created_at)
         SELECT organization_id, event_id, 2, 'proposed', NULL, 'Words nobody has approved', starts_at, time_zone, place, summary, created_by, NULL, NULL, created_at FROM event_revisions WHERE event_id = ? AND number = 1`,
      )
      .bind(id),
  ]);
  const before = await rowsOf(id);
  const pressed = await approveAs("film-club", "user_ana", id, 1);
  // Nothing was approved: no row changed, and a guest still gets nothing.
  assert.equal(await rowsOf(id), before, "a stale approve changed the event");
  assert.deepEqual(await guest("film-club", id), { status: 404, title: null });
  // The lead is sent back to the event, which says what happened and shows the event as it is now.
  assert.deepEqual([pressed.status, pressed.location], [302, `/o/film-club/events/${id}?changed=1`]);
  const again = await hostView("film-club", "user_ana", id, "?changed=1");
  assert.equal(again.status, 200);
  assert.equal(again.data?.changed, true);
  assert.deepEqual(alerts(again.html), [CHANGED]);
  assert.equal(again.data?.event.title, "Words nobody has approved");
  // The message comes before the status line, and the button now carries the new revision's number.
  assert.ok(main(again.html).indexOf(CHANGED) < main(again.html).indexOf('role="status"'));
  assert.equal(again.data?.event.approve, 2);
  assert.match(forms(again.html)[0], /name="revision" value="2"/);
  // Approving what the page now shows works.
  const second = await approveAs("film-club", "user_ana", id, 2);
  assert.deepEqual([second.status, second.location], [302, `/o/film-club/e/${id}`]);
  assert.deepEqual(await guest("film-club", id), { status: 200, title: "Words nobody has approved" });
});

test("an event the operator took down while the lead's page was open is not brought back: the lead is told it changed and gets no button", async () => {
  const id = await pending(FILM, "Taken down meanwhile");
  await db.prepare("UPDATE events SET status = 'taken_down' WHERE id = ?").bind(id).run();
  const before = await rowsOf(id);
  const pressed = await approveAs("film-club", "user_ana", id);
  assert.deepEqual([pressed.status, pressed.location], [302, `/o/film-club/events/${id}?changed=1`]);
  assert.equal(await rowsOf(id), before);
  const again = await hostView("film-club", "user_ana", id, "?changed=1");
  assert.deepEqual(alerts(again.html), [CHANGED]);
  assert.equal(again.data?.event.status, "taken_down");
  assert.equal(again.data?.event.approve, null);
  assert.deepEqual(forms(again.html), []);
});

test('a lead of another team who posts to the same address gets "not found" and nothing changes', async () => {
  const id = await pending(FILM, "Film Club's secret plan");
  const theirs = await pending(TOKYO, "Tokyo's secret plan");
  const before = [await rowsOf(id), await rowsOf(theirs)];
  const gate404 = await gate(asking("/o/no-such-team", await cookieFor("user_ana", PASSWORD)), "no-such-team", bindings, DEPLOYED).then(
    () => assert.fail("the gate let a lead into a team that does not exist"),
    (thrown: Response) => bytesOf(thrown),
  );
  const module = await modules.load("routes/approve.ts");
  assert.ok(module.action);
  const post = async (slug: string, userId: string, eventId: string) => {
    const request = asking(`/o/${slug}/events/${eventId}/approve`, await cookieFor(userId, PASSWORD), { method: "POST", body: "revision=1", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    return Promise.resolve(module.action?.({ request, params: { slug, id: eventId }, context: {} })).then(
      (answer) => assert.fail(`the approve address answered ${JSON.stringify(answer)}`),
      (thrown: Response) => bytesOf(thrown),
    );
  };
  // Tokyo's lead at Film Club's address: the gate's own 404, byte for byte.
  assert.deepEqual(await post("film-club", "user_yuki", id), gate404);
  // Tokyo's lead under their own team's address, with Film Club's event id: the same 404, as for an id nobody has.
  assert.deepEqual(await post("tokyo-makers", "user_yuki", id), gate404);
  assert.deepEqual(await post("tokyo-makers", "user_yuki", "nosucheventid000"), gate404);
  // And Film Club's lead cannot approve Tokyo's event from Film Club's address.
  assert.deepEqual(await post("film-club", "user_ana", theirs), gate404);
  assert.deepEqual([await rowsOf(id), await rowsOf(theirs)], before, "a POST from another team changed an event");
  for (const [slug, eventId] of [["film-club", id], ["tokyo-makers", theirs]]) assert.deepEqual(await guest(slug, eventId), { status: 404, title: null });
  // A request with no session is sent to sign in before the database is asked anything.
  const signedOut = await press("film-club", null, id, "revision=1");
  assert.deepEqual([signedOut.status, signedOut.location, signedOut.queries], [302, "/sign-in", 0]);
  assert.equal(await rowsOf(id), before[0]);
});

test("a POST that names no revision the event has is not found, and approves nothing", async () => {
  const id = await pending(FILM, "Posted by hand");
  const before = await rowsOf(id);
  const form = { "Content-Type": "application/x-www-form-urlencoded" };
  const sends: [string, BodyInit | null, Record<string, string>?][] = [
    ["no body", null],
    ["no revision field", "event=1", form],
    ["an empty revision", "revision=", form],
    ["a revision the event does not have", "revision=2", form],
    ["revision 0", "revision=0", form],
    ["a negative revision", "revision=-1", form],
    ["a revision with a fraction", "revision=1.0", form],
    ["a revision in another notation", "revision=1e0", form],
    // Evaluator on #42: the pattern must be pinned to digits from 1 with nothing around them.
    ["a revision with a leading zero", "revision=01", form],
    ["a revision with a line break after it", "revision=1%0A", form],
    ["a revision with a space before it", "revision=+1", form],
    ["a revision with a sign", "revision=%2B1", form],
    ["a revision that is not a number", "revision=first", form],
    ["a number too long to be a revision", "revision=1000000000", form],
    ["a body that is not a form", JSON.stringify({ revision: 1 }), { "Content-Type": "application/json" }],
    ["a form too long to read", `revision=1&padding=${"a".repeat(65 * 1024)}`, form],
  ];
  for (const [what, body, headers] of sends) {
    const answered = await press("film-club", "user_ana", id, body, headers);
    assert.deepEqual([answered.status, answered.location, answered.body], [404, null, ""], `${what} was answered ${answered.status}`);
    assert.equal(answered.cacheControl, "private, no-store");
  }
  assert.equal(await rowsOf(id), before, "a POST with no good revision changed the event");
  // The revision number in the address is not read: only the form's counts.
  const module = await modules.load("routes/approve.ts");
  const request = asking(`/o/film-club/events/${id}/approve?revision=1`, await cookieFor("user_ana", PASSWORD), { method: "POST" });
  const inQuery = (await Promise.resolve(module.action?.({ request, params: { slug: "film-club", id }, context: {} })).catch((thrown: unknown) => thrown)) as Response;
  assert.equal(inQuery.status, 404);
  assert.equal(await rowsOf(id), before);
});

test("opening the approve address sends a member of the team to the event's host view, and anyone else to the gate's answer", async () => {
  const id = await pending(FILM, "Opened, not pressed");
  const before = await rowsOf(id);
  const module = await modules.load("routes/approve.ts");
  assert.ok(module.loader);
  const open = async (userId: string | null) => {
    const request = asking(`/o/film-club/events/${id}/approve`, userId ? await cookieFor(userId, PASSWORD) : undefined);
    return (await Promise.resolve(module.loader?.({ request, params: { slug: "film-club", id }, context: {} })).catch((thrown: unknown) => thrown)) as Response;
  };
  for (const member of ["user_ana", "user_zoe"]) {
    const answer = await open(member);
    assert.deepEqual([answer.status, answer.headers.get("Location"), answer.headers.get("Cache-Control")], [302, `/o/film-club/events/${id}`, "private, no-store"]);
  }
  assert.equal((await open("user_yuki")).status, 404);
  assert.equal((await open(null)).headers.get("Location"), "/sign-in");
  assert.equal(await rowsOf(id), before, "opening the approve address changed the event");
});

// ---------- The button follows the publish rule ----------

const revision = (number: number, state: string, based_on: number | null = null): Revision => ({ number, state, based_on, title: "Title", starts_at: "2026-12-21T00:00:00.000Z", time_zone: "America/New_York", place: "", summary: "", created_by: "user_zoe", decided_by: state === "accepted" ? "user_ana" : null, decided_at: null, created_at: "2026-12-09T12:00:00.000Z" });
const detail = (status: string, published_revision: number | null, revisions: Revision[]): EventDetail => ({ id: "evt", status, published_revision, created_by: "user_zoe", created_at: "2026-12-09T12:00:00.000Z", revisions });
const lead: Membership = { workos_user_id: "user_ana", organization_id: FILM, role: "lead" };
const member: Membership = { workos_user_id: "user_zoe", organization_id: FILM, role: "member" };

function buttonFor(event: EventDetail, viewer: Membership): number | null | "no page" {
  const view = hostViewOf(event, viewer);
  return view ? approvableRevision(event, view, viewer) : "no page";
}

test("the button is offered to a lead for a revision that waits, and to nobody for anything else", () => {
  const waiting = detail("pending_approval", null, [revision(1, "proposed")]);
  assert.equal(buttonFor(waiting, lead), 1);
  assert.equal(buttonFor(waiting, member), null);
  // Published: the page shows the published revision, which is already approved.
  assert.equal(buttonFor(detail("published", 1, [revision(1, "accepted")]), lead), null);
  // Published with newer words waiting: the page shows the published words, so it offers no button for words it does not show.
  assert.equal(buttonFor(detail("published", 1, [revision(1, "accepted"), revision(2, "proposed", 1)]), lead), null);
  // Taken down, a status this release does not know, and a newest revision a lead declined: nothing to approve.
  assert.equal(buttonFor(detail("taken_down", null, [revision(1, "proposed")]), lead), null);
  assert.equal(buttonFor(detail("archived", null, [revision(1, "proposed")]), lead), null);
  assert.equal(buttonFor(detail("pending_approval", null, [revision(1, "declined")]), lead), null);
  // A member with no organization is no lead of this one.
  assert.equal(buttonFor(waiting, { ...lead, organization_id: "" }), null);
});

test("for any event and any member, the page offers Approve exactly when the publish rule would accept the revision shown as new", () => {
  const statuses = fc.constantFrom("pending_approval", "published", "taken_down", "archived");
  const states = fc.constantFrom("proposed", "accepted", "declined", "replaced", "withdrawn");
  fc.assert(
    fc.property(statuses, states, states, fc.constantFrom(null, 1, 2), fc.constantFrom(null, 1), fc.constantFrom("lead", "member"), fc.boolean(), (status, first, second, published, basedOn, role, two) => {
      const revisions = two ? [revision(1, first), revision(2, second, basedOn)] : [revision(1, first)];
      const event = detail(status, published, revisions);
      const viewer: Membership = { workos_user_id: role === "lead" ? "user_ana" : "user_zoe", organization_id: FILM, role: role as Membership["role"] };
      const view = hostViewOf(event, viewer);
      if (!view) return;
      const decision = approve({ organization_id: FILM, status, published_revision: published }, view.revision, viewer);
      const expected = "refused" in decision || decision.replay ? null : view.revision.number;
      assert.equal(approvableRevision(event, view, viewer), expected);
      // And never to a member, never on an event that is not waiting or published, never for a revision that is not proposed.
      if (expected !== null) assert.ok(role === "lead" && ["pending_approval", "published"].includes(status) && view.revision.state === "proposed");
    }),
    { numRuns: 2000 },
  );
});
