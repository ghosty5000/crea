import { env } from "cloudflare:workers";
import { data, Link } from "react-router";
import { Shell } from "../components/Shell.tsx";
import { UserText } from "../components/UserText.tsx";
import { needsPublishedRevision, sectionsFor, STATUS_WORDS } from "../lib/events-home.ts";
import type { HomeEvent, HomeStatus, ListedEvent } from "../lib/events-home.ts";
import { gate } from "../lib/gate.ts";
import { eventFor, eventsFor } from "../lib/store.ts";
import { showShortTime } from "../lib/time.ts";
import type { Route } from "./+types/team";

// The page shows one team to one of its members, so no cache may keep it.
const NO_STORE = { "Cache-Control": "private, no-store" };

// The plan's words for a team with no events ("m1-10-events-home" in PLAN-m1.md), as the page's two lines.
export const NO_EVENTS = ["No events yet.", "Propose the first one."] as const;

// A row. statusWords is set only under "Your proposals": the other sections' names already say the status.
export type Row = { id: string; title: string; when: { instant: string; text: string }; status: HomeStatus; statusWords: string | null };

// A team's own page, /o/<slug>: its Events page, where a person lands after sign-in. The gate comes first: it lets a
// member of this team through and answers everyone else itself. The events are read through the access the gate gave,
// so only this team's events can reach the page (STACK.md hard limit 5).
export async function loader({ request, params }: Route.LoaderArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  // A published event whose newest revision still waits for a lead is shown in its published revision's words, read
  // one by one. Until editing comes (M2) an event has one revision, so this reads nothing more.
  const listed: ListedEvent[] = await Promise.all(
    (await eventsFor(access)).map(async (event) => {
      if (!needsPublishedRevision(event)) return event;
      const detail = await eventFor(access, event.id);
      return { ...event, published: detail?.revisions.find((revision) => revision.number === event.published_revision) };
    }),
  );
  const sections = sectionsFor(listed, access.member);
  // Made on the server, so every browser shows the same words and hydration finds what the server drew.
  const now = new Date();
  const rows = (events: HomeEvent[], withStatus = false): Row[] =>
    events.map((event) => ({ id: event.id, title: event.title, when: showShortTime(event.starts_at, event.time_zone, now), status: event.status, statusWords: withStatus ? STATUS_WORDS[event.status] : null }));
  // React Router adds a loader's Set-Cookie to the page's answer beside what headers() returns.
  return data(
    {
      organization: { name: access.organization.name, slug: access.organization.slug },
      member: { name: access.member.name },
      needsApproval: sections.needsApproval === null ? null : rows(sections.needsApproval),
      yours: rows(sections.yours, true),
      published: rows(sections.published),
      noneShown: sections.noneShown,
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

// A state dot's colour. The word beside it says the same, so the colour is never the only sign. Taken down and any
// status this release does not know are label-2, the grey DESIGN.md gives to meta; label-3 is for disabled things.
const DOT: Record<HomeStatus, string> = { pending_approval: "bg-orange", published: "bg-green", taken_down: "bg-label-2", other: "bg-label-2" };

function EventRow({ row, home }: { row: Row; home: string }) {
  // A two-line row: the event's name, then when it is, and under "Your proposals" its status. The row is one link to
  // the event's host view, so the whole row can be pressed and is one stop for the Tab key. The title starts its own
  // line whatever its direction, so a right-to-left title sits above its date.
  return (
    <li className="rule-b">
      <Link to={`${home}/events/${row.id}`} className="flex min-h-[72px] flex-col justify-center gap-1 py-3">
        <UserText as="p" className="self-start t-headline name wrap-anywhere">
          {row.title}
        </UserText>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 t-sub text-label-2">
          <time dateTime={row.when.instant} className="tnum">
            {row.when.text}
          </time>
          {row.statusWords === null ? null : (
            <span className="inline-flex items-center gap-2" data-status={row.status}>
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${DOT[row.status]}`} />
              {row.statusWords}
            </span>
          )}
        </p>
      </Link>
    </li>
  );
}

// A section: its name, a hairline to its count, then its rows between hairlines. An empty section is not shown, as in
// the founder's prototype.
function Section({ id, title, rows, home }: { id: string; title: string; rows: Row[]; home: string }) {
  if (rows.length === 0) return null;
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
      <ul className="rule-t">
        {rows.map((row) => (
          <EventRow key={row.id} row={row} home={home} />
        ))}
      </ul>
    </section>
  );
}

export default function Team({ loaderData }: Route.ComponentProps) {
  const { organization, member, needsApproval, yours, published, noneShown } = loaderData;
  const home = `/o/${organization.slug}`;
  // An empty page holds the one primary, New event, under the sentence that asks for it, so the top bar's New event
  // steps down to a plain word.
  return (
    <Shell organization={organization} member={member} pageHasMainAction={noneShown}>
      <div className="max-w-5xl">
        <h1>Events</h1>
        {noneShown ? (
          <div className="mt-6">
            <p className="t-title3">{NO_EVENTS[0]}</p>
            <p className="mt-1 t-sub text-label-2">{NO_EVENTS[1]}</p>
            <Link to={`${home}/events/new`} className="mt-4 inline-flex h-11 items-center rounded-ctl px-4 t-sub font-medium btn-primary">
              New event
            </Link>
          </div>
        ) : (
          <>
            {needsApproval ? <Section id="needs-approval" title="Needs your approval" rows={needsApproval} home={home} /> : null}
            <Section id="your-proposals" title="Your proposals" rows={yours} home={home} />
            <Section id="published" title="Published" rows={published} home={home} />
          </>
        )}
      </div>
    </Shell>
  );
}
