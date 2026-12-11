// One JSON line for every request the Worker answers ("m1-22a-health-and-logs" in PLAN-m1.md). Cloudflare keeps
// what a Worker prints, and `wrangler tail` shows it as it happens, so the operator can see what each request did
// without asking anyone.
//
// A line holds the method, the path with its personal parts taken out, the status, the milliseconds taken, the
// organization and member the team gate let through, the event a page found, and the reason a request failed. It
// never holds a cookie, a header, the query string, a form's text, an email address or any text from an error's
// message: those are never copied here. Only the address's path is read, and every segment of it that is not one of
// the app's own words is replaced. Nothing in app/ or workers/ prints anything else (test/log.test.ts checks).
//
// workers/app.ts writes the line once the answer is known. What only a page knows (who the gate let through, why a
// save failed) reaches it through React Router's context, which workers/app.ts creates for each request.
import { createContext } from "react-router";

// What a page notes for its request's line. One object per request, made by `newFacts`.
export type Facts = { organization: string | null; member: string | null; event: string | null; error: string | null };

// The reasons a request can give that are not a thrown error: fixed words, never a message from elsewhere.
export type Reason = "workos_unreachable" | "workos_no_person" | "workos_memberships_failed" | "workos_role_unknown";

export type LogLine = {
  kind: "request";
  method: string;
  path: string;
  status: number;
  ms: number;
  organization: string | null;
  member: string | null;
  event?: string;
  error?: string;
};

// The key the request's Facts are kept under in React Router's context. Unset, it reads as null.
export const requestFacts = createContext<Facts | null>(null);

export const newFacts = (): Facts => ({ organization: null, member: null, event: null, error: null });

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

// One of the fixed reasons above, for a failure that is not thrown, such as WorkOS failing during sign-in. The first
// reason a request gives is kept.
export function noteReason(context: unknown, reason: Reason): void {
  const facts = factsOf(context);
  if (facts && facts.error === null) facts.error = reason;
}

// A page that has found an event in the database notes its id here. The path never keeps an event id, since anyone
// can type any text there; an id noted here is one the store holds.
export function noteEvent(context: unknown, id: string): void {
  const facts = factsOf(context);
  if (facts) facts.event = id;
}

// The words of the app's own addresses (app/routes.ts), and the two names React Router asks for itself: the root's
// data at /_root.data and the route list at /__manifest. A path segment that is none of these is replaced. A route
// added later shows as `*` until its words are added here.
const WORDS = new Set(["health", "sign-in", "callback", "sign-out", "teams", "o", "e", "_root", "__manifest"]);
// React Router asks for a page's data at the page's address with .data on the end.
const DATA = ".data";

// The path of `url` as a line may hold it. /o/<slug> keeps the word o and puts `:slug` for the team, since the line
// names the organization by id once the gate has let the person through. /o/<slug>/e/<event id> puts `:id` for the
// event, whose id the page notes in `event` once it has found it (noteEvent). Any other segment that is not one of
// WORDS becomes `*`. The query string is dropped.
export function logPath(url: URL): string {
  let path = url.pathname;
  const data = path.endsWith(DATA) && path !== DATA;
  if (data) path = path.slice(0, -DATA.length);
  const segments = path.split("/");
  const kept = segments.map((segment, i) => {
    if (segment === "") return "";
    if (i === 2 && segments[1] === "o") return ":slug";
    if (i === 4 && segments[1] === "o" && segments[3] === "e") return ":id";
    return WORDS.has(segment) ? segment : "*";
  });
  return kept.join("/") + (data ? DATA : "");
}

// Why an error happened, in words that cannot carry anything a person typed, a secret or WorkOS's text: the error's
// class, if it is one of the standard ones, and a fixed category. Its message is read only to tell a database error
// (D1 starts its messages with D1_) from others; none of it is copied. "Error (database)", "TimeoutError (timeout)".
const CLASSES = new Set(["Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "AbortError", "TimeoutError", "DOMException"]);
export function errorReason(error: unknown): string {
  if (!(error instanceof Error) && !(typeof DOMException !== "undefined" && error instanceof DOMException)) return "NotAnError (unexpected)";
  const { name, message } = error as { name: unknown; message: unknown };
  const named = typeof name === "string" && CLASSES.has(name) ? name : "Error";
  const category = named === "TimeoutError" || named === "AbortError" ? "timeout" : typeof message === "string" && /^D1_[A-Z_]*\b/.test(message) ? "database" : "unexpected";
  return `${named} (${category})`;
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
  if (facts.event !== null) line.event = facts.event;
  if (facts.error !== null) line.error = facts.error;
  return line;
}

// Answers `request` with `serve`, handing it a context that holds this request's Facts, then prints the one line.
// `context` is React Router's RouterContextProvider, made by the caller so this file needs nothing of the Worker.
// A response with a body is printed for once its body has been sent, or the reader has given up on it, so a page
// that fails part-way through its stream (app/entry.server.tsx) notes the reason on the same line. If `serve`
// throws, the line says 500 with the reason, and the error is thrown on.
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
    let written = false;
    const print = () => {
      if (written) return;
      written = true;
      write(JSON.stringify(requestLine(request, response.status, Date.now() - start, facts)));
    };
    if (!response.body) {
      print();
      return response;
    }
    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            print();
            controller.close();
          } else controller.enqueue(value);
        } catch (err) {
          if (facts.error === null) facts.error = errorReason(err);
          print();
          controller.error(err);
        }
      },
      async cancel(reason) {
        print();
        await reader.cancel(reason);
      },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (err) {
    if (facts.error === null) facts.error = errorReason(err);
    write(JSON.stringify(requestLine(request, 500, Date.now() - start, facts)));
    throw err;
  }
}
