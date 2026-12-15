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
import { approve, file } from "./rules.ts";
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

// The teams a person is on right now, by name, for the page a person lands on after sign-in. It reads memberships by
// person, the one read that is not inside a single organization, and gives back only the slug and name of each team
// accessFor would let this person into: a role or an approval policy this release does not know is left out here too.
export async function teamsFor(db: D1Database, userId: string): Promise<{ slug: string; name: string }[]> {
  if (!isId(userId)) return [];
  const { results } = await db
    .prepare(
      `SELECT o.slug, o.name, m.role, o.who_must_approve
       FROM memberships m JOIN organizations o ON o.id = m.organization_id
       WHERE m.workos_user_id = ?
       ORDER BY o.name, o.slug`,
    )
    .bind(userId)
    .all<{ slug: string; name: string; role: string; who_must_approve: string | null }>();
  return results
    .filter((row) => ROLES.includes(row.role) && (row.who_must_approve === null || row.who_must_approve === "lead"))
    .map((row) => ({ slug: row.slug, name: row.name }));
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

// What the sign-in callback did with one membership WorkOS holds. "removed" means the person's latest
// membership_changes row in that team is a removal, which stands until the operator invites them again.
export type Joined = "added" | "already_a_member" | "removed" | "no_such_team";

// A membership_changes action as every query here matches it: lower case, with no spaces, tabs or line breaks around
// it. SQLite's trim() alone takes off only spaces, so a row typed by hand as "removed" and a line break would read as
// some other action. The sign-in callback and the operator's commands share this one expression, so that what keeps a
// person out (addMemberFromWorkos) and what lets them back in (recordInvite) can never read the same row two ways.
const MATCHED_ACTION = "lower(trim(action, ' ' || char(9, 10, 11, 12, 13)))";

// For the sign-in callback only: gives the person WorkOS says signed in a membership in the team WorkOS says they
// are on, named by WorkOS's organization id. It never adds a person whose latest membership_changes row in that team
// is `removed`, so a WorkOS membership left behind by a removal step that failed cannot let them back in. An `invited`
// row after the removal, which the operator's invite command writes, is what lets them in again, with the role that row
// names: a WorkOS membership left behind by the removal may still say `lead` when the operator invited a member.
// "removed" is matched as MATCHED_ACTION reads it, whatever its letter case and whatever spaces, tabs or line breaks are
// around it, so a row written by hand cannot slip past by spelling.
//
// The membership and its membership_changes row are saved in one batch. The first statement saves only when the
// person has no row and their latest change is not a removal, and the second only when the first saved its one row.
// D1 runs the batch as one transaction, so a removal that lands between this function's team lookup and its write still
// wins: the first statement then sees the `removed` row and saves nothing. The person is the actor, because it is
// their own sign-in that took up the membership.
export async function addMemberFromWorkos(db: D1Database, workosOrgId: string, input: NewMember, now = new Date()): Promise<Joined> {
  const given: Record<string, unknown> = typeof input === "object" && input !== null ? { ...input } : {};
  const { workos_user_id, role, name } = given;
  if (!isId(workosOrgId) || workosOrgId.length > 200) throw new Refusal("WorkOS organization id must be 1 to 200 characters");
  if (!isId(workos_user_id) || workos_user_id.length > 200) throw new Refusal("workos_user_id must be 1 to 200 characters");
  if (typeof role !== "string" || !ROLES.includes(role)) throw new Refusal('role must be "lead" or "member"');
  if (typeof name !== "string" || [...name].length > 200) throw new Refusal("name must be at most 200 characters");
  const organizationId = await db.prepare("SELECT id FROM organizations WHERE workos_org_id = ?").bind(workosOrgId).first<string>("id");
  if (organizationId === null) return "no_such_team";
  const at = now.toISOString();
  const [saved] = await batch(db, [
    db
      .prepare(
        `WITH latest AS (SELECT ${MATCHED_ACTION} AS action, role FROM membership_changes
                         WHERE organization_id = ?1 AND workos_user_id = ?2 ORDER BY id DESC LIMIT 1)
         INSERT INTO memberships (organization_id, workos_user_id, role, name, created_at)
         SELECT ?1, ?2, coalesce((SELECT role FROM latest WHERE action = 'invited' AND role IN ('lead', 'member')), ?3), ?4, ?5
         WHERE NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND workos_user_id = ?2)
           AND coalesce((SELECT action FROM latest), '') <> 'removed'`,
      )
      .bind(organizationId, workos_user_id, role, name, at),
    db
      .prepare(
        `INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at)
         SELECT ?1, ?2, 'added', (SELECT role FROM memberships WHERE organization_id = ?1 AND workos_user_id = ?2), 'person', ?2, ?3
         WHERE changes() = 1`,
      )
      .bind(organizationId, workos_user_id, at),
  ]);
  if (saved.meta.changes === 1) return "added";
  const there = await db.prepare("SELECT 1 AS there FROM memberships WHERE organization_id = ? AND workos_user_id = ?").bind(organizationId, workos_user_id).first<number>("there");
  return there === 1 ? "already_a_member" : "removed";
}

// How long a form shown to a person stays good for one submit.
export const FORM_TOKEN_MINUTES = 60;

// A token for one form shown to one person in one organization. The form sends it back, and fileEvent uses it to
// make sure a form sent twice makes one event. 32 random characters, so it cannot be guessed.
export async function newFormToken(access: OrgAccess, now = new Date()): Promise<string> {
  const token = newId() + newId();
  const expires = new Date(now.getTime() + FORM_TOKEN_MINUTES * 60_000).toISOString();
  await Access.db(access)
    .prepare("INSERT INTO form_tokens (token, organization_id, workos_user_id, expires_at) VALUES (?, ?, ?, ?)")
    .bind(token, access.organization.id, access.member.workos_user_id, expires)
    .run();
  return token;
}

export type NewEvent = { title: string; starts_at: string; place: string; summary: string; time_zone?: string };

// Why a write was not made. "token" is a form token that is unknown, another person's or another team's;
// "expired" is one past its hour, which the person fixes by opening the form again.
export type FileRefusal = "not_allowed" | "token" | "expired";
export type Filed = { ok: true; id: string; status: string; replay: boolean } | { ok: false; reason: FileRefusal };

// Counted in characters as a person sees them, not bytes (R11, "m1-18-any-text" in PLAN-m1.md).
const TEXT_LIMITS = { title: 200, place: 200, summary: 5000 } as const;

// Checks a filing's fields as unknown, because a form may send anything, and returns them with the time zone settled.
function checkedEvent(input: NewEvent, defaultZone: string): Required<NewEvent> {
  const given: Record<string, unknown> = typeof input === "object" && input !== null ? { ...input } : {};
  const { title, starts_at, place, summary } = given;
  const time_zone = given.time_zone ?? defaultZone;
  // A title of only spaces or control characters shows as nothing, so it is no title.
  if (typeof title !== "string" || !/[^\s\p{Cc}]/u.test(title) || [...title].length > TEXT_LIMITS.title) throw new Refusal(`title must be 1 to ${TEXT_LIMITS.title} characters`);
  if (!isInstant(starts_at)) throw new Refusal("starts_at must be one moment in UTC, shaped 2026-12-21T00:00:00.000Z");
  if (typeof place !== "string" || [...place].length > TEXT_LIMITS.place) throw new Refusal(`place must be at most ${TEXT_LIMITS.place} characters`);
  if (typeof summary !== "string" || [...summary].length > TEXT_LIMITS.summary) throw new Refusal(`summary must be at most ${TEXT_LIMITS.summary} characters`);
  if (!isTimeZone(time_zone)) throw new Refusal(`time_zone ${JSON.stringify(time_zone)} is not an IANA time zone name this platform knows`);
  return { title, starts_at, place, summary, time_zone };
}

type TokenRow = { organization_id: string; workos_user_id: string; expires_at: string; used_at: string | null; event_id: string | null };

// What a token says about a filing by this person in this organization: the event it already made, a refusal, or
// that it is good for one new filing.
async function tokenFor(access: OrgAccess, token: string, now: Date): Promise<Filed | "unused"> {
  if (!isId(token) || token.length > 64) return { ok: false, reason: "token" };
  const db = Access.db(access);
  const row = await db.prepare("SELECT organization_id, workos_user_id, expires_at, used_at, event_id FROM form_tokens WHERE token = ?").bind(token).first<TokenRow>();
  if (!row || row.organization_id !== access.organization.id || row.workos_user_id !== access.member.workos_user_id) return { ok: false, reason: "token" };
  if (row.event_id !== null) {
    const status = await db.prepare("SELECT status FROM events WHERE organization_id = ? AND id = ?").bind(access.organization.id, row.event_id).first<string>("status");
    if (status !== null) return { ok: true, id: row.event_id, status, replay: true };
  }
  if (row.used_at !== null) return { ok: false, reason: "token" };
  if (row.expires_at <= now.toISOString()) return { ok: false, reason: "expired" };
  return "unused";
}

// Files an event for the person the access is for: the event, its first revision, its one history row and the used
// form token, in one batch. A member's filing under the "lead" policy is a proposed revision and a pending event. A
// lead's, or anyone's under a null policy, is an accepted revision and a published event that points at it.
//
// Every statement after the first only acts when the event the first one saved is there, and the first only saves
// when the token is still unused, unexpired and this person's. D1 runs the batch as one transaction, so two submits
// of one form that race each other cannot both file: the second finds the token used and saves nothing, and is told
// about the event the first one made. A statement that fails rolls the whole batch back.
export async function fileEvent(access: OrgAccess, input: NewEvent, token: string, now = new Date()): Promise<Filed> {
  const fields = checkedEvent(input, access.organization.time_zone);
  const filing = file(access.organization, access.member, fields);
  if ("refused" in filing) return { ok: false, reason: "not_allowed" };
  const found = await tokenFor(access, token, now);
  if (found !== "unused") return found;
  const db = Access.db(access);
  const [org, user, id, at] = [access.organization.id, access.member.workos_user_id, newId(), now.toISOString()];
  const saved = "EXISTS (SELECT 1 FROM events WHERE organization_id = ?1 AND id = ?2)";
  const statements: [D1PreparedStatement, ...D1PreparedStatement[]] = [
    db
      .prepare(
        `INSERT INTO events (id, organization_id, created_by, status, created_at)
         SELECT ?1, ?2, ?3, 'pending_approval', ?4
         WHERE EXISTS (SELECT 1 FROM form_tokens WHERE token = ?5 AND organization_id = ?2 AND workos_user_id = ?3 AND used_at IS NULL AND expires_at > ?4)`,
      )
      .bind(id, org, user, at, token),
    db
      .prepare(
        `INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at, created_at)
         SELECT ?1, ?2, 1, ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12 WHERE ${saved}`,
      )
      .bind(org, id, filing.state, fields.title, fields.starts_at, fields.time_zone, fields.place, fields.summary, user, filing.decided_by, filing.decided_by === null ? null : at, at),
  ];
  if (filing.status === "published") {
    statements.push(db.prepare(`UPDATE events SET published_revision = 1, status = 'published' WHERE organization_id = ?1 AND id = ?2`).bind(org, id));
  }
  statements.push(
    db
      .prepare(`INSERT INTO history (organization_id, event_id, revision_number, action, actor_kind, actor_id, at) SELECT ?1, ?2, 1, ?3, 'person', ?4, ?5 WHERE ${saved}`)
      .bind(org, id, filing.status === "published" ? "published" : "proposed", user, at),
    db.prepare(`UPDATE form_tokens SET used_at = ?3, event_id = ?2 WHERE token = ?4 AND organization_id = ?1 AND ${saved}`).bind(org, id, at, token),
  );
  const [created] = await batch(db, statements);
  if (created.meta.changes === 1) return { ok: true, id, status: filing.status, replay: false };
  // The token changed between the read and the batch: used by a submit that raced this one, or expired just now.
  const after = await tokenFor(access, token, now);
  return after === "unused" ? { ok: false, reason: "token" } : after;
}

export type ApproveRefusal = "not_allowed" | "not_found" | "stale";
export type Approved = { ok: true; status: "published"; published_revision: number; replay: boolean } | { ok: false; reason: ApproveRefusal };

// A lead accepts one revision of an event of their organization. In one batch it marks that revision accepted with
// who decided and when, points the event at it and sets it published, marks the revision it replaces as replaced, and
// writes one accepted history row. rules.approve decides; this reads the rows it needs and writes what it allows.
//
// The first statement repeats the conditions the read checked, so a change that lands between the read and the batch
// (another lead's approval, a take-down) makes it change nothing, and each later statement acts only when the one
// before it changed its one row. Nothing is then written. The approval is reported as a replay when the racing
// request accepted this same revision, and as stale otherwise.
export async function approveEvent(access: OrgAccess, eventId: string, revisionNumber: number, now = new Date()): Promise<Approved> {
  if (!isId(eventId) || !Number.isInteger(revisionNumber) || revisionNumber < 1) return { ok: false, reason: "not_found" };
  const db = Access.db(access);
  const org = access.organization.id;
  const [eventRows, revisionRows] = await batch(db, [
    db.prepare("SELECT organization_id, status, published_revision FROM events WHERE organization_id = ? AND id = ?").bind(org, eventId),
    db.prepare("SELECT number, state, based_on, decided_by FROM event_revisions WHERE organization_id = ? AND event_id = ? AND number = ?").bind(org, eventId, revisionNumber),
  ]);
  const event = (eventRows.results as { organization_id: string; status: string; published_revision: number | null }[])[0];
  const revision = (revisionRows.results as { number: number; state: string; based_on: number | null; decided_by: string | null }[])[0];
  if (!event || !revision) return { ok: false, reason: "not_found" };
  const decision = approve(event, revision, access.member);
  if ("refused" in decision) return { ok: false, reason: access.member.role === "lead" ? "stale" : "not_allowed" };
  if (decision.replay) return { ok: true, status: "published", published_revision: revision.number, replay: true };
  const [lead, at, before] = [access.member.workos_user_id, now.toISOString(), event.published_revision];
  // Each statement after the first acts only when the one just before it changed exactly one row. SQLite's changes()
  // counts the rows the previous statement in the same transaction changed, so the chain cannot be satisfied by rows
  // that a racing approval wrote, even one with the same lead and the same millisecond.
  const statements: [D1PreparedStatement, ...D1PreparedStatement[]] = [
    db
      .prepare(
        `UPDATE event_revisions SET state = 'accepted', decided_by = ?4, decided_at = ?5
         WHERE organization_id = ?1 AND event_id = ?2 AND number = ?3 AND state = 'proposed' AND based_on IS ?6
           AND EXISTS (SELECT 1 FROM events WHERE organization_id = ?1 AND id = ?2 AND published_revision IS ?6 AND status IN ('pending_approval', 'published'))`,
      )
      .bind(org, eventId, revision.number, lead, at, before),
    db
      .prepare(`UPDATE events SET published_revision = ?3, status = 'published' WHERE organization_id = ?1 AND id = ?2 AND published_revision IS ?4 AND changes() = 1`)
      .bind(org, eventId, revision.number, before),
    db
      .prepare(`INSERT INTO history (organization_id, event_id, revision_number, action, actor_kind, actor_id, at) SELECT ?1, ?2, ?3, 'accepted', 'person', ?4, ?5 WHERE changes() = 1`)
      .bind(org, eventId, revision.number, lead, at),
  ];
  if (before !== null) {
    statements.push(
      db.prepare(`UPDATE event_revisions SET state = 'replaced' WHERE organization_id = ?1 AND event_id = ?2 AND number = ?3 AND changes() = 1`).bind(org, eventId, before),
    );
  }
  const results = await batch(db, statements);
  if (results.some((r) => r.meta.changes !== 1)) {
    // A racing request changed the event first. If it accepted this same revision, this click gets the answer the
    // second of two sequential clicks gets.
    if (results[0].meta.changes === 0) return (await approveEvent(access, eventId, revisionNumber, now).then((again) => (again.ok && again.replay ? again : null))) ?? { ok: false, reason: "stale" };
    throw new Error(`approveEvent wrote part of an approval: ${results.map((r) => r.meta.changes).join(", ")} rows`);
  }
  return { ok: true, status: "published", published_revision: revision.number, replay: false };
}

// The operator's own access to one organization, for the commands in scripts/ops/ and nothing else
// (m1-09-operator-commands). The operator is not a member of any team, so this is not an OrgAccess: it reaches only the
// four writes below, each limited to the one organization it was made for. Only operatorAccess makes one, from the
// organization's row, and the lint rule crea/no-operator-access keeps that function out of app/ and workers/, so no
// page or request can reach these writes.
class Operator {
  readonly #db: D1Database;
  readonly organization: Readonly<Organization & { workos_org_id: string | null }>;

  constructor(db: D1Database, organization: Organization & { workos_org_id: string | null }) {
    this.#db = db;
    this.organization = Object.freeze(organization);
    Object.freeze(this);
  }

  static db(access: Operator): D1Database {
    return access.#db;
  }
}

export type OperatorAccess = Operator;

// The organization named by `slug`, for the operator, or null when there is none.
export async function operatorAccess(db: D1Database, slug: string): Promise<OperatorAccess | null> {
  if (!isId(slug)) return null;
  const row = await db
    .prepare(`SELECT ${organizationColumns}, workos_org_id FROM organizations WHERE slug = ?`)
    .bind(slug)
    .first<Organization & { workos_org_id: string | null }>();
  return row ? new Operator(db, row) : null;
}

// What the operator's writes record as their actor. The id says who ran them, such as "operator".
const checkedOperator = (actorId: string): string => {
  if (!isId(actorId) || actorId.length > 200) throw new Refusal("the operator's actor id must be 1 to 200 characters");
  return actorId;
};
const checkedUser = (userId: string): string => {
  if (!isId(userId) || userId.length > 200) throw new Refusal("workos_user_id must be 1 to 200 characters");
  return userId;
};

// Saves the WorkOS organization's id on the organization, once. "linked" when this call saved it, "already_linked" when
// the same id was there, and a Refusal when another id is: a team is never moved to another WorkOS organization here.
export async function linkWorkosOrganization(access: OperatorAccess, workosOrgId: string): Promise<"linked" | "already_linked"> {
  if (!isId(workosOrgId) || workosOrgId.length > 200) throw new Refusal("WorkOS organization id must be 1 to 200 characters");
  const db = Operator.db(access);
  const id = access.organization.id;
  const saved = await db.prepare("UPDATE organizations SET workos_org_id = ?2 WHERE id = ?1 AND workos_org_id IS NULL").bind(id, workosOrgId).run();
  if (saved.meta.changes === 1) return "linked";
  const held = await db.prepare("SELECT workos_org_id FROM organizations WHERE id = ?").bind(id).first<string | null>("workos_org_id");
  if (held === workosOrgId) return "already_linked";
  throw new Refusal(`team ${access.organization.slug} is already linked to WorkOS organization ${held}, not ${workosOrgId}`);
}

// The person's membership in the organization, or null.
export async function operatorMember(access: OperatorAccess, userId: string): Promise<Member | null> {
  return Operator.db(access)
    .prepare(`SELECT ${memberColumns} FROM memberships WHERE organization_id = ? AND workos_user_id = ?`)
    .bind(access.organization.id, checkedUser(userId))
    .first<Member>();
}

// The person's latest membership_changes row in the organization, with its action as it is matched (MATCHED_ACTION),
// or null when there is none.
export async function latestChange(access: OperatorAccess, userId: string): Promise<{ action: string; role: string | null } | null> {
  return Operator.db(access)
    .prepare(`SELECT ${MATCHED_ACTION} AS action, role FROM membership_changes WHERE organization_id = ? AND workos_user_id = ? ORDER BY id DESC LIMIT 1`)
    .bind(access.organization.id, checkedUser(userId))
    .first<{ action: string; role: string | null }>();
}

// The latest change, as one SQL expression over ?1 (organization) and ?2 (person), for the writes below.
const LATEST_ACTION = `(SELECT ${MATCHED_ACTION} FROM membership_changes WHERE organization_id = ?1 AND workos_user_id = ?2 ORDER BY id DESC LIMIT 1)`;
const LATEST_ROLE = "(SELECT role FROM membership_changes WHERE organization_id = ?1 AND workos_user_id = ?2 ORDER BY id DESC LIMIT 1)";

// What the operator's invite does in D1 for a person WorkOS already knows. It writes an `invited` row, naming the role,
// only for a person whose latest change in this organization is a removal, which is what lets the sign-in callback add
// them again (addMemberFromWorkos), with that role. It also writes one when their latest change is an `invited` row
// with another role, so the operator can change their mind before the person signs in. A person who is a member now,
// or was never removed, needs no row.
//   "invited"         this call wrote the row.
//   "already_invited" the latest change is already an `invited` row with this role.
//   "member"          the person has a membership row; nothing is written. Changing a role is not this command.
//   "not_removed"     the person was never removed here; the callback adds them on their first sign-in.
export async function recordInvite(access: OperatorAccess, userId: string, role: Role, actorId: string, now = new Date()): Promise<"invited" | "already_invited" | "member" | "not_removed"> {
  const user = checkedUser(userId);
  if (typeof role !== "string" || !ROLES.includes(role)) throw new Refusal('role must be "lead" or "member"');
  const actor = checkedOperator(actorId);
  const db = Operator.db(access);
  const saved = await db
    .prepare(
      `INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at)
       SELECT ?1, ?2, 'invited', ?3, 'operator', ?4, ?5
       WHERE NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND workos_user_id = ?2)
         AND (${LATEST_ACTION} = 'removed' OR (${LATEST_ACTION} = 'invited' AND ${LATEST_ROLE} IS NOT ?3))`,
    )
    .bind(access.organization.id, user, role, actor, now.toISOString())
    .run();
  if (saved.meta.changes === 1) return "invited";
  if (await operatorMember(access, user)) return "member";
  const latest = await latestChange(access, user);
  return latest?.action === "invited" && latest.role === role ? "already_invited" : "not_removed";
}

// Takes a person off the organization in D1, in one batch: the memberships row is deleted (and with it their form
// tokens), and a `removed` row is written. The `removed` row is written whenever the person's latest change is not
// already a removal, even when they had no membership row, as for a person invited who has not signed in yet: the
// sign-in callback then never adds them, whatever WorkOS still holds. Run twice, the second run changes nothing.
export async function removeMember(access: OperatorAccess, userId: string, actorId: string, now = new Date()): Promise<{ deleted: boolean; recorded: boolean }> {
  const user = checkedUser(userId);
  const actor = checkedOperator(actorId);
  const db = Operator.db(access);
  const [deleted, recorded] = await batch(db, [
    db.prepare("DELETE FROM memberships WHERE organization_id = ?1 AND workos_user_id = ?2").bind(access.organization.id, user),
    db
      .prepare(
        `INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at)
         SELECT ?1, ?2, 'removed', NULL, 'operator', ?3, ?4
         WHERE changes() > 0 OR coalesce(${LATEST_ACTION}, '') <> 'removed'`,
      )
      .bind(access.organization.id, user, actor, now.toISOString()),
  ]);
  // D1 counts the form tokens the delete took with it in meta.changes, so any count above none is the one row.
  return { deleted: deleted.meta.changes > 0, recorded: recorded.meta.changes === 1 };
}

// Takes one event of the organization down, in one batch: its status becomes taken_down, which no guest page shows
// (publicEvent and rules.isPublic read only `published`), and one took_down history row names the operator. An event
// already taken down is left as it is, with no second history row. "not_found" for an id that is not this
// organization's.
export async function takeDown(access: OperatorAccess, eventId: string, actorId: string, now = new Date()): Promise<"taken_down" | "already_taken_down" | "not_found"> {
  const actor = checkedOperator(actorId);
  if (!isId(eventId) || eventId.length > 64) return "not_found";
  const db = Operator.db(access);
  const org = access.organization.id;
  const [changed] = await batch(db, [
    db.prepare("UPDATE events SET status = 'taken_down' WHERE organization_id = ?1 AND id = ?2 AND status <> 'taken_down'").bind(org, eventId),
    db
      .prepare(
        `INSERT INTO history (organization_id, event_id, revision_number, action, actor_kind, actor_id, at)
         SELECT ?1, ?2, NULL, 'took_down', 'operator', ?3, ?4 WHERE changes() = 1`,
      )
      .bind(org, eventId, actor, now.toISOString()),
  ]);
  if (changed.meta.changes === 1) return "taken_down";
  const status = await db.prepare("SELECT status FROM events WHERE organization_id = ? AND id = ?").bind(org, eventId).first<string>("status");
  return status === null ? "not_found" : "already_taken_down";
}
