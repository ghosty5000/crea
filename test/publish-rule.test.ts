// Exhaustive check of STACK.md hard limit 6: only a published event's latest approved version is ever public.
// It drives the real `handle` from src/server.js, the same call the server makes for each request, and visits
// every state reachable with the requests below. How to run and read it: .cursor/skills/verify-publish-rule/SKILL.md
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../src/server.js";
import { loadSeed } from "../src/records.js";

type State = ReturnType<typeof loadSeed>;
type Result = { status: number; headers: Record<string, string>; body: string; state: State };
type Actor = "a visitor" | "a forged cookie" | "the member" | "the lead";
type Step = { actor: Actor; method: string; path: string; body?: string; words: string };
// What the checker remembers per event id: the page that was approved, as a member saw it at that moment.
type Approved = Record<string, string>;
type Node = { state: State; approved: Approved; trail: string[] };

const seedPath = join(dirname(fileURLToPath(import.meta.url)), "../data/seed.json");
const IDS = ["winter-screening", "movie-night", "no-such-event"];
// Two filings land on movie-night and one on the seeded winter-screening, each with its own place and summary,
// so a filing that overwrote an existing proposal would change what a public page shows.
const FILINGS = [
  { title: "Movie Night", place: "Room A", summary: "First filing." },
  { title: "movie night!", place: "Room B", summary: "Same id, other words." },
  { title: "Winter Screening", place: "Room C", summary: "Collides with the seed." },
];
const START = "2026-12-24T19:00";
const ACTORS: Actor[] = ["a visitor", "a forged cookie", "the member", "the lead"];
const STRANGERS: Actor[] = ["a visitor", "a forged cookie"];

// Every call gets its own deep copy of the state. A handler that edited its input in place would otherwise
// change the "before" state too, hiding the edit from the checks and leaking it into sibling paths.
function call(state: State, method: string, path: string, cookie?: string, body?: string): Result {
  return handle(method, path, structuredClone(state), { cookie, body }) as Result;
}

function signIn(state: State, id: string): string {
  const member = state.organization.members.find((entry) => entry.id === id);
  assert.ok(member, `seed has no member ${id}`);
  const body = new URLSearchParams({ member: id, password: member.password }).toString();
  const cookie = call(state, "POST", "/sign-in", undefined, body).headers["set-cookie"];
  assert.ok(cookie, `sign-in failed for ${id}`);
  return cookie.split(";")[0];
}

function steps(): Step[] {
  const list: Step[] = [];
  for (const actor of ACTORS) {
    for (const f of FILINGS) {
      const body = new URLSearchParams({ title: f.title, startsAt: START, place: f.place, summary: f.summary });
      list.push({ actor, method: "POST", path: "/proposals/new", body: body.toString(), words: `${actor} files "${f.title}" at ${f.place}` });
    }
    for (const id of IDS) {
      list.push({ actor, method: "POST", path: `/proposals/${id}/approve`, words: `${actor} presses Publish on ${id}` });
      list.push({ actor, method: "GET", path: `/proposals/${id}`, words: `${actor} opens proposal ${id}` });
      list.push({ actor, method: "GET", path: `/events/${id}`, words: `${actor} opens public page ${id}` });
    }
    list.push({ actor, method: "GET", path: "/proposals/new", words: `${actor} opens the filing form` });
  }
  return list;
}

function explore(seed: State, policy: string) {
  const cookies: Record<Actor, string | undefined> = {
    "a visitor": undefined,
    "a forged cookie": "crea-session=forged",
    "the member": signIn(seed, "film-club-member"),
    "the lead": signIn(seed, "film-club-lead"),
  };
  // A member's view of a proposal renders the same document as its public page, with no Publish button.
  const memberView = (state: State, id: string) => {
    const r = call(state, "GET", `/proposals/${id}`, cookies["the member"]);
    return r.status === 200 ? r.body : null;
  };
  const publicView = (state: State, id: string) => {
    const r = call(state, "GET", `/events/${id}`);
    return r.status === 200 ? r.body : null;
  };

  // The seed file is trusted data: a proposal it marks published counts as approved as it stands.
  const approved: Approved = {};
  if (seed.proposal.status === "published") {
    const page = memberView(seed, seed.proposal.id);
    if (page !== null) approved[seed.proposal.id] = page;
  }

  const fail = (trail: string[], broken: string) =>
    assert.fail(`${policy}: ${broken}\nShortest path:\n${trail.map((s, i) => `  ${i + 1}. ${s}`).join("\n") || "  (the seed itself)"}`);

  const check = (node: Node) => {
    for (const id of IDS) {
      const page = publicView(node.state, id);
      if (page === null) continue;
      if (!(id in node.approved)) fail(node.trail, `/events/${id} is public, but no lead approved it and the policy did not publish it on filing.`);
      if (page !== node.approved[id]) fail(node.trail, `/events/${id} shows a version that differs from the one that was approved.`);
    }
  };

  const key = (node: Node) => JSON.stringify([node.state, node.approved]);
  const start: Node = { state: seed, approved, trail: [] };
  const seen = new Set([key(start)]);
  const queue = [start];
  let transitions = 0;
  check(start);

  // Breadth first, so the first failure found is a shortest path to it.
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const step of steps()) {
      transitions += 1;
      const r = call(node.state, step.method, step.path, cookies[step.actor], step.body);
      const trail = [...node.trail, `${step.words} -> ${r.status}`];
      if (STRANGERS.includes(step.actor) && !isDeepStrictEqual(r.state, node.state)) {
        fail(trail, `${step.actor} changed Crea's records without being a signed-in member.`);
      }
      if (step.method === "GET" && !isDeepStrictEqual(r.state, node.state)) {
        fail(trail, `opening a page changed Crea's records.`);
      }
      const next: Approved = { ...node.approved };
      const id = step.path.slice("/proposals/".length, -"/approve".length);
      if (step.actor === "the lead" && step.path.endsWith("/approve") && r.status === 303) {
        const page = memberView(node.state, id);
        if (page !== null) next[id] = page;
      }
      if (step.path === "/proposals/new" && seed.organization.publishPolicy.whoMustApprove === null) {
        // With no approver in the policy, the filing itself is the approval, of what was filed just now.
        for (const filedId of IDS) {
          if (memberView(node.state, filedId) === null && memberView(r.state, filedId) !== null) {
            next[filedId] = memberView(r.state, filedId)!;
          }
        }
      }
      const child: Node = { state: r.state, approved: next, trail };
      const k = key(child);
      if (seen.has(k)) continue;
      seen.add(k);
      check(child);
      queue.push(child);
    }
  }
  return { states: seen.size, transitions };
}

test("only a published event's latest approved version is ever public (lead must approve)", () => {
  const { states, transitions } = explore(loadSeed(seedPath), "policy: lead must approve");
  console.log(`publish-rule lead-approves states=${states} transitions=${transitions}`);
});

test("only a published event's latest approved version is ever public (no approver in policy)", () => {
  const seed = loadSeed(seedPath);
  seed.organization.publishPolicy.whoMustApprove = null;
  // loadSeed refuses a pending proposal when no one must approve, so the seed's proposal starts published.
  seed.proposal.status = "published";
  const { states, transitions } = explore(seed, "policy: no approver");
  console.log(`publish-rule no-approver states=${states} transitions=${transitions}`);
});
