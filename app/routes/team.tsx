import { env } from "cloudflare:workers";
import { data, Link } from "react-router";
import { Shell } from "../components/Shell.tsx";
import { UserText } from "../components/UserText.tsx";
import { sectionsFor, STATUS_WORDS } from "../lib/events-home.ts";
import type { HomeEvent, HomeStatus } from "../lib/events-home.ts";
import { gate } from "../lib/gate.ts";
import { eventsFor } from "../lib/store.ts";
import { showShortTime } from "../lib/time.ts";
import type { Route } from "./+types/team";

// The page shows one team to one of its members, so no cache may keep it.
const NO_STORE = { "Cache-Control": "private, no-store" };

// The plan's words for a team with no events ("m1-10-events-home" in PLAN-m1.md).
export const NO_EVENTS = "No events yet. Propose the first one.";
// The line under a section that is shown but has no rows.
export const NONE_YET = "None yet.";

export type Row = { id: string; title: string; when: { instant: string; text: string }; status: HomeStatus; statusWords: string };

// A team's own page, /o/<slug>: its Events page, where a person lands after sign-in. The gate comes first: it lets a
// member of this team through and answers everyone else itself. The events are read through the access the gate gave,
// so only this team's events can reach the page (STACK.md hard limit 5).
export async function loader({ request, params }: Route.LoaderArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  const sections = sectionsFor(await eventsFor(access), access.member);
  // Made on the server, so every browser shows the same words and hydration finds what the server drew.
  const rows = (events: HomeEvent[]): Row[] =>
    events.map((event) => ({ id: event.id, title: event.title, when: showShortTime(event.starts_at, event.time_zone), status: event.status, statusWords: STATUS_WORDS[event.status] }));
  // React Router adds a loader's Set-Cookie to the page's answer beside what headers() returns.
  return data(
    {
      organization: { name: access.organization.name, slug: access.organization.slug },
      member: { name: access.member.name },
      needsApproval: sections.needsApproval === null ? null : rows(sections.needsApproval),
      yours: rows(sections.yours),
      published: rows(sections.published),
      teamHasNone: sections.teamHasNone,
    },
    { headers },
  );
}

export function headers() {
  return NO_STORE;
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData ? `Events · ${loaderData.organization.name} · Crea` : "Crea" }];
}

// A state dot's colour. The word beside it says the same, so the colour is never the only sign.
const DOT: Record<HomeStatus, string> = { pending_approval: "bg-orange", published: "bg-green", taken_down: "bg-label-3", other: "bg-label-3" };

function EventRow({ row }: { row: Row }) {
  // A two-line row: the event's name, then when it is and its status. Rows open nothing yet: the host view of an
  // event comes with m1-11-propose.
  return (
    <li className="flex min-h-[72px] flex-col justify-center gap-1 py-3 rule-b">
      <UserText as="p" className="t-headline name wrap-anywhere">
        {row.title}
      </UserText>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 t-sub text-label-2">
        <time dateTime={row.when.instant} className="tnum">
          {row.when.text}
        </time>
        <span className="inline-flex items-center gap-2" data-status={row.status}>
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${DOT[row.status]}`} />
          {row.statusWords}
        </span>
      </p>
    </li>
  );
}

// A section: its name, a hairline to its count, then its rows between hairlines.
function Section({ id, title, rows }: { id: string; title: string; rows: Row[] }) {
  return (
    <section aria-labelledby={id} className="mt-8">
      <div className="flex items-center gap-3 pb-2">
        <h2 id={id} className="t-foot font-medium text-label-2">
          {title}
        </h2>
        <span aria-hidden="true" className="label-rule" />
        <span className="t-foot text-label-2 tnum">
          {rows.length}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="py-3 t-sub text-label-2 rule-t">{NONE_YET}</p>
      ) : (
        <ul className="rule-t">
          {rows.map((row) => (
            <EventRow key={row.id} row={row} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Team({ loaderData }: Route.ComponentProps) {
  const { organization, member, needsApproval, yours, published, teamHasNone } = loaderData;
  const home = `/o/${organization.slug}`;
  // An empty team's page holds the one primary, New event, beside the sentence that asks for it, so the top bar's
  // New event steps down to a plain word.
  return (
    <Shell organization={organization} member={member} pageHasMainAction={teamHasNone}>
      <div className="max-w-5xl">
        <h1>Events</h1>
        {teamHasNone ? (
          <div className="mt-6">
            <p className="t-body">{NO_EVENTS}</p>
            <Link to={`${home}/events/new`} className="mt-4 inline-flex h-11 items-center rounded-ctl px-4 t-sub font-medium btn-primary">
              New event
            </Link>
          </div>
        ) : (
          <>
            {needsApproval && needsApproval.length > 0 ? <Section id="needs-approval" title="Needs your approval" rows={needsApproval} /> : null}
            <Section id="your-proposals" title="Your proposals" rows={yours} />
            <Section id="published" title="Published" rows={published} />
          </>
        )}
      </div>
    </Shell>
  );
}
