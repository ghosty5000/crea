// How a row on the Events page shows an event's time: the full form without its year when the event falls in the
// year it is now in the event's own zone (showShortTime in app/lib/time.ts). The zone is read from the zone name at
// the end of the full form, so the expected year never follows UTC (Codex on #36: between 00:00 and 05:00 UTC on
// 1 January, New York is still in the old year).
const ZONES: Record<string, string> = { "Eastern Time": "America/New_York", "Japan Standard Time": "Asia/Tokyo" };

export function shortWhen(full: string, now: Date = new Date()): string {
  const name = Object.keys(ZONES).find((zone) => full.endsWith(zone));
  if (name === undefined) throw new Error(`shortWhen knows no zone for "${full}"; add it to ZONES`);
  const year = new Intl.DateTimeFormat("en-US", { timeZone: ZONES[name], year: "numeric" }).format(now);
  return full.replace(`, ${year} ·`, " ·");
}
