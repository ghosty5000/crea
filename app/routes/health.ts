import { env } from "cloudflare:workers";
import { databaseAnswers } from "../lib/store.ts";

declare const __CREA_RELEASE__: string;

// A database read that has not answered by then counts as no answer, so a monitor hears "down" rather than nothing.
export const DATABASE_DEADLINE_MS = 5_000;

// Whether `db` answers one read in time. A missing binding is no answer.
export async function databaseUp(db: D1Database | undefined, deadlineMs = DATABASE_DEADLINE_MS): Promise<boolean> {
  if (!db) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), deadlineMs)));
  try {
    return await Promise.race([databaseAnswers(db), late]);
  } finally {
    clearTimeout(timer);
  }
}

// GET /health: the release, and whether the database answers one read (databaseAnswers in app/lib/store.ts). A
// database that is unbound, fails or is too slow makes it 503, which a monitor reads as down, and the body names the
// database. No cache may keep it: a stale ok would hide an outage.
export async function loader() {
  const up = await databaseUp(env.DB as D1Database | undefined);
  return Response.json(
    { ok: up, release: __CREA_RELEASE__, database: up ? "ok" : "unreachable" },
    { status: up ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
