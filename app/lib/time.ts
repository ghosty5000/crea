// How Crea shows a moment to a person: in the event's own time zone, with the zone named, so a guest in another zone
// reads the time the event happens where it happens (R17, "m1-17-time-zones" in PLAN-m1.md). It uses the platform's
// Intl and no package.
//
// The words are made on the server and sent as text, so the page reads the same whichever browser opens it.

export type ShownTime = {
  // The moment itself, as stored, for a <time datetime> attribute.
  instant: string;
  // The day in the event's zone, such as "Sunday, December 20, 2026".
  date: string;
  // The time in the event's zone and the zone's name, such as "7:00 PM Eastern Time".
  time: string;
};

const LOCALE = "en-US";

function zonePart(at: Date, timeZone: string, style: "longGeneric" | "long"): string {
  const parts = new Intl.DateTimeFormat(LOCALE, { timeZone, timeZoneName: style }).formatToParts(at);
  return parts.find((part) => part.type === "timeZoneName")?.value ?? "";
}

// The zone's everyday name, such as "Eastern Time", which stays the same all year. A zone with no such name, such as
// UTC, gets its full name ("Coordinated Universal Time") in place of an offset like "GMT+00:00".
export function zoneName(at: Date, timeZone: string): string {
  const generic = zonePart(at, timeZone, "longGeneric");
  return /^GMT|^UTC/.test(generic) ? zonePart(at, timeZone, "long") : generic;
}

// True when the same wall-clock time also happens at another moment in this zone, as 1:30 AM does twice on the night
// clocks go back. Zones shift by an hour or, in a few places, half an hour.
function ambiguous(at: Date, timeZone: string): boolean {
  const wall = (d: Date) =>
    new Intl.DateTimeFormat(LOCALE, { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  const here = wall(at);
  return [-60, -30, 30, 60].some((minutes) => wall(new Date(at.getTime() + minutes * 60_000)) === here);
}

// A stored instant, such as 2026-12-21T00:00:00.000Z, shown in the IANA zone the event happens in. Throws for a zone
// the platform does not know; the store refuses to save one.
export function showTime(instant: string, timeZone: string): ShownTime {
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) throw new RangeError(`${JSON.stringify(instant)} is not a moment`);
  const date = new Intl.DateTimeFormat(LOCALE, { timeZone, weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(at);
  const clock = new Intl.DateTimeFormat(LOCALE, { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(at);
  // In the repeated hour the everyday name ("Eastern Time") would fit both moments, so the name that says which one
  // ("Eastern Daylight Time" or "Eastern Standard Time") is shown instead.
  const zone = ambiguous(at, timeZone) ? zonePart(at, timeZone, "long") : zoneName(at, timeZone);
  return { instant, date, time: `${clock} ${zone}` };
}

// True when the platform knows the IANA zone. The store refuses to save any other, but a row written some other way,
// such as by hand in SQL, can still hold one.
function knownZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(LOCALE, { timeZone });
    return true;
  } catch {
    return false;
  }
}

// The year of a moment in a zone, as digits.
const yearIn = (at: Date, timeZone: string) => new Intl.DateTimeFormat(LOCALE, { timeZone, year: "numeric" }).format(at);

// The short form for a row in a list, such as "Sun, Dec 20 · 7:00 PM Eastern Time": the day in the event's zone with
// the weekday and month cut short, then the same time and zone name as showTime. The year is left out when it is the
// year it is now in that zone, and kept for any other ("Fri, Jan 15, 2027 · 6:30 PM Eastern Time"). A zone the
// platform does not know never stops a page: the row then shows the moment in UTC and says so ("12:00 AM UTC").
export function showShortTime(instant: string, timeZone: string, now: Date = new Date()): { instant: string; text: string } {
  const known = knownZone(timeZone);
  const zone = known ? timeZone : "UTC";
  const at = new Date(instant);
  const shown = showTime(instant, zone);
  const time = known ? shown.time : `${new Intl.DateTimeFormat(LOCALE, { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }).format(at)} UTC`;
  const sameYear = yearIn(at, zone) === yearIn(now, zone);
  const day = new Intl.DateTimeFormat(LOCALE, { timeZone: zone, weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(at);
  return { instant, text: `${day} · ${time}` };
}
