// node test/live/lib/inspect-filings.ts <state folder> <JSON list of event ids>
// For test/live/store-writes.ts: opens the local database in <state folder> on a fresh database engine and prints, as
// its last line, one JSON object with the row counts and every way a filing on disk is not whole, including any of the
// given ids, which the store reported saved, that is missing.
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";

export type Counts = { events: number; revisions: number; history: number; usedTokens: number; broken: string[] };

const [stateDir, ids] = process.argv.slice(2);
if (!stateDir || !ids) throw new Error("inspect-filings.ts needs a state folder and a JSON list of ids");
const mustHave: string[] = JSON.parse(ids);
const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
try {
  const db = proxy.env.DB;
  const one = async (sql: string, ...values: unknown[]) => (await db.prepare(sql).bind(...values).first<number>("n")) ?? 0;
  const broken: string[] = [];
  const checks: [string, string][] = [
    ["an event with no revision", "SELECT count(*) AS n FROM events e WHERE NOT EXISTS (SELECT 1 FROM event_revisions r WHERE r.event_id = e.id)"],
    ["an event with no history row", "SELECT count(*) AS n FROM events e WHERE NOT EXISTS (SELECT 1 FROM history h WHERE h.event_id = e.id)"],
    ["an event whose form token is not marked used", "SELECT count(*) AS n FROM events e WHERE NOT EXISTS (SELECT 1 FROM form_tokens t WHERE t.event_id = e.id AND t.used_at IS NOT NULL)"],
    ["a revision without its event", "SELECT count(*) AS n FROM event_revisions r WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = r.event_id)"],
    ["a history row without its event", "SELECT count(*) AS n FROM history h WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = h.event_id)"],
    ["a used token that names no event", "SELECT count(*) AS n FROM form_tokens WHERE used_at IS NOT NULL AND (event_id IS NULL OR NOT EXISTS (SELECT 1 FROM events e WHERE e.id = event_id))"],
  ];
  for (const [what, sql] of checks) {
    const n = await one(sql);
    if (n > 0) broken.push(`${n} × ${what}`);
  }
  for (const id of mustHave) {
    if ((await one("SELECT count(*) AS n FROM events WHERE id = ?", id)) !== 1) broken.push(`event ${id}, which the store reported saved, is missing`);
  }
  const counts: Counts = {
    events: await one("SELECT count(*) AS n FROM events"),
    revisions: await one("SELECT count(*) AS n FROM event_revisions"),
    history: await one("SELECT count(*) AS n FROM history"),
    usedTokens: await one("SELECT count(*) AS n FROM form_tokens WHERE used_at IS NOT NULL"),
    broken,
  };
  console.log(JSON.stringify(counts));
} finally {
  await proxy.dispose();
}
