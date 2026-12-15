// An event's details as a guest sees them on the public page (app/routes/public-event.tsx): the name, when and where
// as quiet lines, then the summary. The host view shows them under its status line, so a host reads what guests
// will. Every piece of a person's text goes through UserText.
import { UserText } from "./UserText.tsx";

type EventDetailsProps = {
  title: string;
  // Made by showTime on the server: the day and the time in the event's zone, with the zone named.
  when: { instant: string; date: string; time: string };
  place: string;
  summary: string;
};

export function EventDetails({ title, when, place, summary }: EventDetailsProps) {
  return (
    <>
      <UserText as="h1" className="t-title1 wrap-anywhere">
        {title}
      </UserText>
      <div className="mt-3 flex flex-col gap-2 t-sub text-label-2">
        <time dateTime={when.instant} className="tnum">
          {when.date}
          <br />
          {when.time}
        </time>
        {place ? (
          <UserText as="p" className="wrap-anywhere">
            {place}
          </UserText>
        ) : null}
      </div>
      {summary ? (
        <div className="mt-6 max-w-prose t-body wrap-anywhere">
          {summary.split(/\r?\n/).map((line, i) => (
            // Each line takes its own direction, and an empty line keeps its height.
            <UserText key={i} as="p" className="min-h-[1lh]">
              {line}
            </UserText>
          ))}
        </div>
      ) : null}
    </>
  );
}
