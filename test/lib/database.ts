// A real local D1 for a unit test, the same engine the local runner uses, in its own new folder with every migration
// applied. Also plain SQL helpers that put rows in place for a test. They write around the store on purpose, so a
// test can set up what the store would refuse to save, and so a read is never proven with the write it depends on.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import { migrate } from "../../scripts/live.ts";

export type TestDatabase = { db: D1Database; dispose(): Promise<void> };

export async function freshDatabase(): Promise<TestDatabase> {
  const stateDir = mkdtempSync(join(tmpdir(), "crea-test-db-"));
  try {
    await migrate(stateDir);
    const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
    return {
      db: proxy.env.DB,
      async dispose() {
        try {
          await proxy.dispose();
        } finally {
          rmSync(stateDir, { recursive: true, force: true });
        }
      },
    };
  } catch (err) {
    rmSync(stateDir, { recursive: true, force: true });
    throw err;
  }
}

export const AT = "2026-12-09T12:00:00.000Z";

export type RevisionFixture = {
  number: number;
  state: string;
  based_on?: number | null;
  title?: string;
  starts_at?: string;
  time_zone?: string;
  place?: string;
  summary?: string;
  created_by?: string;
  decided_by?: string | null;
};

export type EventFixture = {
  id: string;
  organization_id: string;
  created_by?: string;
  // The status the event ends with. It is saved as pending_approval first, as the database requires.
  status: string;
  published_revision?: number | null;
  revisions: RevisionFixture[];
  created_at?: string;
};

// who_may_propose is written as given, so a test can put in place a value the store's createOrganization refuses.
export function organizationInsert(db: D1Database, id: string, slug: string, name = slug, who_must_approve: string | null = "lead", who_may_propose = "members"): D1PreparedStatement {
  return db
    .prepare("INSERT INTO organizations (id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, created_at) VALUES (?, ?, ?, 'America/New_York', ?, ?, 0, ?)")
    .bind(id, slug, name, who_may_propose, who_must_approve, AT);
}

export function memberInsert(db: D1Database, organizationId: string, userId: string, role: string, name = userId): D1PreparedStatement {
  return db.prepare("INSERT INTO memberships (organization_id, workos_user_id, role, name, created_at) VALUES (?, ?, ?, ?, ?)").bind(organizationId, userId, role, name, AT);
}

// One membership_changes row, as the operator's commands write them: `added`, `removed` (role NULL) or `invited`.
export function changeInsert(db: D1Database, organizationId: string, userId: string, action: string, role: string | null = null, at = AT): D1PreparedStatement {
  return db
    .prepare("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES (?, ?, ?, ?, 'operator', 'test', ?)")
    .bind(organizationId, userId, action, role, at);
}

// What removing a member leaves, as `m1-09-operator-commands` will do it: no memberships row, and a `removed` row.
export function removal(db: D1Database, organizationId: string, userId: string): D1PreparedStatement[] {
  return [db.prepare("DELETE FROM memberships WHERE organization_id = ? AND workos_user_id = ?").bind(organizationId, userId), changeInsert(db, organizationId, userId, "removed")];
}

export function revisionInsert(db: D1Database, event: Pick<EventFixture, "id" | "organization_id">, r: RevisionFixture): D1PreparedStatement {
  const decidedBy = r.decided_by === undefined ? (r.state === "accepted" || r.state === "declined" ? "decider" : null) : r.decided_by;
  return db
    .prepare(
      `INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.organization_id,
      event.id,
      r.number,
      r.state,
      r.based_on ?? null,
      r.title ?? `Title of ${event.id} revision ${r.number}`,
      r.starts_at ?? "2026-12-21T00:00:00.000Z",
      r.time_zone ?? "America/New_York",
      r.place ?? "Room 1",
      r.summary ?? "A summary.",
      r.created_by ?? "author",
      decidedBy,
      decidedBy === null ? null : AT,
      AT,
    );
}

// The statements that save one event with its revisions, then set its final status and published revision.
export function eventInserts(db: D1Database, event: EventFixture): D1PreparedStatement[] {
  return [
    db
      .prepare("INSERT INTO events (id, organization_id, created_by, status, created_at) VALUES (?, ?, ?, 'pending_approval', ?)")
      .bind(event.id, event.organization_id, event.created_by ?? "author", event.created_at ?? AT),
    ...event.revisions.map((r) => revisionInsert(db, event, r)),
    db.prepare("UPDATE events SET published_revision = ?, status = ? WHERE id = ?").bind(event.published_revision ?? null, event.status, event.id),
  ];
}

export function historyInsert(db: D1Database, organizationId: string, eventId: string, action: string, revisionNumber: number | null = 1, actorId = "author"): D1PreparedStatement {
  return db
    .prepare("INSERT INTO history (organization_id, event_id, revision_number, action, actor_kind, actor_id, at) VALUES (?, ?, ?, ?, 'person', ?, ?)")
    .bind(organizationId, eventId, revisionNumber, action, actorId, AT);
}

export async function count(db: D1Database, table: string, where = "1 = 1", ...values: unknown[]): Promise<number> {
  return (await db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).bind(...values).first<number>("n")) ?? 0;
}
