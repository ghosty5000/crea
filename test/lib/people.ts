// What the gate's tests share: session cookies sealed for a made-up person, a database handle that counts the
// queries sent through it, and a way to see what the gate answered, whether it let the request through or threw.
import { sessionCookie } from "../../app/lib/auth.ts";
import type { Gated } from "../../app/lib/gate.ts";

// A deployed build, which is the one strangers reach. The cookie passwords the tests make up are not placeholders.
export const DEPLOYED = false;
export const ORIGIN = "https://crea.test";

// What a browser sends back for one Set-Cookie value: its name and value, without the flags.
export const pair = (setCookie: string) => setCookie.split(";")[0];

// The Cookie header of a browser signed in as `userId`.
export async function cookieFor(userId: string, cookiePassword: string, now = Date.now()): Promise<string> {
  const session = { userId, email: `${userId}@example.com`, sessionId: `session_${userId}` };
  return pair(await sessionCookie(session, cookiePassword, new URL(ORIGIN), DEPLOYED, now));
}

export function asking(path: string, cookie?: string, init: RequestInit = {}): Request {
  return new Request(`${ORIGIN}${path}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), ...(cookie ? { Cookie: cookie } : {}) } });
}

// The same database, counting every statement prepared and every batch or exec sent through this handle. The store
// prepares each statement it runs, so the count is the number of queries a request made.
export function counting(db: D1Database): { db: D1Database; queries: () => number; reset: () => void } {
  let n = 0;
  const counted = new Set<string | symbol>(["prepare", "batch", "exec", "dump", "withSession"]);
  const handle = new Proxy(db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (counted.has(key)) n += 1;
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { db: handle, queries: () => n, reset: () => void (n = 0) };
}

// An answer as bytes, so two answers can be compared whole: status, status text, every header and the body.
export type Bytes = { status: number; statusText: string; headers: [string, string][]; body: string };
export async function bytesOf(response: Response): Promise<Bytes> {
  return {
    status: response.status,
    statusText: response.statusText,
    headers: [...response.headers].sort(([a], [b]) => a.localeCompare(b)),
    body: Buffer.from(await response.clone().arrayBuffer()).toString("base64"),
  };
}

// What became of a request at the gate: let through, sent to sign in, or answered 404.
export type Outcome = { kind: "through"; gated: Gated } | { kind: "sign-in"; response: Response } | { kind: "not-found"; response: Response } | { kind: "other"; response: Response };
export async function outcome(passing: Promise<Gated>): Promise<Outcome> {
  try {
    return { kind: "through", gated: await passing };
  } catch (thrown) {
    if (!(thrown instanceof Response)) throw thrown;
    if (thrown.status === 302 && thrown.headers.get("Location") === "/sign-in") return { kind: "sign-in", response: thrown };
    if (thrown.status === 404) return { kind: "not-found", response: thrown };
    return { kind: "other", response: thrown };
  }
}
