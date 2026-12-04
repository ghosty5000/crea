// Crea's publish rules. Pure: no database and no request. Property names are D1's column
// names, so a row the store has read can be passed in as it is.

// Required, so a row without the column is a type error. Only an explicit null lets filing publish.
export type ApprovalPolicy = "lead" | null;
export type Role = "lead" | "member";

export type Organization = { id: string; who_must_approve: ApprovalPolicy };
// A role exists only inside one organization, so "is a lead" cannot be asked without saying of which.
export type Membership = { workos_user_id: string; organization_id: string; role: Role };
export type EventInput = { title: string; starts_at: string; place: string; summary: string };

// The status and the approver are decided together, so "published with no approver" has no shape.
type Decision =
  | { status: "published"; approved_by: string }
  | { status: "pending_approval"; approved_by: null };

export type Status = Decision["status"] | "taken_down";
// A refusal shares no property with a decision, so it cannot be stored as one by mistake: reading
// .status is a type error until `"refused" in result` has been ruled out.
export type Refused = { refused: true };
export type Filing =
  | (EventInput & Decision & { organization_id: string; created_by: string })
  | Refused;
export type Approval = Extract<Decision, { status: "published" }> | Refused;

// An event row with approved_by taken from one of its revisions: the latest revision for approve,
// the latest approved revision (null when there is none) for isPublic. status is the stored text,
// which a newer release may have written, so it is not narrowed to Status.
export type EventState = { organization_id: string; status: string; approved_by: string | null };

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

export function file(
  organization: Organization,
  filer: Membership | null,
  input: EventInput,
): Filing {
  if (!isMemberOf(filer, organization.id)) return { refused: true };
  const decision: Decision =
    organization.who_must_approve === null || filer.role === "lead"
      ? { status: "published", approved_by: filer.workos_user_id }
      : { status: "pending_approval", approved_by: null };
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

export function approve(event: EventState, approver: Membership | null): Approval {
  if (!isMemberOf(approver, event.organization_id) || approver.role !== "lead") {
    return { refused: true };
  }
  // An allow-list: a lead's approval must not bring back a taken-down event.
  if (event.status !== "pending_approval" && event.status !== "published") {
    return { refused: true };
  }
  // Only a non-empty string names the first approver. Anything else is not kept.
  const { approved_by } = event;
  return {
    status: "published",
    approved_by: typeof approved_by === "string" && approved_by !== "" ? approved_by : approver.workos_user_id,
  };
}

export function isPublic(event: Pick<EventState, "status" | "approved_by">): boolean {
  const { status, approved_by } = event;
  return status === "published" && typeof approved_by === "string" && approved_by !== "";
}

// `node app/lib/rules.ts` prints the three filing outcomes. Node sets import.meta.main on the file
// it was asked to run. The Workers runtime sets it on a Worker's main module too, so the address
// check keeps a build that inlines this file there from printing at every start. The cast is
// there because Worker code is checked without Node's types.
if ((import.meta as { main?: boolean }).main && import.meta.url.endsWith("/app/lib/rules.ts")) {
  const input = {
    title: "Winter screening",
    starts_at: "2026-12-20T19:00:00-05:00",
    place: "Room 1",
    summary: "A film.",
  };
  const member: Membership = { workos_user_id: "sam", organization_id: "film-club", role: "member" };
  const lead: Membership = { workos_user_id: "ana", organization_id: "film-club", role: "lead" };
  const club: Organization = { id: "film-club", who_must_approve: "lead" };
  const outcome = (organization: Organization, filer: Membership) => {
    const filing = file(organization, filer, input);
    return "refused" in filing ? "refused" : filing.status;
  };
  console.log(`member: ${outcome(club, member)}`);
  console.log(`lead: ${outcome(club, lead)}`);
  console.log(`no policy: ${outcome({ ...club, who_must_approve: null }, member)}`);
}
