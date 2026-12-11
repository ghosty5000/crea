// app/lib/time.ts: a moment shown in the event's zone with the zone named ("m1-17-time-zones" in PLAN-m1.md).
// The expected words come from the plan: R17's "7:00 PM Eastern Time", and finding 6's two instants for 19:00 on
// 20 December 2026 in New York and in Tokyo.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import ts from "typescript";
import { instantOf, showTime, timeZones } from "../app/lib/time.ts";

test("19:00 on 20 December 2026 in New York reads 7:00 PM Eastern Time on that day", () => {
  const shown = showTime("2026-12-21T00:00:00.000Z", "America/New_York");
  assert.equal(shown.time, "7:00 PM Eastern Time");
  assert.match(shown.date, /December 20, 2026/);
  assert.equal(shown.instant, "2026-12-21T00:00:00.000Z");
});

test("the same wall time in Tokyo reads 7:00 PM Japan Standard Time", () => {
  const shown = showTime("2026-12-20T10:00:00.000Z", "Asia/Tokyo");
  assert.equal(shown.time, "7:00 PM Japan Standard Time");
  assert.match(shown.date, /December 20, 2026/);
});

test("a zone keeps its everyday name in summer, and a zone with none gets its full name, not an offset", () => {
  assert.equal(showTime("2027-07-01T23:00:00.000Z", "America/New_York").time, "7:00 PM Eastern Time");
  assert.equal(showTime("2026-12-21T00:00:00.000Z", "UTC").time, "12:00 AM Coordinated Universal Time");
});

// Some ICU versions put a narrow no-break space before AM and PM. The runtime's words are sent as they are, so this
// fails if a runtime update brings that back, and the plan's "7:00 PM Eastern Time" would no longer match.
test("the words use plain spaces only", () => {
  for (const zone of ["America/New_York", "Asia/Tokyo", "UTC"]) {
    const { date, time } = showTime("2026-12-21T00:00:00.000Z", zone);
    assert.doesNotMatch(`${date} ${time}`, /[\u00a0\u202f]/);
  }
});

test("a value that is not a moment is refused", () => {
  assert.throws(() => showTime("not a time", "America/New_York"), RangeError);
});

// On 7 November 2027 New York's clocks go back, so 1:30 AM happens twice. "Eastern Time" would fit both; the name
// that says which one is shown instead. An hour that happens once keeps the everyday name.
test("in the hour that happens twice the zone name says which one, and other hours keep the everyday name", () => {
  assert.equal(showTime("2027-11-07T05:30:00.000Z", "America/New_York").time, "1:30 AM Eastern Daylight Time");
  assert.equal(showTime("2027-11-07T06:30:00.000Z", "America/New_York").time, "1:30 AM Eastern Standard Time");
  assert.equal(showTime("2027-11-07T07:30:00.000Z", "America/New_York").time, "2:30 AM Eastern Time");
  // Lord Howe Island moves by half an hour; on 4 April 2027 1:45 AM happens twice there.
  assert.equal(showTime("2027-04-03T14:45:00.000Z", "Australia/Lord_Howe").time, "1:45 AM Lord Howe Daylight Time");
  assert.equal(showTime("2027-04-03T15:15:00.000Z", "Australia/Lord_Howe").time, "1:45 AM Lord Howe Standard Time");
});

// ---------- From a typed local time to a moment (the boxes marked 11 under "m1-17-time-zones") ----------

test("19:00 on 20 December 2026 typed for New York is 2026-12-21T00:00:00Z, and for Tokyo 2026-12-20T10:00:00Z (finding 6)", () => {
  assert.deepEqual(instantOf("2026-12-20T19:00", "America/New_York"), { ok: true, instant: "2026-12-21T00:00:00.000Z" });
  assert.deepEqual(instantOf("2026-12-20T19:00", "Asia/Tokyo"), { ok: true, instant: "2026-12-20T10:00:00.000Z" });
  // The two are 14 hours apart, the gap between the two zones in December.
  assert.equal(Date.parse("2026-12-21T00:00:00.000Z") - Date.parse("2026-12-20T10:00:00.000Z"), 14 * 3_600_000);
});

test("02:30 on 14 March 2027 in New York does not exist, and 01:30 on 7 November 2027 happens twice", () => {
  assert.deepEqual(instantOf("2027-03-14T02:30", "America/New_York"), { ok: false, reason: "no_such_time" });
  assert.deepEqual(instantOf("2027-11-07T01:30", "America/New_York"), { ok: false, reason: "twice" });
  // The whole skipped hour and the whole repeated hour, and the minutes on each side of them.
  assert.deepEqual(instantOf("2027-03-14T02:00", "America/New_York"), { ok: false, reason: "no_such_time" });
  assert.deepEqual(instantOf("2027-03-14T02:59", "America/New_York"), { ok: false, reason: "no_such_time" });
  assert.deepEqual(instantOf("2027-03-14T01:59", "America/New_York"), { ok: true, instant: "2027-03-14T06:59:00.000Z" });
  assert.deepEqual(instantOf("2027-03-14T03:00", "America/New_York"), { ok: true, instant: "2027-03-14T07:00:00.000Z" });
  assert.deepEqual(instantOf("2027-11-07T01:00", "America/New_York"), { ok: false, reason: "twice" });
  assert.deepEqual(instantOf("2027-11-07T01:59", "America/New_York"), { ok: false, reason: "twice" });
  assert.deepEqual(instantOf("2027-11-07T00:59", "America/New_York"), { ok: true, instant: "2027-11-07T04:59:00.000Z" });
  assert.deepEqual(instantOf("2027-11-07T02:00", "America/New_York"), { ok: true, instant: "2027-11-07T07:00:00.000Z" });
  // The same readings are ordinary times where the clocks do not change that night.
  assert.deepEqual(instantOf("2027-03-14T02:30", "Asia/Tokyo"), { ok: true, instant: "2027-03-13T17:30:00.000Z" });
  assert.deepEqual(instantOf("2027-11-07T01:30", "UTC"), { ok: true, instant: "2027-11-07T01:30:00.000Z" });
});

test("a zone that shifts by half an hour, and one far ahead of UTC, give the right moment", () => {
  // Lord Howe Island moves its clocks 30 minutes: 02:00 becomes 02:30 on 3 October 2027.
  assert.deepEqual(instantOf("2027-10-03T02:15", "Australia/Lord_Howe"), { ok: false, reason: "no_such_time" });
  assert.deepEqual(instantOf("2027-10-03T02:30", "Australia/Lord_Howe"), { ok: true, instant: "2027-10-02T15:30:00.000Z" });
  // Kiritimati is 14 hours ahead, so its evening is the morning of the same day in UTC.
  assert.deepEqual(instantOf("2026-12-20T19:00", "Pacific/Kiritimati"), { ok: true, instant: "2026-12-20T05:00:00.000Z" });
  assert.deepEqual(instantOf("2026-12-20T19:00", "Asia/Kolkata"), { ok: true, instant: "2026-12-20T13:30:00.000Z" });
});

test("what is not a date and time is unreadable, never guessed at", () => {
  for (const typed of ["", "tomorrow", "2026-12-20", "19:00", "2026-12-20 19:00", "2026-12-20T19", "2026-02-30T19:00", "2026-13-01T19:00", "2026-12-20T24:00", "2026-12-20T19:60", "2026-12-20T19:00:60", "12/20/2026 7:00 PM", "2026-12-20T19:00Z", "2026-12-20T19:00+05:00", "0099-12-20T19:00", "20261-12-20T19:00", " 2026-12-20T19:00", "2026-12-20T19:00\n"]) {
    assert.deepEqual(instantOf(typed, "America/New_York"), { ok: false, reason: "unreadable" }, typed);
  }
  for (const typed of [undefined, null, 20261220, {}] as unknown as string[]) assert.deepEqual(instantOf(typed, "America/New_York"), { ok: false, reason: "unreadable" });
  // Seconds, which some browsers add, are kept.
  assert.deepEqual(instantOf("2026-12-20T19:00:30", "America/New_York"), { ok: true, instant: "2026-12-21T00:00:30.000Z" });
  assert.deepEqual(instantOf("2026-12-20T19:00:30.5", "America/New_York"), { ok: true, instant: "2026-12-21T00:00:30.500Z" });
  assert.throws(() => instantOf("2026-12-20T19:00", "Mars/Olympus_Mons"), RangeError);
});

// The typed reading of any minute in any listed zone, read back: it is that minute, or it is refused as happening
// twice, and then the zone really shows the same reading at another moment within the hour before or after. It is
// never another moment, and never "does not exist", because the zone's clock did show that reading.
test("for any minute in any zone, the zone's own reading of it comes back as that minute, or is refused as happening twice", () => {
  const zones = timeZones();
  const reading = (at: number, zone: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    // With the seconds: before 1972 a few zones kept clocks that were not a whole minute from UTC (Monrovia's ran
    // 44 minutes and 30 seconds behind), so a whole minute in UTC reads there as a time with seconds.
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
  };
  fc.assert(
    fc.property(fc.constantFrom(...zones), fc.integer({ min: Date.UTC(1971, 0, 1) / 60_000, max: Date.UTC(2100, 0, 1) / 60_000 }), (zone, minute) => {
      const at = minute * 60_000;
      const typed = reading(at, zone);
      const back = instantOf(typed, zone);
      if (back.ok) return assert.equal(back.instant, new Date(at).toISOString(), `${typed} in ${zone}`);
      assert.equal(back.reason, "twice", `${typed} in ${zone} was refused as ${back.reason}`);
      const others = [-180, -120, -90, -60, -30, -20, 20, 30, 60, 90, 120, 180].filter((shift) => reading(at + shift * 60_000, zone) === typed);
      assert.ok(others.length > 0, `${typed} in ${zone} was refused as happening twice, and no other moment near it reads the same`);
    }),
    { numRuns: 3000 },
  );
});

test("the zone list is the platform's own, starts with UTC, and names every zone once", () => {
  const zones = timeZones();
  assert.equal(zones[0], "UTC");
  assert.equal(new Set(zones).size, zones.length);
  assert.ok(zones.length > 300, `only ${zones.length} zones`);
  for (const zone of Intl.supportedValuesOf("timeZone")) assert.ok(zones.includes(zone), zone);
  assert.equal(timeZones(), zones, "the list is made once");
});

// ---------- No zone name in the source (m1-17, the box marked 11) ----------

// The areas zone names start with, taken from the platform's own list, so a new area is covered when the platform
// learns it. "Etc" is added by hand: the platform lists none of its zones, and code could still name one.
const AREAS = [...new Set([...Intl.supportedValuesOf("timeZone").filter((zone) => zone.includes("/")).map((zone) => zone.split("/")[0]), "Etc"])];
// A zone name wherever it stands: an area, a slash and a place, as in the dev seed's two teams. It is matched by
// shape and not against the platform's list, so an old spelling the platform no longer lists is caught too.
const ZONE_NAME = new RegExp(`(?<![A-Za-z])(${AREAS.join("|")})/[A-Z][A-Za-z_+-]+`, "g");

// The zone names in one file. In TypeScript the comments are left out, since a comment may explain a zone by name
// and decides nothing: every other piece of the file is read, whether a string, a template, a regular expression or
// the words of a page. Any other kind of file is read whole.
function zoneNamesIn(file: string, text: string): string[] {
  if (!/\.(ts|tsx|js|mjs|jsx)$/.test(file)) return text.match(ZONE_NAME) ?? [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const pieces: string[] = [];
  const walk = (node: ts.Node) => {
    const children = node.getChildren(source);
    // A piece with nothing inside it: getStart leaves out the comments and space before it.
    if (children.length === 0) pieces.push(text.slice(node.getStart(source), node.end));
    else children.forEach(walk);
  };
  walk(source);
  // Joined with nothing between, so a name built from two strings side by side is still read as text; and each
  // piece's own text, with its escapes read, is checked as well.
  const literal = (node: ts.Node): string[] => [...(ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) ? [node.text] : []), ...node.getChildren(source).flatMap(literal)];
  return [...(pieces.join("\n").match(ZONE_NAME) ?? []), ...literal(source).flatMap((value) => value.match(ZONE_NAME) ?? [])];
}

test("the zone-name check finds a name in a string, a template, a page's words and an escaped string, and not in a comment", () => {
  assert.deepEqual(zoneNamesIn("a.ts", 'export const zone = "America/New_York";'), ["America/New_York", "America/New_York"]);
  assert.ok(zoneNamesIn("a.ts", "const zone = `Asia/Tokyo`;").length > 0);
  assert.ok(zoneNamesIn("a.ts", "const zone = `${area}: Europe/London ${x}`;").length > 0);
  assert.ok(zoneNamesIn("a.tsx", "export const P = () => <p>Times are in Australia/Lord_Howe</p>;").length > 0);
  assert.ok(zoneNamesIn("a.ts", "const zone = /^Pacific\\/Kiritimati$/;").length === 0, "an escaped slash in a regular expression is not a name as written");
  assert.ok(zoneNamesIn("a.ts", 'const zone = "America\\u002FChicago";').length > 0);
  assert.ok(zoneNamesIn("a.ts", 'const zone = "Etc/GMT+5";').length > 0);
  assert.ok(zoneNamesIn("a.ts", 'const zone = "Asia/Calcutta";').length > 0, "an old spelling is caught");
  assert.ok(zoneNamesIn("0002_zone.sql", "UPDATE organizations SET time_zone = 'Africa/Lagos';").length > 0);
  assert.deepEqual(zoneNamesIn("a.ts", '// Asia/Kolkata is the newer spelling.\n/* Europe/Paris */\nexport const zone = "UTC";'), []);
  // Words that are not zone names: a path, a fraction, a sentence with a slash.
  assert.deepEqual(zoneNamesIn("a.ts", 'const a = "app/routes/team.tsx"; const b = "Asia/pacific region"; const c = "and/or"; const d = "LatinAmerica/Lima";'), []);
});

test("no source file contains a zone name outside tests and the dev seed", () => {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  // The new app's source: what runs, what builds it and what shapes its database. The old server in src/ is not
  // read; m1-16-retire-old-server deletes it (docs/plan-fixes.md).
  const roots = ["app", "workers", "scripts", "migrations"];
  const DEV_SEED = "scripts/dev-seed.ts";
  const files = roots.flatMap((root) =>
    readdirSync(join(repo, root), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(ts|tsx|js|mjs|jsx|sql|json|jsonc|css)$/.test(entry.name))
      .map((entry) => relative(repo, join(entry.parentPath, entry.name))),
  );
  assert.ok(files.includes("app/lib/time.ts") && files.includes("app/routes/new-event.tsx") && files.includes(DEV_SEED), "the check did not find the app's files");
  const found = files.filter((file) => file !== DEV_SEED).flatMap((file) => zoneNamesIn(file, readFileSync(join(repo, file), "utf8")).map((name) => `${file}: ${name}`));
  assert.deepEqual(found, []);
  // The dev seed is the one place that names zones, which shows the check reads real files.
  assert.ok(zoneNamesIn(DEV_SEED, readFileSync(join(repo, DEV_SEED), "utf8")).length >= 2);
});
