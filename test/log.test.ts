// The one log line every request leaves ("m1-22a-health-and-logs" in PLAN-m1.md). The plan's words decide what is
// expected: one JSON line per request through log.ts, holding the path with event ids kept and nothing else
// personal, the status, the ms taken, the organization and the member id, and never a cookie, a token, an email or
// form text. A failed save logs the reason.
//
// Most of these send requests to the Worker itself (workers/app.ts, loaded by test/lib/whole-app.ts) with every
// route and the server entry behind it, over a real local D1, and read what it printed. WorkOS is a stand-in.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import ts from "typescript";
import { errorReason, logged, logPath, newFacts, noteEvent, noteFailure, requestFacts, requestLine } from "../app/lib/log.ts";
import type { Facts, LogLine } from "../app/lib/log.ts";
import { eventInserts, freshDatabase, memberInsert, organizationInsert } from "./lib/database.ts";
import { cookieFor, pair } from "./lib/people.ts";
import { repo } from "./lib/route-modules.ts";
import type { Bindings } from "./lib/route-modules.ts";
import { wholeApp } from "./lib/whole-app.ts";

Object.assign(globalThis, { __CREA_RELEASE__: "test-release" });
const { db, dispose } = await freshDatabase();
const PASSWORD = randomBytes(32).toString("base64url");
const bindings: Bindings = { DB: db, WORKOS_API_KEY: "sk_test_not_a_key", WORKOS_CLIENT_ID: "client_placeholder", WORKOS_COOKIE_PASSWORD: PASSWORD };
const app = await wholeApp(bindings);
test.after(async () => {
  await app.close();
  await dispose();
});

const FILM = { id: "org_id_film", slug: "film-club", workos: "org_01FILM" };
await db.batch([
  organizationInsert(db, FILM.id, FILM.slug, "Film Club"),
  db.prepare("UPDATE organizations SET workos_org_id = ? WHERE id = ?").bind(FILM.workos, FILM.id),
  memberInsert(db, FILM.id, "user_ana", "lead", "Ana Ruiz"),
]);

// The local runner's address, which a development build serves over http as it is.
const LOCAL = "http://127.0.0.1:5173";

// Sends one request to the Worker and answers with what it printed while answering, on either stream.
async function send(t: test.TestContext, request: Request): Promise<{ response: Response; printed: string[] }> {
  const printed: string[] = [];
  const capture = (...args: unknown[]) => void printed.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" "));
  const log = t.mock.method(console, "log", capture);
  const error = t.mock.method(console, "error", capture);
  const warn = t.mock.method(console, "warn", capture);
  try {
    const response = await app.worker.fetch(request);
    await response.text();
    return { response, printed };
  } finally {
    log.mock.restore();
    error.mock.restore();
    warn.mock.restore();
  }
}

// The one request line among what was printed. Fails unless there is exactly one line, and it is that line.
function onlyLine(printed: string[]): LogLine {
  assert.equal(printed.length, 1, `expected exactly one line, got ${JSON.stringify(printed)}`);
  const line = JSON.parse(printed[0]) as LogLine;
  assert.equal(line.kind, "request");
  assert.ok(Number.isInteger(line.ms) && line.ms >= 0, `ms is ${line.ms}`);
  return line;
}

// Stands in for WorkOS: the code is swapped for `person`, who holds one membership of Film Club.
function workos(t: test.TestContext, person: { id: string; email: string; first_name: string; last_name: string }) {
  const claims = Buffer.from(JSON.stringify({ sub: person.id, sid: `session_${person.id}` })).toString("base64url");
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === "/user_management/authenticate") {
      return Response.json({ user: { object: "user", ...person }, access_token: `eyJhbGciOiJSUzI1NiJ9.${claims}.a-signature`, refresh_token: "a-refresh-token" });
    }
    if (url.pathname === "/user_management/organization_memberships") {
      return Response.json({ object: "list", data: [{ object: "organization_membership", id: "om_01", user_id: person.id, organization_id: FILM.workos, status: "active", role: { slug: "member" } }], list_metadata: { after: null } });
    }
    throw new Error(`the test's WorkOS has no ${url.pathname}`);
  });
}

// A whole sign-in through the Worker: /sign-in, then /callback with the code. Answers with the callback's line and
// the values that must not be in it.
async function signInThroughWorker(t: test.TestContext, person: { id: string; email: string; first_name: string; last_name: string }, code: string) {
  workos(t, person);
  const begun = await send(t, new Request(`${LOCAL}/sign-in`));
  onlyLine(begun.printed);
  const signInCookie = pair(begun.response.headers.get("Set-Cookie") ?? "");
  const state = new URL(begun.response.headers.get("Location") ?? "").searchParams.get("state") ?? "";
  const callback = await send(t, new Request(`${LOCAL}/callback?code=${code}&state=${state}`, { headers: { Cookie: signInCookie } }));
  const sessionCookie = callback.response.headers.getSetCookie().find((c) => c.startsWith("crea-session="));
  return { callback, signInCookie, sessionCookie: sessionCookie ? pair(sessionCookie) : "", state };
}

// None of `secrets` appears anywhere in the printed text, whole or percent-encoded.
function holdsNone(printed: string[], secrets: string[]): void {
  const text = printed.join("\n");
  for (const secret of secrets.filter(Boolean)) {
    assert.ok(!text.includes(secret), `the log holds ${JSON.stringify(secret)}: ${text}`);
    assert.ok(!text.includes(encodeURIComponent(secret)), `the log holds ${JSON.stringify(encodeURIComponent(secret))}: ${text}`);
  }
}

// ---------- The plan's unit boxes ----------

test("the log line for a sign-in callback holds neither cookie, nor the code, nor the email", async (t) => {
  const code = `code_${randomBytes(18).toString("base64url")}`;
  const person = { id: "user_lee", email: "lee.park@example.com", first_name: "Lee", last_name: "Park" };
  const { callback, signInCookie, sessionCookie, state } = await signInThroughWorker(t, person, code);
  assert.equal(callback.response.status, 302);
  assert.ok(sessionCookie, "the callback gave a session cookie");
  const line = onlyLine(callback.printed);
  assert.deepEqual({ ...line, ms: 0 }, { kind: "request", method: "GET", path: "/callback", status: 302, ms: 0, organization: null, member: null });
  holdsNone(callback.printed, [code, state, signInCookie, signInCookie.split("=")[1], sessionCookie, sessionCookie.split("=")[1], person.email, "Lee Park"]);
});

test("the log line for a form post holds neither the cookie, nor the email, nor the title typed", async (t) => {
  const cookie = await cookieFor("user_ana", PASSWORD);
  const title = "Midnight screening of Ran";
  const email = "ana.ruiz@example.com";
  const body = new URLSearchParams({ title, email, place: "Room 12" });
  for (const path of [`/o/${FILM.slug}`, "/sign-out"]) {
    const { response, printed } = await send(t, new Request(`${LOCAL}${path}`, { method: "POST", body, headers: { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" } }));
    const line = onlyLine(printed);
    assert.equal(line.method, "POST");
    assert.equal(line.status, response.status);
    assert.equal(line.path, path === "/sign-out" ? "/sign-out" : "/o/:slug");
    holdsNone(printed, [cookie, cookie.split("=")[1], title, email, "Room 12"]);
  }
});

test("a failed save logs its reason, and the reason holds neither the email nor the title typed nor a token", async (t) => {
  const person = { id: "user_mo", email: "mo@example.com", first_name: "Mo", last_name: "Diaz" };
  const title = "Midnight screening of Ran";
  const token = randomBytes(24).toString("base64url");
  // The database refuses the membership the callback copies, with a message that names everything it should not.
  bindings.DB = new Proxy(db, {
    get: (target, key) =>
      key === "batch" ? () => Promise.reject(new Error(`D1_ERROR: UNIQUE constraint failed: memberships.workos_user_id saving "${title}" for ${person.email} with ${token}`)) : Reflect.get(target, key),
  });
  try {
    const code = `code_${randomBytes(18).toString("base64url")}`;
    const { callback } = await signInThroughWorker(t, person, code);
    const line = onlyLine(callback.printed);
    assert.equal(line.status, 500);
    assert.equal(line.error, "Error (database)");
    holdsNone(callback.printed, [title, person.email, token, code]);
  } finally {
    bindings.DB = db;
  }
});

test("health with a failing database read is 503 and its line says so", async (t) => {
  bindings.DB = undefined as unknown as D1Database;
  try {
    const { response, printed } = await send(t, new Request(`${LOCAL}/health`));
    assert.equal(response.status, 503);
    assert.deepEqual({ ...onlyLine(printed), ms: 0 }, { kind: "request", method: "GET", path: "/health", status: 503, ms: 0, organization: null, member: null });
  } finally {
    bindings.DB = db;
  }
});

// ---------- One line per request, and what it holds ----------

test("a normal page view leaves exactly one line, and a member's line names the organization and the member by id", async (t) => {
  const cookie = await cookieFor("user_ana", PASSWORD);
  const team = await send(t, new Request(`${LOCAL}/o/${FILM.slug}`, { headers: { Cookie: cookie } }));
  assert.equal(team.response.status, 200);
  assert.deepEqual({ ...onlyLine(team.printed), ms: 0 }, { kind: "request", method: "GET", path: "/o/:slug", status: 200, ms: 0, organization: FILM.id, member: "user_ana" });
  holdsNone(team.printed, [cookie.split("=")[1], "Ana Ruiz", "user_ana@example.com"]);

  const data = await send(t, new Request(`${LOCAL}/o/${FILM.slug}.data`, { headers: { Cookie: cookie } }));
  assert.deepEqual({ ...onlyLine(data.printed), ms: 0 }, { kind: "request", method: "GET", path: "/o/:slug.data", status: 200, ms: 0, organization: FILM.id, member: "user_ana" });

  for (const [path, status] of [["/", 200], ["/health", 200], ["/teams", 302]] as const) {
    const { response, printed } = await send(t, new Request(`${LOCAL}${path}`));
    assert.equal(response.status, status, path);
    assert.deepEqual({ ...onlyLine(printed), ms: 0 }, { kind: "request", method: "GET", path, status, ms: 0, organization: null, member: null });
  }
});

test("a refused request leaves one line with no organization: another team's page, no session, and an address nobody made", async (t) => {
  const stranger = await cookieFor("user_nobody", PASSWORD);
  const cases: [Request, string, number][] = [
    [new Request(`${LOCAL}/o/${FILM.slug}`, { headers: { Cookie: stranger } }), "/o/:slug", 404],
    [new Request(`${LOCAL}/o/${FILM.slug}`), "/o/:slug", 302],
    [new Request(`${LOCAL}/someone@example.com/a-page?email=someone@example.com`), "/*/*", 404],
  ];
  for (const [request, path, status] of cases) {
    const { response, printed } = await send(t, request);
    assert.equal(response.status, status, request.url);
    assert.deepEqual({ ...onlyLine(printed), ms: 0 }, { kind: "request", method: "GET", path, status, ms: 0, organization: null, member: null });
    holdsNone(printed, ["someone@example.com", stranger.split("=")[1]]);
  }
});

test("a request over plain http to a public address leaves one line for its redirect", async (t) => {
  const { response, printed } = await send(t, new Request("http://crea.example.com/o/film-club?code=secret-code-value"));
  assert.equal(response.status, 301);
  assert.deepEqual({ ...onlyLine(printed), ms: 0 }, { kind: "request", method: "GET", path: "/o/:slug", status: 301, ms: 0, organization: null, member: null });
  holdsNone(printed, ["secret-code-value", "film-club"]);
});

// ---------- logPath and errorReason ----------

test("logPath keeps the app's own words, and replaces the team, the event id and everything else", () => {
  const cases: [string, string][] = [
    ["/", "/"],
    ["/health", "/health"],
    ["/callback?code=abc&state=def", "/callback"],
    ["/o/film-club", "/o/:slug"],
    ["/o/film-club/e/a1b2c3d4e5f6g7h8", "/o/:slug/e/:id"],
    ["/o/film-club/e/not-an-event-id", "/o/:slug/e/:id"],
    ["/o/film-club/e/A1B2C3D4E5F6G7H8", "/o/:slug/e/:id"],
    ["/o/e/a1b2c3d4e5f6g7h8", "/o/:slug/*"],
    ["/o/film-club/e/a1b2c3d4e5f6g7h8/edit", "/o/:slug/e/:id/*"],
    ["/x/y/e/a1b2c3d4e5f6g7h8", "/*/*/e/*"],
    ["/o/film-club.data", "/o/:slug.data"],
    ["/_root.data", "/_root.data"],
    ["/.data", "/.data"],
    ["/ana@example.com", "/*"],
    ["/teams/", "/teams/"],
    ["//health", "//health"],
  ];
  for (const [given, want] of cases) assert.equal(logPath(new URL(`${LOCAL}${given}`)), want, given);
});

test("errorReason keeps the error's class and a category, and none of its message", () => {
  assert.equal(errorReason(new TypeError("D1_ERROR: no such table: memberships")), "TypeError (database)");
  assert.equal(errorReason(new Error("WORKOS_COOKIE_PASSWORD must be set to at least 32 characters")), "Error (unexpected)");
  assert.equal(errorReason(new Error('time_zone "Mars/Olympus" is not an IANA time zone name')), "Error (unexpected)");
  assert.equal(errorReason(new Error("no person for kai@example.com")), "Error (unexpected)");
  assert.equal(errorReason(new RangeError("bad cookie crea-session=v1.abcdefghijklmnopqrstuvwxyz0123")), "RangeError (unexpected)");
  assert.equal(errorReason("a string"), "NotAnError (unexpected)");
});

// ---------- The property: nothing secret, from anywhere in a request, reaches the line ----------

// A key, a code or a sealed cookie: 24 or more letters, digits, - and _, not all capitals and underscores (which
// errorReason keeps, as a setting's name).
const secret = fc.stringMatching(/^[A-Za-z0-9_-]{24,64}$/).filter((s) => !/^[A-Z_]+$/.test(s));
// What a person types in a form: letters and spaces, long enough not to be one of the line's own words.
const typed = fc.stringMatching(/^[A-Za-z][A-Za-z ]{11,40}$/);
const segment = fc.oneof(fc.constant("o"), fc.constant("e"), fc.constant("health"), fc.stringMatching(/^[a-z0-9-]{1,20}$/));

test("property: no cookie, header, query, form text, email or token in a request, its answer or its error reaches the line", async () => {
  await fc.assert(
    fc.asyncProperty(
      secret,
      secret,
      fc.emailAddress(),
      typed,
      fc.array(segment, { maxLength: 4 }),
      fc.nat(5),
      fc.constantFrom("GET", "POST"),
      fc.constantFrom("answer", "note", "throw"),
      async (key, cookie, email, title, segments, at, method, ending) => {
        // The secret and the email go into the path too, at a place the property picks.
        const path = [...segments];
        path.splice(at % (path.length + 1), 0, encodeURIComponent(key), encodeURIComponent(email));
        const url = `${LOCAL}/${path.join("/")}?code=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&title=${encodeURIComponent(title)}`;
        const request = new Request(url, {
          method,
          headers: { Cookie: `crea-session=${cookie}; crea-sign-in=${key}`, Authorization: `Bearer ${key}`, "X-Email": email },
          ...(method === "POST" ? { body: new URLSearchParams({ title, email, key }) } : {}),
        });
        const message = `saving "${title}" for ${email} with ${key} and crea-session=${cookie}`;
        const printed: string[] = [];
        const facts = new Map<unknown, unknown>();
        const context = { set: (k: typeof requestFacts, v: Facts) => void facts.set(k, v), get: (k: unknown) => facts.get(k) };
        try {
          const answered = await logged(
            request,
            context,
            async (_req, ctx) => {
              if (ending === "throw") throw new Error(message);
              if (ending === "note") noteFailure(ctx, new Error(message));
              return new Response(`${title} ${email}`, { status: 200, headers: { "Set-Cookie": `crea-session=${cookie}` } });
            },
            (text) => void printed.push(text),
          );
          assert.equal(await answered.text(), `${title} ${email}`);
        } catch (err) {
          assert.equal(ending, "throw");
          assert.equal((err as Error).message, message);
        }
        assert.equal(printed.length, 1);
        const { error } = JSON.parse(printed[0]) as LogLine;
        if (ending === "answer") assert.equal(error, undefined);
        else assert.equal(error, "Error (unexpected)");
        for (const value of [key, cookie, email, title, encodeURIComponent(key), encodeURIComponent(email), encodeURIComponent(title)]) {
          assert.ok(!printed[0].includes(value), `the line holds ${JSON.stringify(value)}: ${printed[0]}`);
        }
      },
    ),
    { numRuns: 500 },
  );
});

// ---------- Every route hands the gate its context ----------

// The calls in `source` to the gate imported from lib/gate.ts, under whatever name, that do not hand it a fifth
// argument, the context its log line is noted in.
function gateCallsWithoutContext(source: string): number {
  const file = ts.createSourceFile("route.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !/(^|\/)gate(\.ts)?$/.test(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName ?? element.name).text === "gate") names.add(element.name.text);
    }
    if (bindings && ts.isNamespaceImport(bindings)) names.add(`${bindings.name.text}.gate`);
  }
  let missing = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && names.has(node.expression.getText(file)) && node.arguments.length < 5) missing += 1;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return missing;
}

test("the check for the gate's context catches a call without it, under any import name", () => {
  assert.equal(gateCallsWithoutContext('import { gate } from "../lib/gate.ts"; gate(request, params.slug, env, dev);'), 1);
  assert.equal(gateCallsWithoutContext('import { gate as letIn } from "../lib/gate.ts"; await letIn(request, slug, env, dev);'), 1);
  assert.equal(gateCallsWithoutContext('import * as g from "../lib/gate"; g.gate(request, slug, env, dev);'), 1);
  assert.equal(gateCallsWithoutContext('import { gate } from "../lib/gate.ts"; gate(request, slug, env, dev, context);'), 0);
  assert.equal(gateCallsWithoutContext('import { gate } from "../lib/other.ts"; gate(request, slug, env, dev);'), 0);
});

test("every route that calls the gate hands it the context, so a member's request names its organization", () => {
  const routes = join(repo, "app/routes");
  const files = readdirSync(routes, { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.length > 0);
  for (const file of files) assert.equal(gateCallsWithoutContext(readFileSync(join(routes, file), "utf8")), 0, `app/routes/${file}`);
});

// ---------- Review fixes (the independent evaluator's findings on m1-22a) ----------

// What `errorReason` may answer: an error class's name from a fixed list, and a fixed category. No other text.
const REASON = /^(Error|TypeError|RangeError|SyntaxError|ReferenceError|EvalError|URIError|AggregateError|AbortError|TimeoutError|DOMException|NotAnError) \((database|timeout|unexpected)\)$/;

test("a sign-in whose WorkOS calls fail leaves one line, with a fixed reason and nothing WorkOS said", async (t) => {
  const person = { id: "user_lee", email: "lee.park@example.com", first_name: "Lee", last_name: "Park" };
  const claims = Buffer.from(JSON.stringify({ sub: person.id, sid: "session_lee" })).toString("base64url");
  // The memberships list answers with text that is not JSON and names the person.
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === "/user_management/authenticate") {
      return Response.json({ user: { object: "user", ...person }, access_token: `eyJhbGciOiJSUzI1NiJ9.${claims}.a-signature`, refresh_token: "a-refresh-token" });
    }
    return new Response(`user ${person.email} (Lee Park) rate limited`, { status: 200 });
  });
  const begun = await send(t, new Request(`${LOCAL}/sign-in`));
  const state = new URL(begun.response.headers.get("Location") ?? "").searchParams.get("state") ?? "";
  const cookie = pair(begun.response.headers.get("Set-Cookie") ?? "");
  const listed = await send(t, new Request(`${LOCAL}/callback?code=c_${"z".repeat(30)}&state=${state}`, { headers: { Cookie: cookie } }));
  assert.equal(listed.response.status, 302);
  assert.equal(onlyLine(listed.printed).error, "workos_memberships_failed");
  holdsNone(listed.printed, [person.email, "Lee Park", "rate limited"]);
  t.mock.restoreAll();

  // The code cannot be swapped at all: WorkOS's connection fails with a message that names the person.
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError(`fetch failed for ${person.email}`);
  });
  const again = await send(t, new Request(`${LOCAL}/sign-in`));
  const state2 = new URL(again.response.headers.get("Location") ?? "").searchParams.get("state") ?? "";
  const unreached = await send(t, new Request(`${LOCAL}/callback?code=c_${"y".repeat(30)}&state=${state2}`, { headers: { Cookie: pair(again.response.headers.get("Set-Cookie") ?? "") } }));
  assert.equal(unreached.response.status, 400);
  assert.equal(onlyLine(unreached.printed).error, "workos_unreachable");
  holdsNone(unreached.printed, [person.email, "fetch failed"]);
});

// `import.meta.main` itself, as written here or wrapped in brackets or `as`. Nothing else counts: not its negation, and
// not a text that merely mentions it.
function isMainFlag(node: ts.Expression): boolean {
  const bare = (n: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) ? bare(n.expression) : n);
  const flag = bare(node);
  if (!ts.isPropertyAccessExpression(flag) || flag.name.text !== "main") return false;
  const meta = bare(flag.expression);
  return ts.isMetaProperty(meta) && meta.keywordToken === ts.SyntaxKind.ImportKeyword && meta.name.text === "meta";
}

// A condition that can be true only when Node runs the file itself: the flag, or the flag `&&` anything else.
function onlyWhenRunByNode(condition: ts.Expression): boolean {
  const bare = ts.isParenthesizedExpression(condition) ? condition.expression : condition;
  if (ts.isBinaryExpression(bare) && bare.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return onlyWhenRunByNode(bare.left) || onlyWhenRunByNode(bare.right);
  return isMainFlag(bare);
}

// Every call to console.* in `source` except those in the branch of `if (import.meta.main ...)` that runs only when
// Node is asked to run that file itself, never in the Worker. The condition and any else branch are still read.
function consoleCalls(source: string, name: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIfStatement(node) && onlyWhenRunByNode(node.expression)) {
      visit(node.expression);
      if (node.elseStatement) visit(node.elseStatement);
      return;
    }
    // Any use of the console object at all, however it is reached: `console` itself (also wrapped in brackets, or
    // copied to another name first), `globalThis.console`, `self["console"]` (Codex on #38: only the exact text
    // `console.` was caught before). A property that is merely named console, as in `x.console`, is not the global.
    const at = () => `${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
    const isPropertyName = (n: ts.Node) => ts.isPropertyAccessExpression(n.parent) && n.parent.name === n;
    const isDeclaredName = (n: ts.Node) => (ts.isPropertyAssignment(n.parent) || ts.isPropertySignature(n.parent) || ts.isMethodDeclaration(n.parent)) && n.parent.name === n;
    const GLOBALS = ["globalThis", "self", "window", "global"];
    if (ts.isIdentifier(node) && node.text === "console" && !isPropertyName(node) && !isDeclaredName(node)) found.push(at());
    if (ts.isPropertyAccessExpression(node) && node.name.text === "console" && ts.isIdentifier(node.expression) && GLOBALS.includes(node.expression.text)) found.push(at());
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === "console") found.push(at());
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test("the check for console calls finds one anywhere but a file's own command-line block", () => {
  assert.equal(consoleCalls('console.error("x");', "a.ts").length, 1);
  assert.equal(consoleCalls('function f() { if (x) console["log"]("y"); }', "a.ts").length, 1);
  assert.equal(consoleCalls('if ((import.meta as { main?: boolean }).main && y) { console.log("z"); }', "a.ts").length, 0);
  // Codex on #38: other ways to reach the same console.
  for (const code of ['globalThis.console.error("secret");', '(console).error("secret");', 'self["console"].log("secret");', 'const c = console; c.error("secret");', 'window.console.warn("x");']) {
    assert.equal(consoleCalls(code, "a.ts").length, 1, code);
  }
  // A property that only shares the name is not the console.
  assert.equal(consoleCalls('const o = { console: 1 }; o.console;', "a.ts").length, 0);
});

// Codex's finding on PR 38: the whole `if` was skipped, so an else branch or a negated guard hid a console call that
// the Worker would run. Only the branch that runs when Node runs the file itself is skipped; the rest is read.
test("the check for console calls still reads a command-line guard's condition, its else branch and a negated guard", () => {
  const guard = "(import.meta as { main?: boolean }).main";
  assert.equal(consoleCalls(`if (${guard}) { console.log("cli"); }`, "a.ts").length, 0);
  assert.equal(consoleCalls(`if (${guard}) {} else { console.error("secret"); }`, "a.ts").length, 1);
  assert.equal(consoleCalls(`if (${guard}) { console.log("cli"); } else console.error("secret");`, "a.ts").length, 1);
  assert.equal(consoleCalls(`if (!(${guard})) { console.error("secret"); }`, "a.ts").length, 1);
  assert.equal(consoleCalls(`if (!${guard}) { console.error("secret"); }`, "a.ts").length, 1);
  assert.equal(consoleCalls(`if (${guard} || y) { console.error("secret"); }`, "a.ts").length, 1);
  assert.equal(consoleCalls(`if (${guard} && console.log("cond")) { console.log("cli"); }`, "a.ts").length, 1);
  assert.equal(consoleCalls(`if (import.meta.main) { console.log("cli"); }`, "a.ts").length, 0);
});

test("app/ and workers/ print only through app/lib/log.ts, so every request writes its one line and no other", () => {
  const found: string[] = [];
  for (const folder of ["app", "workers"]) {
    for (const file of readdirSync(join(repo, folder), { recursive: true, encoding: "utf8" })) {
      if (!/\.(ts|tsx)$/.test(file) || join(folder, file) === join("app", "lib", "log.ts")) continue;
      found.push(...consoleCalls(readFileSync(join(repo, folder, file), "utf8"), `${folder}/${file}`));
    }
  }
  assert.deepEqual(found, []);
});

test("errorReason gives an error's class and a fixed category, and no text from its message", () => {
  const cases: unknown[] = [
    new Error("bad key hunter2 for WORKOS"),
    new Error("password=s3cr3tPw! rejected"),
    new Error("connect to https://admin:Pa55w0rd@db.example.com failed"),
    new Error("lookup alice%40example.com failed"),
    new Error("user alice＠example.com"),
    new Error("title “Secret birthday for Maria” refused"),
    new Error("title «Party at Sam's» refused"),
    new Error("Bearer abc.def.ghi-jkl_mno"),
    new Error("value 4111 1111 1111 1111"),
    new Error("José García typed Surprise party for Ana"),
    Object.assign(new Error("x"), { name: "Leak-hunter2" }),
    { message: "plain object a@b.c" },
    "a thrown string a@b.c",
  ];
  for (const c of cases) assert.match(errorReason(c), REASON, String(c));
  assert.equal(errorReason(new Error("bad key hunter2 for WORKOS")), "Error (unexpected)");
  assert.equal(errorReason(Object.assign(new Error("x"), { name: "Leak-hunter2" })), "Error (unexpected)");
  assert.equal(errorReason(new Error("D1_ERROR: UNIQUE constraint failed: memberships.name for a@b.c")), "Error (database)");
  assert.equal(errorReason(new TypeError("D1_ERROR: no such table: memberships")), "TypeError (database)");
  assert.equal(errorReason(new DOMException("The operation was aborted due to timeout", "TimeoutError")), "TimeoutError (timeout)");
  assert.equal(errorReason("a string"), "NotAnError (unexpected)");
});

test("property: errorReason answers only a fixed class and category, whatever the error says", () => {
  fc.assert(
    fc.property(fc.string(), fc.string(), fc.boolean(), (name, message, asError) => {
      const value = asError ? Object.assign(new Error(message), { name }) : { name, message };
      assert.match(errorReason(value), REASON);
    }),
    { numRuns: 1000 },
  );
});

test("logPath puts :id for an event id, so a visitor cannot choose text for the line; the page notes a real event's id", () => {
  assert.equal(logPath(new URL(`${LOCAL}/o/film-club/e/alicesmith123456`)), "/o/:slug/e/:id");
  assert.equal(logPath(new URL(`${LOCAL}/o/film-club/e/alicesmith123456.data`)), "/o/:slug/e/:id.data");
  assert.equal(logPath(new URL(`${LOCAL}/o/film-club/e/not-an-id/edit`)), "/o/:slug/e/:id/*");
  const facts = newFacts();
  const context = { get: (k: unknown) => (k === requestFacts ? facts : null) };
  noteEvent(context, "a1b2c3d4e5f6g7h8");
  const line = requestLine(new Request(`${LOCAL}/o/film-club/e/a1b2c3d4e5f6g7h8`), 200, 3, facts);
  assert.equal(line.path, "/o/:slug/e/:id");
  assert.equal(line.event, "a1b2c3d4e5f6g7h8");
  assert.equal(requestLine(new Request(`${LOCAL}/health`), 200, 3, newFacts()).event, undefined);
});

// Codex's finding on PR 38: no page noted the event it found, so a guest's view of a published event left a line with
// `/o/:slug/e/:id` and no event. The public page notes the id once the store has found a published event, and never
// for one it did not find, so the log cannot tell a typed id that exists from one that does not.
test("a guest's view of a published event names the event in its line, and a missing or hidden event does not", async (t) => {
  const published = "loggedpublished1";
  const pending = "loggedpending001";
  await db.batch([
    ...eventInserts(db, { id: published, organization_id: FILM.id, status: "published", published_revision: 1, revisions: [{ number: 1, state: "accepted" }] }),
    ...eventInserts(db, { id: pending, organization_id: FILM.id, status: "pending_approval", revisions: [{ number: 1, state: "proposed" }] }),
  ]);
  for (const suffix of ["", ".data"]) {
    const seen = await send(t, new Request(`${LOCAL}/o/${FILM.slug}/e/${published}${suffix}`));
    assert.equal(seen.response.status, 200, suffix);
    assert.deepEqual({ ...onlyLine(seen.printed), ms: 0 }, { kind: "request", method: "GET", path: `/o/:slug/e/:id${suffix}`, status: 200, ms: 0, organization: null, member: null, event: published });
  }
  for (const [slug, id] of [[FILM.slug, "nosucheventid001"], [FILM.slug, pending], ["no-such-team", published]]) {
    const missing = await send(t, new Request(`${LOCAL}/o/${slug}/e/${id}`));
    assert.equal(missing.response.status, 404, `${slug}/${id}`);
    assert.deepEqual({ ...onlyLine(missing.printed), ms: 0 }, { kind: "request", method: "GET", path: "/o/:slug/e/:id", status: 404, ms: 0, organization: null, member: null }, `${slug}/${id}`);
  }
});

test("a page that fails part-way through its stream still leaves one line, written when the body ends, with the reason", async () => {
  const printed: string[] = [];
  const store = new Map<unknown, unknown>();
  const context = { set: (k: typeof requestFacts, v: Facts) => void store.set(k, v), get: (k: unknown) => store.get(k) };
  const response = await logged(
    new Request(`${LOCAL}/o/film-club`),
    context,
    async (_req, ctx) => {
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          controller.enqueue(new TextEncoder().encode("<html>"));
          noteFailure(ctx, new Error("render failed for a@b.c"));
          controller.close();
        },
      });
      return new Response(body, { status: 200 });
    },
    (text) => void printed.push(text),
  );
  assert.equal(printed.length, 0, "the line waits for the body to end");
  assert.equal(await response.text(), "<html>");
  assert.equal(printed.length, 1);
  const line = JSON.parse(printed[0]) as LogLine;
  assert.equal(line.status, 200);
  assert.equal(line.error, "Error (unexpected)");
});

test("a body the reader gives up on still leaves its one line", async () => {
  const printed: string[] = [];
  const store = new Map<unknown, unknown>();
  const context = { set: (k: typeof requestFacts, v: Facts) => void store.set(k, v), get: (k: unknown) => store.get(k) };
  const response = await logged(
    new Request(`${LOCAL}/o/film-club`),
    context,
    async () => new Response(new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array([60])) }), { status: 200 }),
    (text) => void printed.push(text),
  );
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(printed.length, 1);
});
