import { env } from "cloudflare:workers";
import { data, Link } from "react-router";
import { EventDetails } from "../components/EventDetails.tsx";
import { Shell } from "../components/Shell.tsx";
import { STATUS_WORDS } from "../lib/events-home.ts";
import type { HomeStatus } from "../lib/events-home.ts";
import { gate } from "../lib/gate.ts";
import { hostViewOf } from "../lib/host-view.ts";
import { eventFor } from "../lib/store.ts";
import { showTime } from "../lib/time.ts";
import type { Route } from "./+types/event";

// The page shows one team's event to one of its members, so no cache may keep it.
const NO_STORE = "private, no-store";

// The host view of one event, /o/<slug>/events/<id>: where a person lands after filing, and what a row of the Events
// page opens. The gate comes first. The event is read through the access the gate gave, so only this team's events
// can reach the page (STACK.md hard limit 5). An id that is not this team's, and an event this person may not open
// (app/lib/host-view.ts), get the same 404 the gate gives, so neither tells them an event exists.
export async function loader({ request, params }: Route.LoaderArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  const event = await eventFor(access, params.id);
  const view = event ? hostViewOf(event, access.member) : null;
  if (!view) {
    headers.set("Cache-Control", NO_STORE);
    throw new Response(null, { status: 404, statusText: "Not Found", headers });
  }
  const { revision } = view;
  return data(
    {
      organization: { name: access.organization.name, slug: access.organization.slug },
      member: { name: access.member.name },
      event: {
        id: view.id,
        status: view.status,
        statusWords: STATUS_WORDS[view.status],
        title: revision.title,
        // Made on the server, so every browser shows the same words and hydration finds what the server drew.
        when: showTime(revision.starts_at, revision.time_zone),
        place: revision.place,
        summary: revision.summary,
      },
      // True on the one arrival that follows the filing, which the form's redirect marks.
      justFiled: new URL(request.url).searchParams.has("filed"),
    },
    { headers },
  );
}

export function headers() {
  return { "Cache-Control": NO_STORE };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: loaderData ? `${loaderData.event.title} · ${loaderData.organization.name} · Crea` : "Crea" }];
}

// The same dots and colours as the Events page's rows, with the word beside the dot in the same colour, as in the
// founder's prototype. Each colour passes 4.5 : 1 for words (DESIGN.md).
const DOT: Record<HomeStatus, string> = { pending_approval: "bg-orange", published: "bg-green", taken_down: "bg-label-2", other: "bg-label-2" };
const WORDS: Record<HomeStatus, string> = { pending_approval: "text-orange", published: "text-green", taken_down: "text-label-2", other: "text-label-2" };

export default function HostEvent({ loaderData }: Route.ComponentProps) {
  const { organization, member, event, justFiled } = loaderData;
  const home = `/o/${organization.slug}`;
  return (
    <Shell organization={organization} member={member}>
      <article className="max-w-2xl">
        {/* The status line comes first. After a filing it arrives once (app.css, `arrive`); role="status" lets a
            screen reader say it without taking the focus. */}
        <p role="status" data-status={event.status} className={`mb-2 flex items-center gap-2 t-sub font-medium ${WORDS[event.status]}${justFiled ? " arrive" : ""}`}>
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${DOT[event.status]}`} />
          {event.statusWords}
        </p>
        <EventDetails title={event.title} when={event.when} place={event.place} summary={event.summary} />
        {event.status === "published" ? (
          <p className="mt-8 rule-t pt-2">
            <Link to={`${home}/e/${event.id}`} className="inline-flex h-11 items-center t-sub font-medium text-accent">
              Open the public page
            </Link>
          </p>
        ) : null}
      </article>
    </Shell>
  );
}
