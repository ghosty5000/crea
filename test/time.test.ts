// app/lib/time.ts: a moment shown in the event's zone with the zone named ("m1-17-time-zones" in PLAN-m1.md).
// The expected words come from the plan: R17's "7:00 PM Eastern Time", and finding 6's two instants for 19:00 on
// 20 December 2026 in New York and in Tokyo.
import assert from "node:assert/strict";
import test from "node:test";
import { showTime } from "../app/lib/time.ts";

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
