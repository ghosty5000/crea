// The two pages `m1-08-membership-gate` adds, through their real route modules: a team's own page at /o/<slug>,
// which shows the real team and person names in the top bar in place of `Your team` and `Your name`, and /teams,
// the short list a person lands on when they belong to several teams. The plan's words decide what is expected.
// Rows are put in place with plain SQL on a real local D1.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { readSession, sessionCookie } from "../app/lib/auth.ts";
import { freshDatabase, memberInsert, organizationInsert, removal } from "./lib/database.ts";
import { asking, bytesOf, cookieFor, DEPLOYED, ORIGIN, pair } from "./lib/people.ts";
import { routeModules } from "./lib/route-modules.ts";
import type { Bindings } from "./lib/route-modules.ts";

const { db, dispose } = await freshDatabase();
const PASSWORD = randomBytes(32).toString("base64url");
const PREVIOUS = randomBytes(32).toString("base64url");
const bindings: Bindings = { DB: db, WORKOS_API_KEY: "not-a-key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: PASSWORD };
const modules = await routeModules(bindings);
test.after(async () => {
  await modules.close();
  await dispose();
});

await db.batch([
  organizationInsert(db, "org_film", "film-club", "Film Club"),
  organizationInsert(db, "org_tokyo", "tokyo-makers", "Tokyo Makers"),
  organizationInsert(db, "org_zine", "zine-circle", "Zine Circle"),
  memberInsert(db, "org_film", "user_ana", "lead", "Ana Ruiz"),
  memberInsert(db, "org_film", "user_sam", "member", "Sam"),
  memberInsert(db, "org_tokyo", "user_yuki", "lead", "Yuki"),
  // Kai is on two teams.
  memberInsert(db, "org_zine", "user_kai", "member", "Kai"),
  memberInsert(db, "org_film", "user_kai", "member", "Kai"),
]);

// What a loader gave: the data and headers of a page, or the Response it threw.
type Given = { data?: Record<string, unknown>; headers: Headers; thrown?: Response };
async function load(file: string, path: string, params: Record<string, string>, cookie?: string): Promise<Given> {
  const { loader } = await modules.load(file);
  assert.ok(loader, `${file} has no loader`);
  try {
    const answer = (await loader({ request: asking(path, cookie), params, context: {} })) as { type?: string; data: Record<string, unknown>; init: ResponseInit | null };
    assert.equal(answer.type, "DataWithResponseInit", `${file} answered ${JSON.stringify(answer)}`);
    return { data: answer.data, headers: new Headers(answer.init?.headers ?? undefined) };
  } catch (thrown) {
    if (!(thrown instanceof Response)) throw thrown;
    return { thrown, headers: thrown.headers };
  }
}

async function page(file: string, loaderData: unknown): Promise<string> {
  const Page = (await modules.load(file)).default as (props: { loaderData: unknown }) => React.ReactNode;
  return renderToString(createElement(MemoryRouter, null, createElement(Page, { loaderData })));
}

const team = (slug: string, cookie?: string) => load("routes/team.tsx", `/o/${slug}`, { slug }, cookie);
const teams = (cookie?: string) => load("routes/teams.tsx", "/teams", {}, cookie);

test("a team's page shows the real team and person names in the top bar, to its lead and to its member", async () => {
  // Film Club has no events here, so the Events page `m1-10-events-home` adds is in its empty state: the lead's
  // approval list is empty and the member has none.
  for (const [userId, name, needsApproval] of [["user_ana", "Ana Ruiz", []], ["user_sam", "Sam", null]] as const) {
    const given = await team("film-club", await cookieFor(userId, PASSWORD));
    assert.deepEqual(given.data, { organization: { name: "Film Club", slug: "film-club" }, member: { name }, needsApproval, yours: [], published: [], noneShown: true });
    assert.deepEqual(given.headers.getSetCookie(), [], "a session the current key opened is handed no new cookie");
    const html = await page("routes/team.tsx", given.data);
    const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    // The top bar's five items, in order, with the real names where the placeholders were.
    const at = ["Film Club", ">Events</a>", ">New event</a>", name, ">Sign out</button>"].map((part) => bar.indexOf(part));
    assert.ok(at.every((i) => i >= 0) && at.every((i, n) => n === 0 || i > at[n - 1]), `the top bar is ${bar}`);
    assert.ok(!html.includes("Your team") && !html.includes("Your name"), "a placeholder name is still on the page");
    assert.match(bar, /href="\/o\/film-club"[^>]*>Events</);
    assert.match(html, /<h1[^>]*>Events<\/h1>/);
  }
  // No cache may keep a page that shows one team to one of its members.
  const { headers } = await modules.load("routes/team.tsx");
  assert.deepEqual(headers?.({}), { "Cache-Control": "private, no-store" });
});

test("a team's page shows a mixed-direction team name and person name in the top bar each in its own dir=\"auto\" span", async () => {
  // People's text goes through UserText (AGENTS.md), so an Arabic name reads right to left in the left-to-right bar.
  const teamName = "نادي السينما Cairo";
  const personName = "ليلى Haddad";
  await db.batch([organizationInsert(db, "org_cairo", "cairo-film", teamName), memberInsert(db, "org_cairo", "user_layla", "lead", personName)]);
  const given = await team("cairo-film", await cookieFor("user_layla", PASSWORD));
  // m1-10 adds the Events lists to the same answer; the bar reads only these two.
  assert.deepEqual({ organization: given.data?.organization, member: given.data?.member }, { organization: { name: teamName, slug: "cairo-film" }, member: { name: personName } });
  const html = await page("routes/team.tsx", given.data);
  const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  const spans = [...bar.matchAll(/<span dir="auto"[^>]*>([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(spans, [teamName, personName], `the top bar is ${bar}`);
});

test("a team's page is the gate's answer for everyone else: one 404 for another team's lead, a removed member and a team that does not exist, and sign-in with no session", async () => {
  await db.batch([memberInsert(db, "org_film", "user_rex", "member", "Rex")]);
  const rex = await cookieFor("user_rex", PASSWORD);
  assert.deepEqual((await team("film-club", rex)).data?.member, { name: "Rex" });
  await db.batch(removal(db, "org_film", "user_rex"));

  const unknown = await team("no-such-team", await cookieFor("user_ana", PASSWORD));
  assert.equal(unknown.thrown?.status, 404);
  const wanted = await bytesOf(unknown.thrown as Response);
  for (const [who, slug, cookie] of [
    ["a Film Club lead at Tokyo Makers", "tokyo-makers", await cookieFor("user_ana", PASSWORD)],
    ["a Tokyo Makers lead at Film Club", "film-club", await cookieFor("user_yuki", PASSWORD)],
    ["a removed member at their own team, on their next click", "film-club", rex],
  ]) {
    const refused = await team(slug, cookie);
    assert.equal(refused.data, undefined, `${who} was shown the page`);
    assert.deepEqual(await bytesOf(refused.thrown as Response), wanted, who);
  }
  const signedOut = await team("film-club");
  assert.deepEqual([signedOut.thrown?.status, signedOut.thrown?.headers.get("Location"), signedOut.thrown?.headers.get("Cache-Control")], [302, "/sign-in", "private, no-store"]);
});

test("during a key change a team's page hands back the session sealed with the current key, and /teams does too", async (t) => {
  bindings.WORKOS_COOKIE_PASSWORD_PREVIOUS = PREVIOUS;
  t.after(() => delete bindings.WORKOS_COOKIE_PASSWORD_PREVIOUS);
  const sealedWithPrevious = async (userId: string) => pair(await sessionCookie({ userId, email: `${userId}@example.com`, sessionId: "s" }, PREVIOUS, new URL(ORIGIN), DEPLOYED));
  const opensWithCurrent = async (given: Given, userId: string, what: string) => {
    const [fresh, ...more] = given.headers.getSetCookie();
    assert.deepEqual(more, [], what);
    assert.match(pair(fresh ?? ""), /^crea-session=v1\.[\w-]+$/, what);
    assert.equal((await readSession(asking("/", pair(fresh)), PASSWORD, DEPLOYED))?.userId, userId, what);
    assert.equal(await readSession(asking("/", pair(fresh)), PREVIOUS, DEPLOYED), null, what);
  };
  const onTeam = await team("film-club", await sealedWithPrevious("user_ana"));
  assert.deepEqual(onTeam.data?.member, { name: "Ana Ruiz" });
  await opensWithCurrent(onTeam, "user_ana", "the team page");

  const list = await teams(await sealedWithPrevious("user_kai"));
  assert.deepEqual(list.data?.teams, [{ slug: "film-club", name: "Film Club" }, { slug: "zine-circle", name: "Zine Circle" }]);
  await opensWithCurrent(list, "user_kai", "the short list");

  // A person on one team is sent on from /teams, and the redirect carries the new cookie as well.
  const sentOn = await teams(await sealedWithPrevious("user_yuki"));
  assert.deepEqual([sentOn.thrown?.status, sentOn.thrown?.headers.get("Location")], [302, "/o/tokyo-makers"]);
  await opensWithCurrent(sentOn, "user_yuki", "the redirect from /teams");
});

test("/teams lists a person's own teams when they are on several, by name, each a link to that team's page", async () => {
  const given = await teams(await cookieFor("user_kai", PASSWORD));
  assert.deepEqual(given.data, { teams: [{ slug: "film-club", name: "Film Club" }, { slug: "zine-circle", name: "Zine Circle" }], email: "user_kai@example.com" });
  const html = await page("routes/teams.tsx", given.data);
  assert.match(html, /<h1[^>]*>Your teams<\/h1>/);
  // Each name is people's text, in its own dir="auto" span (AGENTS.md: people's text goes through UserText).
  const links = [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*><span dir="auto">([^<]+)<\/span><\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(links, [["/o/film-club", "Film Club"], ["/o/zine-circle", "Zine Circle"]]);
  // Nothing of a team the person is not on, and a way to sign out.
  assert.ok(!html.includes("Tokyo Makers") && !html.includes("tokyo-makers"));
  // Who is signed in and Sign out sit in the bar above the page, as on a team's page, and never inside <main>.
  const bar = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  assert.match(bar, />user_kai@example\.com</);
  assert.match(bar, /<form action="\/sign-out" method="post"><button type="submit"[^>]*>Sign out<\/button><\/form>/);
  assert.doesNotMatch(html.slice(html.indexOf("<main")), /<form/);
  assert.doesNotMatch(html, /not on a team/);
  const { headers } = await modules.load("routes/teams.tsx");
  assert.deepEqual(headers?.({}), { "Cache-Control": "private, no-store" });
});

test("/teams sends a person on one team to that team's page, and a signed-out request to /sign-in", async () => {
  for (const [userId, slug] of [["user_ana", "film-club"], ["user_yuki", "tokyo-makers"]]) {
    const sentOn = await teams(await cookieFor(userId, PASSWORD));
    assert.deepEqual([sentOn.thrown?.status, sentOn.thrown?.headers.get("Location"), sentOn.thrown?.headers.get("Cache-Control")], [302, `/o/${slug}`, "private, no-store"]);
    assert.deepEqual(sentOn.headers.getSetCookie(), []);
  }
  for (const cookie of [undefined, "crea-session=not-a-sealed-session", await cookieFor("user_kai", randomBytes(32).toString("base64url"))]) {
    const signedOut = await teams(cookie);
    assert.deepEqual([signedOut.thrown?.status, signedOut.thrown?.headers.get("Location"), signedOut.thrown?.headers.get("Cache-Control")], [302, "/sign-in", "private, no-store"]);
  }
});

test("/teams tells a person on no team so, and names no team", async () => {
  const given = await teams(await cookieFor("user_on_no_team", PASSWORD));
  assert.deepEqual(given.data, { teams: [], email: "user_on_no_team@example.com" });
  const html = await page("routes/teams.tsx", given.data);
  assert.match(html, /You are not on a team yet\./);
  assert.doesNotMatch(html, /<a /);
  for (const name of ["Film Club", "Tokyo Makers", "Zine Circle"]) assert.ok(!html.includes(name));
  assert.match(html, />Sign out<\/button>/);
});

test("the gate's 404 keeps its Cache-Control on the page a browser gets: the root route passes it on, and adds none of its own", async () => {
  // React Router draws a loader's refusal with the root route and asks that route for the page's headers, handing
  // it the refusal's own as errorHeaders. It passes a refusal's cookies on by itself and nothing else.
  const { headers } = await modules.load("root.tsx");
  assert.ok(headers, "app/root.tsx exports no headers");
  const refused = await team("tokyo-makers", await cookieFor("user_ana", PASSWORD));
  assert.equal(refused.thrown?.status, 404);
  assert.deepEqual(headers({ errorHeaders: refused.thrown?.headers }), { "Cache-Control": "private, no-store" });
  // A page that was not refused, and a refusal that names no Cache-Control, get nothing from the root.
  assert.deepEqual(headers({}), {});
  assert.deepEqual(headers({ errorHeaders: new Headers({ "X-Other": "1" }) }), {});
});
