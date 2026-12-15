# M1 plan: the real base

Status: APPROVED, revision 6, FROZEN, and being built. The founder approved this plan on 3 December 2026. Revision 5, of 9 December 2026, folds in the changes he approved from the plan review of that day: the database design in `m1-05-schema`, organization isolation that the type check enforces, a new build order, and two new PRs that harden sign-in. "Build order from 9 December 2026" below says what moved. The "Landing order" table keeps each PR's number, which is now only its name. Revision 6, of the same day, adds the "less paperwork" changes he approved: fewer speed tests, a frozen plan, and a scope check by folder. "How this plan changes from now on" says what frozen means.
Written 3 December 2026 from `docs/designs/crea-team-hosting-platform.md` and brought in line with `STACK.md`, the founder-approved stack, the same day. `STACK.md` is the rule; if this plan and that file ever disagree, that file wins. Where that document's engineering review and its section "Change of 3 December 2026" disagree, the later section wins, and so does this plan.

The goal is Crea running at one public HTTPS address on Cloudflare, with real accounts through WorkOS, many teams kept separate, the host loop rebuilt (propose, approve, publish, history), and Crea Blue on every page. You run this plan box by box. You do not start a PR until every PR it waits for has its unit and live boxes checked.

A plain-language summary for the founder is the last section.

## How this plan changes from now on

The plan is frozen at revision 6. From here a PR changes `PLAN-m1.md` in two ways only:

- it ticks its own boxes and writes the result a box asks for;
- it adds a folder or a named file to its own row of "Dependency graph", which the scope check reports on the PR for review to accept.

Two exceptions. The follow-up PR of a sitting also ticks the "Operator review" boxes of that sitting's page PRs ("Review-gated PRs"). And the fold-in PR described next rewrites the sentences its `docs/plan-fixes.md` lines name, and nothing else.

No PR exists only to bring documents back in line with each other. A mistake in this plan that does not stop the PR being built is written in `docs/plan-fixes.md`, one line each, by the PR that found it, and the row of every PR still to merge allows that file. Those lines are folded into the plan in one PR, at most once a week, and only when there is something to fold. A mistake that does stop a PR goes to the founder, who decides whether the plan changes.

The plan for M2 is short. It stays under 20 KB and holds, for each PR, the outcome a person sees, the data it adds or changes, and the tests that pass or fail it. It has no list of files for each PR. Its scope table names folders, as this plan's now does.

## What changes

- The Node server in `src/` is replaced by a React Router app on Cloudflare Workers, written in TypeScript.
- The seed file is replaced by a D1 database with organizations, memberships, events, revisions and history.
- The hand-built sign-in is replaced by WorkOS.
- Every page moves to Crea Blue.
- The nine verified findings in the design document each get a test that fails on today's code and passes at the end.

## Framework decision: React Router on Cloudflare, not Next.js

Decided on 3 December 2026 from the vendors' own pages, read that day. This settles the open choice in the design document.

| | Next.js on Cloudflare | React Router on Cloudflare (chosen) |
| --- | --- | --- |
| What Cloudflare's docs say | The recommended route for new apps is vinext, which "reimplements the Next.js API surface" and "is in beta". The OpenNext adapter page says to use it "to maintain an existing OpenNext application". | A first-party guide with Cloudflare's own Vite plugin. The scaffold command is `npm create cloudflare@latest -- <name> --framework=react-router`. It targets React Router v8. |
| Database access | `import { env } from "cloudflare:workers"` | `import { env } from "cloudflare:workers"`, as the scaffold's own route does. The guide's text shows `context.cloudflare.env`, but the scaffold's `workers/app.ts` passes no load context (checked in `m1-01a-scaffold`). |
| WorkOS | `authkit-nextjs` relies on Next.js proxy (middleware) for sessions. Its README makes no statement about Cloudflare. | `authkit-react-router` supports React Router `^7.2.0` and `^8.0.0` and takes its keys through `configure()`, so it does not need `process.env`. Its README calls itself an early-stage port and says non-Node environments are not extensively tested. |
| Capstone code | The Crea Blue app is Next.js, so it would move across with the fewest edits. | Components and Tailwind tokens carry over. `next/link`, `next/font` and `proxy.ts` do not, and get swapped for React Router's equivalents. |

Why React Router, in plain language. Running Next.js on Cloudflare means running either a beta rewrite of Next.js or an adapter Cloudflare now treats as a maintenance path. Either one puts a moving layer under every page. React Router is the route Cloudflare builds and documents itself, it is what WorkOS's second official helper targets, and Crea's pages are simple server-rendered forms and lists that need nothing Next.js-specific. The cost is a few hours swapping the Next.js-only pieces of the capstone components.

What stays unproven until `m1-02-sign-in-proof` runs: neither WorkOS README documents Cloudflare Workers, and `workos-node` lists "Node 22.11 or higher" as its requirement. The design document says the WorkOS package documents Workers support. Today's README does not. If the helper fails inside a Worker, the fallback is to call WorkOS's web API directly with `fetch` and seal the cookie with Web Crypto. That is about one extra day and removes two packages. It does not change the product.

Sources: [Cloudflare Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/), [Cloudflare OpenNext page](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/), [Cloudflare React Router guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/react-router/), [authkit-react-router](https://github.com/workos/authkit-react-router), [authkit-nextjs](https://github.com/workos/authkit-nextjs), [workos-node](https://github.com/workos/workos-node), [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [WorkOS pricing](https://workos.com/pricing).

## Landing order

A PR (pull request) is one small bundle of code changes with its tests, proposed for merging into the main code and reviewed before it lands. There are 27.

| # | PR | Chunk | One visible result |
| --- | --- | --- | --- |
| 1a | `m1-01a-scaffold` | 1 Foundation | An empty Crea answers "ok" on this laptop |
| 1b | `m1-01b-deploy` | 1 | The same empty Crea answers at a Cloudflare address, and GitHub checks every PR |
| 1c | `m1-01c-https-redirect` | 1 | An address typed with `http://` lands on the same address over HTTPS |
| 2 | `m1-02-sign-in-proof` | 1 | You sign in through WorkOS and the Worker says who you are |
| 3 | `m1-03-batch-proof` | 1 | A two-step database write that fails halfway leaves nothing behind |
| 4 | `m1-04-crea-blue-shell` | 6 Crea Blue | A blank page in Crea Blue with the top bar and Crea's own fonts |
| 5 | `m1-05-schema` | 2 Data | The database holds two teams and their events |
| 6 | `m1-06-rules` | 2 | A lead's own event publishes at once; a member's waits |
| 7 | `m1-07-store-writes` | 2 | Filing and approving each save the event and its history together |
| 8 | `m1-08-membership-gate` | 3 People | A signed-in member sees their team and nobody else's |
| 9 | `m1-09-operator-commands` | 3 | The operator creates a team, invites, removes, and takes a page down |
| 10 | `m1-10-events-home` | 4 Host loop | The Events page, in Crea Blue, lists what needs approval, your proposals, and what is published |
| 11 | `m1-11-propose` | 4 | A member fills four fields and the event exists |
| 12 | `m1-12-public-page` | 4 | A guest opens a published event with no account |
| 13 | `m1-13-approve` | 4 | A lead approves and lands on the public page; no other team can |
| 14 | `m1-14-history` | 4 | Every event shows who did what and when |
| 15 | `m1-15-keyboard` | 4 (extra) | A lead clears the approval list without the mouse |
| 16 | `m1-16-retire-old-server` | 4 | The old Node server and its seed are gone |
| 17 | `m1-17-time-zones` (folded into 05, 11 and 12) | 5 Any organization | Two teams in two zones each see their own times |
| 18 | `m1-18-any-text` (folded into 11 and 12) | 5 | Titles in any script save, and a too-long form comes back with the text |
| 19 | `m1-19-closing-pages` | 6 | Not-found and error pages in Crea Blue, and one scan that checks every page |
| 20 | `m1-20-share-links` | 7 Share (extra) | A pasted link shows a preview, and "Add to calendar" downloads a file |
| 21 | `m1-21-qr` | 7 Share (extra) | The host downloads a QR code for the event link |
| 22a | `m1-22a-health-and-logs` | 7 Launch | The health address reports the database, and every request leaves one log line |
| 22b | `m1-22b-sentry-alerts` | 7 | An error reaches Sentry with nothing personal in it |
| 23 | `m1-23-restore-drill` | 7 | A deleted event is restored from backup by following the runbook |
| 24 | `m1-24-go-live` | 7 | Crea is at its own web address and an outside person files an event |
| 25 | `m1-25-session-hardening` | 3 People | The sign-in cookie survives thousands of attempts to forge it. A planned key change signs nobody out, and a leaked key is shut out at once |
| 26 | `m1-26-security-review` | 7 Launch | A different model and a headless browser have tried to break Crea, and every way in they found is closed |

There is no restyle step. `m1-04-crea-blue-shell` lands before any page, so every page PR builds its page in Crea Blue from the start and carries its own design checks. The founder reviews each page once.

## Build order from 9 December 2026

This order replaces the order of the table above. No dates are fixed. The founder decides when people outside Crea first try it.

| Step | PRs, in order | What the founder can see at the end |
| --- | --- | --- |
| B. Data and people | `m1-05-schema`, `m1-07-store-writes`, `m1-25-session-hardening`, `m1-08-membership-gate` | Two teams stored safely, and each sees only its own |
| C. Core loop | `m1-12-public-page`, `m1-10-events-home`, `m1-11-propose`, `m1-13-approve` | A member proposes, a lead approves, a guest opens the page. First demo |
| D. Real people | `m1-09-operator-commands`, then a short session with one outside host on the test copy, when the founder chooses | Feedback from a real host |
| E. Ready to launch | `m1-14-history`, `m1-16-retire-old-server`, `m1-19-closing-pages`, `m1-22a-health-and-logs`, `m1-22b-sentry-alerts`, `m1-23-restore-drill`, `m1-26-security-review` | Safe to put in front of strangers |
| F. Go live | `m1-24-go-live` | Crea at its own web address |
| After launch | `m1-15-keyboard`, `m1-20-share-links`, `m1-21-qr` | The three extras |

What changed, and where it went:

- **Two PRs are folded into others.** `m1-17-time-zones` and `m1-18-any-text` are no longer PRs. Their boxes stay in their sections below, each marked with the PR that now ticks it: the schema parts in 05, showing a time and people's text in 12, and the form parts in 11.
- **Two PRs are new.** `m1-25-session-hardening` adds tests that try to break the sign-in cookie, and a second cookie key so a planned key change signs nobody out, with a separate procedure that shuts a leaked key out at once. `m1-26-security-review` is a different model trying to break sign-in, the gate and isolation, and a headless browser driving every flow with hostile and random input, before go-live.
- **The wrong-team test moves** from `m1-13-approve` to `m1-08-membership-gate`, so it guards every page from the first one.
- **The three extras wait until after launch.** That is decided now, not "if time runs short".
- **Page reviews are batched, and they no longer hold a merge.** A page PR merges when its checks pass, the independent review is answered and the founder says yes from the screenshots and recording on the PR, so the next page can build on it. The founder then tries the pages on the test copy in two sittings: 12, 10, 11 and 13 together after step C, and 14 and 19 together after step E. What he wants changed becomes a follow-up PR, and the next step does not start until those have merged. Nothing reaches the public before `m1-24-go-live`, so a page that merges before its sitting is seen only on the test copy. The one outside person who may see it earlier is the host the founder invites in step D, who uses the test copy after the step C sitting's follow-up PRs have merged.

## Dependency graph

Since revision 6 a row is a fence, not a list. A PR that is not built yet names the folders it works in, and names one file only where the whole folder would be too wide, as with `package.json` or `wrangler.jsonc`. Every file under a named folder is allowed. The PR's own section says what it builds, and where a section does not name a file the builder follows the names beside it. Rows of PRs built before 9 December 2026, and of `m1-05-schema`, keep their lists of files as a record. A protected rule file needs the founder's label whatever a row says ("Protected rule files" in `AGENTS.md`).

`PLAN-m1.md`, `AGENTS.md` and `.cursor/skills/verify-crea/` are open to every PR, and so is `docs/plan-fixes.md`, through the `docs/` in each row or by name in the rows of 05 and 16. A PR that adds, moves or removes a top-level folder also updates its own row of the "Where things live" table in `AGENTS.md`, even when its row below does not list that file. `m1-03-batch-proof` adds `migrations/` and `m1-04-crea-blue-shell` adds `public/`.

| PR | Waits for | What it may edit |
| --- | --- | --- |
| `m1-01a-scaffold` | trunk | `package.json`, `package-lock.json`, `wrangler.jsonc`, `vite.config.ts`, `react-router.config.ts`, `tsconfig.json`, `tsconfig.cloudflare.json`, `tsconfig.node.json`, `workers/app.ts`, `app/root.tsx`, `app/routes.ts`, `app/routes/health.ts`, `scripts/live.ts`, `test/health.test.ts`, `test/runner.test.ts`, `test/live/health.ts`, `.gitignore`, `STACK.md` (the framework row only), `docs/plans/finished/PLAN.md`, `.cursor/skills/verify-crea/SKILL.md`, `.cursor/skills/verify-crea/verify.ts`, `.cursor/skills/verify-crea/features/README.md`, `.cursor/skills/verify-crea/features/health.md`; moves the four old feature files to `.cursor/skills/verify-crea/features/old-server/` |
| `m1-01b-deploy` | 01a | `.github/workflows/checks.yml`, `wrangler.jsonc`, `package.json`, `README.md` (a "how to run the checks" paragraph), `vite.config.ts` (the release line only), `.cursor/skills/verify-crea/features/health.md` (one line) |
| `m1-01c-https-redirect` | 01b | `workers/app.ts`, `workers/https.ts`, `test/https.test.ts`, `test/live/health.ts`, `.cursor/skills/verify-crea/features/health.md` |
| `m1-02-sign-in-proof` | 01b, 01c | `package.json`, `package-lock.json`, `app/lib/auth.ts`, `app/routes/sign-in.ts`, `app/routes/callback.ts`, `app/routes/whoami.tsx`, `app/routes/sign-out.ts`, `app/routes.ts`, `test/auth.test.ts`, `test/live/sign-in.ts`, `wrangler.jsonc` (the `secrets` block only), `scripts/ops/push-secrets.ts`, `.github/workflows/checks.yml` (placeholder values only) |
| `m1-03-batch-proof` | 01b, 01c | `wrangler.jsonc`, `migrations/0000_proof.sql`, `app/lib/db.ts`, `test/batch.test.ts`, `test/live/batch.ts`, `scripts/live.ts` |
| `m1-04-crea-blue-shell` | 01a | `package.json`, `package-lock.json`, `DESIGN.md`, `app/app.css`, `app/root.tsx`, `app/components/Shell.tsx`, `public/fonts/`, `test/shell.test.ts`, `test/live/shell.ts`, `test/live/lib/design-checks.ts`, `vite.config.ts` (the Tailwind plugin lines), `.cursor/skills/verify-crea/features/shell.md`, `.cursor/skills/verify-crea/features/health.md` (two lines), `.github/workflows/checks.yml` (the browser install step), `README.md` (the browser install in "Running the checks") |
| `m1-05-schema` | 03 | `migrations/0001_base.sql`, `app/lib/store.ts`, `app/lib/db.ts`, `scripts/dev-seed.ts`, `test/store.test.ts`, `test/store-isolation.test.ts`, `test/schema.test.ts`, `test/batch.test.ts`, `test/lib/database.ts`, `test/live/store.ts`, `scripts/lint/crea.ts`, `.oxlintrc.json`, `test/lint.test.ts`, `package.json`, `package-lock.json`, `STACK.md` (the property-test row only), `app/routes.ts` (the proof line only), `README.md` (the dev-seed command), `docs/plan-fixes.md`; deletes `app/routes/proof.batch.ts` and `test/live/batch.ts` |
| `m1-06-rules` | 01a | `app/lib/rules.ts`, `test/rules.test.ts` |
| `m1-07-store-writes` | 05, 06 | `app/lib/`, `scripts/dev-seed.ts`, `test/`, `docs/` |
| `m1-08-membership-gate` | 02, 05, 25 | `app/`, `test/`, `docs/` |
| `m1-09-operator-commands` | 07, 08 | `scripts/ops/`, `app/lib/`, `test/`, `docs/`, `package.json` (the `ops` command), `scripts/lint/crea.ts` and `.oxlintrc.json` (the rule that keeps `operatorAccess` out of `app/` and `workers/`) |
| `m1-10-events-home` | 04, 07, 08, 12 | `app/`, `test/`, `docs/` |
| `m1-11-propose` | 10 | `app/`, `workers/`, `test/`, `docs/` |
| `m1-12-public-page` | 04, 07 | `app/`, `test/`, `docs/` |
| `m1-13-approve` | 11, 12 | `app/`, `test/`, `docs/` |
| `m1-14-history` | 13 | `app/`, `test/`, `docs/` |
| `m1-15-keyboard` (extra) | 14, 24 | `app/`, `test/`, `docs/` |
| `m1-16-retire-old-server` | 13 | `docs/plan-fixes.md`; deletes `src/`, `data/`, `test/*.js`, and only the old server's parts of the skill: `.cursor/skills/verify-crea/verify.mjs`, `.cursor/skills/verify-crea/features/old-server/`, `.cursor/skills/verify-crea/evidence/publish/`, `.cursor/skills/verify-crea/evidence/file/`, and the "Old server" section of `.cursor/skills/verify-crea/SKILL.md`; edits `package.json`, `tsconfig.node.json`, `test/publish-rule.test.ts`, `test/rules.test.ts` (its `winter-screening` id), `README.md`, `AGENTS.md`, `docs/plans/finished/PLAN.md`, `docs/plans/finished/PLAN-login.md` |
| `m1-19-closing-pages` | 11, 14 | `app/`, `test/`, `docs/` |
| `m1-20-share-links` (extra) | 13, 24 | `app/`, `public/`, `test/`, `docs/` |
| `m1-21-qr` (extra) | 14, 24 | `package.json`, `package-lock.json`, `app/`, `test/`, `docs/` |
| `m1-22a-health-and-logs` | 08 | `app/`, `workers/`, `test/`, `docs/` |
| `m1-22b-sentry-alerts` | 19, 22a | `package.json`, `package-lock.json`, `app/`, `workers/`, `test/`, `docs/` |
| `m1-23-restore-drill` | 07 | `scripts/ops/`, `test/`, `docs/` |
| `m1-24-go-live` | 09, 16, 19, 22a, 22b, 23, 26 | `wrangler.jsonc`, `scripts/smoke.ts`, `test/`, `docs/`, `README.md` |
| `m1-25-session-hardening` | 02 | `app/`, `scripts/ops/`, `test/`, `docs/` |
| `m1-26-security-review` | 09, 13, 25 | `docs/`, `test/`, and for the fixes its findings need, `app/`, `workers/` and `scripts/ops/` |

File names follow Cloudflare's React Router scaffold. If the scaffold names a file differently, `m1-01a-scaffold` records the real name here before anything else builds on it. It found none that differ. The scaffold's three tsconfig files are kept: `tsconfig.json` points at `tsconfig.cloudflare.json`, which checks `app/` and `workers/` without Node's types, and at `tsconfig.node.json`, which checks the scripts, the tests (except `test/publish-rule.test.ts` until m1-16), the configs and `verify.ts` with them, and all of `app/` and `workers/` again, because tests import that code. `worker-configuration.d.ts` is made by `wrangler types` inside `npm run typecheck` and is not committed.

### What can run side by side

"Build order from 9 December 2026" is the order. Within it:

- 05, 07, 25 and 08 go one after the other. 07 and 08 build on 05's store, and 25 and 08 both edit `app/lib/auth.ts`.
- `m1-12-public-page` goes first in step C, because it adds `app/lib/time.ts` and `UserText`, which 10 and 11 use. Then 10, 11 and 13 in that order.
- `m1-09-operator-commands`, `m1-22a-health-and-logs`, `m1-22b-sentry-alerts` and `m1-23-restore-drill` touch scripts, the health route, the log and the alerts. They run beside the pages of step C once 08 has merged. 22b starts after 22a has merged, because both edit `workers/app.ts`, and after 19, whose error page it relies on.
- `m1-16-retire-old-server` runs beside 14 and 19.
- Where two PRs edit the same file, they go one after the other.

Two writers never hold the same file. The rows name folders, so they no longer show this, and the order above does. Each PR is built in its own git worktree, because another tool edits this checkout.

### Review-gated PRs

These change a page a person uses: 04, 10, 11, 12, 13, 14, 15, 19, 20, 21. Since 9 December 2026 the operator's hands-on review comes in two sittings, after step C (12, 10, 11, 13) and after step E (14, 19), and does not hold each merge. A page PR merges on its checked boxes, the answered independent review and the founder's yes from the screenshots and recording on the PR. Its "Operator review" box is ticked by the follow-up PR of its sitting, or by a one-line PR when the sitting asks for no change. Step D does not start with an unticked box in step C, and `m1-24-go-live` does not start with one in step E. The three extras built after launch (15, 20, 21) get no sitting: each keeps the older rule, and merges only after the operator has tried it by hand on the test copy and its "Operator review" box is ticked in that same PR. Every other PR merges on checked boxes and the founder's yes. `m1-24-go-live` needs the founder present. The "Operator" line in `AGENTS.md` still states the older rule for every page PR. It is a protected rule file, so until the founder-approved change to it lands, the older rule is the one to follow.

## Data the code keeps

D1 tables, final names. WorkOS holds people, passwords, sessions, invites and sign-in limits. Crea holds everything else. This design is revision 5's, of 9 December 2026. The schema may only ever add, so it is shaped now for what `README.md` already promises: several proposed changes open on one event, changes to a published event that wait for approval, and assistants acting for a person.

```
 organizations(id, slug unique, name, time_zone, who_may_propose, who_must_approve,
               minimum_lead_time_days, workos_org_id unique, created_at)
 memberships(organization_id, workos_user_id, role, name, created_at)    primary key (organization, user)
 membership_changes(id, organization_id, workos_user_id, action, role,
                    actor_kind, actor_id, at)
 events(id, organization_id, created_by, status, published_revision,
        created_at)                                                      id is 16 random characters
 event_revisions(organization_id, event_id, number, state, based_on,
                 title, starts_at, time_zone, place, summary,
                 created_by, decided_by, decided_at, created_at)         primary key (event, number)
 history(id, organization_id, event_id, revision_number, action,
         actor_kind, actor_id, at)
 form_tokens(token, organization_id, workos_user_id, expires_at,
             used_at, event_id)
```

- `memberships` is Crea's own copy of who is on which team. It is written when a person finishes a WorkOS invite and by the operator commands. Every signed-in request reads it. This is what makes "removed means out on the next click" true without depending on how long a WorkOS token lives, which their docs did not answer.
- `membership_changes` records who added or removed a member or changed a role, and when. A row that goes with a change to `memberships` (added, removed, role changed) is written in the same batch as that change. An `invited` row is the one kind with no change beside it: the operator's `invite` writes it when it invites a person who was removed, and the membership itself is added later, at sign-in.
- `who_must_approve` is `"lead"` or null. Null means filing publishes. A missing value is still rejected (R12).
- **Each revision has its own state:** `proposed`, `accepted`, `declined` or `replaced`. `based_on` is the revision it was written from, and is null for an event's first. `decided_by` and `decided_at` say who accepted or declined it. A revision's content never changes after it is saved. A change is a new revision.
- **The event points at what guests see.** `events.published_revision` is the number of the accepted revision that is public, or null. `status` is `pending_approval`, `published` or `taken_down`. The public page shows an event only when the status is exactly `published`, and then shows only the revision that `published_revision` names, which must be `accepted`. A newer revision that is still `proposed` changes nothing a guest sees. Any other status, including one a newer release adds, is not public.
- **Times.** Every time is one exact moment, saved as text in UTC in the form `2026-12-21T00:00:00.000Z`. A revision also keeps `time_zone`, the IANA name of the zone the event happens in, such as `America/New_York`. It defaults to the organization's zone.
- **History is facts, not sentences.** A `history` row holds an `action` from a fixed list (`proposed`, `accepted`, `declined`, `published`, `took_down`), the revision it touched, and who did it. There is one row for each thing a person did: `published` is a filing that went public at once, and `accepted` is a lead's approval, which also makes the event public. `actor_kind` is `person`, `assistant` (an AI assistant acting for the person in `actor_id`) or `operator`. Pages turn a row into words. A history row is never changed after it is written.
- **Every row carries its organization.** `event_revisions`, `history`, `membership_changes` and `form_tokens` each hold `organization_id`, and the database itself refuses a revision, history row or form token whose organization is not its event's.
- **A form token belongs to one person in one organization and expires.** `event_id` is the event it made, so a second submit of the same form finds that event.
- **What the database refuses by itself,** whatever code is running: a row whose organization does not match its event's, an event marked `published` with no published revision, a published revision that is not `accepted`, any change to a saved revision's content, and any change to a history or membership-change row. Lists that later releases will add to (statuses, states, actions, roles) are checked by the store, not by the database, because SQLite cannot widen such a rule without rebuilding the table.
- **Only the store reads and writes the database.** `app/lib/store.ts` is the one file in `app/` and `workers/` that may run a query, and a lint rule holds that. Its functions for signed-in pages take an `OrgAccess` value in place of an organization id. Only `accessFor(db, userId, slug)` can make one, and it makes one only from the person's current `memberships` row. Code that reads a team's data without checking membership therefore fails the type check. Guest pages use `publicEvent`, which returns nothing but a published event's published revision. The operator's scripts get `operatorAccess` in `m1-09-operator-commands`, and a lint rule keeps it out of `app/` and `workers/`.
- Addresses: host pages at `/o/<slug>/…`, the public page at `/o/<slug>/e/<event id>`. `/events/<title>` is dropped.
- `rules.ts` is pure: `file(organization, filer, input)` and `approve(event, approver)`. It has no database or request in it. `m1-07-store-writes` brings its names in line with the columns above.
- Schema changes only add. A release never drops or renames a column in the same step that stops reading it. The one exception is `0001_base.sql` dropping the two throwaway proof tables from `m1-03-batch-proof`, which never held real data.

## Outside packages

D6 and R5 replace the ban in `docs/plans/finished/PLAN.md` line 81. `m1-01a-scaffold` edits that line to point here. Each package is pinned to an exact version, the lockfile is committed, and every PR's checks run `npm audit --omit=dev`.

| Package | Added in | Why |
| --- | --- | --- |
| `react`, `react-dom`, `react-router`, `isbot` | 01 | The page framework, as Cloudflare's scaffold installs it |
| `@react-router/dev`, `vite`, `@cloudflare/vite-plugin`, `wrangler`, `typescript` | 01 | Build, local runner and deploy. Development only, none ships to the browser. The Workers runtime types come from `wrangler types`, so `@cloudflare/workers-types` is not used |
| `@types/react`, `@types/react-dom`, `@types/node` | 01 | Type-only and development only. React ships no types of its own, so strict TypeScript needs the two React packages to check pages, and `@types/node` types the scripts, tests and Vite config. Cloudflare's scaffold installs all three. Approved by the founder, 3 December 2026 |
| `tailwindcss`, `@tailwindcss/vite` | 04 | Crea Blue is written in Tailwind 4 |
| `@workos-inc/authkit-react-router`, `@workos-inc/node` | not added | Sign-in. In `m1-02-sign-in-proof` the helper ran inside the Worker but did not fit, so `app/lib/auth.ts` calls WorkOS's web API itself and neither is installed. The founder approved this on 5 December 2026, with the change to `STACK.md`'s sign-in row |
| `oxlint` | #24 | The lint that `npm run lint` runs, with Crea's own rules in `scripts/lint/crea.ts`. Development only. Added with the founder's yes |
| `fast-check` | 05 | Property tests: it makes up thousands of random organizations, members and events and checks that a rule holds for every one, then shrinks a failure to the smallest case. Test-only, never shipped to users. The founder's yes, 9 December 2026 |
| `qrcode-generator` | 21 | QR error-correction maths. No dependencies of its own |
| Sentry's Cloudflare package (one package; exact name and version taken from Sentry's documentation in that PR) | 22b | Error alerts, as `STACK.md` requires |
| `@playwright/test`, `@axe-core/playwright` | 04 | Test-only, never shipped to users. They open pages in a real browser for the design checks and the keyboard check. Listed in `STACK.md` |

Nothing else is added without a new row here and a reason, and nothing outside `STACK.md` without the founder's yes. TypeScript runs in strict mode.

## Checks that every PR runs

A PR is verified when its unit and live boxes are checked. Since revision 6 a PR has no speed test of its own. Two speed limits remain, on the public page and on approving, and `m1-24-go-live` checks both once. The Perf boxes ticked before 9 December 2026 stay as a record.

- **Unit.** `npm test` runs `node --test` on `test/*.test.ts`. Node 22.23 on this machine runs TypeScript files directly. Rules tests import pure functions. Store tests get a real local D1 through wrangler's `getPlatformProxy`; `m1-03-batch-proof` proves that works, and if it does not, that PR switches store tests to Cloudflare's test pool and adds the package row.
- **Live.** `npm run live` runs every script in `test/live/` through `scripts/live.ts`. Each script gets its own free port and its own empty local database folder, started on Cloudflare's local runner. Two `npm run live` runs at the same time must both pass. Scripts that change data never run against the deployed site. The deployed site gets `scripts/smoke.ts`, which only reads.
- **Signed-in live scripts** build their own sealed session cookie from the cookie password. There is no test sign-in route in the product. On this machine, `npm run live` runs under `doppler run`, which gives the scripts and the local runner the cookie password and the WorkOS staging keys from Doppler config `dev`. Only `test/live/sign-in.ts` talks to WorkOS, against the free staging environment. GitHub holds no Doppler or Cloudflare token, so its checks run with placeholder values, and `test/live/sign-in.ts` skips the WorkOS round trip there with a printed notice.
- **Design checks.** `test/live/lib/design-checks.ts`, added in `m1-04-crea-blue-shell`, is one function that takes a page address and, for a signed-in page, the session cookie that page's live script built. Every PR that adds or changes a page calls it from that page's own live script. It opens the page in a real browser at 375 px and 1280 px. It fails if the page sends the browser to another address, such as the sign-in page, and otherwise passes when all of these hold:
  - no horizontal scroll at either width;
  - every button, link-button and input is at least 44 px tall;
  - every input has a visible label;
  - keyboard focus is visible on every control;
  - every colour in use is a Crea Blue token and no font weight is above 500;
  - the page has exactly one primary button, or none on a page with no action;
  - the accessibility scan reports zero failures.

  A page PR's "Design" box means this function passed for the pages named in the box. Rows and hairlines, sentence case and the page's order of content are what the operator looks at in review.
- **Flow proof.** A PR that adds or changes something a person does drives that flow from start to finish in a headless browser, from the flow's own live script, and attaches to the PR a screenshot at 375 px and at 1280 px and a recording of the run. The founder reviews from those and does not test by hand.
- **Property tests.** Rules that must hold for every input (organizations stay apart, only an accepted revision is public, a changed cookie never opens) are tested with `fast-check` over generated cases, not only with examples.
- **Nobody checks their own work.** The model that wrote a PR does not review it. Codex reviews every PR against "Code Review Rules" in `AGENTS.md`.
- **UI guide.** Every PR that builds or changes a page follows `docs/ui.md`, logs each borrowed part in its own `docs/ui-log/` file, and adds no package without the founder's yes.
- **Perf.** Only in `m1-24-go-live`. Use 10 runs after 1 warmup. Report median, range, error count and what limits it. If the range is wider than the gap to the fail number, the box fails as noise. The fail numbers were chosen before any measurement and are not changed in that PR. A page that becomes slow between now and then is caught there, and fixed before launch.
- **On GitHub.** From `m1-01b-deploy` on, `.github/workflows/checks.yml` runs the type check, `npm test`, `npm run live` and `npm audit --omit=dev` on every PR. A PR merges only when that run is green. The repository is private at `origin` and stays private.
- **CodeRabbit** reviews every PR on GitHub until its 14-day trial ends on 17 December 2026. On 9 December 2026 the founder decided that Codex replaces it from then. Until the founder-approved change to `AGENTS.md` and `STACK.md` lands and he swaps the required check on `main`, both files still ask for CodeRabbit's review before a merge, and that is the rule to follow. Judge each comment on its merits and answer it in the PR. It does not decide what merges.
- **Test copy.** Each PR's build gets a Cloudflare preview deployment with its own address. Checks that say "on the preview" use that address. Previews use a test D1 database and WorkOS's staging environment until `m1-24-go-live` creates the production database. That is a second D1 database for testing, not a second kind of database.
- **Verification skill.** `.cursor/skills/verify-crea/` is how an agent drives Crea the way a person does and saves proof. It follows pstack's `create-verification-skill` and `maintain-verification-skill` conventions: a `SKILL.md` with Launch, Doctor, Drive, Evidence, Cleanup and Helpers, and a feature map with one file per feature under `features/`, each with the four sections `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-crea`, `Gotchas`.
  - `m1-01a-scaffold` starts the new version for the React Router app on Cloudflare's local runner. The old server's commands and feature files stay usable beside it until `m1-16-retire-old-server` deletes them.
  - One helper, `verify.ts`, has five commands: `launch`, `doctor`, `drive <feature>`, `features`, `cleanup`. `launch` starts the local runner on a free port with an empty database and records its pid and port. `drive <feature>` runs the live script or scripts the feature file names, by default `test/live/<feature>.ts`, against that instance and saves the script's JSON result and the pages it fetched under `evidence/<feature>/`. The skill never copies a live script's logic. If a feature has no live script, it has no drive command.
  - `features` prints the index from the feature files themselves. No PR edits a shared index or a command table to add a feature, so PRs running side by side do not collide in the skill.
  - Every PR that adds something a person can see or do adds its feature file. Its "Skill" box means: launch, doctor, `drive <feature>`, cleanup, then the evidence files still exist. That is the skill's own rule that cleanup never eats the proof.
  - The skill only reads and drives. It never edits product code, and it never drives the deployed site with anything but the read-only smoke check.
- A finding's test is written first and seen to fail on the parent commit. The PR's notes quote that failure.
- A live script prints one JSON object. On failure `ok` is `false` and `error` names the next command to run.

## Chunk 1: foundation and the three proofs

### m1-01a-scaffold

Depends on
- [x] Trunk is `main` at `12b94fb` or later, pushed to the private `origin`. Nothing is needed from the founder for this PR.

Files
- [x] Only the files in the dependency table. `src/` and the old tests are not touched and still pass.

Change
- [x] Scaffold React Router on Cloudflare in strict TypeScript. Add `GET /health` returning `{"ok":true,"release":"<commit>"}`. Add `scripts/live.ts`, which gives each live script a free port. Add `npm run dev` and `npm run live`. Record React Router in the framework row of `STACK.md`, which is the one edit that file allows an agent. Edit `docs/plans/finished/PLAN.md` line 81 to point at "Outside packages" here (R12). `.gitignore` lists `.dev.vars`, `.wrangler/`, `.cursor/skills/verify-crea/run/` and `.cursor/skills/verify-crea/evidence/`. Start the new verification skill: `verify.ts` with its five commands, a rewritten `SKILL.md` whose old-server instructions move under one heading "Old server (deleted in m1-16)", a `features/README.md` holding the conventions, and `features/health.md`. The four old feature files move to `features/old-server/` unchanged.

Result
- [x] `npm run dev` on this laptop serves a page at a local address, and `/health` shows `ok`.

Verification

Unit
- [x] `npm test` exits 0, including the 68 tests the base commit runs.
- [x] A test calls the health loader and reads `ok: true`.
- [x] `STACK.md`'s framework row names React Router and no other line of that file changed.

Live
- [x] `npm run live` starts the local runner on a free port, requests `/health`, gets 200 and `ok: true`.
- [x] Two `npm run live` runs started together both pass (finding 9, H4).
- [x] Skill: `verify.ts launch`, `doctor`, `drive health`, `cleanup` run in that order from an empty checkout state. Afterwards no process it started is running and `evidence/health/` still holds the result.
- [x] The old skill still works: `node .cursor/skills/verify-crea/verify.mjs launch` and `drive-publish` pass against the old server.
- [x] `git check-ignore -v .dev.vars` names `.gitignore` as the rule that ignores it.

Perf
- [x] Metric: median ms of 10 `GET /health` on the local runner. Probe: `npm run live -- health --bench`. Baseline: none on trunk, which has no `live` script (`npm run live` prints `Missing script: "live"`) and serves nothing to measure. Fail number: median above 50.

### m1-01b-deploy

Depends on
- [x] `m1-01a-scaffold` merged. The founder has a Cloudflare account, has run `npx wrangler login` once, and has connected the GitHub repository to Cloudflare in its dashboard so each PR gets a preview.

Files
- [x] Only the files in the dependency table.

Change
- [x] Add the GitHub Actions workflow that runs the type check, `npm test`, `npm run live` and `npm audit --omit=dev` on every PR. Add `npm run deploy`. Turn on preview deployments. Deploy `main` to the account's `workers.dev` address. `main` deployed on 4 December 2026.

Result
- [x] Opening `https://crea.<account>.workers.dev/health` in a browser shows `ok`, over HTTPS. A PR on GitHub shows a green check and a link to its own preview address. On 4 December 2026 `https://crea.amuir8274.workers.dev/health` answered `{"ok":true,"release":"e227de9…"}` with HTTP 200 (seen by the lead).

Verification

Unit
- [x] The workflow file parses, and its steps are the same four commands a person runs locally.

Live
- [x] This PR's GitHub Actions run is green. A throwaway PR with a deliberately failing test shows red and is closed unmerged.
- [x] This PR's preview deployment answers `/health` at its own address.
- [x] `curl -sI https://crea.<account>.workers.dev/health` returns 200 (seen by the lead on 4 December 2026). The other half of this box, that the same address over `http://` redirects to HTTPS (finding 8), moved to `m1-01c-https-redirect`.

Perf
- [x] Metric: compressed Worker size from `wrangler deploy --dry-run`. Baseline: nothing to build on trunk. Fail number: above 1,500 KiB, half the free plan's 3 MiB limit.
- [x] Metric: wall-clock minutes for the GitHub Actions run. Fail number: above 5.

### m1-01c-https-redirect

Depends on
- [x] `m1-01b-deploy` merged (`e227de9`). On 4 December 2026 `http://crea.amuir8274.workers.dev/health` still answered 200 with no redirect, so finding 8 stayed open. Nothing is needed from the founder.

Files
- [x] Only the files in the dependency table. `workers/https.ts` holds the decision because Node cannot import `workers/app.ts`, whose `import.meta.env` exists only under Vite.

Change
- [x] `workers/app.ts` hands every request that reaches the Worker to `httpsOnly` in `workers/https.ts` before React Router runs. An `http://` address gets a 301 to the same address on `https://`, with the path and query kept and any port dropped. An `https://` address is served with `Strict-Transport-Security: max-age=31536000`, without `includeSubDomains` or `preload`, so the policy covers only the host that sent it. `workers/app.ts` passes Vite's `import.meta.env.DEV`, which is true under `react-router dev` and false in a `react-router build`, and only when it is true are hostnames `localhost`, `127.0.0.1` and `[::1]` served as they are, so the local runner needs no certificate. A deployed build exempts nothing, because Cloudflare does not promise that a request's address never names `localhost`. The decision reads the request's address and never `Host` or `X-Forwarded-*`, which a client can set. The built files under `/assets/` are served by Cloudflare before the Worker runs, so they still answer over `http://`, which is accepted until `m1-24-go-live` because no page is ever served over `http://`, browsers refuse a plain-HTTP script on an HTTPS page, and the fix is Cloudflare's "Always Use HTTPS" on Crea's own domain.

Result
- [ ] After merge, `curl -sI http://crea.<account>.workers.dev/health` on the deployed address prints a 301 to `https://crea.<account>.workers.dev/health` (finding 8, moved here from `m1-01b-deploy`), and `curl -sI https://crea.<account>.workers.dev/health` prints 200 with `strict-transport-security`.

Verification

Unit
- [x] `test/https.test.ts` (finding 8): `http://` on the `workers.dev` address, a preview address and a custom domain moves to `https://` with the path and query (301), in a development build and a deployed one; `http://` on port 8080 moves to the standard port; `https://` is served with the HSTS header; over `https://` the app's own 302 keeps its status, `Location` and body, and its 404 its status and body, each with the HSTS header added; in a development build `127.0.0.1`, `localhost` and `[::1]` are served with no redirect and no HSTS header; in a deployed build `http://localhost/health`, `http://127.0.0.1/` and `http://[::1]/` get a 301 and are never served; a public `http://` request that sends `Host: localhost`, `X-Forwarded-Host: 127.0.0.1` and `X-Forwarded-Proto: https` still moves, in either build. On the parent it fails, as `workers/https.ts` does not exist. On `2a15fb4` the deployed-build test fails with `expected: 301` `actual: 200`, and the status test fails with `expected: 302` `actual: 200` once the wrapper is changed to `new Response(response.body, { headers: response.headers })`. Each of the 7 tests is turned red by at least one of 23 one-line mutants of `workers/https.ts`, and all 23 are caught. Changing `import.meta.env.DEV` to `true` in `workers/app.ts` passes every unit test and live script. Only a look at the build catches that one: `npm run build` on this branch puts `httpsOnly(request, requestHandler, false)` in `build/server/index.js`, and `npx vite preview` on that build answers `http://localhost`, `http://127.0.0.1` and `http://[::1]` with a 301.

Live
- [x] `npm run live` passes `test/live/health.ts`: `/health` and `/` from `127.0.0.1` still answer 200; with `Host: 192.0.2.1` over `http://`, `/health?from=http` answers 301 to `https://192.0.2.1/health?from=http`; with `X-Forwarded-Proto: https` too, `/health` answers 200 with the HSTS header. On the parent the same script fails with `GET /health over http as 192.0.2.1 returned 200 to undefined`.
- [x] Skill: `verify.ts launch`, `doctor`, `drive health`, `cleanup` run in that order. Afterwards no process it started is running and `evidence/health/` holds `redirect.txt` and `https.txt`. `http://localhost:<port>/health` on the launched runner answers 200 with no redirect.
- [x] On this PR's preview, `m1-01c-https-redirect-crea.amuir8274.workers.dev`, each command prints what follows its arrow:
  - `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' 'http://m1-01c-https-redirect-crea.amuir8274.workers.dev/health?from=curl'` → `301 https://m1-01c-https-redirect-crea.amuir8274.workers.dev/health?from=curl`, and the same with `-H 'X-Forwarded-Proto: https'`.
  - `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' --request-target 'http://m1-01c-https-redirect-crea.amuir8274.workers.dev/health' -H 'Host: localhost' 'http://m1-01c-https-redirect-crea.amuir8274.workers.dev/'` → `301 https://m1-01c-https-redirect-crea.amuir8274.workers.dev/health`; the same with `-H 'Host: 127.0.0.1'` and with `-H 'Host: [::1]'`.
  - `curl -sS -D - -o /dev/null https://m1-01c-https-redirect-crea.amuir8274.workers.dev/nope` → 404 with `strict-transport-security: max-age=31536000`.
  - `curl -sS -D - -o /dev/null http://m1-01c-https-redirect-crea.amuir8274.workers.dev/health` → 301 with no `strict-transport-security`.
  - `curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' http://m1-01c-https-redirect-crea.amuir8274.workers.dev:8080/health` → `301 https://m1-01c-https-redirect-crea.amuir8274.workers.dev/health`.
  - `curl -sS -o /dev/null -w '%{http_code}\n' -X POST http://m1-01c-https-redirect-crea.amuir8274.workers.dev/health` and `curl -sSI http://m1-01c-https-redirect-crea.amuir8274.workers.dev/health` → 301.

No Perf box: the bench requests come from `127.0.0.1`, where the added code is one address parse. Five interleaved `npm run live -- health --bench` runs per side gave medians of 14.5 to 23.8 ms on the parent and 15.1 to 19.4 ms on this branch. In Node the HTTPS path adds about 2 µs a request.

### m1-02-sign-in-proof

Depends on
- [x] `m1-01b-deploy` and `m1-01c-https-redirect` merged. The founder has a WorkOS account. Doppler configs `dev` and `stg` both hold its staging keys and a cookie password. No key is in the repository or in GitHub.

Files
- [x] Only the files in the dependency table, plus four. `app/routes/sign-out.ts` was `m1-08-membership-gate`'s file. `m1-02` took it with the founder's yes on 5 December 2026, because the top bar merged from `m1-04` already has a Sign out button and it answered 404. The dependency table now lists the file here, and `.cursor/skills/verify-crea/features/shell.md` gets one line to say so. `m1-08` still owns the real team and person names in the top bar. `STACK.md`'s sign-in row is changed, with the founder's approval of 5 December 2026 (see Change). `.cursor/skills/verify-crea/features/sign-in.md` is added here and not in `m1-08-membership-gate`, because the commit hook asks for a feature file whenever `app/routes/` changes. `m1-08` extends it. This section and the WorkOS row of "Outside packages" are edited to record the outcome. `package.json` and `package-lock.json` are unchanged, because no package was added.

Change
- [x] `GET /sign-in` sends the person to WorkOS's hosted page. `GET /callback` sets the session cookie. `GET /whoami` shows the signed-in email or sends to sign-in. The keys come from `import { env } from "cloudflare:workers"`. Recorded on 5 December 2026:
  - **Helper or Crea's own code.** Crea's own code, as an exception the founder approved on 5 December 2026. The helper ran. `@workos-inc/authkit-react-router` 0.14.1 runs inside the Worker on the local runner with no change to `wrangler.jsonc`: its `getSignInUrl` returned WorkOS's address and its one-time cookie. It did not fit, in three ways, each seen by running it. Test sessions: it reads a session sealed with only the cookie password as signed out, since it also checks a WorkOS token, so the self-sealed cookies of "Checks that every PR runs" and of `m1-08` could not sign in. Per-address callbacks: it sends WorkOS one configured callback address whatever address the request came in on, and the local runner has a new port every run and every preview its own address. Cookie flags: it fixes the session cookie's `Secure` flag the first time it is used, not per request. So neither it nor `@workos-inc/node` is installed, and `app/lib/auth.ts` calls WorkOS's web API with `fetch` and seals the cookie with Web Crypto (AES-256-GCM, key derived from the cookie password with HKDF). That is the route the framework decision named as its fallback, taken because the helper did not fit and not because it failed.
  - **The founder's approval.** `STACK.md` forbade hand-written sessions, so this needed the founder's yes. It came on 5 December 2026 with a new sign-in row in `STACK.md`: WorkOS owns passwords, email confirmation, invites and sign-in limits; Crea may lock its own session cookie, only in `app/lib/auth.ts`, for at most 7 days, and every change to that file needs outside review. It came with three conditions on the code, all met in this PR: a deployed build refuses a placeholder cookie password, the session keeps WorkOS's session id, and the cookie carries a version mark.
  - **Cookie flags.** `crea-session` is `Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`, with `Secure` when the request's address is `https://`. It holds the person's WorkOS id and email and WorkOS's session id, sealed, and stops working after 7 days whatever the browser does. The session id is the `sid` claim of the access token in WorkOS's answer to the code, the only place WorkOS gives it ([WorkOS sessions](https://workos.com/docs/authkit/sessions)), and sign-out needs it for WorkOS's [logout address](https://workos.com/docs/reference/authkit/logout). The access token and the refresh token are not kept. The cookie's value starts with the version mark `v1.`, and a cookie with another mark or none is signed out, so a later change to what is sealed can retire every older cookie. Seven days is this PR's choice and one constant, `SESSION_SECONDS`. The one-time cookie `crea-sign-in` has the same flags with `Max-Age=600`.
  - **Sign-out.** `POST /sign-out`, which the top bar's Sign out button sends, clears `crea-session` and answers 303. With a session it goes to `https://api.workos.com/user_management/sessions/logout?session_id=<the session's id>&return_to=<this address>/sign-in`, the address and the two parameter names WorkOS documents ([logout](https://workos.com/docs/reference/authkit/logout)). WorkOS ends its own session there, so the next sign-in asks for the password again. Signed out, or with a cookie that does not open, it goes to `/sign-in`. The Worker asks WorkOS nothing. A `GET` gets a 405 and keeps the session, because a link or an image on any page can make a browser send one with the cookie. WorkOS comes back to `/sign-in` only when the environment allows that address for sign-out. The founder adds `https://crea.amuir8274.workers.dev/sign-in`, `https://*-crea.amuir8274.workers.dev/sign-in`, `http://127.0.0.1:*/sign-in` and `http://localhost:*/sign-in` in the WorkOS dashboard. The real logout has not been run from Crea yet.
  - **Repeated wrong passwords.** From WorkOS's documentation, not from a run. The hosted page allows 10 email sign-in requests per 60 seconds for one email and IP address, and the API allows 10 per 60 seconds for one email. Past that WorkOS answers `429 Too Many Requests`. There is no documented lockout. WorkOS's optional Radar product can block or challenge below those numbers. Source: [WorkOS rate limits](https://workos.com/docs/reference/rate-limits).
- [x] `secrets.required` in `wrangler.jsonc` names `WORKOS_API_KEY`, `WORKOS_CLIENT_ID` and `WORKOS_COOKIE_PASSWORD`. There is no `.dev.vars` file. `scripts/ops/push-secrets.ts <doppler config> deployed` pipes those three keys into `wrangler secret bulk`. `scripts/ops/push-secrets.ts <doppler config> previews [<preview name>...]` pipes them into `wrangler preview base-config secret bulk` and then into `wrangler preview secret bulk --name <preview name>` for each name given, because wrangler has no command that lists previews. It prints key names and hides any value that shows in wrangler's output. It has run only against stand-ins for `doppler` and `wrangler`, never against a real config. `.github/workflows/checks.yml` has the same three names with placeholder values. Anyone can read those, so only a development build (`import.meta.env.DEV`, the local runner) seals or opens a session with a cookie password that has `placeholder` in it. A deployed build throws, and `/whoami` and `/callback` answer 500. By a reading of wrangler's code, not a run, `wrangler deploy` with `secrets.required` set refuses to deploy a Worker that lacks one of the keys. So push the keys to the deployed Worker before this PR merges.

Result
- [ ] On the deployed address you choose Sign in, type a staging user's password on WorkOS's page, and land on a page that shows your email. Not done. It waits for the founder: see the by-hand steps under Live. No page links to `/sign-in` yet, so "choose Sign in" means opening `/sign-in`.

Verification

Unit
- [x] The session cookie built by `auth.ts` is `HttpOnly`, `SameSite=Lax` and `Secure` when the address is HTTPS (finding 8). On the parent, `node --test test/auth.test.ts` failed with `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '…/app/lib/auth.ts' imported from …/test/auth.test.ts`.
- [x] A request with no cookie, a garbled cookie, or a cookie sealed with another password is treated as signed out. So is one past its 7 days. A missing or short cookie password is an error and never a session. The tests also cover both legs of sign-in against a stand-in for WorkOS: the callback refuses a state this browser was not given without asking WorkOS, and sets no session when WorkOS refuses the code.
- [x] The founder's three conditions. A deployed build refuses the placeholder cookie password read from `checks.yml`, and the local runner accepts it. A cookie with no `v1.` mark, sealed the way `4bb465b` sealed it, is signed out. A session with no session id is signed out, the callback sets none when the access token has no usable `sid`, and the cookie is the size of one sealed from the person alone, so it holds no token. On `4bb465b` the new tests failed with `Missing expected rejection`, with a session where `null` was expected for the unmarked cookie, and with `302 !== 400`. The test of a session with no session id failed one commit later, once a `v1.` cookie could be read. 17 one-line breaks of the new code in `auth.ts` each turned a test red.

Live
- [ ] `test/live/sign-in.ts` (finding 9) completes the round trip against WorkOS staging on the local runner and reads the email from `/whoami`. Not done, for two reasons. First, WorkOS staging has no redirect URI yet, so it answers `/redirect-uri-invalid` for `http://127.0.0.1:<port>/callback`. The runner takes a free port every run, so the entry to add is `http://127.0.0.1:*/callback`, which WorkOS allows for loopback addresses in a sandbox. Second, WorkOS's hosted page is a JavaScript app behind bot checks, so typing the password into it needs a real browser, and Playwright arrives with `m1-04-crea-blue-shell`. Until then the script proves Crea's half over HTTP, asks WorkOS whether it allows the callback address, asks WorkOS's API whether the test person's password is right, seals a session for the person WorkOS answers with, and reads that email from `/whoami`. Every run prints `roundTrip: "not driven: …"`. The test person's email is not verified in WorkOS yet, so the API answers 403 for it.
- [ ] The same round trip is done by hand on the deployed address. Waits for the founder: add `https://crea.amuir8274.workers.dev/callback` (as the default) and `https://*-crea.amuir8274.workers.dev/callback` to WorkOS staging's redirect URIs, push `stg` to the deployed Worker, then sign in.
- [x] With no `.dev.vars` in the worktree, `doppler run -- npm run live` passes Crea's half of `test/live/sign-in.ts`: the Worker opens a session the script sealed with Doppler's cookie password, which proves `doppler run` reaches the Worker on the local runner. Without `doppler run`, `/whoami` answers 500. Run with the test person unset. With the test person set, the script fails on the two WorkOS answers above until the founder's steps are done.
- [ ] After `scripts/ops/push-secrets.ts` pushes `stg` to the previews, this PR's own preview included, this PR's preview address completes the round trip by hand. A second preview opened after the push completes it too, without a second push. The script's output shows no key value. Waits for the founder. Against stand-ins the output showed no value.
- [ ] This PR's GitHub Actions run is green with placeholder values, and its log shows `test/live/sign-in.ts` skipping the WorkOS round trip. Not run yet, because the PR is not open. `npm run live` on this laptop with the same three placeholder values and no Doppler passed all three scripts and printed the skip notice.
- [x] The built Worker refuses the placeholder. `wrangler dev -c build/server/wrangler.json --host crea.example.com --upstream-protocol https` ran this PR's build with the three placeholder values in the environment: `/health` answered 200 and `/whoami` answered 500, with `WORKOS_COOKIE_PASSWORD is a placeholder, which only the local runner may use` in the log. `/sign-in` still answered 302 to WorkOS, because it seals nothing. With a random cookie password in place of the placeholder, `/whoami` answered 302 to `/sign-in`, 200 with the email for a `v1.` session sealed with that password, and 302 for the same cookie without its mark. Done by hand once on 5 December 2026. No script repeats it.
- [x] After `npm run build`, `build/` holds no `.dev.vars`. The Vite plugin writes one there when a build runs under `doppler run`, so builds and deploys never run under it. Seen with placeholder values in the environment: that build wrote `build/server/.dev.vars` holding the value, and a plain build after it left none.
- [x] Wrong-password behaviour is recorded, from WorkOS's documentation: see Change (finding 7).

Perf
- [x] Metric: median ms of 10 `GET /whoami` with a valid cookie on the local runner. Baseline: 404 on the parent. Fail number: median above 50. A miss means a call to WorkOS is happening on every request, which the design forbids. Parent `b8d6787`: 10 of 10 answered 404, median 13.7 ms. This PR: 5 runs of 10 after 1 warmup, medians 12.5 to 13.8 ms, widest range inside a run 7.7 ms, 0 errors. `/health`, which reads no cookie and draws no page, measured 11.6 to 13.6 ms in runs alternated with these, so the local runner's own request path sets the number and opening the cookie adds about 1 ms. The run with placeholder keys also passes, and WorkOS would refuse those keys. Rerun after the founder's conditions, on a busy laptop (load average 9 on 14 cores): 5 runs of 10 after 1 warmup, medians 13.6 to 15.5 ms, widest range inside a run 10.2 ms, 0 errors. `/health` runs alternated with them gave medians of 13.9 to 19.0 ms and one of 55.9 ms, so any cost of the session id and the version mark is inside the machine's noise.

### m1-03-batch-proof

Depends on
- [x] `m1-01b-deploy` merged.

Files
- [x] Only the files in the dependency table, plus the two the proof-only route needs, which the table missed: `app/routes/proof.batch.ts` and its line in `app/routes.ts`. That line registers the route only when `import.meta.env.DEV` is true, so `react-router build` and type generation leave it out, and a grep of `build/` finds no trace of it. The skill's launch sentence in `.cursor/skills/verify-crea/SKILL.md` gained one sentence, because `launch` now applies the migrations.

Change
- [x] Create the D1 database and bind it. Add `db.ts` with one `batch` helper. Add a throwaway two-table migration. The database is `crea-test`, created 4 December 2026 with the founder's yes; main and every preview share it until `m1-24-go-live`. Extend `scripts/live.ts` so every live script gets an empty local database with migrations applied.

Result
- [x] A script writes two rows in one batch where the second breaks a rule. Afterwards the first row is not there.

Verification

Unit
- [x] A batch of two valid inserts leaves two rows.
- [x] A batch whose second insert breaks a `UNIQUE` rule throws and leaves zero rows.
- [x] The test reaches D1 through `getPlatformProxy`. If that fails, the PR says so and switches runner. It works under plain `node --test`: `getPlatformProxy({ persist: { path: <folder>/v3 } })` opens the database that `wrangler d1 migrations apply --local --persist-to <folder>` made. No runner switch and no new package.

Live
- [x] `test/live/batch.ts` repeats both cases on the local runner over HTTP through a proof-only route that exists only in this PR's test build, and again on the preview's test database with `wrangler d1 execute`.
- [x] Two live runs at once do not see each other's rows (H4).

## Chunk 6, first part: the shell

### m1-04-crea-blue-shell

Depends on
- [x] `m1-01a-scaffold` merged.

Files
- [x] Only the files in the dependency table.

Change
- [x] Add `DESIGN.md` and the token stylesheet, copied from the capstone's `app/globals.css` light theme. Where the capstone's `DESIGN.md` and its code disagree, the code wins. Page `#FFFFFF`, quiet surface `#F4F4F4` (R16). Host Grotesk and Inter served from `public/fonts/` (R17). Weights 400 and 500 only. `Shell` renders the top bar: organization name, Events, New event as the one primary button, member name, Sign out. Selection, focus ring and caret use `#1665FE`. Add `test/live/lib/design-checks.ts`, the shared design check described under "Checks that every PR runs", with `@playwright/test` and `@axe-core/playwright` at exact versions.

Result
- [x] The root page shows the Crea Blue top bar and a heading in Host Grotesk, with no request to any other company's server.

Verification

Unit
- [x] The rendered shell contains the five top-bar items in order and exactly one primary button.
- [x] The stylesheet defines every colour in the design document's palette and no font weight above 500.

Live
- [x] `test/live/shell.ts` loads the page and asserts every requested address is on Crea's own host.
- [x] At 375 px wide the top bar wraps to two rows and nothing is hidden behind a menu.
- [x] Design: the shell page passes the design checks. A copy of the page with one 30 px button and one unlabelled input fails them, which shows the check can fail.

Perf
- [x] Metric: total compressed bytes of CSS and fonts on first load. Baseline: 0 on the parent. Fail number: above 250 KB.

Operator review
- [x] The operator has opened the page on a laptop and a phone and approved the merge.

## Chunk 2: data

### m1-05-schema

Depends on
- [x] `m1-03-batch-proof` merged.

Files
- [x] Only the files in the dependency table. The proof tables are dropped, and the proof-only route and its live script are deleted. `0000_proof.sql` stays in the folder, because the test database has already applied it and a migration that has run is never edited.

Change
- [x] `migrations/0001_base.sql` adds the tables in "Data the code keeps", with the rules the database enforces by itself and an index for each lookup the store makes.
- [x] `store.ts` holds every query. `accessFor(db, userId, slug)` returns an `OrgAccess` only for a current member. The reads `eventsFor(access)`, `eventFor(access, id)` and `historyFor(access, id)` take that value and no organization id. `publicEvent(db, slug, id)` returns only a published event's published revision. `createOrganization` and `addMember` are for the operator and the seed. `databaseAnswers(db)` runs the one query `m1-22a-health-and-logs` needs, so the health route can report the database without a query of its own. Event ids come from `crypto.getRandomValues`.
- [x] A lint rule refuses a database call in `app/` or `workers/` outside `app/lib/store.ts` and `app/lib/db.ts`.
- [x] `scripts/dev-seed.ts` fills a local database with two teams (Film Club in New York, Tokyo Makers in Tokyo), one lead and one member each, and one pending event per team.

Result
- [x] `npm run dev-seed` prints two teams, four memberships and one pending event per team. Run twice, it prints the same.

Verification

Unit
- [x] `eventFor(accessToA, idOfEventInOrgB)` returns nothing, and so does every other read (H1).
- [x] `accessFor` returns nothing for a person with no membership, for a member of another team, for an unknown slug and for a role outside `lead` and `member`. Code that hands a read a plain organization id, or an object built by hand, does not pass the type check.
- [x] Property test: for generated sets of organizations, members and events, no read ever returns a row of an organization other than the one its access was made for, and `publicEvent` never returns a revision that is not the accepted, published one.
- [x] Two events created with the same title get different ids (finding 4).
- [x] 1,000 generated ids are unique and match `[a-z0-9]{16}`.
- [x] An organization with `who_must_approve` missing is rejected; null is accepted (R12). A time zone the platform does not know is rejected (from `m1-17`).
- [x] The database itself refuses each of: a revision or history row whose organization is not its event's, a `published` event with no published revision, a published revision that is not `accepted`, a change to a saved revision's title, a change to a history row, and a second membership for one person in one organization.
- [x] `databaseAnswers` is true on a working database and false, without throwing, on one that fails.
- [x] A batch whose second write breaks a rule still leaves nothing behind, now on the real tables (`m1-03`'s proof, kept).
- [x] The lint rule reports a query written in a route, in each form review has seen slip past such rules (a computed name, a destructured method, an optional call), and passes the store.

Live
- [x] `test/live/store.ts` seeds a fresh database in one process, opens the same database in a second process, and reads the same rows back through the store.

### m1-06-rules

Depends on
- [x] `m1-01a-scaffold` merged.

Files
- [x] Only `app/lib/rules.ts` and `test/rules.test.ts`.

Change
- [x] Port `file` and `approve` to TypeScript. `file(organization, filer, input)` refuses a filer who is not a member of that organization. For a member it returns `published` when the policy is null or the filer is a lead of that organization, otherwise `pending_approval`. `approve(event, approver)` refuses anyone who is not a lead of the event's organization, and acts only on an event whose status is `pending_approval` or `published`. A second approve returns the same result. `isPublic(event)` is the allow-list.

Result
- [x] `npm test` shows a lead's own event published and a member's pending.

Verification

Unit
- [x] First, the old assertion in `test/publish.test.js` that a lead's event stays pending is shown to describe the bug. The new test asserts the opposite and fails against `src/publish.js` (finding 1).
- [x] Member under `"lead"` policy: pending. Lead: published. Anyone under null policy: published.
- [x] Approve by a member, by a lead of another organization, and by a person with no membership each fail (finding 2).
- [x] `isPublic` is false for `pending_approval`, `taken_down` and the made-up status `"archived"`.

Live
- [x] `node app/lib/rules.ts` prints the three filing outcomes. Pass predicate: `member: pending_approval`, `lead: published`, `no policy: published`.

### m1-07-store-writes

Depends on
- [x] `m1-05-schema` and `m1-06-rules` merged.

Files
- [x] Only the files in the dependency table.

Change
- [x] `rules.ts` is brought in line with the schema: `file` returns the first revision's state (`accepted` for a lead or under a null policy, otherwise `proposed`), and `approve` decides on one revision. Every test in `test/rules.test.ts` keeps its meaning.
- [x] `fileEvent(access, input, token)` writes the event, revision 1, its history rows and the used form token in one batch. For a member under the `"lead"` policy the revision is `proposed` and the event is `pending_approval`. For a lead, or under a null policy, the revision is `accepted`, the event is `published` and points at it. History holds one row for each thing a person did: a member's filing writes one `proposed` row, and a filing that publishes at once writes one `published` row and nothing else.
- [x] `approveEvent(access, eventId, revisionNumber)` marks that revision `accepted` with who decided and when, points the event at it, sets the event's status to `published` (which is what changes on a first proposal, where the event was `pending_approval`), marks the revision it replaces `replaced`, and writes one `accepted` history row, in one batch. It refuses when the event is `taken_down`, so approving never puts back a page the operator took down. It refuses a revision that is not `proposed`, and one whose `based_on` is no longer the event's published revision, which is how a stale page is caught.
- [x] A form token is made for one person in one organization and lasts one hour. One that was already used returns the event it made the first time. One that is expired, or another person's, is refused.
- [x] `scripts/dev-seed.ts` files its events through `fileEvent`.

Result
- [x] After a filing that fails on its last statement, the database has no event, no revision and no history row.

Verification

Unit
- [x] A filing writes exactly one event, one revision and one history row, with `created_by` set (H1). An approval writes exactly one more history row.
- [x] A batch forced to fail on the history insert leaves zero rows in all three.
- [x] The same form token submitted twice yields one event. An expired token and another person's token are refused.
- [x] Approving a revision that is not `proposed`, or one written from an older published revision, is refused.
- [x] Property test: after any generated sequence of filings and approvals by generated people, every `published` event points at an `accepted` revision of its own, no organization's rows name another organization, and `publicEvent` returns exactly that revision.

Live
- [x] `test/live/store-writes.ts` files, kills the local runner, restarts, and finds one whole event. It then repeats with the runner killed mid-request 20 times and never finds a revision without its event. Result on 11 December 2026: 21 kills, 91 filings reported saved, 92 events on disk with 92 revisions, 92 history rows and 92 used tokens, nothing half-saved.

## Chunk 3: people

### m1-08-membership-gate

Depends on
- [ ] `m1-02-sign-in-proof`, `m1-05-schema` and `m1-25-session-hardening` merged. Not ticked: `m1-25-session-hardening` is PR 33 and not merged on 11 December 2026; this branch is built on it.

Files
- [x] Only the files in the dependency table. `/whoami` is deleted, and the checks in `test/auth.test.ts` and `test/live/sign-in.ts` that used it move to the team page. Also `.cursor/skills/verify-crea/` (the feature files and one line of `verify.ts`), which every PR may edit. Two protected files changed and need the founder's label: `app/lib/store.ts` (two functions added) and `app/lib/auth.ts` (`finishSignIn` takes where to land).

Change
- [x] `gate.ts` exports one function every `/o/<slug>/…` loader and action calls first, except the guest routes that `test/isolation.test.ts` lists, such as the public page, which need no session and read through `publicEvent`. It reads the session cookie, then calls the store's `accessFor`, which reads the `memberships` row for that person and that organization. The `OrgAccess` it returns is the only way a page can read or write that team's data. No cookie: redirect to sign-in. No row: 404, the same page an unknown team gets. A removed member has no row, so their next click gets that same 404, and nothing tells them the team exists. The callback copies the person's WorkOS memberships into `memberships`, with one exception: it never adds a row for a person whose latest `membership_changes` row in that organization is `removed`. A removal stands until the operator invites the person again (`m1-09-operator-commands`), so a WorkOS membership left behind by a removal step that failed cannot let them back in. `POST /sign-out` is already there: `m1-02-sign-in-proof` added it with the founder's yes on 5 December 2026. The top bar shows the real team and person names in place of `Your team` and `Your name`. After sign-in a person lands on their team's page, or a short list when they belong to several. Built on 11 December 2026; `docs/plan-fixes.md` holds what the plan left open (the list is `/teams`, role and name rules, the gate's arguments).

Result
- [x] A Film Club lead who types Tokyo Makers' address sees "not found". After the operator removes them, their next click on their own team's page sees "not found" too. Seen in a real browser by `test/live/gate.ts` and `test/live/session.ts`. The words are React Router's plain "404 Not Found" until `m1-19-closing-pages`.

Verification

Unit
- [x] Gate matrix: lead, member, member of another team, removed member, signed out, each against a team page. Only the first two pass (findings 2, 3).
- [x] The 404 for "not your team" and for "no such team" are byte-identical.
- [x] The gate makes no call to WorkOS.
- [x] `test/isolation.test.ts` (moved here from `m1-13-approve`) reads the route list from `app/routes.ts`, so a route added later is covered without editing the test. Every signed-in route answers 404 to another team's lead and to a removed member (findings 2, 3). A route under `/o/` that does not call the gate fails the test, unless the test's own short list of guest routes names it. A guest route is checked the other way: it answers the same with and without a session cookie, and its module calls no store read but `publicEvent`. Adding a route to the guest list is a change to this test, so review sees it. This is the test to trust. The guest list names `/o/:slug/e/:id`. That route is not on this branch, so the guest rules are proven on fixtures here and on `m1-12-public-page`'s page once both are merged.
- [x] The callback writes a `membership_changes` row for each membership it adds.
- [x] A person removed in D1 whose WorkOS membership is still there, as after a failed WorkOS step, signs in again: the callback adds no `memberships` row and their team page answers 404. After a later `invited` row for them, signing in adds the row.

Live
- [x] `test/live/gate.ts` runs the matrix over HTTP with self-sealed cookies.
- [x] `test/live/session.ts` signs in, deletes the membership row, and gets the 404 on the next request without restarting anything (finding 3). It also restarts the runner and shows a valid session still works (H2). "Signs in" is a session the script seals. The restart is of a runner the script starts itself, on the same database (`docs/plan-fixes.md`).
- [x] Skill: `features/sign-in.md` is added and covers sign-in, sign-out and the team gate by driving `gate.ts` and `session.ts`. Its Gotchas say the real WorkOS page is driven only when staging keys are present, and `verify.ts drive sign-in` passes with its evidence kept after cleanup. `verify.ts drive sign-in` passed on 11 December 2026 with the placeholder keys, so nothing was asked of WorkOS; 71 evidence files were still there after `cleanup`. Not yet run under `doppler run -p crea -c dev`.

### m1-09-operator-commands

Depends on
- [ ] `m1-07-store-writes` and `m1-08-membership-gate` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] Four scripts under `scripts/ops/`, each run as `npm run ops -- <command>`: `create-team <name> <slug> <time zone>` creates the WorkOS organization and the D1 row; `invite <slug> <email> <role>` sends a WorkOS invitation, which WorkOS emails and which expires in 7 days, and for a person removed before it writes an `invited` row in `membership_changes`, which is what lets the callback add them again; `remove-member <slug> <email>` deletes the D1 row first, then the WorkOS membership; `take-down <slug> <event id>` sets `taken_down` with a history row. Each prints what it did and is safe to run twice.

Result
- [ ] The operator runs two commands and a new person receives an invite, sets a password on WorkOS's page, and lands on their team's empty Events page.

Verification

Unit
- [ ] Each command run twice ends in the same state as once.
- [ ] `remove-member` leaves no `memberships` row even when the WorkOS call fails, and says the WorkOS step needs a retry. Until that retry the person can still sign in to WorkOS, and the callback does not add them back: their latest `membership_changes` row is `removed`.
- [ ] `take-down` makes `isPublic` false and writes one history row.

Live
- [ ] `test/live/operator-commands.ts` runs all four against a fresh local database with WorkOS calls pointed at staging, then checks the gate refuses the removed member.
- [ ] By hand on staging: a real invite email arrives and the link works once.
- [ ] Skill: `features/operator-commands.md` is added, and `verify.ts drive operator-commands` passes with its evidence kept after cleanup.

## Chunk 4: the host loop

### What to borrow from Linear

Researched on 3 December 2026 from Linear's own documentation. These are behaviours to adapt for events. Nothing here copies Linear's look: Crea keeps rows, hairlines, one blue and its two typefaces. Three Linear pages (workflows, keyboard shortcuts, the activity feed) did not load, so anything marked "common report" is not confirmed from Linear's site.

| What Linear does | Crea's version for events | Where |
| --- | --- | --- |
| Triage is a separate inbox of incoming items, kept out of ordinary lists until someone decides | "Needs your approval" is the first section a lead sees and holds only proposals waiting on them | 10 |
| Accept, decline and duplicate sit on keys 1, 2 and 3 in triage | `1` approves the open proposal. `2` is left free for decline in M2 | 15 |
| Accept takes an optional comment. Decline offers an optional reason and never demands one | Approve is one action with no required text. Decline in M2 offers a reason and does not require it | 13, M2 |
| To ask for more detail you comment and leave the item in triage | In M2 a lead can leave a note and the proposal stays in the approval list | M2 |
| Status is the group header of a list, categories keep a fixed order, and items nearest done come first | Events are grouped by status in a fixed order: needs approval, proposed by you, published. Soonest event first inside each group | 10 |
| A new issue gets the team's default status with no question asked | The policy decides the status. The button says "Propose" or "Publish" so the person knows which before pressing | 11 |
| `C` creates from anywhere; `J` and `K` move through a list; `G` then a letter jumps to a place | `C` opens New event, `J` and `K` move through rows, `Enter` opens the row, `G` then `E` goes to Events | 15 |
| Keys work everywhere and most actions have one | Every key has a visible control that does the same thing, keys never fire while typing in a field, and a "Keyboard" link lists them | 15 |
| A draft survives if you navigate away | The form already returns what was typed on any error (H3). A saved draft is left to M2 | 18, M2 |
| Activity on an issue shows who changed what, with relative times, between comments (shown on Linear's features page; the docs page did not load) | Each event has a history: who, what, when. "2 hours ago" with the exact time in the team's zone beside it. Newest last, like a conversation | 14 |
| Changes in the first 3 minutes after creation are not logged as changes | Kept for M2, when editing exists: a fix made right after filing should not read as a change | M2 |
| Linear describes itself as designed for speed. How it does that is not on the pages read | Crea's version is measured, not claimed: pages are rendered on the server, the two waits that matter have fail numbers checked before launch, there are no spinners, and links prefetch on hover | every PR |
| An inbox collects what needs you | M1 sends no notices, so the Events page is the inbox. A real inbox waits for email in M2 | M2 |
| "Decide and move on" and "simple first, then powerful" (Linear Method) | One primary button per screen. Four fields to propose. No settings page in M1 | 10 to 15 |

Left out on purpose: the command menu (M1 has too few commands to need one), snooze, rules that auto-assign, and optimistic updates (not confirmed, and server-rendered forms are fast enough to prove with numbers first).

### m1-10-events-home

Depends on
- [ ] `m1-04-crea-blue-shell`, `m1-07-store-writes`, `m1-08-membership-gate` and `m1-12-public-page` merged.

Files
- [x] Only the files in the dependency table. (`SCOPE_BASE=<the merge of m1-08 and m1-12> npm run check-scope` passes.)

Change
- [x] `/o/<slug>` shows the Events page inside the shell, built in Crea Blue from `DESIGN.md`: rows and hairlines, no cards, sentence case. Sections in order: "Needs your approval" (leads only, hidden when empty), "Your proposals" with each status, "Published". Each row is the title, when, and status. Empty team: "No events yet. Propose the first one." with the New event button. Sign-in lands here (R17). (Sections are sorted by `sectionsFor` in `app/lib/events-home.ts`; how an event is placed is in `docs/plan-fixes.md`. Landing here is m1-08's `homeOf`, unchanged.)

Result
- [x] A lead signs in and the first thing on the page is the proposal waiting for them. ("Signs in" is a session the live script seals. At 375 x 667 px the first section is "Needs your approval" and its row, the 90-character title, ends 310 px down: `test/live/events-home.ts`, `first`.)

Verification

Unit
- [x] A lead with one pending proposal sees it under "Needs your approval". A member sees no such section.
- [x] A team with no events renders the empty sentence and one primary button.
- [x] The page for team A contains no title from team B.

Live
- [x] `test/live/events-home.ts` seeds two teams and loads the page as each of four people. Pass predicate: each sees only their team's rows, in the section order above. (A fifth, a second Film Society member, proves a member never sees another member's proposal, in the page or its data.)
- [x] Design: the Events page, with rows and with the empty sentence, passes the design checks at 375 px and 1280 px.
- [x] Skill: `features/events-home.md` is added, and `verify.ts drive events-home` passes with its evidence kept after cleanup. (Passed on 11 December 2026 with the placeholder cookie password; 17 evidence files kept after `cleanup`.)

Operator review
- [ ] The operator has opened the page as a lead and as a member, in the sitting for its step.

### m1-11-propose

Depends on
- [ ] `m1-10-events-home` merged.

Files
- [x] Only the files in the dependency table. (`SCOPE_BASE=<the merge of m1-08, m1-12 and m1-10> npm run check-scope` passes. `app/lib/rules.ts` and `app/lib/store.ts`, both protected, are changed: see `docs/plan-fixes.md`.)

Change
- [x] This PR also ticks the boxes marked (11) under `m1-17-time-zones` and `m1-18-any-text`: the form turns a typed local time into an exact moment, and holds the text limits.
- [x] `/o/<slug>/events/new` has title, when, where, summary and one button, labelled "Propose" or "Publish" by the rule. Submitting calls `fileEvent` and lands on `/o/<slug>/events/<id>`, the host view, whose status line reads "Sent to a lead" or "Published". A field error returns the form with what was typed and one message per field. ("When" is a date and time with a Time zone picker beside it. Where only leads may propose, a member gets a 403 page and no form. The rest of what the plan left open is in `docs/plan-fixes.md`.)

Result
- [x] A member fills four fields, presses Propose, and sees their event with "Sent to a lead". (In a real browser, with a session the live script seals: `test/live/propose.ts`, `memberLanded`.)

Verification

Unit
- [x] A lead's filing lands as published; a member's as pending (finding 1).
- [x] Filing "Winter screening" twice makes two events with two addresses (finding 4).
- [x] The same form submitted twice with one token makes one event.
- [x] An empty title returns 400, the form, the other three typed values, and a `role="alert"` message. (All in `test/propose.test.ts`, through the real route modules on a local D1.)

Live
- [x] `test/live/propose.ts` (finding 9; this is the `live-file` script `docs/plans/finished/PLAN-login.md` named) signs in as a member with a self-sealed cookie, files an event, and reads it back on the host view and in the lead's "Needs your approval". (It also proves the lead's own filing publishes at once and opens on the public page, a member of a "leads only" team is refused, and a form sent twice makes one event.)
- [x] Design: the New event form, the form with field errors, and the host view pass the design checks at 375 px and 1280 px. (Also the "only leads" page, the published host view and the Events page with its rows as links.)
- [x] Skill: `features/propose.md` is added, and `verify.ts drive propose` passes with its evidence kept after cleanup. (Passed on 11 December 2026 with the placeholder cookie password, on a copy of the worktree with its own installed packages, so the pages ran their scripts; 24 evidence files kept after `cleanup`.)

Operator review
- [ ] The operator has proposed an event in the browser, in the sitting for its step.

### m1-12-public-page

Depends on
- [ ] `m1-04-crea-blue-shell` and `m1-07-store-writes` merged. (04 is merged. 07 is open as #31; this PR is built on its branch and merges after it.)

Files
- [x] Only the files in the dependency table. (`SCOPE_BASE=origin/m1-07-store-writes npm run check-scope` passes.)

Change
- [x] `/o/<slug>/e/<id>` needs no session and is designed at 375 px first. It shows, in order: event name, when and where, summary, hosting organization. It reads through the store's `publicEvent` only, so it can show nothing but a published event's published revision. The time is shown in the event's zone with the zone named, by `app/lib/time.ts`, and people's text is rendered through `UserText` (both from the folded 17 and 18). Anything else answers 404 with "This event is not available." It has no host controls.

Result
- [x] A guest with no account opens a published event's link on a phone and sees its name, time and place without scrolling. (At 375 x 667 px, with the 90-character title from `docs/ui.md` on five lines, the place ends 313 px down: `test/live/public-page.ts`, `phone.bottoms`.)

Verification

Unit
- [x] Published: 200 with the five guest fields. Pending, taken down, unknown status, unknown id, right id under the wrong team: 404, and the body does not contain the title. (`test/public-page.test.ts`.)
- [x] A title of `<script>alert(1)</script>` appears escaped.
- [ ] The page is the same with and without a session cookie. `test/isolation.test.ts` gains this route in its list of guest routes and passes. (First half done in `test/public-page.test.ts` and `test/live/public-page.ts`. `test/isolation.test.ts` does not exist until `m1-08-membership-gate`, which lists this route; see `docs/plan-fixes.md`.)
- [x] A published event with a newer proposed revision still shows the published one.

Live
- [x] `test/live/public-page.ts` requests a pending event (404), approves it through the store, requests again (200 with the five fields).
- [x] Design: the public page and the "not available" page pass the design checks at 375 px and 1280 px.
- [x] Skill: `features/public-page.md` is added, and `verify.ts drive public-page` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has opened the page on a phone, in the sitting for its step.

### m1-13-approve

Depends on
- [ ] `m1-11-propose` and `m1-12-public-page` merged.

Files
- [x] Only the files in the dependency table.

Change
- [x] The host view shows, in order: status line, the details as guests will see them, and for a lead of this team one Approve button that carries the revision number shown. `POST /o/<slug>/events/<id>/approve` calls `approveEvent` and redirects to the public page. If the revision changed, the lead sees the event again with "This changed since you opened it." `test/isolation.test.ts`, which `m1-08-membership-gate` added, covers the new routes without an edit.

Result
- [x] A lead presses Approve and lands on the public page. A lead of another team who posts to the same address gets "not found" and nothing changes.

Verification

Unit
- [x] The isolation test from `m1-08` lists this PR's routes in its output and passes for each.
- [x] A member sees no Approve button, and their POST is refused.
- [x] A second approve redirects to the same public page and writes no second history row.
- [x] A stale revision number is refused with the message above.

Live
- [x] `test/live/approve.ts`: member proposes, lead approves, a guest request with no cookie gets 200. Then the other team's lead posts the approve address for a second pending event and that event stays pending.
- [x] Design: the host view with the Approve button and with the "changed" message passes the design checks at 375 px and 1280 px.
- [x] Skill: `features/approve.md` is added, and `verify.ts drive approve` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has approved an event in the browser, in the sitting for its step.

### m1-14-history

Depends on
- [ ] `m1-13-approve` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] The host view gains a History section under the details: one line per history row, oldest first. Each line is the person's name, what they did ("proposed this", "approved this", "published this", "took this down"), and when, as a relative time with the exact time in the team's zone in a `<time>` element. The public page shows no history.

Result
- [ ] An approved event shows "Sam proposed this, 2 hours ago" and "Ana approved this, just now".

Verification

Unit
- [ ] A proposed-then-approved event renders two lines in that order with both names.
- [ ] A lead's own event renders one line, "published this".
- [ ] The public page's body contains no member name.
- [ ] Relative time: 30 seconds is "just now", 90 minutes is "1 hour ago", 3 days is "3 days ago".

Live
- [ ] `test/live/history.ts` proposes, approves and takes down an event and reads three lines in order from the host view as a member of that team, and 404 as the other team.
- [ ] Design: the host view with history passes the design checks at 375 px and 1280 px.
- [ ] Skill: `features/history.md` is added, and `verify.ts drive history` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has read an event's history in the browser, in the sitting for its step.

### m1-15-keyboard (extra)

This PR waits if time runs short. Nothing depends on it.

Depends on
- [ ] `m1-14-history` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] One small component listens for keys on host pages: `C` new event, `J` and `K` move the highlighted row on Events, `Enter` opens it, `G` then `E` goes to Events, `1` approves on an event a lead may approve. Keys do nothing while focus is in a field or when a modifier key is held. A "Keyboard" link in the top bar opens a plain list of the keys. Every key's action also has a visible control. Host links prefetch on hover. Public pages load no script for this.

Result
- [ ] A lead opens Events, presses `J`, `Enter`, `1`, and the event is published, without touching the mouse.

Verification

Unit
- [ ] The key map is one table. A test asserts every entry names a visible control on the same page.
- [ ] A key event whose target is an input, textarea or select is ignored.
- [ ] With scripts off, every page still works: forms post and links navigate.

Live
- [ ] `test/live/keyboard.ts` drives a real browser, with the Playwright tool added in `m1-04`, through `J`, `Enter`, `1` and reads the public page. It then types "c1jk" into the title field and asserts the field holds "c1jk" and nothing else happened.
- [ ] The public page requests no script file from the keyboard component.
- [ ] Skill: `features/keyboard.md` is added, and `verify.ts drive keyboard` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has cleared an approval by keyboard and approved the merge.

### m1-16-retire-old-server

Depends on
- [ ] `m1-13-approve` merged. Every behaviour the old tests covered has a named new test, listed in this PR's notes.

Files
- [ ] Delete `src/`, `data/` and the nine old `test/*.js` files. In the skill, delete only the old server's parts: `verify.mjs`, `features/old-server/`, `evidence/publish/`, `evidence/file/` and the "Old server" section of `SKILL.md`. The new skill files are not touched. Edit `package.json`, `README.md`, `AGENTS.md`, `docs/plans/finished/PLAN.md` and `docs/plans/finished/PLAN-login.md`.
- [ ] `test/publish-rule.test.ts` tests the old server in `src/`, so `tsconfig.node.json` leaves it out of the type check. When this PR deals with that test, it removes that exclusion from `tsconfig.node.json`.

Change
- [ ] Remove the Node server, the seed and their tests. Remove the `start` and `publish` scripts. `README.md` was rewritten to the settled framing on 5 December 2026. Change only what it says about the old server, if anything. Mark `docs/plans/finished/PLAN.md` and `docs/plans/finished/PLAN-login.md` as finished history and note that `test/live-sign-in.js` and `test/live-file.js` were delivered as `test/live/sign-in.ts` and `test/live/propose.ts`.
- [ ] In `AGENTS.md`, under "Where things live", remove the rows for `src/`, `data/` and `test/*.js`, and remove the paragraph that says the old server sits beside the new app. Make the `test/publish-rule.test.ts` row say what that test drives after this PR.

Result
- [ ] The repository holds one app. `grep -r "4317\|winter-screening" app test scripts` prints nothing, and `grep -r "America/New_York" app workers scripts/ops` prints nothing: a zone name stays only in tests and the dev seed, as the folded `m1-17` allows.

Verification

Unit
- [ ] `npm test` exits 0 with no `.js` test file left.
- [ ] The PR notes hold a two-column table: each retired test, and the new test that covers the same behaviour or the rule that replaced it (H4).

Live
- [ ] `npm run live` passes twice at once.
- [ ] `node src/server.js` fails with "cannot find module".
- [ ] Skill: `verify.ts features` lists only new-app features, each one's `drive` passes, and `grep -r "4317\|verify.mjs\|seed.json" .cursor/skills/verify-crea` prints nothing.

## Chunk 5: any organization

### m1-17-time-zones (folded into 05, 11 and 12)

Not a PR since 9 December 2026. The number in brackets on each box is the PR that ticks it.

Change
- [x] (05) Every start time is saved as an exact moment in UTC with the event's zone beside it, and the store refuses a zone the platform does not know.
- [x] (12) `time.ts` shows a moment in the event's zone with the zone named, for example "7:00 PM Eastern Time" (R17), using the platform's `Intl` and no package.
- [x] (11) `time.ts` turns a typed local date and time plus the team's zone into an instant. A local time that does not exist (clocks go forward) or happens twice (clocks go back) returns the form with a message. The New event form names the zone beside the field. (`instantOf` in `app/lib/time.ts`. The zone is a picker that starts on the team's zone: `docs/plan-fixes.md`.)
- [ ] (10) The Events page shows times the same way.

Result
- [x] (11) Film Club's event reads "7:00 PM Eastern Time" and Tokyo Makers' reads "7:00 PM Japan Standard Time", each stored as the right instant. (`test/live/time-zones.ts`, whose two teams are named Film Society and Tokyo Crafts.)

Verification

Unit
- [x] (11) 19:00 on 20 December 2026 in `America/New_York` is `2026-12-21T00:00:00Z`. The same wall time in `Asia/Tokyo` is `2026-12-20T10:00:00Z` (finding 6).
- [x] (11) 02:30 on 14 March 2027 in New York is rejected as not existing. 01:30 on 7 November 2027 is rejected as happening twice. (`test/time.test.ts`, with a fast-check property over every zone the platform lists, and through the form in `test/propose.test.ts`.)
- [x] (05) `createOrganization`, which `create-team` calls, refuses a zone the platform does not know.
- [x] (11) No source file contains a zone name outside tests and the dev seed. (`test/time.test.ts`, on `app/`, `workers/`, `scripts/` and `migrations/`, comments left out: `docs/plan-fixes.md`.)

Live
- [x] (11) `test/live/time-zones.ts` files one event per team at the same wall time and reads both public pages. Pass predicate: each page names its own zone and the two `datetime` attributes differ by 14 hours.
- [x] (11) Skill: `features/time-zones.md` is added, and `verify.ts drive time-zones` passes with its evidence kept after cleanup. (Passed on 11 December 2026, as for `propose`; 7 evidence files kept.)

### m1-18-any-text (folded into 11 and 12)

Not a PR since 9 December 2026. The number in brackets on each box is the PR that ticks it.

Change
- [x] (11) Limits counted in characters as a person sees them: title 200, place 200, summary 5,000 (R11). Over a field limit: the form returns with everything typed and a message on that field. Over 64 KB for the whole request: a styled page saying the form was too long.
- [x] (12) People's text is rendered through `UserText`, which sets `dir="auto"` so right-to-left scripts display correctly (R17). The type stack falls back to the device's fonts.

Result
- [x] (11) An event titled "冬の上映会", one titled "Зимний показ" and one titled "عرض الشتاء" each save and show correctly, the Arabic one right to left. (`test/live/any-text.ts`: the browser lays the Arabic heading out right to left.)

Verification

Unit
- [x] (11) The three titles above and "Café ☕ night" are accepted and stored unchanged (finding 5).
- [x] (11) A 460-character Japanese summary is accepted. It is over 1,300 bytes and under the limit.
- [x] (11) A 5,001-character summary returns the form containing all 5,001 characters and the other three fields.
- [x] (11) A 65 KB body returns 413 with the shell around it.
- [x] (11) A title that is only spaces or only control characters is rejected. (All five in `test/propose.test.ts`.)

Live
- [x] (11) `test/live/any-text.ts` files the three titles and reads each public page. Pass predicate: the title appears byte-for-byte and the Arabic heading carries `dir="auto"`.
- [x] (11) Skill: `features/any-text.md` is added, and `verify.ts drive any-text` passes with its evidence kept after cleanup. (Passed on 11 December 2026, as for `propose`; 11 evidence files kept.)

## Chunk 6, second part

### m1-19-closing-pages

Depends on
- [ ] `m1-11-propose` and `m1-14-history` merged.

Files
- [ ] Only the files in the dependency table. No existing page is restyled here. If the scan finds a fault on a page, the fix goes in a follow-up PR for that page.

Change
- [ ] Add the not-found page and the error page in Crea Blue: one sentence and a way back, inside the shell when signed in and bare when not. Add `test/live/design-all.ts`, which reads the route list from `app/routes.ts` and runs the design checks on every page, so a page added later is covered without editing it.

Result
- [ ] A mistyped address shows "This page is not available." with a link back, in Crea Blue. One command checks every page of the product.

Verification

Unit
- [ ] An unknown address returns 404 with the not-found page. A loader made to throw returns 500 with the error page and no stack trace or internal detail in the body.
- [ ] The not-found page is the same for a signed-out visitor at a team address and at a nonsense address.

Live
- [ ] `test/live/design-all.ts` passes for every route. Its output lists each page it checked, and that list matches `app/routes.ts`.
- [ ] Design: the not-found and error pages pass the design checks at 375 px and 1280 px.
- [ ] Every earlier live script still passes unchanged.
- [ ] Skill: `features/closing-pages.md` is added, and `verify.ts drive closing-pages` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has opened a mistyped address on a phone and a laptop, in the sitting for its step.

## Chunk 7: share and launch

### m1-20-share-links (share extra)

Depends on
- [ ] `m1-13-approve` and `m1-24-go-live` merged. This PR is built after launch.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] The public page's head gains preview tags: title, a one-line description of when and where, the page address, and one fixed Crea Blue image, `public/preview.png` (R17). Add "Add to calendar" on the public page, linking to `/o/<slug>/e/<id>.ics`, a calendar file written by hand in `calendar.ts`. Both escape people's text. If the calendar file cannot be built the page still renders without the link and the failure is logged.

Result
- [ ] Pasting an event link into a chat shows its name, time and the Crea image. Pressing "Add to calendar" on a phone opens the calendar with the right time.

Verification

Unit
- [ ] The head holds the four preview tags with escaped values for a title containing `"` and `<`.
- [ ] The calendar file parses, its start is the stored instant, and a title containing a comma, a semicolon and a line break is escaped by the calendar format's rules.
- [ ] The calendar address answers 404 for anything the public page would not show.

Live
- [ ] `test/live/share-links.ts` fetches the page and the file for a Tokyo event and a New York event and checks each start instant against the database.
- [ ] By hand: the file opens in Apple Calendar and Google Calendar at the right local time.
- [ ] Design: the public page with "Add to calendar" passes the design checks at 375 px and 1280 px.
- [ ] Skill: `features/share-links.md` is added, and `verify.ts drive share-links` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has pasted a link into a chat app and added an event to a calendar, and approved the merge.

### m1-21-qr (share extra)

Depends on
- [ ] `m1-14-history` merged. This PR waits if time runs short.

Files
- [ ] Only the files in the dependency table. Adds `qrcode-generator` at an exact version.

Change
- [ ] The host view of a published event gains a Share section: the link with a copy control, and "Download QR code", which returns an SVG built on the server for the public address. The QR is on the host's page, not the guest's (R17). The image is cached by event id. If it fails to build, the link still shows.

Result
- [ ] A host downloads the QR code, points a phone camera at it, and the public page opens.

Verification

Unit
- [ ] The SVG decodes to the exact public address.
- [ ] The QR address answers 404 to a guest, to another team, and for an unpublished event.
- [ ] With the QR builder forced to throw, the host view renders with the link and no QR control.
- [ ] `npm audit --omit=dev` reports nothing.

Live
- [ ] `test/live/qr.ts` downloads the SVG as a lead, decodes it, and requests the address it holds: 200.
- [ ] By hand: a phone camera opens the page from the screen.
- [ ] Design: the host view with the Share section passes the design checks at 375 px and 1280 px.
- [ ] Skill: `features/qr.md` is added, and `verify.ts drive qr` passes with its evidence kept after cleanup.

Operator review
- [ ] The operator has scanned a downloaded code and approved the merge.

### m1-22a-health-and-logs

Split from `m1-22-health-and-logs` on 5 December 2026, so that the health check and the log lines do not wait for the Sentry setup and the privacy filter for alerts gets a review of its own. Error alerts are `m1-22b-sentry-alerts`.

Depends on
- [ ] `m1-08-membership-gate` merged. Nothing is needed from the founder.

Files
- [ ] Only the files in the dependency table. Adds no package.

Change
- [ ] `/health` also runs one read against D1 and reports `database: "ok"` or answers 503. Every request writes one JSON log line through `log.ts`: path with event ids kept and nothing else personal, status, ms taken, organization, member id. Never a cookie, token, email or form text. A failed save logs the reason.

Result
- [ ] With the database unbound, `/health` answers 503. A normal page view leaves exactly one log line.

Verification

Unit
- [ ] The log line for a sign-in callback and for a form post contains none of: the cookie value, the code parameter, the email, the title typed.
- [ ] Health with a failing database read is 503 and names the database.
- [ ] `test/health.test.ts` expects the `database` field in the `/health` body.

Live
- [ ] `test/live/health.ts` loads three pages and reads three log lines from the local runner's output.
- [ ] Skill: `features/health.md` gains the database report and the 503 case, and `verify.ts doctor` now fails when the database is unreachable.
- [ ] On the preview, `wrangler tail` shows one line per request.

### m1-22b-sentry-alerts

Depends on
- [ ] `m1-22a-health-and-logs` and `m1-19-closing-pages` merged. The founder has a Sentry account and has put its key into Doppler configs `stg` and `prd`.

Files
- [ ] Only the files in the dependency table. Adds Sentry's Cloudflare package at an exact version.

Change
- [ ] Unhandled errors go to Sentry through `alerts.ts`, which strips the request body, cookies, headers and any person's name or email before sending, and sends only the path, status, release and organization id (`STACK.md` hard limit 4). The Sentry key lives in Doppler and reaches the Worker as a Cloudflare secret pushed by `scripts/ops/push-secrets.ts`. With no key set, the app runs and its log line says alerts are off.

Result
- [ ] A page that throws shows the plain error page from `m1-19-closing-pages`, and the founder gets a Sentry alert that holds nothing personal.

Verification

Unit
- [ ] The object `alerts.ts` would send for an error raised during a form post contains none of: the email, the member's name, the cookie, the title typed.
- [ ] With no Sentry key set, the app runs and logs that alerts are off.

Live
- [ ] A route made to throw on the preview produces one Sentry event within a minute, and the event holds no email, name, cookie or form text.
- [ ] Skill: `features/health.md` gains one Gotchas line saying alerts are off when no Sentry key is set, and `verify.ts drive health` still passes with its evidence kept after cleanup.

### m1-23-restore-drill

Depends on
- [ ] `m1-07-store-writes` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] `docs/runbook.md` covers four jobs in numbered steps a non-coder can follow: restore the database to an earlier minute with D1 Time Travel, export a full copy to a file, remove a member, take a page down. `scripts/ops/export.ts` writes a dated copy. `scripts/ops/restore-check.ts` reads one named event and prints it.

Result
- [ ] On the test database, an event is deleted on purpose, the runbook is followed, and the event is back.

Verification

Unit
- [ ] `restore-check` exits non-zero when the event is missing and zero when present.

Live
- [ ] The drill, on the test database: note the time, delete an event, run the Time Travel restore to the noted time, run `restore-check`. Pass predicate: the event prints. The time taken and each command are pasted into the runbook.
- [ ] `export` produces a file that loads into an empty local database, and `restore-check` passes against it.

### m1-24-go-live

Depends on
- [ ] `m1-09`, `m1-16`, `m1-19`, `m1-22a`, `m1-22b`, `m1-23` and `m1-26` merged. The extras (15, 20, 21) come after launch. The founder has bought the web address through Cloudflare, and the WorkOS production environment exists. Its keys and a cookie password are in Doppler config `prd`. The sign-in page stays on WorkOS's free address.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] Point the web address at the Worker. Turn on Cloudflare's "Always Use HTTPS" for it, so the built files under `/assets/`, which Cloudflare serves before the Worker runs, also move from `http://` to `https://`. Create the production D1 database and apply migrations. Push Doppler config `prd` to the deployed Worker with `scripts/ops/push-secrets.ts`, and set WorkOS's redirect address. Confirm WorkOS's sign-in limits and password rules in the dashboard and record the settings in the runbook. Add `scripts/smoke.ts`, a read-only check of the health address, the sign-in redirect, a known public page and a 404. Add a Cloudflare health check on `/health` that notifies the operator when it fails. Crea stays on Cloudflare's free plan, which keeps 7 days of database history. The runbook gains a weekly step: run `export` and keep the file, so there is always a copy older than 7 days.

Result
- [ ] A person who is not the founder opens their invite, proposes an event on the real address, a lead approves it, and the founder watches without helping.

Verification

Unit
- [ ] `smoke.ts` makes only `GET` and `HEAD` requests. A test fails if any other method appears in it.

Live
- [ ] `npm run smoke -- https://<address>` passes twice in a row.
- [ ] Skill: `SKILL.md` gains a "Deployed site" section that names the smoke check as the only thing to run against the real address.
- [ ] The session cookie on the real address is `Secure`, `HttpOnly`, `SameSite=Lax`, and `http://` redirects to HTTPS (finding 8).
- [ ] Wrong passwords on the real sign-in page are refused after the number of tries recorded in `m1-02` (finding 7).
- [ ] The restore drill from `m1-23` is repeated once on production before the first outside team is invited.
- [ ] The Cloudflare health check has sent one test notice. If health checks turn out to need a paid plan on the web address, the cost goes to the founder before it is switched on.
- [ ] A deliberate error on production reaches Sentry.

Perf
- [ ] The public page. Metric: median ms of 10 `GET` of a published page on the local runner, which is the whole guest wait. Probe: `npm run live -- public-page --bench`, a mode this PR adds. Fail number: median above 60. And the same `GET` from the founder's machine to the real address. Fail number: median above 400.
- [ ] Approving. Metric: median ms of 10 sequences of one approve POST and the followed public `GET` on the local runner, which is the whole lead wait. Probe: `npm run live -- approve --bench`, a mode this PR adds. Fail number: median above 150. It is not run against the real address, because scripts that change data never run there.

Operator review
- [ ] The founder has watched the outside person finish and confirmed M1 is live.

## Sign-in hardening and the security review

Added on 9 December 2026. `app/lib/auth.ts` locks Crea's own session cookie, because WorkOS's helper did not fit a Worker. It is the most security-sensitive file in Crea, so it gets its own tests that try to break it, and the whole product gets one attack pass before strangers use it.

### m1-25-session-hardening

Depends on
- [x] `m1-02-sign-in-proof` merged. It lands before `m1-08-membership-gate`, which edits the same file.

Files
- [x] Only the files in the dependency table. It changes `app/lib/auth.ts` and `AGENTS.md`, so it needs the founder's `founder-approved` label. `SCOPE_BASE=origin/main npm run check-scope` passes. Two files are new where the plan names none: `app/env.d.ts`, which tells the type check that a Worker may hold the previous key, and `test/live/lib/two-key-runner.ts`, which the first Live box explains. `docs/runbook.md` is created here, because it does not exist until `m1-23-restore-drill`. `.cursor/skills/verify-crea/features/sign-in.md` gains the key change, and `docs/plan-fixes.md` gains three lines. The label is the founder's to add.

Change
- [ ] Two cookie keys at once, for a planned key change only. `WORKOS_COOKIE_PASSWORD` seals every new session. `WORKOS_COOKIE_PASSWORD_PREVIOUS`, when it is set, still opens sessions sealed before the change, and a session opened with it is sealed again with the current key. With no previous key set, nothing changes. A previous key is held to the same rules as the current one: at least 32 characters, and no placeholder outside the local runner. Recorded on 11 December 2026:
  - **How it is built.** `openSession` in `app/lib/auth.ts` is now the one place a request becomes signed in. It tries the current key, then the previous one. For a session the previous key opened it also returns the cookie to set, sealed with the current key, and `/whoami` puts that on its answer. `readSession` and `signOut` take the previous key as a last, optional argument, so every test from `m1-02` runs unchanged with one key. Both keys are checked on every request, with or without a cookie, so a bad previous key is an error on the first request after it is pushed.
  - **A session sealed again keeps the end it had.** A key change gives nobody a longer session, and the cookie's `Max-Age` is the time that is left. An end further off than seven days from now is one `auth.ts` never sealed. It is cut to seven days, so nothing sealed with the previous key outlasts that key by more than seven days.
  - **A finding, fixed here.** The property test for a changed cookie failed on the parent commit: a cookie value with white space inside it, with padding, in the other base64 alphabet or with spare bits in its last character opened as the same session, because the decoder forgives all four. It was the same sealed bytes spelled another way, so nobody gained a session they did not hold. `auth.ts` now opens only the exact text it wrote. On the parent, the example test in `test/auth.test.ts` fails with `a tab in front: … + { email: 'lead@example.com', … } - null`.
- [x] A leaked key is never kept as the previous key. Whoever holds a cookie key can seal a session for any member, because the cookie alone says who a request is from. So after a leak the operator sets a new `WORKOS_COOKIE_PASSWORD` and no previous key. Every session ends at once and everyone signs in again. This is a procedure, in `docs/runbook.md`. The code's part is that a Worker with no previous key opens nothing the old key sealed, which the unit and live tests hold.
- [x] `scripts/ops/push-secrets.ts` pushes the previous key when Doppler holds one and removes it from the Worker when Doppler does not. `docs/runbook.md` gains "Changing the cookie key" with the two procedures side by side: a planned change (set the old key as previous, delete it 7 days later, when every session sealed with it has expired) and a leak (new key, no previous key, everyone signs in again), and how to tell which one applies. The removal travels in the same request as the other keys: wrangler's three bulk commands delete a key that is sent as `null`. That is from wrangler's own help text and code, not from a run. The script has run only against stand-ins for `doppler` and `wrangler`, and the runbook's Doppler commands are written from Doppler's description of its CLI and have not been run against Crea's project.
- [x] `AGENTS.md`'s protected list gains `app/lib/auth.ts`, `app/lib/rules.ts`, `app/lib/store.ts` and `migrations/`, so a change to any of them waits for the founder's approval.

Result
- [ ] The operator makes a planned key change on the test copy while a person is signed in. That person's next click still works, and a cookie sealed with a made-up key does not. The operator then follows the leak procedure, and that person's next click goes to sign-in. Not done. It waits for the founder, who holds the Doppler and Cloudflare logins: follow "Changing the cookie key" in `docs/runbook.md` on config `stg`.

Verification

Unit
- [x] Property tests in `test/auth-properties.test.ts`, over generated sessions, keys and times: a sealed session always opens to the same person; a cookie with any one byte changed, cut short or extended never opens; a cookie never opens after its seven days, whatever the clock says before then; a cookie sealed with any other key never opens; the version mark cannot be swapped. A sixth property holds the same rules for the two keys of a planned change.
- [x] A session sealed with the previous key opens and comes back sealed with the current key. A session sealed with a key that is neither does not open. With no previous key set, a session sealed with the old key does not open, which is what the leak procedure relies on.
- [x] `push-secrets` run with no previous key in Doppler leaves none on the Worker, even when one was there before. The test reads what the stand-in for wrangler was sent: the previous key as `null`, on every run where Doppler holds none, for the deployed Worker, the previews' base config and a named preview. One expected value of an `m1-02` test changed to match: the request for a config with no previous key now carries that `null`.
- [x] A previous key that is too short or a placeholder is refused the way the current one is. `auth.ts` throws on every request, the callback and sign-out included, and `push-secrets` pushes nothing.
- [x] Each property is first shown to fail against a deliberately broken copy of the check it guards, so the test is known to bite. Nine one-line breaks of `auth.ts` each turned its property red, and `auth.ts` was restored byte for byte after each: the opened session's email swapped for its id; the exact-text check removed; the end-time check removed, and again with `<=` weakened to `<`; the key cut to its first 32 characters; the mark check removed, and the mark left out of what is opened; the session sealed again with the previous key, and again with a fresh seven days. The off-by-one break passed at first, so the test now draws the exact last millisecond. Nine more breaks did the same for the example tests of `auth.ts` and `push-secrets.ts`. The PR lists each break with the failure it gave.

Live
- [x] `test/live/sign-in.ts` signs in with a self-sealed cookie under the previous key and is still signed in on the next request, which now carries a cookie sealed with the current key. The local runner cannot hold a previous key: it gives the Worker only the keys `wrangler.jsonc` requires, and a required key must be on every deployed Worker. So the script starts a second runner from a copy of the app whose `wrangler.jsonc` also names the previous key (`test/live/lib/two-key-runner.ts`). On it, `/whoami` answers 200 to a session sealed with the previous key and sets one new cookie, which the current key alone opens. The next request, with that cookie, answers 200 and is given no further cookie. A session sealed with a made-up key gets a 302 to `/sign-in`. On the first runner, which holds no previous key, the old session gets a 302 to `/sign-in` too. Run on 11 December 2026 with GitHub's three placeholder values: `ok: true`, `keyChangeOldSession: 200`, `keyChangeSealedAgainWithCurrentKey: true`, `keyChangeNextRequest: 200`, `keyChangeMadeUpKey: 302`, `noPreviousKeyOldSession: 302`. The machine it ran on could not download the Chromium build Playwright is pinned to, so the script's design check of `/whoami`, which this PR does not change, ran in an older Chromium build. The key change was checked over HTTP only on that run. Since 15 December 2026 the script also drives it in a browser on the second runner: the browser starts with the cookie sealed with the previous key, opens `/whoami`, stores the new cookie in place of the old one by itself, and a reload sends it, is still signed in and is given no further cookie. Run on 15 December 2026 with GitHub's three placeholder values, in the same older Chromium build: `ok: true`, `keyChangeBrowserFirstVisit: 200`, `keyChangeBrowserStoredCurrentKeyCookie: true`, `keyChangeBrowserReload: 200`, `keyChangeBrowserReloadSetCookies: 0`.
- [ ] `npm run live` still passes on GitHub with one placeholder key. Not run yet, because the PR is not open. With GitHub's three placeholder values and no previous key in the environment, `npm run live` passed all four scripts on the machine described above.

### m1-26-security-review

Depends on
- [ ] `m1-09-operator-commands`, `m1-13-approve` and `m1-25-session-hardening` merged, so every flow a person can reach exists.

Files
- [ ] Only the files in the dependency table. A finding's fix is made in this PR when it is small, inside the folders its row names. A larger fix gets its own PR, which this one waits for.

Change
- [ ] A model that wrote none of `app/lib/auth.ts`, `app/lib/gate.ts` or `app/lib/store.ts` reviews those three files and every route for ways in: a session it should not have, another team's data, a guest seeing what is not published. It writes each finding in `docs/security-review.md` as a scenario with a severity, and every finding gets a test that fails before its fix.
- [ ] `test/live/attack.ts` drives every flow in a headless browser the way an attacker would, many times over with generated input: forms with hostile text (script tags, SQL, very long values, control characters, other scripts), other teams' addresses and event ids, replayed and swapped form tokens, changed and expired cookies, and the same button pressed many times at once.

Result
- [ ] `docs/security-review.md` lists what was tried, what was found and the commit that closed each finding. No finding of P0 or P1 is open.

Verification

Unit
- [ ] `test/attack.test.ts` holds one test per finding. Each is quoted failing on the parent commit.

Live
- [ ] `test/live/attack.ts` passes. Pass predicate over the whole run: no response contains another team's data, no unpublished event is readable by a guest, no response is a 500, no input comes back unescaped, and the database holds no half-saved event and no duplicate from a repeated submit.
- [ ] Skill: `features/attack.md` is added, and `verify.ts drive attack` passes with its evidence kept after cleanup.

## Mapping: every M1 requirement and finding to a PR

### Ledger rows

In these tables "01" means `m1-01a-scaffold`, `m1-01b-deploy` and `m1-01c-https-redirect` together. The public address, GitHub Actions and previews are 01b; the move from `http://` to HTTPS is 01c; everything else under 01 is 01a.

| Row | What it requires | PRs |
| --- | --- | --- |
| H1 | Ids not from titles, addresses scoped to the team, session checked against membership every request, author on every record | 05 (ids, scoping), 07 (author), 08 (membership check), 11, 12, 13 (isolation test) |
| H2 | Safe at a public address: HTTPS, `Secure` cookie, sign-in limits, sessions survive a restart, health check, backups | 01b (public address), 01c (HTTPS), 02 (cookie, limits recorded), 08 (survives restart), 22a (health), 23 (backups), 24 (all on production) |
| H3 | Time zone per team, titles in any script, larger form limit that returns what was typed | 05, 11, 12 (the folded 17 and 18) |
| H4 | Checks run in parallel, missing live scripts exist, old-rule tests rewritten, M0 status corrected | 01 (port per run), 03 (database per run), 02 and 11 (the two scripts), 06 (lead rule test), 16 (old tests retired, plans marked) |
| E1 | Link preview, QR code, add-to-calendar file | 20, 21 |
| R2 | One account per person, a role per team | 05 (`memberships`), 08 |
| R3 | The operator creates teams and invites people | 09. One change from the row's wording: WorkOS emails the invite, as R19 says |
| R5 | Approved package list and the rule for adding | "Outside packages" above, 01, 21 |
| R11 | 200, 200, 5,000 characters and 64 KB; health reports the store; data-changing live scripts run on a throwaway copy; read-only smoke check | 18, 22a, 01 and 03, 24 |
| R12 | Finding 1 fixed; `docs/plans/finished/PLAN.md` line 81; `npm run live` in per-PR checks; missing `whoMustApprove` rejected | 06, 01, 01, 05 |
| R17 | Events is home; QR on the host's share panel; zone named; one fixed preview image; fonts served by Crea; text direction | 10, 21, 17, 20, 04, 18 |
| Verification skill (founder's question, 3 December) | A working skill for the new app at every step, old parts removed only when the old server goes | 01a (new skill, health), each feature PR's Skill box (08 to 15, 17 to 21), 22a, 22b and 24 (updates), 16 (old parts deleted) |
| Design review passes 1 to 7 | Crea Blue on every page, phone and laptop, accessibility | 04 (tokens and the shared check), each page PR's Design box (10 to 14, 20, 21), 19 (closing pages and the all-pages scan) |
| R19 | Cloudflare Workers and D1, WorkOS | 01, 02, 03, and every PR after |
| `STACK.md` | Framework recorded; GitHub Actions on every PR; preview deployments as the test copy; Sentry; Cloudflare health checks; strict TypeScript | 01a (framework, strict), 01b (Actions, previews), 04 (Playwright), 22b (Sentry), 24 (health checks) |

Also covered though not asked for: R14 (20 and 21 are the extras that wait, and the founder added 15 to them on 3 December), R16 (04).

### The nine verified findings

| # | Finding | Test written first in | Closed in |
| --- | --- | --- | --- |
| 1 | A lead's own event stays pending | 06 | 06, 11 |
| 2 | A lead of one team can approve another team's event | 06 | 05 (the store), 08 (every route), 13 |
| 3 | A removed member keeps access | 08 | 08, 09 |
| 4 | Two events with one title collide | 05 | 05, 11 |
| 5 | Titles in Japanese, Cyrillic and Arabic are rejected | 11 | 11 |
| 6 | Every time is stamped New York | 05 | 05, 11, 12 |
| 7 | Sign-in accepts unlimited guesses | 02 | 02 (behaviour recorded), 24 (checked on production) |
| 8 | Local-only address, cookie not `Secure` | 01c | 01b, 01c, 02, 24 |
| 9 | `live-sign-in` and `live-file` do not exist; live checks collide on one port | 01 | 01, 02, 11 |

Reported and not rerun, also covered: the 4 KB limit (18), two live scripts on one port (01), the seed without `whoMustApprove` (05).

## What stays unproven until its PR runs

- Whether WorkOS's helper runs unchanged inside a Worker (`m1-02`). Fallback named above.
- Whether `doppler run` reaches the Worker on the local runner through `secrets.required`, and whether a build under `doppler run` writes the keys into `build/` (`m1-02`). Both come from the vendors' pages and a reading of wrangler's and the Vite plugin's code. Nobody has run either in Crea yet.
- What WorkOS does after repeated wrong passwords, and how long its tokens live. Their docs did not answer either. `m1-02` records the first. The second no longer matters because Crea checks its own `memberships` table.
- Whether the capstone components need more than link and font swaps (`m1-04`).
- Whether Cloudflare health checks are included on the plan in use (`m1-24`).
- Whether connecting the repository to Cloudflare gives every PR a preview address, and whether previews can point at a separate test database without extra setup (`m1-01b`). If previews need a deploy key, the founder creates it. If not, the single database is the test one until go-live and production gets a fresh one.
- The engineering review has not been rerun against Cloudflare and WorkOS. Rerun `/plan-eng-review` on this file before `m1-01a` starts.

## Out of this plan

Email from Crea (Resend), self-serve sign-up, payment (Stripe), image storage (R2), bot blocking (Turnstile), visitor counts, scheduled jobs, the MCP interface, decline, cancel, proposed changes, comments, drafts, RSVP: M2. Passes, scanning, check-in: M3. Dark theme, generated artwork, single sign-on, a command menu, a settings page.

Requests, several open proposed changes on one event, conflicts between them, and the team calendar were decided on 5 December 2026 (see the product plan). None of them is in M1. M1's pages keep one open proposal per event, but since revision 5 the tables are already shaped for the rest: each revision has its own state and the revision it was based on, and the event points at its published revision. The plan that builds proposed changes adds pages and store functions, not a new shape.

## Summary for Alex

### What changed on 9 December 2026

You approved the changes from the plan review, and this plan now holds them. The order of work is in "Build order from 9 December 2026" near the top, and it has no fixed dates.

- **The database is designed for what Crea will become.** Each version of an event has its own state, the event points at the version guests see, times are exact moments with a time zone, and history is kept as facts a page can turn into words.
- **One team can never read another's data by accident.** Code that tries to read a team's data without first proving the person is a member does not pass the checks, so it cannot be merged.
- **You see a working loop sooner.** The public page, the Events page, proposing and approving come first. Time zones and any-language text are built into those pages, not added later. The three extras wait until after launch.
- **Sign-in gets attacked on purpose.** One new PR tries thousands of ways to forge the sign-in cookie, and adds a safe way to change its key and a fast way to shut out a leaked one. Another has a different model and a headless browser try to break the whole product before launch.
- **You review pages in two sittings.** Each page PR shows you screenshots and a recording, and merges on your yes. You then try the pages yourself twice: the core loop together, and later the remaining pages. Anything you want changed is fixed before the next step starts.
- **Less paperwork.** PRs no longer each run a speed test. Two speed limits remain, on the public page and on approving, and both are checked once before launch. This plan is frozen: PRs tick boxes in it and do not rewrite it, and small mistakes found in it are collected and fixed together, at most once a week. Each PR is fenced to folders, not to a list of single files, so a forgotten file name no longer stops work. The M2 plan will be short.

### What a PR is

A PR (pull request) is one small bundle of code changes with its tests, proposed for merging into the main code and reviewed before it lands. M1 is 27 of them. Each line below says what code gets written and what you can see when it is done.

### The 27 PRs, one line each

Foundation
- **1a. Scaffold.** Code: a new, empty Crea app in TypeScript and React Router, with a health address, the test runner, and a fresh version of the verification skill agents use to prove the app works. You see: it answers "ok" on this laptop.
- **1b. Deploy.** Code: the settings that put that app on Cloudflare and make GitHub run the checks on every PR. You see: "ok" at a real Cloudflare address, and a green tick on each PR.
- **1c. HTTPS only.** Code: a check in front of every page that sends a visit typed with `http://` to the secure `https://` address. You see: Crea never shows a page over an unsecured connection.
- **2. Sign-in proof.** Code: the connection to WorkOS and the sign-in cookie. You see: you sign in and the page shows your email.
- **3. Database proof.** Code: the database connection and a test that breaks a write on purpose. You see: a write that fails halfway leaves nothing behind.
- **4. Crea Blue shell.** Code: colours, fonts, the top bar, and the automatic design check every later page must pass. You see: a blank page that already looks like Crea.

Data
- **5. Tables.** Code: the database tables for teams, members, events, versions and history, the one file allowed to read them, and a check that keeps every other file out. You see: two sample teams and their events stored, and a test that makes up thousands of teams and never once reads across them.
- **6. Rules.** Code: the rules for who can publish and approve, rewritten and tested. You see: a lead's own event publishes at once, which is wrong today.
- **7. Safe saving.** Code: the functions that save an event and its history in one step. You see: nothing is ever half-saved, a double click makes one event, and a lead approves the exact version they read.

People
- **8. Team gate.** Code: the check, run on every click, that you belong to the team you are looking at, plus a test that tries every page as the wrong team. You see: your team and no other; a removed person is out on their next click.
- **9. Your commands.** Code: four small scripts. You see: you create a team, invite someone, remove someone, take a page down.

The host loop (each page is built in Crea Blue from the start)
- **10. Events page.** Code: the home page for a team. You see: what needs approval, your proposals, what is published.
- **11. Propose.** Code: the New event form and the event's page for hosts. You see: four fields, one button, the event exists.
- **12. Public page.** Code: the page guests open. You see: a published event on your phone, with no account.
- **13. Approve.** Code: the Approve button. You see: a lead approves; another team's lead cannot.
- **14. History.** Code: the list of who did what on each event. You see: "Sam proposed this, 2 hours ago".
- **15. Keyboard (extra).** Code: shortcuts adapted from Linear. You see: approve an event without the mouse. Waits if time is short.
- **16. Remove the old server.** Code: the prototype server and its tests are deleted, and the README is rewritten. You see: one app in the repository, not two.

Any organization
- **17. Time zones.** No longer its own PR. Built into 5, 11 and 12. You see: a New York team and a Tokyo team each see their own times.
- **18. Any language, any length.** No longer its own PR. Built into 11 and 12. You see: Japanese, Russian and Arabic titles work, and a too-long form gives your text back.

Finishing the look
- **19. Closing pages.** Code: the not-found and error pages, and one scan that checks every page's design. You see: a mistyped address looks like Crea.

Share and launch
- **20. Link preview and calendar (extra).** Code: preview tags and a calendar file. You see: a pasted link shows a preview; "Add to calendar" works. Waits if time is short.
- **21. QR code (extra).** Code: a QR image for each event. You see: download it and scan it. Waits if time is short.
- **22a. Health and logs.** Code: a fuller health check and one log line per request, with no name, email, cookie or typed text in it. You see: the health address says whether the database is fine.
- **22b. Alerts.** Code: errors sent to Sentry with names, emails and cookies stripped out. You see: an alert when something breaks.
- **23. Restore drill.** Code: backup scripts and a written runbook. You see: a deleted event brought back by following the steps.
- **24. Go live.** Code: the web address and production settings. You see: Crea at its own address, and an outside person files an event while you watch.

Sign-in hardening and the security review
- **25. Sign-in hardening.** Code: tests that try thousands of ways to forge or alter the sign-in cookie, and support for a second cookie key. You see: a routine key change signs nobody out, and if a key ever leaks, one step shuts it out and everyone signs in again.
- **26. Security review.** Code: a different model reviews sign-in, the team gate and the store, and a headless browser attacks every flow with hostile input. You see: a short report of what was tried, what was found and how each finding was closed.

Each PR that adds something you can see also teaches the verification skill how to prove it, so any agent can re-check the whole product later. Three or four PRs can be built at the same time for most of the way. Six page PRs are still to come before launch (10, 11, 12, 13, 14, 19), and you look at them in two sittings. You do not review any page twice, because there is no separate restyle step.

### Decisions already made

- **React Router, not Next.js.** Cloudflare's own documentation now steers new Next.js apps to a beta tool. React Router is the option Cloudflare builds and documents itself, and WorkOS supports it. Your Crea Blue components and styles carry over; a few Next.js-only pieces get swapped, which costs hours.
- **Your answers of 3 December are in the plan.** The sign-in page stays on WorkOS's free address. Free plans everywhere to start. Playwright is approved for tests. CodeRabbit reviews each PR during its trial. The web address waits until go-live.

### What you need to do, and when

| When | What | Time |
| --- | --- | --- |
| Before PR 1b | Setup step 1: Cloudflare login. Approve one login prompt in your browser. You may also be asked to connect the GitHub repository in Cloudflare's dashboard, if previews need it | 10 minutes |
| Before PR 2 | Setup step 2: in Doppler, make sure configs `dev` and `stg` both hold the WorkOS staging keys and a cookie password. `dev` already has the two keys. The keys never go in a file or in GitHub | 10 minutes |
| After PR 2 | Delete the old `.dev.vars` file from your Crea folder. While it exists, the app reads it instead of Doppler | 1 minute |
| During | Say yes to each page PR from its screenshots and recording. Then try the pages on the test copy in two sittings: the core loop after step C, the rest after step E | a few minutes each PR, about 30 minutes each sitting |
| Before PR 22b | Create the Sentry account and put its key into Doppler configs `stg` and `prd`. The free plan is enough | 10 minutes |
| Before 17 December | CodeRabbit's trial ends and Codex takes over the review. Swap the required check on GitHub, which only you can do | 5 minutes |
| Before PR 24 | Choose and buy the web address through Cloudflare, usually $10 to $15 a year | 15 minutes |
| Before PR 24 | Create the WorkOS production environment and put its keys and a cookie password into Doppler config `prd` | 10 minutes |
| On PRs 5, 25 and any PR that changes a protected file | Add the `founder-approved` label on GitHub when you are happy with it | 1 minute each |
| When you choose | Find one host outside Crea to try the core loop on the test copy after step D, and one to propose a real event at go-live. No date is fixed | 30 minutes each |

### Things to know about cost and risk

1. **Free plan and backups.** Cloudflare's free plan keeps 7 days of database history to restore from. The paid plan, $5 a month, keeps 30. Staying free, the runbook adds a weekly manual copy. Worth moving to paid once real teams depend on Crea.
2. **Invite emails.** WorkOS sends the invite email itself, so the first email a team sees comes from WorkOS's sender, not Crea's.
3. **One real risk.** WorkOS does not document running inside Cloudflare. PR 2 exists to find out in the first days. If its helper does not work, the fallback costs about a day and changes nothing you would see.
4. **Uptime alerts.** Cloudflare's health checks may need a paid plan on the web address. If so, you will be asked before anything is switched on.
5. **Time.** 27 small PRs is roughly three weeks of Claude Code sessions with some running side by side. That fits a March or April pitch with room to spare. If time gets short, PRs 15, 20 and 21 wait and nothing else moves.

### Where this stands

You approved this plan on 3 December 2026 and its revision 5 changes on 9 December 2026. PRs 1a, 1b, 1c, 2, 3, 4 and 6 are merged, and you have signed in and out on the test copy. PR 5 is next.
