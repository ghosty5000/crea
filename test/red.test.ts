import assert from "node:assert/strict";
import { test } from "node:test";

test("this test fails on purpose to show the GitHub check can go red", () => {
  assert.equal(1, 2);
});
