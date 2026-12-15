// The team gate (STACK.md hard limit 5). Every loader and action of a page under /o/<slug>/ calls `gate` before
// anything else, except the guest routes that test/isolation.test.ts lists, which need no session and read through
// the store's publicEvent. The OrgAccess it returns is the only way a page can read or write that team's data.
//
// It reads the session cookie, then asks the store's accessFor for the person's current row in memberships for that
// one team. It asks WorkOS nothing. Every request reads the row again, so a removed member is refused on their very
// next click.
//
// The routes hand in the Worker's bindings from `cloudflare:workers` and devBuild from Vite's import.meta.env.DEV,
// as they do for auth.ts, which keeps this file loadable by the unit tests.
import { openSession } from "./auth.ts";
import { noteAccess } from "./log.ts";
import { accessFor } from "./store.ts";
import type { OrgAccess } from "./store.ts";

// What the gate needs of the Worker's bindings. The Worker's own `env` fits.
export type GateEnv = { DB: D1Database; WORKOS_COOKIE_PASSWORD: string; WORKOS_COOKIE_PASSWORD_PREVIOUS?: string };

// A request the gate let through. `headers` go on the page's answer: during a planned key change they hold the
// Set-Cookie that hands the browser its session sealed with the current key (docs/runbook.md, "Changing the cookie
// key"), and at any other time they are empty.
export type Gated = { access: OrgAccess; headers: Headers };

// Every answer of the gate depends on one browser's cookie, so no cache may keep it.
const NO_STORE = "private, no-store";

// Throws the answer for a request that may not pass, the way a loader or action throws a Response:
//   * no session cookie, or one that does not open: a redirect to /sign-in, before the database is asked anything;
//   * a session, but no membership row for this person in this team: a 404. The same 404, byte for byte, answers a
//     team that does not exist, another team's member and a removed member, so nothing tells them the team exists.
//
// `context` is the React Router context the loader or action was handed. When the gate lets a member through, it
// notes the organization's id and the member's id there for the request's log line (app/lib/log.ts). Every route
// passes it; test/log.test.ts checks that.
export async function gate(request: Request, slug: string | undefined, env: GateEnv, devBuild: boolean, context?: unknown): Promise<Gated> {
  const opened = await openSession(request, env.WORKOS_COOKIE_PASSWORD, env.WORKOS_COOKIE_PASSWORD_PREVIOUS, devBuild);
  if (!opened) throw new Response(null, { status: 302, headers: { Location: "/sign-in", "Cache-Control": NO_STORE } });
  const access = typeof slug === "string" ? await accessFor(env.DB, opened.session.userId, slug) : null;
  if (!access) throw new Response(null, { status: 404, statusText: "Not Found", headers: { "Cache-Control": NO_STORE } });
  noteAccess(context, access);
  const headers = new Headers();
  if (opened.resealed) headers.append("Set-Cookie", opened.resealed);
  return { access, headers };
}
