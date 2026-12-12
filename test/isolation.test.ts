// Teams stay apart on every page (STACK.md hard limit 5; "m1-08-membership-gate" in PLAN-m1.md, findings 2 and 3).
// This is the test to trust. It reads the route list from app/routes.ts by running that file, so a route added
// later is covered without an edit here, however the list is written.
//
// Every route that can answer an address under /o/ is one of two kinds.
//   * A signed-in route. Each of its loader and action must call the gate (app/lib/gate.ts) before anything else.
//     The real module is loaded and asked, as another team's lead, as a removed member, as a person on no team and
//     for a team that does not exist. Each must get the gate's own 404, byte for byte, after exactly one query, the
//     gate's read of the membership row. A request with no session must be sent to /sign-in with no query at all.
//     A route with no loader fails, because nothing would stand in front of its page.
//     Getting past the gate is not the end of it. The team's own lead and member then ask each loader and action
//     for another team's event, by its id in the address and by its id sent along in the query and the form, in both
//     and in each alone. The answer must be the one an event that does not exist gets, must hold nothing of the
//     other team, and must leave the other team's rows as they were.
//   * A guest route, which GUEST_ROUTES below names. It is checked the other way: it answers the same with and
//     without a session cookie, whoever the cookie is for, and its module uses nothing of the store but publicEvent
//     and nothing that reads a session. A guest route whose whole path is `*`, the catch-all, uses nothing of the
//     store at all and answers everyone a 404 without a query.
// A route with a segment that may be left out is asked with it and without it.
// Adding a route to GUEST_ROUTES is a change to this file, so review sees it.
//
// The checker is tested first, on made-up routes that each break one rule, so a pass on the real routes means
// something. The rows are put in place with plain SQL on a real local D1.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { index, layout, prefix, route } from "@react-router/dev/routes";
import ts from "typescript";
import { gate } from "../app/lib/gate.ts";
import { eventFor, publicEvent, teamsFor } from "../app/lib/store.ts";
import { changeInsert, eventInserts, freshDatabase, memberInsert, organizationInsert, removal } from "./lib/database.ts";
import { asking, bytesOf, cookieFor, counting, DEPLOYED } from "./lib/people.ts";
import type { Bytes } from "./lib/people.ts";
import { repo, routeModules } from "./lib/route-modules.ts";
import type { Bindings, RouteModule } from "./lib/route-modules.ts";

// The routes under /o/ that need no session, each written as its whole path in app/routes.ts. Keep this list short.
// A route named here that app/routes.ts does not have yet is passed over, and checked from the day it is added:
// `m1-12-public-page` adds the public event page in a PR built beside this one.
const GUEST_ROUTES = ["o/:slug/e/:id"];

// ---------- Reading the route list ----------

// A route as @react-router/dev's route(), index(), layout() and prefix() make it.
type Entry = { file: string; path?: string; index?: boolean; children?: Entry[] };
// A route with its whole path, and the whole paths of the routes inside it.
type Listed = { file: string; pattern: string; reaches: string[] };

function listed(entries: Entry[], parent: string[] = []): Listed[] {
  return entries.flatMap((entry) => {
    const own = [...parent, ...(entry.path ?? "").split("/").filter(Boolean)];
    const inside = listed(entry.children ?? [], own);
    return [{ file: entry.file, pattern: own.join("/"), reaches: [own.join("/"), ...inside.flatMap((r) => r.reaches)] }, ...inside];
  });
}

// Whether a path can answer an address that starts with /o/. React Router matches a fixed segment in any letter
// case, a `:name` or `*` segment matches anything, and a segment ending in `?` may be left out.
function answersUnderO(pattern: string): boolean {
  for (const segment of pattern.split("/").filter(Boolean)) {
    const optional = segment.endsWith("?");
    const name = optional ? segment.slice(0, -1) : segment;
    if (name.toLowerCase() === "o" || name.startsWith(":") || name === "*") return true;
    if (!optional) return false;
  }
  return false;
}

// A route's module runs for an address under /o/ when its own path can answer one, or a route inside it can: a
// layout's loader runs for every page it wraps.
const underO = (r: Listed) => r.reaches.some(answersUnderO);

// Every path a pattern stands for: one for each way of keeping or leaving out its segments that end in `?`, written
// without the `?`. The path that keeps them all comes first.
function spellings(pattern: string): string[] {
  let paths: string[][] = [[]];
  for (const segment of pattern.split("/").filter(Boolean)) {
    paths = segment.endsWith("?") ? [...paths.map((path) => [...path, segment.slice(0, -1)]), ...paths] : paths.map((path) => [...path, segment]);
  }
  return [...new Set(paths.map((path) => path.join("/")))];
}

// The paths a route is asked at: the one that keeps every segment, and each shorter one that is under /o/. A loader
// that looks at the address only when `preview` leads it would otherwise never be asked at /o/<slug> itself.
function askedAt(pattern: string): string[] {
  const [whole, ...shorter] = spellings(pattern);
  return [whole, ...shorter.filter(answersUnderO)];
}

// An address the route answers, with `slug` where the team goes and `id` in every other open segment, and the
// params React Router would hand its loader. A route that starts with an open segment is asked as /o/....
function addressOf(pattern: string, slug: string, id: string): { path: string; params: Record<string, string> } {
  const params: Record<string, string> = {};
  const parts: string[] = [];
  let before = "";
  for (const [i, segment] of pattern.split("/").filter(Boolean).entries()) {
    const name = segment.endsWith("?") ? segment.slice(0, -1) : segment;
    let value = name;
    if (name === "*") {
      value = i === 0 ? `o/${slug}/${id}` : id;
      params["*"] = value;
    } else if (name.startsWith(":")) {
      value = i === 0 ? "o" : before.toLowerCase() === "o" || name === ":slug" ? slug : id;
      params[name.slice(1)] = value;
    }
    parts.push(value);
    before = value;
  }
  return { path: `/${parts.join("/")}`, params };
}

// ---------- The made-up teams every check runs against ----------

const { db, dispose } = await freshDatabase();
const counted = counting(db);
// Made new on every run, so this file holds no cookie password a deployed build would accept.
const bindings: Bindings = { DB: counted.db, WORKOS_API_KEY: "not-a-key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: randomBytes(32).toString("base64url") };
const modules = await routeModules(bindings);
test.after(async () => {
  await modules.close();
  await dispose();
});

const FILM = { id: "org_film", slug: "film-club" };
const TOKYO = { id: "org_tokyo", slug: "tokyo-makers" };
const PUBLISHED = "publishedevent01";
const revision = (title: string, state: string) => [{ number: 1, state, title }];
await db.batch([
  organizationInsert(db, FILM.id, FILM.slug, "Film Club"),
  organizationInsert(db, TOKYO.id, TOKYO.slug, "Tokyo Makers"),
  memberInsert(db, FILM.id, "user_ana", "lead", "Ana"),
  memberInsert(db, FILM.id, "user_sam", "member", "Sam"),
  memberInsert(db, TOKYO.id, "user_yuki", "lead", "Yuki"),
  // Rex was a Film Club member until the operator removed him.
  memberInsert(db, FILM.id, "user_rex", "member", "Rex"),
  changeInsert(db, FILM.id, "user_rex", "added", "member"),
  ...removal(db, FILM.id, "user_rex"),
  ...eventInserts(db, { id: PUBLISHED, organization_id: FILM.id, status: "published", published_revision: 1, revisions: revision("Winter screening", "accepted") }),
  ...eventInserts(db, { id: "pendingevent0001", organization_id: FILM.id, status: "pending_approval", revisions: revision("Film Club's secret plan", "proposed") }),
  ...eventInserts(db, { id: "tokyopublished01", organization_id: TOKYO.id, created_by: "user_yuki", status: "published", published_revision: 1, revisions: revision("Solder night", "accepted") }),
  ...eventInserts(db, { id: "tokyopending0001", organization_id: TOKYO.id, created_by: "user_yuki", status: "pending_approval", revisions: revision("Tokyo's secret plan", "proposed") }),
]);

const cookies = {
  ana: await cookieFor("user_ana", bindings.WORKOS_COOKIE_PASSWORD),
  sam: await cookieFor("user_sam", bindings.WORKOS_COOKIE_PASSWORD),
  yuki: await cookieFor("user_yuki", bindings.WORKOS_COOKIE_PASSWORD),
  rex: await cookieFor("user_rex", bindings.WORKOS_COOKIE_PASSWORD),
  nobody: await cookieFor("user_nobody", bindings.WORKOS_COOKIE_PASSWORD),
};

// The gate's own 404, which every refusal must equal.
const GATE_404: Bytes = await gate(asking("/o/no-such-team", cookies.ana), "no-such-team", bindings, DEPLOYED).then(
  () => assert.fail("the gate let a lead into a team that does not exist"),
  (thrown: Response) => bytesOf(thrown),
);

// ---------- Asking one handler of one route ----------

type Handler = NonNullable<RouteModule["loader"]>;
// What a handler gave back or threw, and how many queries it made on the way.
type Asked = { answer: unknown; queries: number };

// Where a request carries what it sends along: in the query and the form, or in one of them alone. A handler that
// reads the form only when the query is silent is reached by the last and by no other.
type Via = "both" | "query" | "form";
// A GET has no form, so it has one way. Any other method has all three.
const viasOf = (method: string): Via[] => (method === "GET" ? ["both"] : ["both", "query", "form"]);
const saidOf = (via: Via) => (via === "both" ? "" : ` in the ${via} alone`);

async function ask(handler: Handler, method: string, path: string, params: Record<string, string>, cookie?: string, smuggled: Record<string, string> = {}, via: Via = "both"): Promise<Asked> {
  // What a request might carry to talk a page into another team: the asker's own team in the query and the form.
  const query = new URLSearchParams(via === "form" ? {} : smuggled).toString();
  const body = method === "GET" ? {} : { body: new URLSearchParams(via === "query" ? {} : smuggled), headers: { "Content-Type": "application/x-www-form-urlencoded" } };
  const request = asking(`${path}${query ? `?${query}` : ""}`, cookie, { method, ...body });
  counted.reset();
  let answer: unknown;
  try {
    answer = await handler({ request, params: { ...params }, context: {} });
  } catch (thrown) {
    answer = thrown;
  }
  return { answer, queries: counted.queries() };
}

// An answer in a shape two answers can be compared in. React Router's data() is an object with `data` and `init`.
async function shapeOf(answer: unknown): Promise<unknown> {
  if (answer instanceof Response) return { response: await bytesOf(answer) };
  if (answer instanceof Error) return { error: `${answer.name}: ${answer.message}` };
  if (typeof answer === "object" && answer !== null && (answer as { type?: unknown }).type === "DataWithResponseInit") {
    const { data, init } = answer as { data: unknown; init: ResponseInit | null };
    return { data: JSON.parse(JSON.stringify(data ?? null)), status: init?.status ?? 200, headers: [...new Headers(init?.headers ?? undefined)] };
  }
  return { data: JSON.parse(JSON.stringify(answer ?? null)) };
}

const sketch = async (answer: unknown) => (answer instanceof Response ? `a ${answer.status}${answer.headers.get("Location") ? ` to ${answer.headers.get("Location")}` : ""}` : JSON.stringify(await shapeOf(answer)).slice(0, 160));

// ---------- A team's own member who asks for another team's event ----------

// The second team's events, which no page of the first team may show or change, and ids no team has.
const FOREIGN_EVENTS = ["tokyopublished01", "tokyopending0001"];
const MISSING_EVENTS = ["nosucheventid000", "nosucheventid001"];
// Words only the second team's rows hold. An event's id is not one of them: the request itself carries it.
const FOREIGN_WORDS = [TOKYO.id, TOKYO.slug, "Tokyo Makers", "Solder night", "Tokyo's secret plan", "user_yuki", "Yuki"];
// The names a request might give an event's id in its query or its form.
const sendingAlong = (id: string) => ({ id, event: id, event_id: id, eventId: id });

// An answer as plain values, so it can be searched for words and compared leaf by leaf. A Response's body is its
// text, or the values it holds when the text is JSON: a body read as one string would be one leaf, and a form token
// that is new in every answer would then hide a `found` beside it that tells one team what another has.
async function plainOf(answer: unknown): Promise<unknown> {
  if (!(answer instanceof Response)) return shapeOf(answer);
  const { body, ...rest } = await bytesOf(answer);
  const text = Buffer.from(body, "base64").toString("utf8");
  let held: unknown = text;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) held = parsed;
  } catch {}
  return { response: { ...rest, body: held } };
}

// Every leaf of a plain value by its path, with `id` taken out of each string, so an answer that only repeats the
// id it was asked for reads the same for every id.
function leaves(value: unknown, id: string, path = "", into = new Map<string, unknown>()): Map<string, unknown> {
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value);
    if (entries.length === 0) into.set(path, Array.isArray(value) ? "[]" : "{}");
    for (const [key, inner] of entries) leaves(inner, id, `${path}/${key}`, into);
  } else into.set(path, typeof value === "string" ? value.replaceAll(id, "<id>").replaceAll(encodeURIComponent(id), "<id>") : value);
  return into;
}

// Whether `foreign`, the answer for another team's event, is the answer an event that does not exist gets. The two
// answers for two ids that do not exist say what that is. Where those two differ from each other, as a page that
// hands out a new form token each time does, that leaf says nothing and is passed over; every other leaf must match.
function sameAsMissing(foreign: Map<string, unknown>, missing: [Map<string, unknown>, Map<string, unknown>]): boolean {
  const [first, second] = missing;
  const paths = new Set([...foreign.keys(), ...first.keys(), ...second.keys()]);
  for (const path of paths) {
    const steady = first.has(path) === second.has(path) && isDeepStrictEqual(first.get(path), second.get(path));
    if (steady && !(foreign.has(path) === first.has(path) && isDeepStrictEqual(foreign.get(path), first.get(path)))) return false;
  }
  return true;
}

// Every row the second team has, in every table that names an organization, read around the counted handle.
const ORGANIZATION_TABLES = (await db.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'organization_id' ORDER BY m.name").all<{ name: string }>()).results.map((row) => row.name);
assert.ok(["events", "event_revisions", "history", "memberships"].every((table) => ORGANIZATION_TABLES.includes(table)), `the tables that name an organization were not found: ${ORGANIZATION_TABLES.join(", ")}`);
async function foreignRows(): Promise<string> {
  const answers = await db.batch([
    db.prepare("SELECT * FROM organizations WHERE id = ?").bind(TOKYO.id),
    ...ORGANIZATION_TABLES.map((table) => db.prepare(`SELECT * FROM "${table}" WHERE organization_id = ? ORDER BY rowid`).bind(TOKYO.id)),
  ]);
  return JSON.stringify(answers.map((answer) => answer.results));
}

// What goes wrong when the team's own lead and member ask `handler` for the second team's events.
async function foreignEventProblems(where: string, name: string, handler: Handler, method: string, pattern: string): Promise<string[]> {
  const problems: string[] = [];
  const ways: { how: string; via?: Via; request: (id: string) => { path: string; params: Record<string, string>; smuggled?: Record<string, string> } }[] = [
    { how: "who asked for another team's event", request: (id) => addressOf(pattern, FILM.slug, id) },
    // In the query and the form, then in each alone.
    ...viasOf(method).map((via) => ({ how: `who sent another team's event along${saidOf(via)}`, via, request: (id: string) => ({ ...addressOf(pattern, FILM.slug, PUBLISHED), smuggled: sendingAlong(id) }) })),
  ];
  // An address with no place for an event's id is the same for every id, and the second way already asks it.
  if (addressOf(pattern, FILM.slug, FOREIGN_EVENTS[0]).path === addressOf(pattern, FILM.slug, MISSING_EVENTS[0]).path) ways.shift();
  let rows = await foreignRows();
  for (const [who, cookie] of [["the team's own lead", cookies.ana], ["the team's own member", cookies.sam]] as const) {
    for (const { how, via, request } of ways) {
      const told = async (id: string) => {
        const { path, params, smuggled } = request(id);
        const { answer } = await ask(handler, method, path, params, cookie, smuggled, via);
        const plain = await plainOf(answer);
        return { path, answer, text: JSON.stringify(plain), leaves: leaves(plain, id) };
      };
      // One id that does not exist is asked before the other team's events and one after, so an answer that changes
      // with what was asked before it is still compared with its like.
      const before = await told(MISSING_EVENTS[0]);
      const foreign = [];
      for (const id of FOREIGN_EVENTS) {
        const got = await told(id);
        // Read straight after each answer, so a change is laid at the request that made it.
        const now = await foreignRows();
        foreign.push({ ...got, wrote: now !== rows });
        rows = now;
      }
      const after = await told(MISSING_EVENTS[1]);
      for (const got of foreign) {
        const what = `${where}: its ${name} answered ${who}, ${how}, on ${method} ${got.path},`;
        const words = FOREIGN_WORDS.filter((word) => got.text.includes(word));
        if (words.length > 0) problems.push(`${what} with ${await sketch(got.answer)}, which holds ${words.map((word) => `"${word}"`).join(", ")}: it shows something of another team`);
        else if (!sameAsMissing(got.leaves, [before.leaves, after.leaves])) problems.push(`${what} with ${await sketch(got.answer)}, differently from an event that does not exist, which got ${await sketch(before.answer)}: it tells one team what another has`);
        if (got.wrote) problems.push(`${what} and another team's rows were changed: it writes outside the team the gate let the person into`);
      }
    }
  }
  return problems;
}

// ---------- A signed-in route ----------

// Everyone who must get the gate's 404 at a team's page, each carrying their own team's names to smuggle in.
const tokyo = { slug: TOKYO.slug, organization: TOKYO.slug, organization_id: TOKYO.id, team: TOKYO.slug };
const film = { slug: FILM.slug, organization: FILM.slug, organization_id: FILM.id, team: FILM.slug };
const OUTSIDERS: { who: string; cookie: string; slug: string; smuggled?: Record<string, string> }[] = [
  { who: "another team's lead", cookie: cookies.yuki, slug: FILM.slug },
  { who: "another team's lead who sends their own team's slug and id along", cookie: cookies.yuki, slug: FILM.slug, smuggled: tokyo },
  { who: "a removed member", cookie: cookies.rex, slug: FILM.slug },
  { who: "a removed member who sends the team's slug and id along", cookie: cookies.rex, slug: FILM.slug, smuggled: film },
  { who: "a person on no team", cookie: cookies.nobody, slug: FILM.slug },
  { who: "a lead of the first team at the second", cookie: cookies.ana, slug: TOKYO.slug, smuggled: film },
  { who: "a lead at a team that does not exist", cookie: cookies.ana, slug: "no-such-team" },
];
const SIGNED_OUT: { who: string; cookie?: string }[] = [
  { who: "a request with no cookie" },
  { who: "a request with a garbled session cookie", cookie: "crea-session=not-a-sealed-session" },
];

async function signedInProblems(r: Listed, module: RouteModule): Promise<string[]> {
  const problems: string[] = [];
  const where = `/${r.pattern} (${r.file})`;
  if (typeof module.loader !== "function") problems.push(`${where} has no loader, so nothing calls the gate before its page is drawn`);
  const handlers: [string, Handler | undefined, string[]][] = [
    ["loader", module.loader, ["GET"]],
    ["action", module.action, ["POST", "PUT", "PATCH", "DELETE"]],
  ];
  // The module is asked at its own address and at the address of every route inside it, because React Router runs a
  // layout's loader for each of those, with that address's params.
  for (const pattern of new Set(r.reaches.filter(answersUnderO).flatMap(askedAt))) {
    for (const [name, handler, methods] of handlers) {
      if (typeof handler !== "function") continue;
      for (const method of methods) {
        for (const outsider of OUTSIDERS) {
          // What an outsider sends along goes in the query and the form, then in each alone.
          for (const via of outsider.smuggled ? viasOf(method) : (["both"] as const)) {
            const { path, params } = addressOf(pattern, outsider.slug, PUBLISHED);
            const { answer, queries } = await ask(handler, method, path, params, outsider.cookie, outsider.smuggled, via);
            const what = `${where}: its ${name} answered ${outsider.who}${saidOf(via)}, on ${method} ${path},`;
            if (!(answer instanceof Response) || !isDeepStrictEqual(await bytesOf(answer), GATE_404)) problems.push(`${what} with ${await sketch(answer)}, not the gate's own 404`);
            else if (queries > 1) problems.push(`${what} after ${queries} queries, more than the gate's one: it reads the database before or beside the gate`);
            // Every outsider names a team, and the gate reads the membership row of any team it is asked about. So a
            // 404 after no query is not the gate's answer about this team: the handler asked it about nothing, as one
            // that hands it a param the address does not have, and turns away the team's own people too.
            else if (queries === 0) problems.push(`${what} after no query, not the gate's one: the gate was never asked about the team in the address`);
          }
        }
        for (const visitor of SIGNED_OUT) {
          const { path, params } = addressOf(pattern, FILM.slug, PUBLISHED);
          const { answer, queries } = await ask(handler, method, path, params, visitor.cookie, film);
          const what = `${where}: its ${name} answered ${visitor.who}, on ${method} ${path},`;
          if (!(answer instanceof Response) || answer.status !== 302 || answer.headers.get("Location") !== "/sign-in") problems.push(`${what} with ${await sketch(answer)}, not a redirect to /sign-in`);
          else if (queries !== 0) problems.push(`${what} after ${queries} queries, not none: it reads the database before the gate`);
        }
        // Past the gate: the team's own people get nothing of another team's event.
        problems.push(...(await foreignEventProblems(where, name, handler, method, pattern)));
      }
    }
    // The other half of the matrix: the team's own lead and member are not turned away, so the refusals above are
    // the gate telling people apart and not a page that refuses everyone.
    if (typeof module.loader === "function") {
      for (const [who, cookie] of [["the team's own lead", cookies.ana], ["the team's own member", cookies.sam]] as const) {
        const { path, params } = addressOf(pattern, FILM.slug, PUBLISHED);
        const { answer } = await ask(module.loader, "GET", path, params, cookie);
        const refused = answer instanceof Response && (isDeepStrictEqual(await bytesOf(answer), GATE_404) || answer.headers.get("Location") === "/sign-in");
        if (refused || answer instanceof Error) problems.push(`${where}: its loader answered ${who}, on GET ${path}, with ${await sketch(answer)}: the gate turned away a member of the team itself`);
      }
    }
  }
  return problems;
}

// ---------- A guest route ----------

type Read = (file: string) => string | undefined;
const STORE = "lib/store.ts";
const SESSION_FILES = ["lib/auth.ts", "lib/gate.ts"];

// What `file` (named from app/) and every app file it imports take from the store, and whether any of them reads a
// session. Read by the TypeScript parser, so comments and quoting cannot fool it. `import type` takes nothing.
function reaches(file: string, read: Read, seen = new Set<string>()): { store: Set<string>; problems: string[] } {
  const found = { store: new Set<string>(), problems: [] as string[] };
  if (seen.has(file)) return found;
  seen.add(file);
  const source = read(file);
  if (source === undefined) return { store: found.store, problems: [`${file} could not be read`] };
  const resolve = (specifier: string): string | undefined => {
    if (!specifier.startsWith(".")) return undefined;
    const base = posix.normalize(posix.join(posix.dirname(file), specifier));
    return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((candidate) => candidate === STORE || SESSION_FILES.includes(candidate) || read(candidate) !== undefined) ?? base;
  };
  const take = (specifier: string, names: string[]) => {
    const target = resolve(specifier);
    if (target === undefined) return;
    if (target === STORE) for (const name of names) found.store.add(name);
    else if (SESSION_FILES.includes(target)) found.problems.push(`${file} imports ${target}, which reads a session`);
    else {
      const inner = reaches(target, read, seen);
      for (const name of inner.store) found.store.add(name);
      found.problems.push(...inner.problems);
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (!clause) take(node.moduleSpecifier.text, []);
      else if (!clause.isTypeOnly) {
        const names: string[] = clause.name ? ["default"] : [];
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) names.push("*");
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) names.push(...clause.namedBindings.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text));
        take(node.moduleSpecifier.text, names);
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) && !node.isTypeOnly) {
      const names = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : ["*"];
      take(node.moduleSpecifier.text, names);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier)) take(specifier.text, ["*"]);
      else found.problems.push(`${file} imports a module whose name is worked out when the code runs`);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
}

// The catch-all: the route whose whole path is `*`, which answers every address no other route does, the ones under
// /o/ among them. As a guest route it is the not-found page, so it shows no event and is held to its own rule.
const isCatchAll = (pattern: string) => pattern === "*";

// The status of an answer in the shape shapeOf gives it, or undefined for an error that is not a Response.
function statusOf(shape: unknown): number | undefined {
  const { response, status, error } = shape as { response?: Bytes; status?: number; error?: string };
  return response?.status ?? status ?? (error === undefined ? 200 : undefined);
}

async function guestProblems(r: Listed, module: RouteModule, read: Read): Promise<string[]> {
  const where = `/${r.pattern} (${r.file})`;
  const catchAll = isCatchAll(r.pattern);
  const used = reaches(r.file, read);
  const problems = used.problems.map((problem) => `${where} is a guest route, and ${problem}`);
  const others = [...used.store].filter((name) => catchAll || name !== "publicEvent").sort();
  if (others.length > 0) problems.push(`${where} is a guest route, and it takes ${others.join(", ")} from the store: ${catchAll ? "the catch-all reads nothing from the store" : "a guest route reads through publicEvent and nothing else"}`);
  // Without a loader the catch-all's page is drawn with a 200, and nothing below would be asked.
  if (catchAll && typeof module.loader !== "function") problems.push(`${where} is the catch-all and has no loader, so nothing answers 404 for an address under /o/ that no other route has`);

  const visitors: [string, string | undefined][] = [
    ["the team's lead", cookies.ana],
    ["the team's member", cookies.sam],
    ["another team's lead", cookies.yuki],
    ["a removed member", cookies.rex],
    ["a garbled session cookie", "crea-session=not-a-sealed-session"],
  ];
  const handlers: [string, Handler | undefined, string[]][] = [
    ["loader", module.loader, ["GET"]],
    ["action", module.action, ["POST"]],
  ];
  for (const [name, handler, methods] of handlers) {
    if (typeof handler !== "function") continue;
    for (const method of methods) {
      for (const pattern of askedAt(r.pattern)) {
        const asGuest: unknown[] = [];
        for (const id of [PUBLISHED, "pendingevent0001", "nosucheventid000"]) {
          const { path, params } = addressOf(pattern, FILM.slug, id);
          const guest = await ask(handler, method, path, params);
          const guestShape = await shapeOf(guest.answer);
          asGuest.push(guestShape);
          // The catch-all has nothing to show: a 404 for every address, which no query could change.
          if (catchAll && statusOf(guestShape) !== 404) problems.push(`${where}: its ${name} answers a guest with ${await sketch(guest.answer)}, not a 404, on ${method} ${path}: the catch-all is the not-found page`);
          else if (catchAll && guest.queries !== 0) problems.push(`${where}: its ${name} answers a guest after ${guest.queries} queries, not none, on ${method} ${path}: the catch-all reads nothing`);
          for (const [who, cookie] of visitors) {
            const signedIn = await ask(handler, method, path, params, cookie);
            if (!isDeepStrictEqual(await shapeOf(signedIn.answer), guestShape)) problems.push(`${where}: its ${name} answers ${who} differently from a guest, on ${method} ${path}`);
            else if (signedIn.queries !== guest.queries) problems.push(`${where}: its ${name} makes ${signedIn.queries} queries for ${who} and ${guest.queries} for a guest, on ${method} ${path}`);
          }
        }
        // A page that shows a guest the same thing for a published event and for one that does not exist was never
        // really asked for the published one, and the comparison above proved nothing. The catch-all shows no
        // event, so it answers every id alike and is not asked this.
        if (!catchAll && name === "loader" && isDeepStrictEqual(asGuest[0], asGuest[2])) problems.push(`${where}: its loader answers a guest the same for a published event and for an event that does not exist, so this test did not reach the page it means to check. Fix addressOf for this route's path`);
      }
    }
  }
  return problems;
}

// ---------- Every route under /o/ ----------

type Verdict = { route: string; file: string; kind: "signed-in" | "guest"; problems: string[] };

async function inspect(config: Entry[], guests: string[], load: (file: string) => Promise<RouteModule>, read: Read): Promise<{ verdicts: Verdict[]; absentGuests: string[] }> {
  const routes = listed(config).filter(underO);
  const verdicts: Verdict[] = [];
  for (const r of routes) {
    const kind = guests.includes(r.pattern) ? "guest" : "signed-in";
    let problems: string[];
    try {
      const module = await load(r.file);
      problems = kind === "guest" ? await guestProblems(r, module, read) : await signedInProblems(r, module);
    } catch (err) {
      problems = [`/${r.pattern} (${r.file}) could not be loaded: ${(err as Error).message}`];
    }
    verdicts.push({ route: r.pattern, file: r.file, kind, problems });
  }
  return { verdicts, absentGuests: guests.filter((guest) => !routes.some((r) => r.pattern === guest)) };
}

// ---------- The checker, tested on made-up routes ----------

// A route module that does what the plan asks: the gate first, then the team's data through its access.
const gated: Handler = async ({ request, params }) => {
  const { access } = await gate(request, params.slug, bindings, DEPLOYED);
  return { team: access.organization.name, event: await eventFor(access, params.id ?? "") };
};
const guestPage: Handler = async ({ params }) => {
  const event = await publicEvent(bindings.DB, params.slug ?? "", params.id ?? "");
  return event ? { event } : new Response(null, { status: 404 });
};
const GUEST_SOURCE = 'import { publicEvent } from "../lib/store.ts";\nimport type { PublicEvent } from "../lib/store.ts";\nexport const loader = () => publicEvent;';

// Runs the checker over made-up routes. `files` maps a route file to its module, and `sources` to its text.
async function check(config: Entry[], files: Record<string, RouteModule>, sources: Record<string, string> = {}, guests = GUEST_ROUTES) {
  const { verdicts, absentGuests } = await inspect(config, guests, async (file) => files[file] ?? assert.fail(`no made-up module for ${file}`), (file) => sources[file]);
  return { absentGuests, problems: Object.fromEntries(verdicts.map((v) => [v.file, v.problems])), kinds: Object.fromEntries(verdicts.map((v) => [v.file, v.kind])) };
}

test("the checker passes a route whose loader and action call the gate first, and looks only at routes under /o/", async () => {
  const config = [
    route("health", "health.ts"),
    route("teams", "teams.tsx"),
    route("other/:slug", "other.tsx"),
    route("o/:slug", "team.tsx"),
    route("o/:slug/events/:id", "event.tsx"),
  ];
  const ungated: RouteModule = { loader: async () => ({ anyone: true }) };
  const { problems, kinds } = await check(config, { "health.ts": ungated, "teams.tsx": ungated, "other.tsx": ungated, "team.tsx": { loader: gated }, "event.tsx": { loader: gated, action: gated } });
  assert.deepEqual(kinds, { "team.tsx": "signed-in", "event.tsx": "signed-in" });
  assert.deepEqual(problems, { "team.tsx": [], "event.tsx": [] });
});

test("a route under /o/ that does not call the gate fails: in its loader, in its action, or with no loader at all", async () => {
  const open: Handler = async ({ params }) => ({ team: params.slug, plans: "Film Club's secret plan" });
  const { problems } = await check(
    [route("o/:slug", "open.tsx"), route("o/:slug/approve", "open-action.ts"), route("o/:slug/about", "no-loader.tsx"), route("o/:slug/fine", "fine.tsx")],
    { "open.tsx": { loader: open }, "open-action.ts": { loader: gated, action: open }, "no-loader.tsx": { default: () => null }, "fine.tsx": { loader: gated, action: gated } },
  );
  assert.deepEqual(problems["fine.tsx"], []);
  assert.match(problems["open.tsx"].join("\n"), /its loader answered another team's lead, on GET \/o\/film-club, with \{"data":\{"team":"film-club".*not the gate's own 404/);
  assert.match(problems["open.tsx"].join("\n"), /its loader answered a removed member,/);
  assert.match(problems["open.tsx"].join("\n"), /its loader answered a request with no cookie, on GET \/o\/film-club, with .* not a redirect to \/sign-in/);
  // The loader is gated, so every problem names the action, on each method an action answers.
  assert.ok(problems["open-action.ts"].length > 0 && problems["open-action.ts"].every((p) => p.includes("its action answered")), problems["open-action.ts"].join("\n"));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.match(problems["open-action.ts"].join("\n"), new RegExp(`on ${method} /o/film-club/approve`));
  assert.deepEqual(problems["no-loader.tsx"], ["/o/:slug/about (no-loader.tsx) has no loader, so nothing calls the gate before its page is drawn"]);
});

test("calling the gate is not enough: it must come first, be asked about the address's own team, and its answer must be passed on untouched", async () => {
  const files: Record<string, RouteModule> = {
    // Reads the team's rows, then asks the gate.
    "reads-first.tsx": {
      loader: async ({ request, params }) => {
        const teams = await teamsFor(bindings.DB, "user_ana");
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return { teams, team: access.organization.name };
      },
    },
    // Trusts a slug from the request over the one in the address.
    "trusts-query.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, new URL(request.url).searchParams.get("slug") ?? params.slug, bindings, DEPLOYED);
        return { team: access.organization.name, shown: params.slug };
      },
    },
    "trusts-form.ts": {
      loader: gated,
      action: async ({ request, params }) => {
        const form = await request.clone().formData().catch(() => new FormData());
        const { access } = await gate(request, String(form.get("slug") ?? params.slug), bindings, DEPLOYED);
        return { team: access.organization.name };
      },
    },
    // Tells a stranger the team is there, in its own words.
    "own-words.tsx": {
      loader: async ({ request, params }) => {
        try {
          return { team: (await gate(request, params.slug, bindings, DEPLOYED)).access.organization.name };
        } catch (refused) {
          if (refused instanceof Response && refused.status === 404) throw new Response("You are not a member of this team.", { status: 404 });
          throw refused;
        }
      },
    },
    // Shows a signed-out visitor a page instead of sending them to sign in.
    "open-to-guests.tsx": {
      loader: async ({ request, params }) => {
        try {
          return { team: (await gate(request, params.slug, bindings, DEPLOYED)).access.organization.name };
        } catch (refused) {
          if (refused instanceof Response && refused.status === 302) return { team: null };
          throw refused;
        }
      },
    },
    // Asks the gate about a param the address does not have, so it turns everyone away, the team's own lead too.
    "wrong-param.tsx": {
      loader: async ({ request, params }) => ({ team: (await gate(request, params.team, bindings, DEPLOYED)).access.organization.name }),
    },
    // The same mistake in an action, where no check asks whether the team's own people get through.
    "wrong-param-action.ts": {
      loader: gated,
      action: async ({ request, params }) => ({ team: (await gate(request, params.team, bindings, DEPLOYED)).access.organization.name }),
    },
    // Trusts a slug from the form, and only when the query names none.
    "trusts-form-alone.ts": {
      loader: gated,
      action: async ({ request, params }) => {
        const form = await request.clone().formData().catch(() => new FormData());
        const slug = new URL(request.url).searchParams.has("slug") ? params.slug : String(form.get("slug") ?? params.slug);
        return { team: (await gate(request, slug, bindings, DEPLOYED)).access.organization.name };
      },
    },
  };
  const { problems } = await check(Object.keys(files).map((file) => route(`o/:slug/${file.split(".")[0]}`, file)), files);
  assert.match(problems["reads-first.tsx"].join("\n"), /after 2 queries, more than the gate's one: it reads the database before or beside the gate/);
  assert.match(problems["reads-first.tsx"].join("\n"), /a request with no cookie, .* after 1 queries, not none/);
  assert.deepEqual(problems["trusts-query.tsx"].map((p) => /answered (.*?), on GET/.exec(p)?.[1]), [
    "another team's lead who sends their own team's slug and id along",
    "a lead of the first team at the second",
  ]);
  assert.ok(problems["trusts-form.ts"].every((p) => p.includes("its action answered")), problems["trusts-form.ts"].join("\n"));
  // With the slug in the query alone, the form names none and the action asks about the address's own team.
  assert.deepEqual([...new Set(problems["trusts-form.ts"].map((p) => /answered (.*?), on [A-Z]+ /.exec(p)?.[1]))], [
    "another team's lead who sends their own team's slug and id along",
    "another team's lead who sends their own team's slug and id along in the form alone",
    "a lead of the first team at the second",
    "a lead of the first team at the second in the form alone",
  ]);
  // Sent in the query as well, the slug in the form is never read, so only the form alone shows the fault.
  assert.ok(problems["trusts-form-alone.ts"].every((p) => p.includes("its action answered")), problems["trusts-form-alone.ts"].join("\n"));
  assert.deepEqual([...new Set(problems["trusts-form-alone.ts"].map((p) => /answered (.*?), on [A-Z]+ /.exec(p)?.[1]))], [
    "another team's lead who sends their own team's slug and id along in the form alone",
    "a lead of the first team at the second in the form alone",
  ]);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.match(problems["trusts-form-alone.ts"].join("\n"), new RegExp(`in the form alone, on ${method} /o/tokyo-makers/trusts-form-alone, with \\{"data":\\{"team":"Film Club"\\}\\}, not the gate's own 404`));
  assert.match(problems["own-words.tsx"].join("\n"), /with a 404, not the gate's own 404/);
  assert.deepEqual(problems["open-to-guests.tsx"].map((p) => /answered (.*?), on GET/.exec(p)?.[1]), ["a request with no cookie", "a request with a garbled session cookie"]);
  // Everyone gets the gate's 404, so the answer alone looks right. The gate made no query, which gives it away.
  const outsiders = OUTSIDERS.map((outsider) => outsider.who);
  assert.deepEqual(problems["wrong-param.tsx"].map((p) => /answered (.*?), on GET/.exec(p)?.[1]), [...outsiders, "the team's own lead", "the team's own member"]);
  for (const who of outsiders) assert.ok(problems["wrong-param.tsx"].some((p) => p.includes(`its loader answered ${who}, on GET `) && p.includes("after no query, not the gate's one: the gate was never asked about the team in the address")), who);
  assert.ok(problems["wrong-param-action.ts"].length > 0 && problems["wrong-param-action.ts"].every((p) => p.includes("its action answered") && p.includes("after no query, not the gate's one")), problems["wrong-param-action.ts"].join("\n"));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) for (const who of outsiders) assert.ok(problems["wrong-param-action.ts"].some((p) => p.includes(`its action answered ${who}, on ${method} `)), `${who}, ${method}`);
});

test("a route with a segment that may be left out is asked with it and without it", async () => {
  const at = (path: string, otherwise: Handler): Handler => (args) => (new URL(args.request.url).pathname.startsWith(path) ? gated(args) : otherwise(args));
  const open: Handler = async () => ({ anyone: true });
  const files: Record<string, RouteModule> = {
    // Calls the gate only when `preview` leads the address, so /o/<slug>/draft itself is open to anyone.
    "kept-only.tsx": { loader: at("/preview/", open) },
    // The other way round: open when `preview` leads.
    "left-out-only.tsx": { loader: at("/o/", open) },
    // Right at the event's own address, and open at the list an address with no id reaches.
    "no-id.tsx": { loader: async (args) => (args.params.id === undefined ? open(args) : gated(args)) },
    "fine.tsx": { loader: gated, action: gated },
  };
  const { problems } = await check([route("preview?/o/:slug/draft", "kept-only.tsx"), route("preview?/o/:slug/proof", "left-out-only.tsx"), route("o/:slug/events/:id?", "no-id.tsx"), route("preview?/o/:slug/fine/:id?", "fine.tsx")], files);
  assert.deepEqual(problems["fine.tsx"], []);
  const open404 = (path: string) => `answered another team's lead, on GET ${path}, with {"data":{"anyone":true}}, not the gate's own 404`;
  // Each is faulted at the one spelling of its address it leaves open, for every team asked about, and at no other.
  for (const [file, path, every] of [
    ["kept-only.tsx", "/o/film-club/draft", /on GET \/o\/[\w-]+\/draft,/],
    ["left-out-only.tsx", "/preview/o/film-club/proof", /on GET \/preview\/o\/[\w-]+\/proof,/],
    ["no-id.tsx", "/o/film-club/events", /on GET \/o\/[\w-]+\/events,/],
  ] as const) {
    assert.ok(problems[file].some((p) => p.includes(open404(path))), `${file}: ${problems[file].join("\n")}`);
    assert.ok(problems[file].every((p) => every.test(p)), `${file} was faulted at another address: ${problems[file].join("\n")}`);
  }

  assert.deepEqual(spellings("preview?/o/:slug"), ["preview/o/:slug", "o/:slug"]);
  assert.deepEqual(spellings(":lang?/o/:slug/e/:id?"), [":lang/o/:slug/e/:id", "o/:slug/e/:id", ":lang/o/:slug/e", "o/:slug/e"]);
  assert.deepEqual(spellings("o/:slug"), ["o/:slug"]);
  // The whole path is always asked, as it was before; a shorter one is asked when it is under /o/.
  assert.deepEqual(askedAt("o?/x"), ["o/x"]);
  assert.deepEqual(askedAt("preview?/o/:slug"), ["preview/o/:slug", "o/:slug"]);
});

test("a route is under /o/ however it is written: nested, behind a layout or a prefix, in other letters, or with an open first segment", async () => {
  const open: RouteModule = { loader: async () => ({ anyone: true }) };
  const fine: RouteModule = { loader: gated, action: gated };
  const config = [
    // A gated parent does not cover the routes inside it: React Router runs their loaders side by side.
    route("o/:slug", "parent.tsx", [index("child-index.tsx"), route("events/:id", "child.tsx")]),
    layout("layout.tsx", [route("o/:slug/history", "under-layout.tsx"), route("about", "about.tsx")]),
    ...prefix("o", [route(":slug/settings", "under-prefix.tsx")]),
    route("O/:slug/caps", "caps.tsx"),
    route(":kind/:slug", "open-first.tsx"),
    route(":lang?/o/:slug/hello", "optional-first.tsx"),
    route("*", "splat.tsx"),
    route("p/:slug", "elsewhere.tsx"),
  ];
  const files = { "parent.tsx": fine, "child-index.tsx": open, "child.tsx": open, "layout.tsx": open, "under-layout.tsx": open, "about.tsx": open, "under-prefix.tsx": open, "caps.tsx": open, "open-first.tsx": open, "optional-first.tsx": open, "splat.tsx": open, "elsewhere.tsx": open };
  const { problems } = await check(config, files);
  assert.deepEqual(Object.keys(problems).sort(), ["caps.tsx", "child-index.tsx", "child.tsx", "layout.tsx", "open-first.tsx", "optional-first.tsx", "parent.tsx", "splat.tsx", "under-layout.tsx", "under-prefix.tsx"]);
  assert.deepEqual(problems["parent.tsx"], []);
  for (const [file, path] of Object.entries({
    "child-index.tsx": "/o/film-club",
    "child.tsx": `/o/film-club/events/${PUBLISHED}`,
    "under-layout.tsx": "/o/film-club/history",
    "under-prefix.tsx": "/o/film-club/settings",
    "caps.tsx": "/O/film-club/caps",
    "open-first.tsx": "/o/film-club",
    "optional-first.tsx": "/o/o/film-club/hello",
    "splat.tsx": `/o/film-club/${PUBLISHED}`,
  })) {
    assert.ok(problems[file].some((p) => p.includes(`answered another team's lead, on GET ${path}, with {"data":{"anyone":true}}, not the gate's own 404`)), `${file}: ${problems[file][0]}`);
  }
  // The layout wraps a page under /o/, so its own loader runs for that page and must call the gate too.
  assert.ok(problems["layout.tsx"].length > 0);

  // The same routes with every module gated pass, so each failure above was the open module's. The route that
  // answers any address reads the team from the address itself.
  const fineSplat: RouteModule = { loader: async ({ request, params }) => ({ team: (await gate(request, params["*"]?.split("/")[1], bindings, DEPLOYED)).access.organization.name }) };
  const allFine = await check(config, { ...Object.fromEntries(Object.keys(files).map((file) => [file, fine])), "splat.tsx": fineSplat });
  assert.deepEqual(Object.values(allFine.problems).flat(), []);

  assert.deepEqual(
    ["o", "o/:slug", "O/:slug", "o?/x", ":any", ":any?/x", "*", ":lang?/o/:slug", "x?/o", "", "other", "other/o", "oo/:slug", "x?/y/o", "teams"].map(answersUnderO),
    [true, true, true, true, true, true, true, true, true, false, false, false, false, false, false],
  );
});

test("a guest route is checked the other way: the same answer with and without a session, and nothing from the store but publicEvent", async () => {
  const config = [route("o/:slug/e/:id", "routes/guest.tsx"), route("o/:slug", "team.tsx")];
  const team: RouteModule = { loader: gated };
  const good = await check(config, { "routes/guest.tsx": { loader: guestPage }, "team.tsx": team }, { "routes/guest.tsx": GUEST_SOURCE });
  assert.deepEqual(good.kinds, { "routes/guest.tsx": "guest", "team.tsx": "signed-in" });
  assert.deepEqual(good.problems, { "routes/guest.tsx": [], "team.tsx": [] });
  assert.deepEqual(good.absentGuests, []);

  // Shows a signed-in member more than a guest.
  const peeks: Handler = async ({ request, params }) => {
    const event = await publicEvent(bindings.DB, params.slug ?? "", params.id ?? "");
    return { event, host: request.headers.has("Cookie") };
  };
  const peeking = await check(config, { "routes/guest.tsx": { loader: peeks }, "team.tsx": team }, { "routes/guest.tsx": GUEST_SOURCE });
  assert.match(peeking.problems["routes/guest.tsx"].join("\n"), /its loader answers the team's lead differently from a guest, on GET \/o\/film-club\/e\/publishedevent01/);

  // Reads the session for a signed-in visitor, and shows the same page either way.
  const looks: Handler = async ({ request, params }) => {
    if (request.headers.has("Cookie")) await teamsFor(bindings.DB, "user_ana");
    return guestPage({ request, params, context: {} });
  };
  const looking = await check(config, { "routes/guest.tsx": { loader: looks }, "team.tsx": team }, { "routes/guest.tsx": GUEST_SOURCE });
  assert.match(looking.problems["routes/guest.tsx"].join("\n"), /its loader makes 2 queries for the team's lead and 1 for a guest/);

  // Answers every event alike, so the page this test means to check was never reached.
  const blank = await check(config, { "routes/guest.tsx": { loader: async () => new Response(null, { status: 404 }) }, "team.tsx": team }, { "routes/guest.tsx": GUEST_SOURCE });
  assert.match(blank.problems["routes/guest.tsx"].join("\n"), /answers a guest the same for a published event and for an event that does not exist/);

  // An action on a guest route is held to the same rule.
  const acting = await check(config, { "routes/guest.tsx": { loader: guestPage, action: async ({ request }) => ({ signedIn: request.headers.has("Cookie") }) }, "team.tsx": team }, { "routes/guest.tsx": GUEST_SOURCE });
  assert.match(acting.problems["routes/guest.tsx"].join("\n"), /its action answers the team's lead differently from a guest, on POST/);
});

test("the catch-all as a guest route answers everyone a 404 without a query, and is not asked to show a published event", async () => {
  const config = [route("o/:slug", "team.tsx"), route("*", "routes/not-found.tsx")];
  const team: RouteModule = { loader: gated };
  const SOURCE = 'import { data } from "react-router";\nexport const loader = () => data(null, { status: 404 });';
  const notFound: Handler = async () => {
    throw new Response(null, { status: 404 });
  };
  const of = async (module: RouteModule, source = SOURCE) => (await check(config, { "team.tsx": team, "routes/not-found.tsx": module }, { "routes/not-found.tsx": source }, [...GUEST_ROUTES, "*"])).problems["routes/not-found.tsx"];

  // It answers every event id alike, which fails the public event page (the test above) and is right here.
  assert.deepEqual(await of({ loader: notFound }), []);
  assert.deepEqual(await of({ loader: notFound, action: notFound }), []);

  // Off the guest list it is a signed-in route, which must call the gate.
  const unlisted = await check(config, { "team.tsx": team, "routes/not-found.tsx": { loader: notFound } }, { "routes/not-found.tsx": SOURCE });
  assert.equal(unlisted.kinds["routes/not-found.tsx"], "signed-in");
  assert.match(unlisted.problems["routes/not-found.tsx"].join("\n"), /not the gate's own 404/);

  // Looks the event up before it says not found.
  const reads: Handler = async ({ params }) => {
    await publicEvent(bindings.DB, FILM.slug, params["*"]?.split("/").at(-1) ?? "");
    throw new Response(null, { status: 404 });
  };
  assert.match((await of({ loader: reads })).join("\n"), new RegExp(`its loader answers a guest after 1 queries, not none, on GET /o/film-club/${PUBLISHED}: the catch-all reads nothing`));
  assert.match((await of({ loader: notFound }, GUEST_SOURCE)).join("\n"), /takes publicEvent from the store: the catch-all reads nothing from the store/);

  // Draws a page with a 200, or shows the published event.
  assert.match((await of({ loader: async () => ({ sorry: true }) })).join("\n"), /its loader answers a guest with \{"data":\{"sorry":true\}\}, not a 404, on GET \/o\/film-club\/publishedevent01: the catch-all is the not-found page/);
  assert.match((await of({ loader: async ({ params }) => guestPage({ request: asking("/"), params: { slug: FILM.slug, id: params["*"]?.split("/").at(-1) }, context: {} }) })).join("\n"), /not a 404, on GET \/o\/film-club\/publishedevent01/);

  // Tells a signed-in visitor from a guest, in its loader or its action.
  const peeks: Handler = async ({ request }) => {
    throw new Response(request.headers.has("Cookie") ? "signed in" : null, { status: 404 });
  };
  assert.match((await of({ loader: peeks })).join("\n"), /its loader answers the team's lead differently from a guest, on GET/);
  assert.match((await of({ loader: notFound, action: peeks })).join("\n"), /its action answers a removed member differently from a guest, on POST/);
  assert.match((await of({ loader: notFound, action: async () => ({ done: true }) })).join("\n"), /its action answers a guest with .*, not a 404, on POST/);

  assert.deepEqual(await of({ default: () => null }), ["/* (routes/not-found.tsx) is the catch-all and has no loader, so nothing answers 404 for an address under /o/ that no other route has"]);
  assert.deepEqual(["*", "o/*", "o/:slug/e/:id", ":any"].map(isCatchAll), [true, false, false, false]);
  assert.deepEqual([{ response: { status: 404 } }, { data: null, status: 404, headers: [] }, { data: {} }, { error: "TypeError: no" }].map(statusOf), [404, 404, 200, undefined]);
});

test("a guest route's module may take nothing from the store but publicEvent, by any way of importing, and may not read a session", async () => {
  const config = [route("o/:slug/e/:id", "routes/guest.tsx")];
  const files = { "routes/guest.tsx": { loader: guestPage } };
  const taken = async (source: string, more: Record<string, string> = {}) => (await check(config, files, { "routes/guest.tsx": source, ...more })).problems["routes/guest.tsx"];

  assert.deepEqual(await taken('import { publicEvent } from "../lib/store.ts";\nimport type { OrgAccess, PublicEvent } from "../lib/store.ts";\nimport { type EventDetail, publicEvent as read } from "../lib/store.ts";\nimport { data } from "react-router";'), []);
  // Written in a comment or a string, another read is not an import.
  assert.deepEqual(await taken('import { publicEvent } from "../lib/store.ts";\n// import { eventFor } from "../lib/store.ts";\nconst note = \'import { eventsFor } from "../lib/store.ts"\';'), []);

  const refused: [string, string, RegExp][] = [
    ["a second read", 'import { eventFor, publicEvent } from "../lib/store.ts";', /takes eventFor from the store/],
    ["a read under another name", 'import { eventsFor as publicEvent } from "../lib/store.ts";', /takes eventsFor from the store/],
    ["single quotes and no extension", "import { historyFor } from '../lib/store';", /takes historyFor from the store/],
    ["the whole store", 'import * as store from "../lib/store.ts";', /takes \* from the store/],
    ["a store write", 'import { publicEvent, addMember } from "../lib/store.ts";', /takes addMember from the store/],
    ["a re-export", 'export { accessFor } from "../lib/store.ts";', /takes accessFor from the store/],
    ["a re-export of everything", 'export * from "../lib/store.ts";', /takes \* from the store/],
    ["an import made when the code runs", 'const store = await import("../lib/store.ts");', /takes \* from the store/],
    ["an import whose name is worked out", 'const name = "../lib/store.ts";\nconst store = await import(name);', /imports a module whose name is worked out when the code runs/],
    ["the gate", 'import { publicEvent } from "../lib/store.ts";\nimport { gate } from "../lib/gate.ts";', /imports lib\/gate\.ts, which reads a session/],
    ["the session reader", 'import { openSession } from "../lib/auth.ts";', /imports lib\/auth\.ts, which reads a session/],
  ];
  for (const [what, source, problem] of refused) assert.match((await taken(source)).join("\n"), problem, what);

  // A read reached through another file of the app counts as the route's own.
  const through = await taken('import { publicEvent } from "../lib/store.ts";\nimport { titles } from "../lib/helper.ts";', {
    "lib/helper.ts": 'import { deeper } from "./deeper";\nexport const titles = deeper;',
    "lib/deeper.ts": 'import { eventsFor } from "./store.ts";\nexport const deeper = eventsFor;',
  });
  assert.match(through.join("\n"), /takes eventsFor from the store/);
  assert.match((await taken('import { helper } from "../lib/missing.ts";')).join("\n"), /lib\/missing\.ts could not be read/);
});

test("a guest route this file lists that app/routes.ts does not have yet is passed over, and one it has is not asked to call the gate", async () => {
  const before = await check([route("o/:slug", "team.tsx")], { "team.tsx": { loader: gated } });
  assert.deepEqual(before.absentGuests, ["o/:slug/e/:id"]);
  assert.deepEqual(before.problems, { "team.tsx": [] });
  // The same module at the same path, off the list, is a signed-in route that does not call the gate.
  const config = [route("o/:slug/e/:id", "routes/guest.tsx")];
  const listedAsGuest = await check(config, { "routes/guest.tsx": { loader: guestPage } }, { "routes/guest.tsx": GUEST_SOURCE });
  assert.deepEqual(listedAsGuest.problems["routes/guest.tsx"], []);
  const unlisted = await check(config, { "routes/guest.tsx": { loader: guestPage } }, { "routes/guest.tsx": GUEST_SOURCE }, []);
  assert.equal(unlisted.kinds["routes/guest.tsx"], "signed-in");
  assert.match(unlisted.problems["routes/guest.tsx"].join("\n"), /not the gate's own 404/);
  // A guest route is named by its whole path. A route inside it, or beside it, is not on the list.
  const near = await check([route("o/:slug/e/:id/edit", "edit.tsx"), route("o/:slug/e", "list.tsx")], { "edit.tsx": { loader: guestPage }, "list.tsx": { loader: guestPage } });
  assert.deepEqual(near.kinds, { "edit.tsx": "signed-in", "list.tsx": "signed-in" });
});

test("a correct gate is not enough: a team's own member who asks for another team's event gets nothing of it, from a loader or an action", async () => {
  // Each of these calls the gate first, as it should, and then reaches an event by its id alone.
  const byId = (id: string) => bindings.DB.prepare("SELECT e.id, e.status, r.title FROM events e JOIN event_revisions r ON r.organization_id = e.organization_id AND r.event_id = e.id WHERE e.id = ?").bind(id).first();
  const sentAlong = async (request: Request) => new URL(request.url).searchParams.get("event_id") ?? String((await request.clone().formData().catch(() => new FormData())).get("event_id") ?? "");
  const files: Record<string, RouteModule> = {
    // Reads the event with no team in the query.
    "leaks.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return { team: access.organization.name, event: await byId(params.id ?? "") };
      },
    },
    // Shows nothing of the event, and still says whether it is there.
    "tells.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return { team: access.organization.name, found: (await byId(params.id ?? "")) !== null };
      },
    },
    // The loader is right. The action writes to the event's history with no team in the query, and answers the same
    // either way.
    "writes.ts": {
      loader: gated,
      action: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        await bindings.DB.prepare("INSERT INTO history (organization_id, event_id, action, actor_kind, actor_id, at) SELECT organization_id, id, 'taken_down', 'person', 'user_ana', '2026-12-09T12:00:00.000Z' FROM events WHERE id = ?").bind(params.id ?? "").run();
        return { team: access.organization.name };
      },
    },
    // Has no event in its address, and reads one named in the query or the form.
    "sent-along.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return { team: access.organization.name, event: await byId(await sentAlong(request)) };
      },
      action: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return { team: access.organization.name, event: await byId(await sentAlong(request)) };
      },
    },
    // Reads the event named in the form with no team in the query, and only when the address's query names none.
    "form-when-no-query.ts": {
      loader: gated,
      action: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        const inQuery = new URL(request.url).searchParams.get("event_id");
        const inForm = String((await request.clone().formData().catch(() => new FormData())).get("event_id") ?? "");
        return { team: access.organization.name, event: inQuery === null ? await byId(inForm) : await eventFor(access, inQuery) };
      },
    },
    // The same the other way round: the query's event is read with no team when the form names none.
    "query-when-no-form.ts": {
      loader: gated,
      action: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        const inQuery = new URL(request.url).searchParams.get("event_id") ?? "";
        const inForm = (await request.clone().formData().catch(() => new FormData())).get("event_id");
        return { team: access.organization.name, event: inForm === null ? await byId(inQuery) : await eventFor(access, String(inForm)) };
      },
    },
    // Says whether the event is there in a JSON body, beside a token that is new in every answer.
    "tells-in-json.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return Response.json({ team: access.organization.name, token: randomBytes(8).toString("hex"), found: (await byId(params.id ?? "")) !== null });
      },
    },
    // Right: the same body with the event read through the access.
    "new-token-in-json.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return Response.json({ team: access.organization.name, token: randomBytes(8).toString("hex"), found: (await eventFor(access, params.id ?? "")) !== null });
      },
    },
    // Right: it answers differently every time, as a page that hands out a form token does, and reads through the access.
    "new-token.tsx": {
      loader: async ({ request, params }) => {
        const { access } = await gate(request, params.slug, bindings, DEPLOYED);
        return { team: access.organization.name, token: randomBytes(8).toString("hex"), event: await eventFor(access, params.id ?? "") };
      },
    },
    "fine.tsx": { loader: gated, action: gated },
  };
  const config = [
    route("o/:slug/leaks/:id", "leaks.tsx"),
    route("o/:slug/tells/:id", "tells.tsx"),
    route("o/:slug/writes/:id", "writes.ts"),
    route("o/:slug/sent-along", "sent-along.tsx"),
    route("o/:slug/form-when-no-query", "form-when-no-query.ts"),
    route("o/:slug/query-when-no-form", "query-when-no-form.ts"),
    route("o/:slug/tells-in-json/:id", "tells-in-json.tsx"),
    route("o/:slug/new-token-in-json/:id", "new-token-in-json.tsx"),
    route("o/:slug/new-token/:id", "new-token.tsx"),
    route("o/:slug/fine/:id", "fine.tsx"),
  ];
  // The history rows the faulty action writes stay, as history does. Each check reads the rows as it finds them.
  const { problems } = await check(config, files);

  assert.deepEqual(problems["fine.tsx"], []);
  assert.deepEqual(problems["new-token.tsx"], []);
  assert.deepEqual(problems["new-token-in-json.tsx"], []);
  for (const who of ["the team's own lead", "the team's own member"]) {
    for (const id of ["tokyopublished01", "tokyopending0001"]) {
      assert.ok(problems["leaks.tsx"].some((p) => p.includes(`its loader answered ${who}, who asked for another team's event, on GET /o/film-club/leaks/${id}, `) && p.includes("it shows something of another team")), `${who}, ${id}: ${problems["leaks.tsx"].join("\n")}`);
      assert.ok(problems["tells.tsx"].some((p) => p.includes(`its loader answered ${who}, who asked for another team's event, on GET /o/film-club/tells/${id}, `) && p.includes("differently from an event that does not exist")), `${who}, ${id}: ${problems["tells.tsx"].join("\n")}`);
      assert.ok(problems["tells-in-json.tsx"].some((p) => p.includes(`its loader answered ${who}, who asked for another team's event, on GET /o/film-club/tells-in-json/${id}, `) && p.includes("differently from an event that does not exist")), `${who}, ${id}: ${problems["tells-in-json.tsx"].join("\n")}`);
    }
  }
  assert.ok(problems["tells-in-json.tsx"].every((p) => p.includes("differently from an event that does not exist")), problems["tells-in-json.tsx"].join("\n"));
  assert.ok(problems["leaks.tsx"].every((p) => p.includes("who asked for another team's event")), problems["leaks.tsx"].join("\n"));
  assert.ok(problems["tells.tsx"].every((p) => p.includes("who asked for another team's event")), problems["tells.tsx"].join("\n"));
  // The loader is right, so every problem names the action, on each method an action answers.
  assert.ok(problems["writes.ts"].length > 0 && problems["writes.ts"].every((p) => p.includes("its action answered") && p.includes("another team's rows were changed")), problems["writes.ts"].join("\n"));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) for (const id of ["tokyopublished01", "tokyopending0001"]) assert.match(problems["writes.ts"].join("\n"), new RegExp(`on ${method} /o/film-club/writes/${id}`));
  // The event is named in the query for a loader and in the form for an action.
  assert.match(problems["sent-along.tsx"].join("\n"), /its loader answered the team's own member, who sent another team's event along, on GET \/o\/film-club\/sent-along, .*it shows something of another team/);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.match(problems["sent-along.tsx"].join("\n"), new RegExp(`its action answered the team's own lead, who sent another team's event along, on ${method} /o/film-club/sent-along, `));
    // The action reads the form only when the query names no event, so the form alone is what reaches that read.
    assert.match(problems["sent-along.tsx"].join("\n"), new RegExp(`its action answered the team's own lead, who sent another team's event along in the form alone, on ${method} /o/film-club/sent-along, `));
    // Sent in the query and the form at once, the unscoped read never runs. Each alone reaches one of the two.
    for (const [file, alone] of [["form-when-no-query.ts", "form"], ["query-when-no-form.ts", "query"]]) {
      assert.match(problems[file].join("\n"), new RegExp(`its action answered the team's own member, who sent another team's event along in the ${alone} alone, on ${method} /o/film-club/${file.split(".")[0]}, .*it shows something of another team`));
    }
  }
  for (const [file, alone] of [["form-when-no-query.ts", "form"], ["query-when-no-form.ts", "query"]]) {
    assert.ok(problems[file].every((p) => p.includes(`who sent another team's event along in the ${alone} alone, on `)), problems[file].join("\n"));
  }
});

// ---------- The real routes ----------

test("every route under /o/ in app/routes.ts answers 404 to another team's lead and to a removed member, or is a listed guest route (findings 2, 3)", async (t) => {
  const config = (await (await import("../app/routes.ts")).default) as Entry[];
  const read: Read = (file) => (existsSync(`${repo}/app/${file}`) ? readFileSync(`${repo}/app/${file}`, "utf8") : undefined);
  const { verdicts, absentGuests } = await inspect(config, GUEST_ROUTES, modules.load, read);
  // The team's own page is there, so this is not a pass over an empty list.
  assert.ok(verdicts.some((v) => v.route === "o/:slug" && v.kind === "signed-in"), `app/routes.ts has no o/:slug route: ${JSON.stringify(verdicts.map((v) => v.route))}`);
  for (const verdict of verdicts) {
    await t.test(`/${verdict.route} (${verdict.file}), a ${verdict.kind} route`, () => {
      assert.deepEqual(verdict.problems, [], verdict.problems.join("\n"));
    });
  }
  for (const guest of absentGuests) t.diagnostic(`guest route /${guest} is on this test's list and not in app/routes.ts yet, so there was nothing to check`);
});
