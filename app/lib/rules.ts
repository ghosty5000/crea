// Crea's publish rules. Pure: no database and no request. Property names are D1's column
// names, so a row the store has read can be passed in as it is.

// Required, so a row without the column is a type error. Only an explicit null lets filing publish.
export type ApprovalPolicy = "lead" | null;
export type Role = "lead" | "member";

// who_may_propose is the stored text, which a newer release may have written, so it is not narrowed. It is required:
// a row without it lets nobody file.
export type Organization = { id: string; who_may_propose: string; who_must_approve: ApprovalPolicy };
// A role exists only inside one organization, so "is a lead" cannot be asked without saying of which.
export type Membership = { workos_user_id: string; organization_id: string; role: Role };
export type EventInput = { title: string; starts_at: string; place: string; summary: string };

// What a filing decides, for the event and for its first revision together, so "published with a
// revision nobody accepted" has no shape. decided_by is the revision's column of that name.
type Decision =
  | { status: "published"; state: "accepted"; decided_by: string }
  | { status: "pending_approval"; state: "proposed"; decided_by: null };

export type Status = Decision["status"] | "taken_down";
// A refusal shares no property with a decision, so it cannot be stored as one by mistake: reading
// .status is a type error until `"refused" in result` has been ruled out.
export type Refused = { refused: true };
export type Filing =
  | (EventInput & Decision & { organization_id: string; created_by: string })
  | Refused;
// An approval decides one revision. replay is true when that revision is already the accepted one
// the event shows, as after a second click: the answer is the same and nothing new is written.
export type Approval = Extract<Decision, { status: "published" }> & { replay: boolean } | Refused;

// The event as approve and isPublic need it. status is the stored text, which a newer release may
// have written, so it is not narrowed to Status.
export type EventState = { organization_id: string; status: string; published_revision: number | null };
// One revision of that event, as the database holds it. state is the stored text, for the same reason.
export type RevisionState = { number: number; state: string; based_on: number | null; decided_by: string | null };

// Two rows that both lack an organization id must not match each other, so the id has to be there
// as well as equal. A membership that names nobody is no membership: its user id is what gets
// written as the author and the approver. An id is a non-empty string, so a number that a
// malformed row holds in its place is not one.
function isMemberOf(member: Membership | null, organization_id: string): member is Membership {
  return (
    typeof member?.workos_user_id === "string" &&
    member.workos_user_id !== "" &&
    typeof organization_id === "string" &&
    organization_id !== "" &&
    member.organization_id === organization_id
  );
}

// Who may file in an organization, as an allow-list: under "members" every member, under "leads" only a lead. Any
// other value, a missing one or one a newer release wrote, lets nobody file, so an unknown policy is never read as
// the widest one.
function mayPropose(policy: unknown, role: unknown): boolean {
  if (policy === "members") return true;
  return policy === "leads" && role === "lead";
}

const isPerson = (value: unknown): value is string => typeof value === "string" && value !== "";
const isNumber = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1;

export function file(
  organization: Organization,
  filer: Membership | null,
  input: EventInput,
): Filing {
  if (!isMemberOf(filer, organization.id)) return { refused: true };
  if (!mayPropose(organization.who_may_propose, filer.role)) return { refused: true };
  const decision: Decision =
    organization.who_must_approve === null || filer.role === "lead"
      ? { status: "published", state: "accepted", decided_by: filer.workos_user_id }
      : { status: "pending_approval", state: "proposed", decided_by: null };
  // Fields are copied by name: whatever else the form sent must not reach the record.
  return {
    organization_id: organization.id,
    created_by: filer.workos_user_id,
    title: input.title,
    starts_at: input.starts_at,
    place: input.place,
    summary: input.summary,
    ...decision,
  };
}

// A lead of the event's organization accepts one revision of it. Refused when the approver is not
// that lead, when the event is taken down or has a status this release does not know (an allow-list,
// so approving never brings back a page the operator took down), when the revision is not proposed,
// and when it was written from a revision that is no longer the published one, which is how a lead
// looking at a stale page is caught. The one revision that is not proposed and is not refused is
// the one the event already shows: approving it again gives the same answer, naming the lead who
// first accepted it.
export function approve(event: EventState, revision: RevisionState, approver: Membership | null): Approval {
  if (!isMemberOf(approver, event.organization_id) || approver.role !== "lead") {
    return { refused: true };
  }
  if (event.status !== "pending_approval" && event.status !== "published") {
    return { refused: true };
  }
  if (!isNumber(revision?.number)) return { refused: true };
  if (revision.state === "accepted" && event.status === "published" && event.published_revision === revision.number && isPerson(revision.decided_by)) {
    return { status: "published", state: "accepted", decided_by: revision.decided_by, replay: true };
  }
  if (revision.state !== "proposed") return { refused: true };
  // Both null on an event's first proposal. Otherwise the revision must build on what guests see now.
  const published = event.published_revision ?? null;
  if ((revision.based_on ?? null) !== published) return { refused: true };
  return { status: "published", state: "accepted", decided_by: approver.workos_user_id, replay: false };
}

// The allow-list for what a guest may see: the status is exactly published, and the revision the
// event points at is accepted and names who accepted it.
export function isPublic(event: Pick<EventState, "status" | "published_revision">, shown: Pick<RevisionState, "number" | "state" | "decided_by"> | null): boolean {
  return (
    event.status === "published" &&
    isNumber(event.published_revision) &&
    shown?.number === event.published_revision &&
    shown.state === "accepted" &&
    isPerson(shown.decided_by)
  );
}

// `node app/lib/rules.ts` prints the three filing outcomes. Node sets import.meta.main on the file
// it was asked to run. The Workers runtime sets it on a Worker's main module too, so the address
// check keeps a build that inlines this file there from printing at every start. The cast is
// there because Worker code is checked without Node's types.
if ((import.meta as { main?: boolean }).main && import.meta.url.endsWith("/app/lib/rules.ts")) {
  const input = {
    title: "Winter screening",
    starts_at: "2026-12-21T00:00:00.000Z",
    place: "Room 1",
    summary: "A film.",
  };
  const member: Membership = { workos_user_id: "sam", organization_id: "film-club", role: "member" };
  const lead: Membership = { workos_user_id: "ana", organization_id: "film-club", role: "lead" };
  const club: Organization = { id: "film-club", who_may_propose: "members", who_must_approve: "lead" };
  const outcome = (organization: Organization, filer: Membership) => {
    const filing = file(organization, filer, input);
    return "refused" in filing ? "refused" : filing.status;
  };
  console.log(`member: ${outcome(club, member)}`);
  console.log(`lead: ${outcome(club, lead)}`);
  console.log(`no policy: ${outcome({ ...club, who_must_approve: null }, member)}`);
}
