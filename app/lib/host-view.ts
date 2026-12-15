// What the host view at /o/<slug>/events/<id> shows of one event to one member of its team ("m1-11-propose" in
// PLAN-m1.md). It takes the event as the store's eventFor gave it, through the gate, so it is already this team's.
//
// Who may open it follows the Events page (app/lib/events-home.ts), so a link there never leads to a refusal and an
// address never shows more than the list would: a lead opens every event of the team; a member opens the published
// ones and the ones they filed themselves. Another member's proposal answers as an event that does not exist.
//
// The details are the ones guests see, or will see: a published event is shown in its published revision's words,
// never in a newer revision that still waits for a lead. Any other event is shown in its newest revision.
//
// The Approve button ("m1-13-approve" in PLAN-m1.md) is offered by the publish rule itself, never by a second copy of
// it: approvableRevision asks rules.approve, the function the store's approveEvent writes by.
import type { HomeStatus } from "./events-home.ts";
import { approve } from "./rules.ts";
import type { Membership, Role } from "./rules.ts";
import type { EventDetail, Revision } from "./store.ts";

export type Viewer = { workos_user_id: string; role: Role };

export type HostView = { id: string; status: HomeStatus; revision: Revision };

const KNOWN: readonly string[] = ["pending_approval", "published", "taken_down"];

// Null when this person may not open the event, or when it has no revision to show.
export function hostViewOf(event: EventDetail, viewer: Viewer): HostView | null {
  const status = KNOWN.includes(event.status) ? (event.status as HomeStatus) : "other";
  if (viewer.role !== "lead" && status !== "published" && event.created_by !== viewer.workos_user_id) return null;
  const revision = status === "published" ? event.revisions.find((r) => r.number === event.published_revision) : event.revisions.at(-1);
  if (!revision) return null;
  return { id: event.id, status, revision };
}

// The revision number the host view's Approve button carries for this person, or null when the page shows them no
// button. The number is that of the revision the page shows, so a lead approves the words they read. It asks
// rules.approve whether this member could accept that revision now: a member who is not a lead, an event that is
// taken down, and a revision that is not waiting all get no button. A revision the event already shows, which
// approving again would only repeat, gets none either. The event came through the gate's access, so it is of the
// member's own organization, which is why the member's organization id is given as the event's.
export function approvableRevision(event: EventDetail, view: HostView, member: Membership): number | null {
  const decision = approve({ organization_id: member.organization_id, status: event.status, published_revision: event.published_revision }, view.revision, member);
  return "refused" in decision || decision.replay ? null : view.revision.number;
}
