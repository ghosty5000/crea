// node scripts/ops/restore-check.ts <event id> [--local [--state <folder>] | --database <name> [--production]]
//
// Reads one event, with its organization and every revision, and prints it. It exits 0 when the event is there and 1
// when it is not, so it is the pass or fail of the restore drill. It only reads. See docs/runbook.md.
import { checkEventId, describe, guard, main, parseTarget, query, sqlText, type Target } from "./d1.ts";

export type Found = { event: Record<string, unknown>; revisions: Record<string, unknown>[] };

// The event and its revisions, or null when the database has no event with this id.
export function readEvent(target: Target, eventId: string): Found | null {
  const id = sqlText(checkEventId(eventId));
  const [events, revisions] = query(
    target,
    `SELECT e.id, o.slug AS organization, e.status, e.published_revision, e.created_by, e.created_at FROM events e JOIN organizations o ON o.id = e.organization_id WHERE e.id = ${id}; ` +
      `SELECT number, state, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at FROM event_revisions WHERE event_id = ${id} ORDER BY number`,
  );
  if (events.length === 0) return null;
  return { event: events[0], revisions };
}

if (import.meta.main) {
  await main(async () => {
    const { target, production, rest } = parseTarget(process.argv.slice(2));
    if (rest.length !== 1) throw new Error("usage: node scripts/ops/restore-check.ts <event id> [--local [--state <folder>] | --database <name> [--production]]");
    const eventId = checkEventId(rest[0]);
    await guard(target, production, "read from");
    const found = readEvent(target, eventId);
    if (!found) {
      throw new Error(`event ${eventId} is not in ${describe(target)}. If you are restoring, follow "Restore the database to an earlier minute" in docs/runbook.md, then run this command again.`);
    }
    return { database: describe(target), ...found };
  });
}
