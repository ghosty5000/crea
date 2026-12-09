// Every query Crea makes. No other file in app/ or workers/ may call the database, and the lint rule
// crea/db-only-in-store holds that.
//
// How organizations stay apart (STACK.md hard limit 5). A read of a team's data takes an OrgAccess, never an
// organization id. Only accessFor makes one, and only from the person's current row in memberships. The class behind
// it is not exported and has a private field, so no other file can build one, by `new` or by hand. Code that reads a
// team's data without checking membership therefore fails the type check. Every query below also filters by the
// access's organization id on each table it touches, so one forgotten join condition is not a leak.
//
// Guests get publicEvent, which can return nothing but a published event's published, accepted revision (hard limit 6).
import { batch } from "./db.ts";
import type { ApprovalPolicy, Role } from "./rules.ts";

// The lists the database leaves to this file (see migrations/0001_base.sql). A stored value outside a list was
// written by a newer release, and is treated as the least it could mean: no access, not public.
const ROLES: readonly string[] = ["lead", "member"] satisfies Role[];
export type ProposePolicy = "members" | "leads";
const PROPOSE_POLICIES: readonly string[] = ["members", "leads"] satisfies ProposePolicy[];
export type RevisionState = "proposed" | "accepted" | "declined" | "replaced";
export type HistoryAction = "proposed" | "accepted" | "declined" | "published" | "took_down";
// An assistant is an AI assistant acting for the person in actor_id.
export type ActorKind = "person" | "assistant" | "operator";
const ACTOR_KINDS: readonly string[] = ["person", "assistant", "operator"] satisfies ActorKind[];
export type Actor = { kind: ActorKind; id: string };

export type Organization = {
  id: string;
  slug: string;
  name: string;
  time_zone: string;
  who_may_propose: string;
  who_must_approve: ApprovalPolicy;
  minimum_lead_time_days: number;
};

export type Member = { workos_user_id: string; organization_id: string; role: Role; name: string };

// status and state are the stored text, which a newer release may have written, so they are not narrowed.
export type Revision = {
  number: number;
  state: string;
  based_on: number | null;
  title: string;
  starts_at: string;
  time_zone: string;
  place: string;
  summary: string;
  created_by: string;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
};

export type EventRecord = { id: string; status: string; published_revision: number | null; created_by: string; created_at: string };
// An event as a list shows it: with its newest revision.
export type EventSummary = EventRecord & { latest: Revision };
export type EventDetail = EventRecord & { revisions: Revision[] };

export type HistoryRow = { id: number; revision_number: number | null; action: string; actor_kind: string; actor_id: string; at: string };

// The only fields a guest is ever given.
export type PublicEvent = {
  id: string;
  title: string;
  starts_at: string;
  time_zone: string;
  place: string;
  summary: string;
  organization: { slug: string; name: string };
};

class Access {
  readonly #db: D1Database;
  readonly organization: Readonly<Organization>;
  readonly member: Readonly<Member>;

  constructor(db: D1Database, organization: Organization, member: Member) {
    this.#db = db;
    this.organization = Object.freeze(organization);
    this.member = Object.freeze(member);
    Object.freeze(this);
  }

  // Throws for anything that is not an Access made here, so a forged object cannot reach a query.
  static db(access: Access): D1Database {
    return access.#db;
  }
}

// Proof that `member` is on `organization` right now. The type is exported and the class is not.
export type OrgAccess = Access;

const isId = (value: unknown): value is string => typeof value === "string" && value !== "";

// The same answer for "no such team" and "not your team", so a page cannot tell a stranger which slugs exist.
export async function accessFor(db: D1Database, userId: string, slug: string): Promise<OrgAccess | null> {
  if (!isId(userId) || !isId(slug)) return null;
  const row = await db
    .prepare(
      `SELECT o.id, o.slug, o.name, o.time_zone, o.who_may_propose, o.who_must_approve, o.minimum_lead_time_days,
              m.workos_user_id, m.role, m.name AS member_name
       FROM memberships m JOIN organizations o ON o.id = m.organization_id
       WHERE o.slug = ? AND m.workos_user_id = ?`,
    )
    .bind(slug, userId)
    .first<Organization & { workos_user_id: string; role: string; member_name: string; who_must_approve: string | null }>();
  if (!row || !ROLES.includes(row.role)) return null;
  // A policy this release does not know is not read as "no approval needed".
  if (row.who_must_approve !== null && row.who_must_approve !== "lead") return null;
  return new Access(
    db,
    {
      id: row.id,
      slug: row.slug,
      name: row.name,
      time_zone: row.time_zone,
      who_may_propose: row.who_may_propose,
      who_must_approve: row.who_must_approve,
      minimum_lead_time_days: row.minimum_lead_time_days,
    },
    { workos_user_id: row.workos_user_id, organization_id: row.id, role: row.role as Role, name: row.member_name },
  );
}

const REVISION_COLUMNS = "r.number, r.state, r.based_on, r.title, r.starts_at, r.time_zone, r.place, r.summary, r.created_by, r.decided_by, r.decided_at, r.created_at";

// Copies the revision columns by name, so a row that also carries its event's columns gives up only these.
function revisionOf(row: Revision): Revision {
  return {
    number: row.number,
    state: row.state,
    based_on: row.based_on,
    title: row.title,
    starts_at: row.starts_at,
    time_zone: row.time_zone,
    place: row.place,
    summary: row.summary,
    created_by: row.created_by,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    created_at: row.created_at,
  };
}

// The organization's events, newest first, each with its newest revision.
export async function eventsFor(access: OrgAccess): Promise<EventSummary[]> {
  const organizationId = access.organization.id;
  const { results } = await Access.db(access)
    .prepare(
      `SELECT e.id, e.status, e.published_revision, e.created_by AS event_created_by, e.created_at AS event_created_at, ${REVISION_COLUMNS}
       FROM events e
       JOIN event_revisions r ON r.organization_id = e.organization_id AND r.event_id = e.id
       WHERE e.organization_id = ?1
         AND r.number = (SELECT max(number) FROM event_revisions WHERE organization_id = ?1 AND event_id = e.id)
       ORDER BY e.created_at DESC, e.id`,
    )
    .bind(organizationId)
    .all<Revision & { id: string; status: string; published_revision: number | null; event_created_by: string; event_created_at: string }>();
  return results.map((row) => ({
    id: row.id,
    status: row.status,
    published_revision: row.published_revision,
    created_by: row.event_created_by,
    created_at: row.event_created_at,
    latest: revisionOf(row),
  }));
}

// One event of the organization with every revision, oldest first. Null for an id that is not this organization's.
export async function eventFor(access: OrgAccess, eventId: string): Promise<EventDetail | null> {
  if (!isId(eventId)) return null;
  const db = Access.db(access);
  const organizationId = access.organization.id;
  // One batch, so the event and its revisions are read at the same moment.
  const [event, revisions] = await batch(db, [
    db.prepare("SELECT id, status, published_revision, created_by, created_at FROM events WHERE organization_id = ? AND id = ?").bind(organizationId, eventId),
    db.prepare(`SELECT ${REVISION_COLUMNS} FROM event_revisions r WHERE r.organization_id = ? AND r.event_id = ? ORDER BY r.number`).bind(organizationId, eventId),
  ]);
  const record = (event.results as EventRecord[])[0];
  if (!record) return null;
  return { ...record, revisions: (revisions.results as Revision[]).map(revisionOf) };
}

// What happened to one event of the organization, oldest first. Empty for an id that is not this organization's.
export async function historyFor(access: OrgAccess, eventId: string): Promise<HistoryRow[]> {
  if (!isId(eventId)) return [];
  const { results } = await Access.db(access)
    .prepare("SELECT id, revision_number, action, actor_kind, actor_id, at FROM history WHERE organization_id = ? AND event_id = ? ORDER BY id")
    .bind(access.organization.id, eventId)
    .all<HistoryRow>();
  return results;
}

// What a guest may see of an event, or null. The query is the allow-list: the status is exactly published, the
// revision is the one the event points at, and that revision is accepted. Any other status or state, including one a
// newer release adds, gives null.
export async function publicEvent(db: D1Database, slug: string, eventId: string): Promise<PublicEvent | null> {
  if (!isId(slug) || !isId(eventId)) return null;
  const row = await db
    .prepare(
      `SELECT e.id, r.title, r.starts_at, r.time_zone, r.place, r.summary, o.slug, o.name
       FROM organizations o
       JOIN events e ON e.organization_id = o.id
       JOIN event_revisions r ON r.organization_id = e.organization_id AND r.event_id = e.id AND r.number = e.published_revision
       WHERE o.slug = ? AND e.id = ? AND e.status = 'published' AND r.state = 'accepted' AND r.decided_by IS NOT NULL`,
    )
    .bind(slug, eventId)
    .first<Omit<PublicEvent, "organization"> & { slug: string; name: string }>();
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    starts_at: row.starts_at,
    time_zone: row.time_zone,
    place: row.place,
    summary: row.summary,
    organization: { slug: row.slug, name: row.name },
  };
}

// Whether the database answers a query, for the health address. It reads no table, and a failure is an answer,
// not an error: the caller reports "down" and still responds.
export async function databaseAnswers(db: D1Database): Promise<boolean> {
  try {
    return (await db.prepare("SELECT 1 AS up").first<number>("up")) === 1;
  } catch {
    return false;
  }
}

// 16 characters from a-z and 0-9, each drawn evenly. 252 is the largest multiple of 36 a byte can stay under, so
// bytes from 252 up are thrown away and no character is likelier than another.
const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export function newId(): string {
  let id = "";
  while (id.length < 16) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < 252 && id.length < 16) id += ID_ALPHABET[byte % 36];
    }
  }
  return id;
}

// One moment in UTC, in the one shape the database keeps: 2026-12-21T00:00:00.000Z.
export function isInstant(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString() === value;
}

// An IANA zone name the platform knows, or UTC. Offsets and made-up names are refused.
// A name is accepted when the platform can format a date in it. Intl.supportedValuesOf lists one spelling per place
// (Asia/Calcutta and not Asia/Kolkata), so it cannot be the test. Intl also takes offsets ("+05:00"), short names
// ("EST") and any letter case, which are not what an organization keeps, so the shape is checked first: "UTC", or
// Area/Place with each part starting with a capital letter.
const ZONE_SHAPE = /^[A-Z][A-Za-z0-9_+-]*(\/[A-Z][A-Za-z0-9_+-]*)+$/;
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value === "UTC") return true;
  if (!ZONE_SHAPE.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// Thrown for input the store will not save. The message says which field and why.
export class Refusal extends Error {}

export type NewOrganization = {
  slug: string;
  name: string;
  time_zone: string;
  who_may_propose: ProposePolicy;
  // Required. Null means filing publishes at once, and only an explicit null says so (R12).
  who_must_approve: ApprovalPolicy;
  minimum_lead_time_days: number;
};

const organizationColumns = "id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days";

// For the operator's commands and the dev seed, not for a page. Run again with a slug that exists, it returns that
// organization unchanged and created: false. The input is checked as unknown, because a script may pass anything.
export async function createOrganization(db: D1Database, input: NewOrganization, now = new Date()): Promise<{ organization: Organization; created: boolean }> {
  const given: Record<string, unknown> = typeof input === "object" && input !== null ? { ...input } : {};
  const { slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days } = given;
  if (typeof slug !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) {
    throw new Refusal("slug must be 1 to 40 lower-case letters, digits or hyphens, and start and end with a letter or digit");
  }
  if (typeof name !== "string" || name.trim() === "" || [...name].length > 200) throw new Refusal("name must be 1 to 200 characters");
  if (!isTimeZone(time_zone)) throw new Refusal(`time_zone ${JSON.stringify(time_zone)} is not an IANA time zone name this platform knows`);
  if (typeof who_may_propose !== "string" || !PROPOSE_POLICIES.includes(who_may_propose)) throw new Refusal('who_may_propose must be "members" or "leads"');
  if (!("who_must_approve" in given) || (who_must_approve !== null && who_must_approve !== "lead")) {
    throw new Refusal('who_must_approve must be given, as "lead" or null');
  }
  if (typeof minimum_lead_time_days !== "number" || !Number.isInteger(minimum_lead_time_days) || minimum_lead_time_days < 0 || minimum_lead_time_days > 365) {
    throw new Refusal("minimum_lead_time_days must be a whole number from 0 to 365");
  }
  const find = () => db.prepare(`SELECT ${organizationColumns} FROM organizations WHERE slug = ?`).bind(slug).first<Organization>();
  const existing = await find();
  if (existing) return { organization: existing, created: false };
  const organization: Organization = { id: newId(), slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days };
  try {
    await db
      .prepare("INSERT INTO organizations (id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(organization.id, slug, name, time_zone, who_may_propose, who_must_approve, minimum_lead_time_days, now.toISOString())
      .run();
  } catch (err) {
    // Another run created the slug between the read and the write. Anything else is a real failure.
    const raced = await find();
    if (raced) return { organization: raced, created: false };
    throw err;
  }
  return { organization, created: true };
}

export type NewMember = { workos_user_id: string; role: Role; name: string };

const memberColumns = "workos_user_id, organization_id, role, name";

// For the operator's commands, the sign-in callback and the dev seed. Saves the membership and its
// membership_changes row together. For a person already on the team it changes nothing and returns their row with
// created: false, whatever role was asked for: changing a role is its own action.
export async function addMember(db: D1Database, organizationId: string, input: NewMember, actor: Actor, now = new Date()): Promise<{ member: Member; created: boolean }> {
  const given: Record<string, unknown> = typeof input === "object" && input !== null ? { ...input } : {};
  const { workos_user_id, role, name } = given;
  if (!isId(organizationId)) throw new Refusal("organization id must be a non-empty string");
  if (!isId(workos_user_id) || workos_user_id.length > 200) throw new Refusal("workos_user_id must be 1 to 200 characters");
  if (typeof role !== "string" || !ROLES.includes(role)) throw new Refusal('role must be "lead" or "member"');
  if (typeof name !== "string" || [...name].length > 200) throw new Refusal("name must be at most 200 characters");
  if (typeof actor !== "object" || actor === null || !ACTOR_KINDS.includes(actor.kind) || !isId(actor.id)) {
    throw new Refusal('actor must be { kind: "person" | "assistant" | "operator", id }');
  }
  const find = () => db.prepare(`SELECT ${memberColumns} FROM memberships WHERE organization_id = ? AND workos_user_id = ?`).bind(organizationId, workos_user_id).first<Member>();
  const existing = await find();
  if (existing) return { member: existing, created: false };
  const at = now.toISOString();
  try {
    await batch(db, [
      db.prepare("INSERT INTO memberships (organization_id, workos_user_id, role, name, created_at) VALUES (?, ?, ?, ?, ?)").bind(organizationId, workos_user_id, role, name, at),
      db
        .prepare("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) VALUES (?, ?, 'added', ?, ?, ?, ?)")
        .bind(organizationId, workos_user_id, role, actor.kind, actor.id, at),
    ]);
  } catch (err) {
    const raced = await find();
    if (raced) return { member: raced, created: false };
    throw err;
  }
  return { member: { workos_user_id, organization_id: organizationId, role: role as Role, name }, created: true };
}
