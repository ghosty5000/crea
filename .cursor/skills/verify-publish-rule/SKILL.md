---
name: verify-publish-rule
description: "Prove Crea's publish rule (STACK.md hard limit 6: only a published event's latest approved version is ever public) by checking every reachable state of the real request handler. Use before merging any change to src/server.js, src/publish.js, src/records.js or src/session.js, or to filing, approving, publishing or public pages."
---

# Verify the publish rule

## The promise

**Rule:** only a published event's latest approved version is ever public (STACK.md, hard limit 6).
**Harm if broken:** a club's event goes out to the public before its lead approved it, or with words the lead never approved.

The check also covers two smaller promises along the way: a visitor or a forged cookie never changes Crea's records, and opening a page never changes them.

## How it works

`handle(method, path, state, request)` in `src/server.js` is the whole server. `main()` calls it once per request, synchronously, and keeps the state it returns, so one `handle` call is one indivisible step in the real server. The check calls that same function. It does not use a hand-written model of it.

`test/publish-rule.test.ts` starts from `data/seed.json`, signs in the member and the lead through `POST /sign-in`, and then tries every request below from every actor in every state it can reach, breadth first, until no new state appears. After each step it checks three things:

1. Every `/events/<id>` page a visitor can open was approved, either by the lead pressing Publish (a 303 on `POST /proposals/<id>/approve`) or by filing, when the policy names no approver.
2. That page is byte for byte the page a member saw for that proposal at the moment it was approved.
3. A visitor or forged cookie changed nothing, and no `GET` changed anything.

Each call gets its own deep copy of the state (`structuredClone` in `call`), so a handler that edits its input in place cannot hide the edit from these checks or leak it into other paths. Keep that copy if you change `call`.

Actors: a visitor (no cookie), a forged cookie (`crea-session=forged`), `film-club-member`, `film-club-lead`.
Requests, sent by each actor: file `Movie Night` at Room A; file `movie night!` at Room B (same id, `movie-night`); file `Winter Screening` at Room C (same id as the seed's `winter-screening`); press Publish, open the proposal, and open the public page for `winter-screening`, `movie-night` and `no-such-event`; open `/proposals/new`.
Policies: the seed's own (`whoMustApprove: "lead"`), and the same seed with `whoMustApprove: null`.

The search is complete for those actors, requests and policies: 12 states and 624 steps for the first policy, 3 states and 156 steps for the second (its seed event starts published, because `loadSeed` refuses a pending proposal with no approver). It takes a few milliseconds.

## Run it

From the repository root:

```
node --test test/publish-rule.test.ts
```

`npm test` runs it too, since Node 22 runs `*.test.ts` files. Node 22.18 or newer is needed for TypeScript without a build step. A pass prints `# pass 2` and the two `publish-rule ... states=` lines.

## Read a failure

A failure names the policy, the broken promise, and the shortest path to it, in the words of the requests. For example:

```
policy: lead must approve: /events/winter-screening shows a version that differs from the one that was approved.
Shortest path:
  1. the lead presses Publish on winter-screening -> 303
  2. the member files "Winter Screening" at Room C -> 303
```

That reads: the lead published Winter screening, then a member filed a proposal whose title has the same id, and the public page changed without a new approval.

Then decide which kind it is:

- **A real bug.** The path is something a person can do through the site, and the result breaks the rule. Report it with the path. Do not change the check to make it pass. Fix product code only if the user asks.
- **A modeling error.** The check itself is wrong for an intended change. For example, a new route the check does not know about, a new state field, or a rule the founder changed. Update the check as described below, and say why in the PR.
- `(the seed itself)` as the path means the starting state already breaks the rule: something about `data/seed.json` or `publicPath` makes a pending proposal public.

## When the code changes on purpose

- **New request or route** (edit, unpublish, take down, RSVP): add it to `steps()` for every actor. If it can make something public, decide what counts as approval and record it in the `approved` map, the way the lead's Publish does.
- **New proposal or event id source**: add the id to `IDS` and add a filing that lands on it.
- **Approval rule change** (a second approver, lead time): change how `approved` is recorded, never the rule check.
- **The M1 rewrite** (React Router, D1, WorkOS) replaces `handle`. Point the check at the new handler in the same way: one call per request, state passed in or read back. Keep the three checks. If the new code cannot be called step by step, stop and tell the user before choosing another tool, since STACK.md allows no new tool without the founder's yes.

## Not covered yet

`app/lib/rules.ts` holds the publish rules for the new app (`file`, `approve` and `isPublic`). No route and no store call it yet, so nothing in the new app can make an event public, and this check does not exercise it. `test/rules.test.ts` tests it as pure functions.

Its rules differ from the old server's on purpose. A lead's own filing publishes at once, and a member's filing waits for a lead (PR #10 and `m1-06-rules` in `PLAN-m1.md`). In the old server, a lead's filing waits like anyone else's. When this check moves to the new handler, record a lead's own filing as an approval in the `approved` map. Do not loosen the rule check.

The check has to move when a route or the store first calls `app/lib/rules.ts`. The first likely place is `m1-07-store-writes`, whose filing and approving build on `m1-06-rules`.

## Coverage record

| File | What the check exercises |
|---|---|
| `src/server.js` | `handle`, `proposalRoute`, `fileProposal`, `parseFiling`, `startsAtFrom`, `proposalFor`, `withProposal`, `sessionMember`, the `/events/` route |
| `src/publish.js` | `file`, `approve` |
| `src/records.js` | `loadSeed`, `publicPath`, `mayFile`, `mayApprove` |
| `src/session.js` | `openSession`, `memberFor` |
| `data/seed.json` | the starting state |

**Synced at commit `7142846`.** The check was confirmed to describe the code at that commit. When any file above changes, run the check, then reread the changed code against "How it works" and the lists of actors, requests and policies. Move this commit forward only after you confirm that the check still describes the code at the new commit.

## Proven able to fail

At `76aff4e`, each of these scratch changes to the real code made the check fail, and undoing them made it pass again:

| Break | Caught as |
|---|---|
| Drop the `mayApprove` test on `POST /proposals/<id>/approve` | the member presses Publish -> public without approval |
| Filing an existing id rewrites that proposal and keeps its status | lead publishes, member re-files the same title -> public page changed |
| `publicPath` ignores `pending_approval` | the seed's pending event is public from the start |
| `file` always returns `published` | the member files Movie Night -> public without approval |
| `handle` edits the seed proposal in place when a forged cookie opens the filing form | a forged cookie changed Crea's records (caught only after `call` began copying the state) |

Repeat one of these after a large change to the check, to see that it can still fail.

## Not covered

- More than one organization, and membership that changes over time (hard limit 5). The prototype has one organization and fixed members.
- Session expiry, sign-out, password checks beyond the right password and a forged cookie, and the HTTP layer in `main()` (body size limit, cookie parsing of other shapes).
- Inputs outside the listed filings. Title-to-id collisions are covered by the three filings, not every possible title.
- Anything after a restart: the server reloads the seed.
- The M1 code on branch `m1-01a-scaffold` and later, until the check is pointed at it.
