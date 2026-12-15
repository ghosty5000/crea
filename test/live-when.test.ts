// The Events live check's expected row times follow each event's own zone, not UTC.
import assert from "node:assert/strict";
import test from "node:test";
import { shortWhen } from "./live/lib/when.ts";

test("at 01:00 UTC on 1 January 2027, New York is still in 2026 and Tokyo is already in 2027", () => {
  const now = new Date("2027-01-01T01:00:00.000Z");
  assert.equal(shortWhen("Sun, Dec 20, 2026 · 7:00 PM Eastern Time", now), "Sun, Dec 20 · 7:00 PM Eastern Time");
  assert.equal(shortWhen("Fri, Jan 15, 2027 · 6:30 PM Eastern Time", now), "Fri, Jan 15, 2027 · 6:30 PM Eastern Time");
  assert.equal(shortWhen("Sun, Dec 20, 2026 · 7:00 PM Japan Standard Time", now), "Sun, Dec 20, 2026 · 7:00 PM Japan Standard Time");
  assert.equal(shortWhen("Sat, Jan 9, 2027 · 3:00 PM Japan Standard Time", now), "Sat, Jan 9 · 3:00 PM Japan Standard Time");
});

test("a zone the helper does not know is an error, not a silent guess", () => {
  assert.throws(() => shortWhen("Sun, Dec 20, 2026 · 7:00 PM Mars Time"), /knows no zone/);
});
