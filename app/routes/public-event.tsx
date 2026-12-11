import { env } from "cloudflare:workers";
import { data } from "react-router";
import { UserText } from "../components/UserText.tsx";
import { publicEvent } from "../lib/store.ts";
import { showTime } from "../lib/time.ts";
import type { Route } from "./+types/public-event";

// The words of every answer that is not a published event: pending, taken down, a status a newer release added, an
// unknown id, or a right id under another team's slug. One page for all of them, so a guest cannot tell which.
export const NOT_AVAILABLE = "This event is not available.";

// The public page: what a guest sees of one event, with no account and no session. It reads only through publicEvent,
// which gives nothing but a published event's published, accepted revision (STACK.md hard limit 6). It reads no
// cookie, so a signed-in host sees exactly what a guest sees.
export async function loader({ params }: Route.LoaderArgs) {
  const event = await publicEvent(env.DB, params.slug, params.id);
  if (!event) return data({ event: null }, { status: 404 });
  return {
    event: {
      title: event.title,
      // Made on the server, so every browser shows the same words and hydration finds what the server drew.
      when: showTime(event.starts_at, event.time_zone),
      place: event.place,
      summary: event.summary,
      organization: event.organization.name,
    },
  };
}

export default function PublicEvent({ loaderData }: Route.ComponentProps) {
  const { event } = loaderData;
  if (!event) {
    return (
      <main className="mx-auto max-w-2xl px-gutter py-8">
        <h1>{NOT_AVAILABLE}</h1>
      </main>
    );
  }
  // Designed at 375 px first: the name, the time and the place sit at the top, so a phone shows them without scrolling.
  return (
    <main className="mx-auto max-w-2xl px-gutter pt-8 pb-12">
      <article>
        <UserText as="h1" className="t-large wrap-anywhere">
          {event.title}
        </UserText>
        <div className="mt-3 flex flex-col gap-1 t-sub text-label-2">
          <time dateTime={event.when.instant} className="tnum">
            {event.when.date}
            <br />
            {event.when.time}
          </time>
          {event.place ? <UserText as="p" className="wrap-anywhere">{event.place}</UserText> : null}
        </div>
        {event.summary ? (
          <UserText as="p" className="mt-6 max-w-prose t-body whitespace-pre-line wrap-anywhere">
            {event.summary}
          </UserText>
        ) : null}
        <p className="mt-8 pt-4 rule-t t-sub text-label-2">
          {"Hosted by "}
          <UserText className="text-label wrap-anywhere">{event.organization}</UserText>
        </p>
      </article>
    </main>
  );
}
