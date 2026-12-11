// What the Events page at /o/<slug> shows to one member of one team ("m1-10-events-home" in PLAN-m1.md). It takes the
// team's events as the store's eventsFor gave them, through the gate, and sorts them into the page's three sections,
// in this order:
//   * "Needs your approval": a lead's only. Every event of the team that waits for a lead.
//   * "Your proposals": the events this person filed that are not public: waiting for a lead, or taken down.
//   * "Published": every published event of the team.
// Each event is in one section at most: the first one that takes it. An event another person filed that is not
// published is in none for a member, and a taken-down one is in none for a lead who did not file it.
// Inside a section the soonest event comes first, as "What to borrow from Linear" in PLAN-m1.md asks.
// A published event is shown in the words of its published revision, the ones guests read, never in a newer
// revision that still waits for a lead.
import type { Role } from "./rules.ts";
import type { EventSummary, Revision } from "./store.ts";

// The statuses PLAN-m1.md names. Any other is shown as not public, never as published.
export type HomeStatus = "pending_approval" | "published" | "taken_down" | "other";

export type HomeEvent = { id: string; title: string; starts_at: string; time_zone: string; status: HomeStatus };

export type Sections = {
  // Null for a member: the page then has no such section at all. A lead with nothing to approve gets an empty list,
  // and the page hides the section.
  needsApproval: HomeEvent[] | null;
  yours: HomeEvent[];
  published: HomeEvent[];
  // True when this person is shown no event at all. The page then says "No events yet.", the same as for a team with
  // none, so a member cannot tell that other members' proposals exist.
  noneShown: boolean;
};

// An event as the store lists it, and, when the store's newest revision is not the published one, the published
// revision itself, which the page reads with eventFor.
export type ListedEvent = EventSummary & { published?: Revision };

// True when a published event's newest revision is not the one it published, so the page must read that one.
export function needsPublishedRevision(event: EventSummary): boolean {
  return event.status === "published" && event.published_revision !== event.latest.number;
}

export type Viewer = { workos_user_id: string; role: Role };

const KNOWN: readonly string[] = ["pending_approval", "published", "taken_down"];

function statusOf(status: string): HomeStatus {
  return KNOWN.includes(status) ? (status as HomeStatus) : "other";
}

// Soonest first. Instants are stored in one shape (2026-12-21T00:00:00.000Z), so they sort as text. Two events at
// the same moment keep one order by title and then id, so the page never shuffles.
function soonestFirst(a: HomeEvent, b: HomeEvent): number {
  if (a.starts_at !== b.starts_at) return a.starts_at < b.starts_at ? -1 : 1;
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// The revision a row shows: the published one for a published event, otherwise the newest. Undefined when a published
// event's published revision was not given, so the row is left out rather than shown in words no lead approved.
function shownRevision(event: ListedEvent): Revision | undefined {
  if (statusOf(event.status) !== "published") return event.latest;
  if (event.published && event.published.number === event.published_revision) return event.published;
  return event.latest.number === event.published_revision ? event.latest : undefined;
}

export function sectionsFor(events: readonly ListedEvent[], viewer: Viewer): Sections {
  const isLead = viewer.role === "lead";
  const needsApproval: HomeEvent[] = [];
  const yours: HomeEvent[] = [];
  const published: HomeEvent[] = [];
  for (const event of events) {
    const revision = shownRevision(event);
    if (!revision) continue;
    const row: HomeEvent = { id: event.id, title: revision.title, starts_at: revision.starts_at, time_zone: revision.time_zone, status: statusOf(event.status) };
    if (isLead && row.status === "pending_approval") needsApproval.push(row);
    else if (row.status === "published") published.push(row);
    else if (event.created_by === viewer.workos_user_id) yours.push(row);
  }
  return {
    needsApproval: isLead ? needsApproval.sort(soonestFirst) : null,
    yours: yours.sort(soonestFirst),
    published: published.sort(soonestFirst),
    noneShown: needsApproval.length + yours.length + published.length === 0,
  };
}

// The words beside a row's dot, shown under "Your proposals" only: the other two sections' names already say them.
// docs/ui.md "Design every state" words the pending state "Sent to a lead".
export const STATUS_WORDS: Record<HomeStatus, string> = {
  pending_approval: "Sent to a lead",
  published: "Published",
  taken_down: "Taken down",
  other: "Not public",
};
