# M1 plan: the real base

Status: APPROVED, revision 4. The founder approved this plan on 3 December 2026, subject to the review fixes that revisions 3 and 4 fold in, as relayed by the plan-review session. No code is written until he says go.
Written 3 December 2026 from `docs/designs/crea-team-hosting-platform.md` and brought in line with `STACK.md`, the founder-approved stack, the same day. `STACK.md` is the rule; if this plan and that file ever disagree, that file wins. Where that document's engineering review and its section "Change of 3 December 2026" disagree, the later section wins, and so does this plan.

The goal is Crea running at one public HTTPS address on Cloudflare, with real accounts through WorkOS, many teams kept separate, the host loop rebuilt (propose, approve, publish, history), and Crea Blue on every page. You run this plan box by box. You do not start a PR until every PR it waits for has its unit, live and perf boxes checked.

A plain-language summary for the founder is the last section.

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

A PR (pull request) is one small bundle of code changes with its tests, proposed for merging into the main code and reviewed before it lands. There are 26.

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
| 17 | `m1-17-time-zones` | 5 Any organization | Two teams in two zones each see their own times |
| 18 | `m1-18-any-text` | 5 | Titles in any script save, and a too-long form comes back with the text |
| 19 | `m1-19-closing-pages` | 6 | Not-found and error pages in Crea Blue, and one scan that checks every page |
| 20 | `m1-20-share-links` | 7 Share (extra) | A pasted link shows a preview, and "Add to calendar" downloads a file |
| 21 | `m1-21-qr` | 7 Share (extra) | The host downloads a QR code for the event link |
| 22 | `m1-22-health-and-logs` | 7 Launch | The health address reports the database, every request leaves one log line, and an error reaches Sentry |
| 23 | `m1-23-restore-drill` | 7 | A deleted event is restored from backup by following the runbook |
| 24 | `m1-24-go-live` | 7 | Crea is at its own web address and an outside person files an event |

There is no restyle step. `m1-04-crea-blue-shell` lands before any page, so every page PR builds its page in Crea Blue from the start and carries its own design checks. The founder reviews each page once.

## Dependency graph

One file is open to every PR. A PR that adds, moves or removes a top-level folder also updates its own row of the "Where things live" table in `AGENTS.md`, even when its row below does not list that file. `m1-03-batch-proof` adds `migrations/` and `m1-04-crea-blue-shell` adds `public/`.

| PR | Waits for | Files it may edit |
| --- | --- | --- |
| `m1-01a-scaffold` | trunk | `package.json`, `package-lock.json`, `wrangler.jsonc`, `vite.config.ts`, `react-router.config.ts`, `tsconfig.json`, `tsconfig.cloudflare.json`, `tsconfig.node.json`, `workers/app.ts`, `app/root.tsx`, `app/routes.ts`, `app/routes/health.ts`, `scripts/live.ts`, `test/health.test.ts`, `test/runner.test.ts`, `test/live/health.ts`, `.gitignore`, `STACK.md` (the framework row only), `docs/plans/finished/PLAN.md`, `.cursor/skills/verify-crea/SKILL.md`, `.cursor/skills/verify-crea/verify.ts`, `.cursor/skills/verify-crea/features/README.md`, `.cursor/skills/verify-crea/features/health.md`; moves the four old feature files to `.cursor/skills/verify-crea/features/old-server/` |
| `m1-01b-deploy` | 01a | `.github/workflows/checks.yml`, `wrangler.jsonc`, `package.json`, `README.md` (a "how to run the checks" paragraph), `vite.config.ts` (the release line only), `.cursor/skills/verify-crea/features/health.md` (one line) |
| `m1-01c-https-redirect` | 01b | `workers/app.ts`, `workers/https.ts`, `test/https.test.ts`, `test/live/health.ts`, `.cursor/skills/verify-crea/features/health.md` |
| `m1-02-sign-in-proof` | 01b, 01c | `package.json`, `package-lock.json`, `app/lib/auth.ts`, `app/routes/sign-in.ts`, `app/routes/callback.ts`, `app/routes/whoami.tsx`, `app/routes/sign-out.ts`, `app/routes.ts`, `test/auth.test.ts`, `test/live/sign-in.ts`, `wrangler.jsonc` (the `secrets` block only), `scripts/ops/push-secrets.ts`, `.github/workflows/checks.yml` (placeholder values only) |
| `m1-03-batch-proof` | 01b, 01c | `wrangler.jsonc`, `migrations/0000_proof.sql`, `app/lib/db.ts`, `test/batch.test.ts`, `test/live/batch.ts`, `scripts/live.ts` |
| `m1-04-crea-blue-shell` | 01a | `package.json`, `package-lock.json`, `DESIGN.md`, `app/app.css`, `app/root.tsx`, `app/components/Shell.tsx`, `public/fonts/`, `test/shell.test.ts`, `test/live/shell.ts`, `test/live/lib/design-checks.ts`, `vite.config.ts` (the Tailwind plugin lines), `.cursor/skills/verify-crea/features/shell.md`, `.cursor/skills/verify-crea/features/health.md` (two lines), `.github/workflows/checks.yml` (the browser install step), `README.md` (the browser install in "Running the checks") |
| `m1-05-schema` | 03 | `migrations/0001_base.sql`, `app/lib/store.ts`, `scripts/dev-seed.ts`, `test/store.test.ts`, `test/live/store.ts` |
| `m1-06-rules` | 01a | `app/lib/rules.ts`, `test/rules.test.ts` |
| `m1-07-store-writes` | 05, 06 | `app/lib/store.ts`, `test/store-writes.test.ts`, `test/live/store-writes.ts` |
| `m1-08-membership-gate` | 02, 05 | `app/lib/auth.ts`, `app/lib/gate.ts`, `app/routes/callback.ts`, `app/routes/org.tsx`, `app/routes.ts`, `test/gate.test.ts`, `test/live/gate.ts`, `test/live/session.ts`, `.cursor/skills/verify-crea/features/sign-in.md` |
| `m1-09-operator-commands` | 07, 08 | `scripts/ops/*.ts`, `app/lib/store.ts`, `test/ops.test.ts`, `test/live/operator-commands.ts`, `.cursor/skills/verify-crea/features/operator-commands.md` |
| `m1-10-events-home` | 04, 07, 08 | `app/routes/org.events.tsx`, `app/routes.ts`, `app/lib/store.ts`, `test/events-home.test.ts`, `test/live/events-home.ts`, `.cursor/skills/verify-crea/features/events-home.md`, `docs/ui-log/m1-10-events-home.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-11-propose` | 10 | `app/routes/org.events.new.tsx`, `app/routes/org.event.tsx`, `app/routes.ts`, `app/components/Shell.tsx`, `app/lib/form.ts`, `test/propose.test.ts`, `test/live/propose.ts`, `.cursor/skills/verify-crea/features/propose.md`, `docs/ui-log/m1-11-propose.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-12-public-page` | 04, 07 | `app/routes/public.event.tsx`, `app/routes.ts`, `test/public-page.test.ts`, `test/live/public-page.ts`, `.cursor/skills/verify-crea/features/public-page.md`, `docs/ui-log/m1-12-public-page.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-13-approve` | 11, 12 | `app/routes/org.event.tsx`, `app/routes/org.event.approve.ts`, `app/routes.ts`, `app/components/Shell.tsx`, `test/approve.test.ts`, `test/isolation.test.ts`, `test/live/approve.ts`, `.cursor/skills/verify-crea/features/approve.md`, `docs/ui-log/m1-13-approve.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-14-history` | 13 | `app/routes/org.event.tsx`, `app/components/History.tsx`, `app/lib/store.ts`, `test/history.test.ts`, `test/live/history.ts`, `.cursor/skills/verify-crea/features/history.md`, `docs/ui-log/m1-14-history.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from), `app/app.css` (one motion duration token, if the history expansion needs it) |
| `m1-15-keyboard` (extra) | 14 | `app/components/Keys.tsx`, `app/components/Shell.tsx`, `app/root.tsx`, `app/routes/org.events.tsx`, `app/routes/org.event.tsx`, `test/keys.test.ts`, `test/live/keyboard.ts`, `.cursor/skills/verify-crea/features/keyboard.md`, `docs/ui-log/m1-15-keyboard.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-16-retire-old-server` | 13 | deletes `src/`, `data/`, `test/*.js`, and only the old server's parts of the skill: `.cursor/skills/verify-crea/verify.mjs`, `.cursor/skills/verify-crea/features/old-server/`, `.cursor/skills/verify-crea/evidence/publish/`, `.cursor/skills/verify-crea/evidence/file/`, and the "Old server" section of `.cursor/skills/verify-crea/SKILL.md`; edits `package.json`, `README.md`, `AGENTS.md`, `docs/plans/finished/PLAN.md`, `docs/plans/finished/PLAN-login.md` |
| `m1-17-time-zones` | 13 | `app/lib/time.ts`, `app/routes/org.events.new.tsx`, `app/routes/org.event.tsx`, `app/routes/public.event.tsx`, `app/routes/org.events.tsx`, `test/time.test.ts`, `test/live/time-zones.ts`, `.cursor/skills/verify-crea/features/time-zones.md`, `docs/ui-log/m1-17-time-zones.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-18-any-text` | 17 | `app/lib/form.ts`, `app/routes/org.events.new.tsx`, `app/components/UserText.tsx`, `workers/app.ts`, `test/any-text.test.ts`, `test/live/any-text.ts`, `.cursor/skills/verify-crea/features/any-text.md`, `docs/ui-log/m1-18-any-text.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-19-closing-pages` | 14, 18 | `app/routes/not-found.tsx`, `app/root.tsx` (the error boundary only), `test/closing-pages.test.ts`, `test/live/design-all.ts`, `.cursor/skills/verify-crea/features/closing-pages.md`, `docs/ui-log/m1-19-closing-pages.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-20-share-links` (extra) | 17 | `app/routes/public.event.tsx`, `app/routes/public.event.ics.ts`, `app/lib/calendar.ts`, `public/preview.png`, `app/routes.ts`, `test/share.test.ts`, `test/live/share-links.ts`, `.cursor/skills/verify-crea/features/share-links.md`, `docs/ui-log/m1-20-share-links.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-21-qr` (extra) | 14 | `package.json`, `package-lock.json`, `app/lib/qr.ts`, `app/routes/org.event.qr.ts`, `app/routes/org.event.tsx`, `app/routes.ts`, `test/qr.test.ts`, `test/live/qr.ts`, `.cursor/skills/verify-crea/features/qr.md`, `docs/ui-log/m1-21-qr.md`, `app/components/` (borrowed or shared parts the page needs), `docs/licenses/` (one file per source copied from) |
| `m1-22-health-and-logs` | 08 | `package.json`, `package-lock.json`, `app/routes/health.ts`, `workers/app.ts`, `app/lib/log.ts`, `app/lib/alerts.ts`, `test/log.test.ts`, `test/alerts.test.ts`, `test/live/health.ts`, `.cursor/skills/verify-crea/features/health.md` |
| `m1-23-restore-drill` | 07 | `docs/runbook.md`, `scripts/ops/export.ts`, `scripts/ops/restore-check.ts`, `test/live/restore.ts` |
| `m1-24-go-live` | 09, 19, 22, 23 | `wrangler.jsonc`, `scripts/smoke.ts`, `docs/runbook.md`, `README.md`, `.cursor/skills/verify-crea/SKILL.md` (a deployed-site section) |

File names follow Cloudflare's React Router scaffold. If the scaffold names a file differently, `m1-01a-scaffold` records the real name here before anything else builds on it. It found none that differ. The scaffold's three tsconfig files are kept: `tsconfig.json` points at `tsconfig.cloudflare.json`, which checks `app/` and `workers/` without Node's types, and at `tsconfig.node.json`, which checks the scripts, the tests (except `test/publish-rule.test.ts` until m1-16), the configs and `verify.ts` with them, and all of `app/` and `workers/` again, because tests import that code. `worker-configuration.d.ts` is made by `wrangler types` inside `npm run typecheck` and is not committed.

### What can run side by side

```
 01a ─┬─ 01b ── 01c ─┬─ 02 ──────────┐
      │              └─ 03 ── 05 ─┬──┴─ 08 ─┬─ 09
      ├─ 06 ──────────────────────┴─ 07 ────┤
      └─ 04 ────────────────────────────────┴─ 10 ── 11 ─┐
                                      04+07 ── 12 ───────┴─ 13 ─┬─ 14 ─┬─ 15 (extra)
                                                                │      ├─ 21 (extra)
                                                                ├─ 16  └──────────┐
                                                                └─ 17 ─┬─ 18 ─────┴─ 19 ─┐
                                                                       └─ 20 (extra)     │
                                         08 ── 22 ─┐                                     │
                                         07 ── 23 ─┴─────────────────────────────── 09 ──┴─ 24
```

- After `m1-01a-scaffold`: 01b, 04 and 06 touch different files and run side by side. After 01b comes 01c, and after 01c, 02 and 03 join them. Both edit `wrangler.jsonc`, so the second of them starts only after the first has merged.
- `m1-12-public-page` runs beside 10 and 11.
- After 13: the lane 14, and the lane 17 then 18, run beside each other. `m1-16-retire-old-server` runs beside both.
- 22 and 23 touch only the health route, the log and scripts. They run beside anything from chunk 4 on.
- The extras are 15 (keyboard), 20 (link preview and calendar file) and 21 (QR code). Nothing depends on any of them, and `m1-24-go-live` does not wait for them. If time runs short they ship after go-live and nothing else moves (R14). Where an extra and another PR edit the same page file, they go one after the other.

Two writers never hold the same file. Each PR is built in its own git worktree, because another tool edits this checkout.

### Review-gated PRs

These change a page a person uses. Wait for the operator's review before merge: 04, 10, 11, 12, 13, 14, 15, 19, 20, 21. The rest merge on checked boxes. `m1-24-go-live` needs the founder present.

## Data the code keeps

D1 tables, final names. WorkOS holds people, passwords, sessions, invites and sign-in limits. Crea holds everything else.

```
 organizations(id, slug unique, name, time_zone, who_may_propose, who_must_approve,
               minimum_lead_time_days, workos_org_id unique, created_at)
 memberships(workos_user_id, organization_id, role, name, created_at)   primary key (user, organization)
 events(id, organization_id, created_by, status, created_at)            id is 16 random characters
 event_revisions(event_id, number, title, starts_at, place, summary,
                 created_by, approved_by, created_at)                    primary key (event, number)
 history(id, event_id, organization_id, who, what, at)
 form_tokens(token, used_at)
```

- `memberships` is Crea's own copy of who is on which team. It is written when a person finishes a WorkOS invite and by the operator commands. Every signed-in request reads it. This is what makes "removed means out on the next click" true without depending on how long a WorkOS token lives, which their docs did not answer.
- `who_must_approve` is `"lead"` or null. Null means filing publishes. A missing value is still rejected (R12).
- `status` is `pending_approval`, `published` or `taken_down`. The public page shows an event only when the status is exactly `published` and a revision has `approved_by` set. Any other value, including one a newer release adds, is not public.
- Addresses: host pages at `/o/<slug>/…`, the public page at `/o/<slug>/e/<event id>`. `/events/<title>` is dropped.
- `rules.ts` is pure: `file(organization, filer, input)` and `approve(event, approver)`. It has no database or request in it.
- Schema changes only add. A release never drops or renames a column in the same step that stops reading it.

## Outside packages

D6 and R5 replace the ban in `docs/plans/finished/PLAN.md` line 81. `m1-01a-scaffold` edits that line to point here. Each package is pinned to an exact version, the lockfile is committed, and every PR's checks run `npm audit --omit=dev`.

| Package | Added in | Why |
| --- | --- | --- |
| `react`, `react-dom`, `react-router`, `isbot` | 01 | The page framework, as Cloudflare's scaffold installs it |
| `@react-router/dev`, `vite`, `@cloudflare/vite-plugin`, `wrangler`, `typescript` | 01 | Build, local runner and deploy. Development only, none ships to the browser. The Workers runtime types come from `wrangler types`, so `@cloudflare/workers-types` is not used |
| `@types/react`, `@types/react-dom`, `@types/node` | 01 | Type-only and development only. React ships no types of its own, so strict TypeScript needs the two React packages to check pages, and `@types/node` types the scripts, tests and Vite config. Cloudflare's scaffold installs all three. Approved by the founder, 3 December 2026 |
| `tailwindcss`, `@tailwindcss/vite` | 04 | Crea Blue is written in Tailwind 4 |
| `@workos-inc/authkit-react-router`, `@workos-inc/node` | not added | Sign-in. In `m1-02-sign-in-proof` the helper ran inside the Worker but did not fit, so `app/lib/auth.ts` calls WorkOS's web API itself and neither is installed. The founder approved this on 5 December 2026, with the change to `STACK.md`'s sign-in row |
| `qrcode-generator` | 21 | QR error-correction maths. No dependencies of its own |
| Sentry's Cloudflare package (one package; exact name and version taken from Sentry's documentation in that PR) | 22 | Error alerts, as `STACK.md` requires |
| `@playwright/test`, `@axe-core/playwright` | 04 | Test-only, never shipped to users. They open pages in a real browser for the design checks and the keyboard check. Listed in `STACK.md` |

Nothing else is added without a new row here and a reason, and nothing outside `STACK.md` without the founder's yes. TypeScript runs in strict mode.

## Checks that every PR runs

A PR is verified when its unit and live boxes are checked, and its perf box where it has one. Perf boxes sit only on PRs that serve a page or a request. Pure rules, scripts and documents have none.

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
- **UI guide.** Every PR that builds or changes a page follows `docs/ui.md`, logs each borrowed part in its own `docs/ui-log/` file, and adds no package without the founder's yes.
- **Perf.** Run the probe on the parent commit first and record the error or the median. Use 10 runs after 1 warmup. Report median, range, error count and what limits it. If the range is wider than the gap to the fail number, the box fails as noise. Fail numbers were chosen before any measurement. Do not lower one in the same PR. Local-runner numbers are looser than `docs/plans/finished/PLAN.md`'s because each request now crosses a real database.
- **On GitHub.** From `m1-01b-deploy` on, `.github/workflows/checks.yml` runs the type check, `npm test`, `npm run live` and `npm audit --omit=dev` on every PR. A PR merges only when that run is green. The repository is private at `origin` and stays private.
- **CodeRabbit** reviews every PR on GitHub, on a 14-day trial from 3 December 2026. Judge each comment on its merits and answer it in the PR. It does not decide what merges. When the trial ends, whether to pay for it is the founder's call.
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
- [ ] `m1-03-batch-proof` merged.

Files
- [ ] Only the files in the dependency table. The proof migration is replaced, not kept.

Change
- [ ] Add the tables in "Data the code keeps" with an index on `events(organization_id, id)` and on `memberships(workos_user_id)`. `store.ts` gets read functions that all take an organization id: `organizationBySlug`, `membership`, `eventsFor`, `eventFor`. Event ids come from `crypto.getRandomValues`. `scripts/dev-seed.ts` fills a local database with two teams (Film Club in New York, Tokyo Makers in Tokyo), one lead and one member each.

Result
- [ ] `npm run dev-seed` prints two teams, four memberships and one pending event per team.

Verification

Unit
- [ ] `eventFor(orgA, idOfEventInOrgB)` returns nothing (H1).
- [ ] Two events created with the same title get different ids (finding 4).
- [ ] 1,000 generated ids are unique and match `[a-z0-9]{16}`.
- [ ] An organization with `who_must_approve` missing is rejected; null is accepted (R12).

Live
- [ ] `test/live/store.ts` seeds a fresh database, restarts the local runner, and reads the same rows back.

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
- [ ] `m1-05-schema` and `m1-06-rules` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] `fileEvent` writes the event, revision 1, a history row and the used form token in one batch. `approveEvent(event, revisionNumber, approver)` writes the status, `approved_by` and a history row in one batch, and refuses when `revisionNumber` is not the latest. A form token that was already used returns the event it made the first time.

Result
- [ ] After a filing that fails on its last statement, the database has no event, no revision and no history row.

Verification

Unit
- [ ] A filing writes exactly one row in each of the three tables, with `created_by` set (H1).
- [ ] A batch forced to fail on the history insert leaves zero rows in all three.
- [ ] The same form token submitted twice yields one event.
- [ ] Approving revision 1 after revision 2 exists is refused.

Live
- [ ] `test/live/store-writes.ts` files, kills the local runner, restarts, and finds one whole event. It then repeats with the runner killed mid-request 20 times and never finds a revision without its event.

## Chunk 3: people

### m1-08-membership-gate

Depends on
- [ ] `m1-02-sign-in-proof` and `m1-05-schema` merged.

Files
- [ ] Only the files in the dependency table. `/whoami` is deleted.

Change
- [ ] `gate.ts` exports one function every `/o/<slug>/…` loader and action calls first. It reads the session cookie, then the `memberships` row for that person and that organization. No cookie: redirect to sign-in. No row: 404, the same page an unknown team gets. The callback copies the person's WorkOS memberships into `memberships`. `POST /sign-out` is already there: `m1-02-sign-in-proof` added it with the founder's yes on 5 December 2026. The top bar shows the real team and person names in place of `Your team` and `Your name`. After sign-in a person lands on their team's page, or a short list when they belong to several.

Result
- [ ] A Film Club lead who types Tokyo Makers' address sees "not found". After the operator removes them, their next click goes to sign-in.

Verification

Unit
- [ ] Gate matrix: lead, member, member of another team, removed member, signed out, each against a team page. Only the first two pass (findings 2, 3).
- [ ] The 404 for "not your team" and for "no such team" are byte-identical.
- [ ] The gate makes no call to WorkOS.

Live
- [ ] `test/live/gate.ts` runs the matrix over HTTP with self-sealed cookies.
- [ ] `test/live/session.ts` signs in, deletes the membership row, and gets a redirect on the next request without restarting anything (finding 3). It also restarts the runner and shows a valid session still works (H2).
- [ ] Skill: `features/sign-in.md` is added and covers sign-in, sign-out and the team gate by driving `gate.ts` and `session.ts`. Its Gotchas say the real WorkOS page is driven only when staging keys are present, and `verify.ts drive sign-in` passes with its evidence kept after cleanup.

Perf
- [ ] Metric: median ms of 10 gated page loads. Baseline: `/whoami` from `m1-02`. Fail number: median above 60.

### m1-09-operator-commands

Depends on
- [ ] `m1-07-store-writes` and `m1-08-membership-gate` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] Four scripts under `scripts/ops/`, each run as `npm run ops -- <command>`: `create-team <name> <slug> <time zone>` creates the WorkOS organization and the D1 row; `invite <slug> <email> <role>` sends a WorkOS invitation, which WorkOS emails and which expires in 7 days; `remove-member <slug> <email>` deletes the D1 row first, then the WorkOS membership; `take-down <slug> <event id>` sets `taken_down` with a history row. Each prints what it did and is safe to run twice.

Result
- [ ] The operator runs two commands and a new person receives an invite, sets a password on WorkOS's page, and lands on their team's empty Events page.

Verification

Unit
- [ ] Each command run twice ends in the same state as once.
- [ ] `remove-member` leaves no `memberships` row even when the WorkOS call fails, and says the WorkOS step needs a retry.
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
| Linear describes itself as designed for speed. How it does that is not on the pages read | Crea's version is measured, not claimed: pages are rendered on the server, every PR has a fail number, there are no spinners, and links prefetch on hover | every PR |
| An inbox collects what needs you | M1 sends no notices, so the Events page is the inbox. A real inbox waits for email in M2 | M2 |
| "Decide and move on" and "simple first, then powerful" (Linear Method) | One primary button per screen. Four fields to propose. No settings page in M1 | 10 to 15 |

Left out on purpose: the command menu (M1 has too few commands to need one), snooze, rules that auto-assign, and optimistic updates (not confirmed, and server-rendered forms are fast enough to prove with numbers first).

### m1-10-events-home

Depends on
- [ ] `m1-04-crea-blue-shell`, `m1-07-store-writes` and `m1-08-membership-gate` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] `/o/<slug>` shows the Events page inside the shell, built in Crea Blue from `DESIGN.md`: rows and hairlines, no cards, sentence case. Sections in order: "Needs your approval" (leads only, hidden when empty), "Your proposals" with each status, "Published". Each row is the title, when, and status. Empty team: "No events yet. Propose the first one." with the New event button. Sign-in lands here (R17).

Result
- [ ] A lead signs in and the first thing on the page is the proposal waiting for them.

Verification

Unit
- [ ] A lead with one pending proposal sees it under "Needs your approval". A member sees no such section.
- [ ] A team with no events renders the empty sentence and one primary button.
- [ ] The page for team A contains no title from team B.

Live
- [ ] `test/live/events-home.ts` seeds two teams and loads the page as each of four people. Pass predicate: each sees only their team's rows, in the section order above.
- [ ] Design: the Events page, with rows and with the empty sentence, passes the design checks at 375 px and 1280 px.
- [ ] Skill: `features/events-home.md` is added, and `verify.ts drive events-home` passes with its evidence kept after cleanup.

Perf
- [ ] Metric: median ms of 10 page loads with 200 events in the team. Baseline: gated page from `m1-08`. Fail number: median above 80.

Operator review
- [ ] The operator has opened the page as a lead and as a member and approved the merge.

### m1-11-propose

Depends on
- [ ] `m1-10-events-home` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] `/o/<slug>/events/new` has title, when, where, summary and one button, labelled "Propose" or "Publish" by the rule. Submitting calls `fileEvent` and lands on `/o/<slug>/events/<id>`, the host view, whose status line reads "Sent to a lead" or "Published". A field error returns the form with what was typed and one message per field.

Result
- [ ] A member fills four fields, presses Propose, and sees their event with "Sent to a lead".

Verification

Unit
- [ ] A lead's filing lands as published; a member's as pending (finding 1).
- [ ] Filing "Winter screening" twice makes two events with two addresses (finding 4).
- [ ] The same form submitted twice with one token makes one event.
- [ ] An empty title returns 400, the form, the other three typed values, and a `role="alert"` message.

Live
- [ ] `test/live/propose.ts` (finding 9; this is the `live-file` script `docs/plans/finished/PLAN-login.md` named) signs in as a member with a self-sealed cookie, files an event, and reads it back on the host view and in the lead's "Needs your approval".
- [ ] Design: the New event form, the form with field errors, and the host view pass the design checks at 375 px and 1280 px.
- [ ] Skill: `features/propose.md` is added, and `verify.ts drive propose` passes with its evidence kept after cleanup.

Perf
- [ ] Metric: median ms of 10 sequences of one POST and the followed GET. Baseline: the same sequence against `src/server.js`. Fail number: median above 150.

Operator review
- [ ] The operator has proposed an event in the browser and approved the merge.

### m1-12-public-page

Depends on
- [ ] `m1-04-crea-blue-shell` and `m1-07-store-writes` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] `/o/<slug>/e/<id>` needs no session and is designed at 375 px first. It shows, in order: event name, when and where, summary, hosting organization. It reads the latest approved revision only when `isPublic` is true. Anything else answers 404 with "This event is not available." It has no host controls.

Result
- [ ] A guest with no account opens a published event's link on a phone and sees its name, time and place without scrolling.

Verification

Unit
- [ ] Published: 200 with the five guest fields. Pending, taken down, unknown status, unknown id, right id under the wrong team: 404, and the body does not contain the title.
- [ ] A title of `<script>alert(1)</script>` appears escaped.
- [ ] The page is the same with and without a session cookie.

Live
- [ ] `test/live/public-page.ts` requests a pending event (404), approves it through the store, requests again (200 with the five fields).
- [ ] Design: the public page and the "not available" page pass the design checks at 375 px and 1280 px.
- [ ] Skill: `features/public-page.md` is added, and `verify.ts drive public-page` passes with its evidence kept after cleanup.

Perf
- [ ] Metric: median ms of 10 `GET` of a published page. This is the whole guest wait. Baseline: `node test/live-public.js --bench` on the parent. Fail number: median above 60.

Operator review
- [ ] The operator has opened the page on a phone and approved the merge.

### m1-13-approve

Depends on
- [ ] `m1-11-propose` and `m1-12-public-page` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] The host view shows, in order: status line, the details as guests will see them, and for a lead of this team one Approve button that carries the revision number shown. `POST /o/<slug>/events/<id>/approve` calls `approveEvent` and redirects to the public page. If the revision changed, the lead sees the event again with "This changed since you opened it." Add `test/isolation.test.ts`: every signed-in route in the app, tried with another team's session.

Result
- [ ] A lead presses Approve and lands on the public page. A lead of another team who posts to the same address gets "not found" and nothing changes.

Verification

Unit
- [ ] The isolation test reads the route list from `app/routes.ts`, so a route added later is covered without editing the test. Every route answers 404 to the other team's lead and redirects a removed member (findings 2, 3). This is the test to trust.
- [ ] A member sees no Approve button, and their POST is refused.
- [ ] A second approve redirects to the same public page and writes no second history row.
- [ ] A stale revision number is refused with the message above.

Live
- [ ] `test/live/approve.ts`: member proposes, lead approves, a guest request with no cookie gets 200. Then the other team's lead posts the approve address for a second pending event and that event stays pending.
- [ ] Design: the host view with the Approve button and with the "changed" message passes the design checks at 375 px and 1280 px.
- [ ] Skill: `features/approve.md` is added, and `verify.ts drive approve` passes with its evidence kept after cleanup.

Perf
- [ ] Metric: median ms of 10 sequences of one approve POST and the followed public GET. This is the whole lead wait. Baseline: `node test/live-approval.js --bench` on the parent. Fail number: median above 150.

Operator review
- [ ] The operator has approved an event in the browser and approved the merge.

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

Perf
- [ ] Metric: median ms of 10 host-view loads for an event with 50 history rows. Baseline: host view from `m1-13`. Fail number: median above 80.

Operator review
- [ ] The operator has read an event's history in the browser and approved the merge.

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

Perf
- [ ] Metric: compressed bytes of script on the Events page. Baseline: the number on `m1-14`. Fail number: more than 5 KB added.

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
- [ ] The repository holds one app. `grep -r "4317\|winter-screening\|America/New_York" app test scripts` prints nothing.

Verification

Unit
- [ ] `npm test` exits 0 with no `.js` test file left.
- [ ] The PR notes hold a two-column table: each retired test, and the new test that covers the same behaviour or the rule that replaced it (H4).

Live
- [ ] `npm run live` passes twice at once.
- [ ] `node src/server.js` fails with "cannot find module".
- [ ] Skill: `verify.ts features` lists only new-app features, each one's `drive` passes, and `grep -r "4317\|verify.mjs\|seed.json" .cursor/skills/verify-crea` prints nothing.

## Chunk 5: any organization

### m1-17-time-zones

Depends on
- [ ] `m1-13-approve` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] `time.ts` turns a typed local date and time plus the team's zone into an instant, using the platform's `Intl` and no package. A local time that does not exist (clocks go forward) or happens twice (clocks go back) returns the form with a message. Every page shows times in the team's zone with the zone named, for example "7:00 PM Eastern Time" (R17). The New event form names the zone beside the field.

Result
- [ ] Film Club's event reads "7:00 PM Eastern Time" and Tokyo Makers' reads "7:00 PM Japan Standard Time", each stored as the right instant.

Verification

Unit
- [ ] 19:00 on 20 December 2026 in `America/New_York` is `2026-12-21T00:00:00Z`. The same wall time in `Asia/Tokyo` is `2026-12-20T10:00:00Z` (finding 6).
- [ ] 02:30 on 14 March 2027 in New York is rejected as not existing. 01:30 on 7 November 2027 is rejected as happening twice.
- [ ] `create-team` refuses a zone the platform does not know.
- [ ] No source file contains a zone name outside tests and the dev seed.

Live
- [ ] `test/live/time-zones.ts` files one event per team at the same wall time and reads both public pages. Pass predicate: each page names its own zone and the two `datetime` attributes differ by 14 hours.
- [ ] Skill: `features/time-zones.md` is added, and `verify.ts drive time-zones` passes with its evidence kept after cleanup.

### m1-18-any-text

Depends on
- [ ] `m1-17-time-zones` merged.

Files
- [ ] Only the files in the dependency table.

Change
- [ ] Limits counted in characters as a person sees them: title 200, place 200, summary 5,000 (R11). Over a field limit: the form returns with everything typed and a message on that field. Over 64 KB for the whole request: a styled page saying the form was too long. People's text is rendered through `UserText`, which sets `dir="auto"` so right-to-left scripts display correctly (R17). The type stack falls back to the device's fonts.

Result
- [ ] An event titled "冬の上映会", one titled "Зимний показ" and one titled "عرض الشتاء" each save and show correctly, the Arabic one right to left.

Verification

Unit
- [ ] The three titles above and "Café ☕ night" are accepted and stored unchanged (finding 5).
- [ ] A 460-character Japanese summary is accepted. It is over 1,300 bytes and under the limit.
- [ ] A 5,001-character summary returns the form containing all 5,001 characters and the other three fields.
- [ ] A 65 KB body returns 413 with the shell around it.
- [ ] A title that is only spaces or only control characters is rejected.

Live
- [ ] `test/live/any-text.ts` files the three titles and reads each public page. Pass predicate: the title appears byte-for-byte and the Arabic heading carries `dir="auto"`.
- [ ] Skill: `features/any-text.md` is added, and `verify.ts drive any-text` passes with its evidence kept after cleanup.

## Chunk 6, second part

### m1-19-closing-pages

Depends on
- [ ] `m1-14-history` and `m1-18-any-text` merged.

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

Perf
- [ ] Metric: median ms from request to first paint of the public page on a throttled phone profile. Baseline: the same probe on `m1-12`. Fail number: above 1,000.

Operator review
- [ ] The operator has opened a mistyped address on a phone and a laptop and approved the merge.

## Chunk 7: share and launch

### m1-20-share-links (share extra)

Depends on
- [ ] `m1-17-time-zones` merged. This PR waits if time runs short.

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

Perf
- [ ] Metric: median ms of 10 `GET` of the public page. Baseline: the parent. Fail number: more than 5 above the baseline.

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

Perf
- [ ] Metric: median ms of 10 host-view loads. Baseline: the parent. Fail number: more than 5 above the baseline. A miss means the QR is built per view.

Operator review
- [ ] The operator has scanned a downloaded code and approved the merge.

### m1-22-health-and-logs

Depends on
- [ ] `m1-08-membership-gate` merged. The founder has a Sentry account and has put its key into Doppler configs `stg` and `prd`.

Files
- [ ] Only the files in the dependency table. Adds Sentry's Cloudflare package at an exact version.

Change
- [ ] `/health` also runs one read against D1 and reports `database: "ok"` or answers 503. Every request writes one JSON log line: path with event ids kept and nothing else personal, status, ms taken, organization, member id. Never a cookie, token, email or form text. A failed save logs the reason. Unhandled errors go to Sentry through `alerts.ts`, which strips the request body, cookies, headers and any person's name or email before sending, and sends only the path, status, release and organization id (`STACK.md` hard limit 4). The Sentry key lives in Doppler and reaches the Worker as a Cloudflare secret pushed by `scripts/ops/push-secrets.ts`.

Result
- [ ] With the database unbound, `/health` answers 503. A normal page view leaves exactly one log line. A page that throws shows the plain error page and the founder gets a Sentry alert.

Verification

Unit
- [ ] The log line for a sign-in callback and for a form post contains none of: the cookie value, the code parameter, the email, the title typed.
- [ ] Health with a failing database read is 503 and names the database.
- [ ] The object `alerts.ts` would send for an error raised during a form post contains none of: the email, the member's name, the cookie, the title typed.
- [ ] With no Sentry key set, the app runs and logs that alerts are off.

Live
- [ ] `test/live/health.ts` loads three pages and reads three log lines from the local runner's output.
- [ ] Skill: `features/health.md` gains the database report and the 503 case, and `verify.ts doctor` now fails when the database is unreachable.
- [ ] On the preview, `wrangler tail` shows one line per request.
- [ ] A route made to throw on the preview produces one Sentry event within a minute, and the event holds no email, name, cookie or form text.

Perf
- [ ] Metric: median ms of 10 `GET /health`. Baseline: `m1-01a`. Fail number: median above 60.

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
- [ ] `m1-09`, `m1-19`, `m1-22` and `m1-23` merged. The extras (15, 20, 21) are not required. The founder has bought the web address through Cloudflare, and the WorkOS production environment exists. Its keys and a cookie password are in Doppler config `prd`. The sign-in page stays on WorkOS's free address.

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
- [ ] Metric: median ms of 10 `GET` of a public page from the founder's machine to the real address. Baseline: the same against the `workers.dev` address. Fail number: median above 400.

Operator review
- [ ] The founder has watched the outside person finish and confirmed M1 is live.

## Mapping: every M1 requirement and finding to a PR

### Ledger rows

In these tables "01" means `m1-01a-scaffold`, `m1-01b-deploy` and `m1-01c-https-redirect` together. The public address, GitHub Actions and previews are 01b; the move from `http://` to HTTPS is 01c; everything else under 01 is 01a.

| Row | What it requires | PRs |
| --- | --- | --- |
| H1 | Ids not from titles, addresses scoped to the team, session checked against membership every request, author on every record | 05 (ids, scoping), 07 (author), 08 (membership check), 11, 12, 13 (isolation test) |
| H2 | Safe at a public address: HTTPS, `Secure` cookie, sign-in limits, sessions survive a restart, health check, backups | 01b (public address), 01c (HTTPS), 02 (cookie, limits recorded), 08 (survives restart), 22 (health), 23 (backups), 24 (all on production) |
| H3 | Time zone per team, titles in any script, larger form limit that returns what was typed | 17, 18 |
| H4 | Checks run in parallel, missing live scripts exist, old-rule tests rewritten, M0 status corrected | 01 (port per run), 03 (database per run), 02 and 11 (the two scripts), 06 (lead rule test), 16 (old tests retired, plans marked) |
| E1 | Link preview, QR code, add-to-calendar file | 20, 21 |
| R2 | One account per person, a role per team | 05 (`memberships`), 08 |
| R3 | The operator creates teams and invites people | 09. One change from the row's wording: WorkOS emails the invite, as R19 says |
| R5 | Approved package list and the rule for adding | "Outside packages" above, 01, 21 |
| R11 | 200, 200, 5,000 characters and 64 KB; health reports the store; data-changing live scripts run on a throwaway copy; read-only smoke check | 18, 22, 01 and 03, 24 |
| R12 | Finding 1 fixed; `docs/plans/finished/PLAN.md` line 81; `npm run live` in per-PR checks; missing `whoMustApprove` rejected | 06, 01, 01, 05 |
| R17 | Events is home; QR on the host's share panel; zone named; one fixed preview image; fonts served by Crea; text direction | 10, 21, 17, 20, 04, 18 |
| Verification skill (founder's question, 3 December) | A working skill for the new app at every step, old parts removed only when the old server goes | 01a (new skill, health), each feature PR's Skill box (08 to 15, 17 to 21), 22 and 24 (updates), 16 (old parts deleted) |
| Design review passes 1 to 7 | Crea Blue on every page, phone and laptop, accessibility | 04 (tokens and the shared check), each page PR's Design box (10 to 14, 20, 21), 19 (closing pages and the all-pages scan) |
| R19 | Cloudflare Workers and D1, WorkOS | 01, 02, 03, and every PR after |
| `STACK.md` | Framework recorded; GitHub Actions on every PR; preview deployments as the test copy; Sentry; Cloudflare health checks; strict TypeScript | 01a (framework, strict), 01b (Actions, previews), 04 (Playwright), 22 (Sentry), 24 (health checks) |

Also covered though not asked for: R14 (20 and 21 are the extras that wait, and the founder added 15 to them on 3 December), R16 (04).

### The nine verified findings

| # | Finding | Test written first in | Closed in |
| --- | --- | --- | --- |
| 1 | A lead's own event stays pending | 06 | 06, 11 |
| 2 | A lead of one team can approve another team's event | 06 | 08, 13 |
| 3 | A removed member keeps access | 08 | 08, 09 |
| 4 | Two events with one title collide | 05 | 05, 11 |
| 5 | Titles in Japanese, Cyrillic and Arabic are rejected | 18 | 18 |
| 6 | Every time is stamped New York | 17 | 17 |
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

Requests, several open proposed changes on one event, conflicts between them, and the team calendar were decided on 5 December 2026 (see the product plan). None of them is in M1. M1 keeps one line of revisions per event; the plan that builds proposed changes extends `event_revisions`.

## Summary for Alex

### What a PR is

A PR (pull request) is one small bundle of code changes with its tests, proposed for merging into the main code and reviewed before it lands. M1 is 26 of them. Each line below says what code gets written and what you can see when it is done.

### The 26 PRs, one line each

Foundation
- **1a. Scaffold.** Code: a new, empty Crea app in TypeScript and React Router, with a health address, the test runner, and a fresh version of the verification skill agents use to prove the app works. You see: it answers "ok" on this laptop.
- **1b. Deploy.** Code: the settings that put that app on Cloudflare and make GitHub run the checks on every PR. You see: "ok" at a real Cloudflare address, and a green tick on each PR.
- **1c. HTTPS only.** Code: a check in front of every page that sends a visit typed with `http://` to the secure `https://` address. You see: Crea never shows a page over an unsecured connection.
- **2. Sign-in proof.** Code: the connection to WorkOS and the sign-in cookie. You see: you sign in and the page shows your email.
- **3. Database proof.** Code: the database connection and a test that breaks a write on purpose. You see: a write that fails halfway leaves nothing behind.
- **4. Crea Blue shell.** Code: colours, fonts, the top bar, and the automatic design check every later page must pass. You see: a blank page that already looks like Crea.

Data
- **5. Tables.** Code: the database tables for teams, members, events, versions and history. You see: two sample teams and their events stored.
- **6. Rules.** Code: the rules for who can publish and approve, rewritten and tested. You see: a lead's own event publishes at once, which is wrong today.
- **7. Safe saving.** Code: the functions that save an event and its history in one step. You see: nothing is ever half-saved, and a double click makes one event.

People
- **8. Team gate.** Code: the check, run on every click, that you belong to the team you are looking at. You see: your team and no other; a removed person is out on their next click.
- **9. Your commands.** Code: four small scripts. You see: you create a team, invite someone, remove someone, take a page down.

The host loop (each page is built in Crea Blue from the start)
- **10. Events page.** Code: the home page for a team. You see: what needs approval, your proposals, what is published.
- **11. Propose.** Code: the New event form and the event's page for hosts. You see: four fields, one button, the event exists.
- **12. Public page.** Code: the page guests open. You see: a published event on your phone, with no account.
- **13. Approve.** Code: the Approve button, plus a test that tries every page as the wrong team. You see: a lead approves; another team's lead cannot.
- **14. History.** Code: the list of who did what on each event. You see: "Sam proposed this, 2 hours ago".
- **15. Keyboard (extra).** Code: shortcuts adapted from Linear. You see: approve an event without the mouse. Waits if time is short.
- **16. Remove the old server.** Code: the prototype server and its tests are deleted, and the README is rewritten. You see: one app in the repository, not two.

Any organization
- **17. Time zones.** Code: time handling per team. You see: a New York team and a Tokyo team each see their own times.
- **18. Any language, any length.** Code: text handling and form limits. You see: Japanese, Russian and Arabic titles work, and a too-long form gives your text back.

Finishing the look
- **19. Closing pages.** Code: the not-found and error pages, and one scan that checks every page's design. You see: a mistyped address looks like Crea.

Share and launch
- **20. Link preview and calendar (extra).** Code: preview tags and a calendar file. You see: a pasted link shows a preview; "Add to calendar" works. Waits if time is short.
- **21. QR code (extra).** Code: a QR image for each event. You see: download it and scan it. Waits if time is short.
- **22. Health, logs and alerts.** Code: a fuller health check, a log line per request, Sentry. You see: an alert when something breaks.
- **23. Restore drill.** Code: backup scripts and a written runbook. You see: a deleted event brought back by following the steps.
- **24. Go live.** Code: the web address and production settings. You see: Crea at its own address, and an outside person files an event while you watch.

Each PR that adds something you can see also teaches the verification skill how to prove it, so any agent can re-check the whole product later. Three or four PRs can be built at the same time for most of the way. Ten change a page you use, and each waits for you to look at it once before it merges: 4, 10, 11, 12, 13, 14, 15, 19, 20, 21. You do not review any page twice, because there is no separate restyle step.

### Decisions already made

- **React Router, not Next.js.** Cloudflare's own documentation now steers new Next.js apps to a beta tool. React Router is the option Cloudflare builds and documents itself, and WorkOS supports it. Your Crea Blue components and styles carry over; a few Next.js-only pieces get swapped, which costs hours.
- **Your answers of 3 December are in the plan.** The sign-in page stays on WorkOS's free address. Free plans everywhere to start. Playwright is approved for tests. CodeRabbit reviews each PR during its trial. The web address waits until go-live.

### What you need to do, and when

| When | What | Time |
| --- | --- | --- |
| Before PR 1b | Setup step 1: Cloudflare login. Approve one login prompt in your browser. You may also be asked to connect the GitHub repository in Cloudflare's dashboard, if previews need it | 10 minutes |
| Before PR 2 | Setup step 2: in Doppler, make sure configs `dev` and `stg` both hold the WorkOS staging keys and a cookie password. `dev` already has the two keys. The keys never go in a file or in GitHub | 10 minutes |
| After PR 2 | Delete the old `.dev.vars` file from your Crea folder. While it exists, the app reads it instead of Doppler | 1 minute |
| During | Look at each of the ten page PRs when it is ready, on your phone and laptop | 5 to 10 minutes each |
| Before PR 22 | Create the Sentry account and put its key into Doppler configs `stg` and `prd`. The free plan is enough | 10 minutes |
| Around 17 December | CodeRabbit's trial ends. Decide whether to pay for it or drop it | 5 minutes |
| Before PR 24 | Choose and buy the web address through Cloudflare, usually $10 to $15 a year | 15 minutes |
| Before PR 24 | Create the WorkOS production environment and put its keys and a cookie password into Doppler config `prd` | 10 minutes |
| At PR 24 | Find one person outside Crea to propose a real event while you watch | 30 minutes |

### Things to know about cost and risk

1. **Free plan and backups.** Cloudflare's free plan keeps 7 days of database history to restore from. The paid plan, $5 a month, keeps 30. Staying free, the runbook adds a weekly manual copy. Worth moving to paid once real teams depend on Crea.
2. **Invite emails.** WorkOS sends the invite email itself, so the first email a team sees comes from WorkOS's sender, not Crea's.
3. **One real risk.** WorkOS does not document running inside Cloudflare. PR 2 exists to find out in the first days. If its helper does not work, the fallback costs about a day and changes nothing you would see.
4. **Uptime alerts.** Cloudflare's health checks may need a paid plan on the web address. If so, you will be asked before anything is switched on.
5. **Time.** 26 small PRs is roughly three weeks of Claude Code sessions with some running side by side. That fits a March or April pitch with room to spare. If time gets short, PRs 15, 20 and 21 wait and nothing else moves.

### Where this stands

You approved this plan on 3 December 2026, subject to the review fixes now folded in. PR 1a needs nothing from you. Your two setup steps, the Cloudflare login and the WorkOS staging keys, are needed before PRs 1b and 2. Building starts when you say go.
