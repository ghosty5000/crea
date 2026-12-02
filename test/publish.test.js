import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSeed, publicPath } from "../src/records.js";
import { approve, file } from "../src/publish.js";

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");

const input = {
  id: "winter-screening",
  title: "Winter screening",
  startsAt: "2026-12-20T19:00:00-05:00",
  place: "Student center room 1",
  summary: "One public screening of a student film.",
};

test("file with whoMustApprove lead stays pending", () => {
  const proposal = file(
    {
      publishPolicy: {
        whoMustApprove: "lead",
        whoMayPropose: "members",
        minimumLeadTimeDays: 10,
      },
    },
    input,
  );
  assert.equal(proposal.status, "pending_approval");
  assert.equal(publicPath(proposal), null);
  assert.equal(proposal.id, input.id);
  assert.equal(proposal.title, input.title);
  assert.equal(proposal.startsAt, input.startsAt);
  assert.equal(proposal.place, input.place);
  assert.equal(proposal.summary, input.summary);
});

test("file with whoMustApprove null publishes", () => {
  const proposal = file({ publishPolicy: { whoMustApprove: null } }, input);
  assert.equal(proposal.status, "published");
  assert.equal(publicPath(proposal), `/events/${input.id}`);
});

test("approve publishes the seeded proposal and a second approve is the same object", () => {
  const { proposal } = loadSeed(seedPath);
  const published = approve(proposal);
  assert.equal(published.status, "published");
  assert.equal(publicPath(published), "/events/winter-screening");
  assert.equal(proposal.status, "pending_approval");
  const again = approve(published);
  assert.equal(again, published);
  assert.equal(again.status, "published");
  assert.equal(publicPath(again), "/events/winter-screening");
});

test("whoMayPropose and minimumLeadTimeDays do not change filed status", () => {
  const lead = {
    publishPolicy: {
      whoMustApprove: "lead",
      whoMayPropose: "members",
      minimumLeadTimeDays: 10,
    },
  };
  const changed = {
    publishPolicy: {
      whoMustApprove: "lead",
      whoMayPropose: "anyone",
      minimumLeadTimeDays: 0,
    },
  };
  assert.equal(file(lead, input).status, file(changed, input).status);
});
