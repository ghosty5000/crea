// One JSON line for every request the Worker answers ("m1-22a-health-and-logs" in PLAN-m1.md). Cloudflare keeps
// what a Worker prints, and `wrangler tail` shows it as it happens, so the operator can see what each request did
// without asking anyone.
//
// A line holds the method, the path with its personal parts taken out, the status, the milliseconds taken, the
// organization and member the team gate let through, and the reason a request failed. It never holds a cookie, a
// header, the query string, a form's text or an email address: those are never read here. Only the address's path is
// read, and every segment of it that is not one of the app's own words or an event id is replaced.
//
// workers/app.ts writes the line once the answer is known. What only a page knows (who the gate let through, why a
// save failed) reaches it through React Router's context, which workers/app.ts creates for each request.
import { createContext } from "react-router";

// What a page notes for its request's line. One object per request, made by `newFacts`.
export type Facts = { organization: string | null; member: string | null; error: string | null };

export type LogLine = {
  kind: "request";
  method: string;
  path: string;
  status: number;
  ms: number;
  organization: string | null;
  member: string | null;
  error?: string;
};

// The key the request's Facts are kept under in React Router's context. Unset, it reads as null.
export const requestFacts = createContext<Facts | null>(null);

export const newFacts = (): Facts => ({ organization: null, member: null, error: null });

// The request's Facts, from the context a loader, an action or the server entry was handed. Anything else, such as a
// test's `{}`, has none, and the note is dropped.
function factsOf(context: unknown): Facts | null {
  const get = (context as { get?: unknown } | null | undefined)?.get;
  if (typeof get !== "function") return null;
  try {
    return (get as (key: typeof requestFacts) => Facts | null).call(context, requestFacts);
  } catch {
    return null;
  }
}

// The team gate calls this when it lets a member through: the organization's id and the member's WorkOS user id,
// never a name or an email.
export function noteAccess(context: unknown, access: { organization: { id: string }; member: { workos_user_id: string } }): void {
  const facts = factsOf(context);
  if (!facts) return;
  facts.organization = access.organization.id;
  facts.member = access.member.workos_user_id;
}

// Why a request failed, such as a save the database refused. The server entry's handleError calls this for every
// error a loader or action throws. The first reason a request gives is kept.
export function noteFailure(context: unknown, error: unknown): void {
  const facts = factsOf(context);
  if (facts && facts.error === null) facts.error = errorReason(error);
}

// The words of the app's own addresses (app/routes.ts), and the two names React Router asks for itself: the root's
// data at /_root.data and the route list at /__manifest. A path segment that is none of these is replaced, unless it
// is an event id after `e`. A route added later shows as `*` until its words are added here.
const WORDS = new Set(["health", "sign-in", "callback", "sign-out", "teams", "o", "e", "_root", "__manifest"]);
// An event id as the store makes it (newId in app/lib/store.ts): 16 characters from a-z and 0-9.
const EVENT_ID = /^[a-z0-9]{16}$/;
// React Router asks for a page's data at the page's address with .data on the end.
const DATA = ".data";

// The path of `url` as a line may hold it. /o/<slug> keeps the word o and puts `:slug` for the team, since the line
// names the organization by id once the gate has let the person through. An event id is kept where the public page
// and the team's own event pages put it, /o/<slug>/e/<event id>. Any other segment that is not one of WORDS becomes
// `*`. The query string is dropped.
export function logPath(url: URL): string {
  let path = url.pathname;
  const data = path.endsWith(DATA) && path !== DATA;
  if (data) path = path.slice(0, -DATA.length);
  const segments = path.split("/");
  const kept = segments.map((segment, i) => {
    if (segment === "") return "";
    if (i === 2 && segments[1] === "o") return ":slug";
    if (i === 4 && segments[1] === "o" && segments[3] === "e" && EVENT_ID.test(segment)) return segment;
    return WORDS.has(segment) ? segment : "*";
  });
  return kept.join("/") + (data ? DATA : "");
}

// An error's name and message, cut down so that nothing a person typed or a secret can ride along: text in quotes
// (where Crea's own messages quote a value they refused) is dropped, as is anything holding an @, any run of 20 or
// more letters, digits and token marks (a key, a token, a sealed cookie), and everything past 200 characters. A run
// of capital letters and underscores alone is kept: that is how a setting is named, as in "WORKOS_COOKIE_PASSWORD
// must be set", and no key or token Crea holds looks like that.
const QUOTED = /"(?:[^"\\]|\\.)*"?|'[^']*'?|`[^`]*`?/g;
const HAS_AT = /\S*@\S*/g;
const TOKEN_LIKE = /[A-Za-z0-9+/=_~%-]{20,}/g;
const SETTING_NAME = /^[A-Z_]+$/;
const REASON_LIMIT = 200;
export function errorReason(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : "a thrown value that is not an Error";
  const cut = raw.replace(QUOTED, "<quoted>").replace(HAS_AT, "<email>").replace(TOKEN_LIKE, (run) => (SETTING_NAME.test(run) ? run : "<redacted>"));
  return [...cut].slice(0, REASON_LIMIT).join("");
}

// The line for one answered request.
export function requestLine(request: Request, status: number, ms: number, facts: Facts): LogLine {
  const line: LogLine = {
    kind: "request",
    method: request.method,
    path: logPath(new URL(request.url)),
    status,
    ms,
    organization: facts.organization,
    member: facts.member,
  };
  if (facts.error !== null) line.error = facts.error;
  return line;
}

// Answers `request` with `serve`, handing it a context that holds this request's Facts, then prints the one line.
// `context` is React Router's RouterContextProvider, made by the caller so this file needs nothing of the Worker.
// If `serve` throws, the line says 500 with the reason, and the error is thrown on.
export async function logged<C extends { set: (key: typeof requestFacts, value: Facts) => void }>(
  request: Request,
  context: C,
  serve: (request: Request, context: C) => Promise<Response>,
  write: (text: string) => void = console.log,
): Promise<Response> {
  const facts = newFacts();
  context.set(requestFacts, facts);
  const start = Date.now();
  try {
    const response = await serve(request, context);
    write(JSON.stringify(requestLine(request, response.status, Date.now() - start, facts)));
    return response;
  } catch (err) {
    if (facts.error === null) facts.error = errorReason(err);
    write(JSON.stringify(requestLine(request, 500, Date.now() - start, facts)));
    throw err;
  }
}
