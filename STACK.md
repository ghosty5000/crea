# Crea tech stack

Decided by the founder on 3 December 2026. This file is the rule for every person and agent working in this repository. The reasons are in `docs/designs/crea-team-hosting-platform.md` (ledger row R19 and the section "Change of 3 December 2026").

## The rule

Use only what is listed under "In use" and "Planned". Nothing outside this file goes into Crea without the founder's yes.

If a task seems to need something that is not listed, stop and ask. Do not add it and explain afterwards.

## In use from M1

| Job | Use this | Do not use |
|---|---|---|
| Language | TypeScript, strict mode | Plain JavaScript for new code, any other language |
| Pages | React, rendered on the server first | Vue, Svelte, Angular, HTMX, hand-built HTML strings for new pages |
| Framework on React | React Router, on Cloudflare's Vite plugin. Chosen in `m1-01a-scaffold`; the reasons are in `PLAN-m1.md`, "Framework decision". | Next.js, or a second framework beside React Router |
| Styling and parts | Tailwind with the Crea Blue tokens in `app/app.css` (see `DESIGN.md`). Parts and techniques may be copied as source code from shadcn/ui, React Bits, 21st.dev (only parts whose own licence allows it), Animate UI, Cult UI, Animata and Magic UI, restyled to Crea Blue and logged as `docs/ui.md` says. Aceternity UI is for reference only. | Other CSS frameworks; a component library installed as a package or set up with its own init; any part that keeps its library's look (its colours, type, corners, shadows or signature effects); inline colour values that are not tokens |
| Where it runs | Cloudflare Workers | Fly.io, Vercel, Netlify, Render, AWS, any always-on server |
| Database | Cloudflare D1 | Supabase, Postgres, MongoDB, Firebase, files on disk, `node:sqlite` |
| Sign-in, sessions, invites, password reset, sign-in limits | WorkOS. It owns passwords, email confirmation, invites and sign-in limits. Crea may lock its own session cookie, only in `app/lib/auth.ts`, for at most 7 days, and every change to that file needs outside review (the founder's yes, 5 December 2026). | Hand-written passwords, session code anywhere but `app/lib/auth.ts`, Clerk, Auth0, Supabase Auth, Auth.js |
| QR codes | `qrcode-generator` | Other QR packages |
| Deploy tool | `wrangler` | Other deploy tools |
| Browser tests (test-only, never shipped to users) | `@playwright/test` and `@axe-core/playwright` | Cypress, Selenium, other browser test tools |
| Lint (development only, never shipped to users) | `oxlint`, with Crea's own rules in `scripts/lint/crea.ts` (the founder's yes with #24) | ESLint, Biome, other linters |
| Mutation tests (test-only, never shipped to users) | Stryker (`@stryker-mutator/core`). It changes the code on purpose and checks that a test notices (the founder's yes, 9 December 2026). Not installed until a PR in the plan needs it | Other mutation-test packages |
| Property tests (test-only, never shipped to users) | `fast-check`. It makes up thousands of cases and checks that a rule holds for every one (the founder's yes, 9 December 2026) | Other property-test packages |
| Code backup and checks on every PR | GitHub, private repository, GitHub Actions, on the GitHub Pro plan (the founder's yes, 4 December 2026) so GitHub can block merges into `main` | A public repository |
| Error alerts | Sentry | Other error trackers |
| Uptime check | Cloudflare health checks | Paid monitoring services |
| Test copy of the site | Cloudflare preview deployments | A second hosting account |
| Web address | Bought and managed through Cloudflare | Other registrars |
| Secrets (keys, tokens) | Doppler, project `crea`. Config `dev` is for this machine, `stg` for the test copies and `prd` for the live site. Local runs get the keys through `doppler run`. Deployed and preview Workers get them as Cloudflare secrets pushed from Doppler. | Keys in code, in this repository, in chat, or in GitHub, and plain-text key files kept on one machine, such as `.dev.vars` or `.env` |

Cost rule: free plans first. The WorkOS sign-in page stays on WorkOS's free address for now. Moving to a paid plan anywhere needs the founder's yes.

Code review: CodeRabbit reviews every PR on GitHub (14-day trial from 3 December 2026). Judge each of its comments on its merits. `.coderabbit.yaml` makes it review closely, with extra checks on `app/`, `workers/` and `migrations/`, and turns on automatic approval: a PR shows "Changes requested" from CodeRabbit while a finding is open, and CodeRabbit approves once its threads are resolved. The PR's author cannot use the top-level `@coderabbitai approve` or `@coderabbitai resolve` commands on their own PR. A reply in a thread or another reviewer can still resolve findings, so the rule below still applies to every finding. Its approval alone does not prove each finding was handled, so the merge rule checks that too. A PR merges only when every check is green, CodeRabbit shows Approved, and every finding, whether in a thread or only in CodeRabbit's review summary (such as a nitpick or an outside-diff comment), is fixed or answered in the PR with a reason, and no conversation is left unresolved. GitHub enforces part of this on `main`, for everyone including the founder: the `checks`, `Workers Builds: crea` and `CodeRabbit` checks must pass, the branch must be up to date with `main`, and every conversation must be resolved. A "Changes requested" from CodeRabbit blocks the merge until CodeRabbit approves. GitHub counts a skipped CodeRabbit review as passing, so when CodeRabbit skips one, ask for a review with `@coderabbitai review` and wait for it. The trial ends on 17 December 2026. On 9 December 2026 the founder decided that Codex replaces CodeRabbit then. Codex already reviews every PR against "Code Review Rules" in `AGENTS.md`. Until the founder swaps GitHub's required `CodeRabbit` check for Codex's, which only he can do, the rule above stands as written. Codex does not post an approval the way CodeRabbit does, so after the swap Codex's part of the rule is a green `review-gate / codex` check: Codex has reviewed the PR's latest commit and no finding of its is left open. The PR that makes the swap rewrites this paragraph to say so in full. When Codex skips a review, ask for one with the PR comment `@codex review` and wait for it.

Nobody checks their own work: the model that wrote a PR never reviews it, and its proof comes from tests and a different reviewer.

Rule files: a PR that changes a protected rule file needs the founder's `founder-approved` label on its final commit. "Protected rule files" in `AGENTS.md` lists them. Agents never add that label.


## Planned, not built yet

Do not add these before their milestone. When their milestone comes, use these and not an alternative.

| Job | Use this | From |
|---|---|---|
| Payments | Stripe | M2 |
| Email that is not sign-in (event notices, messages to attendees) | Resend | M2 |
| Images and flyers | Cloudflare R2 | M2 |
| AI assistant interface | `@modelcontextprotocol/sdk` | M2 |
| Blocking bots on public forms such as RSVP | Cloudflare Turnstile | M2 |
| Visitor counts | Cloudflare Web Analytics | M2 or later |
| Scheduled jobs (reminders, clean-up) | Cloudflare Cron Triggers | M3 |

## Hard limits

1. No AI model runs inside Crea. Outside assistants connect through the MCP interface only.
2. No new outside package unless the milestone plan names it with a reason. Pin the exact version and commit the lockfile.
3. No second database, second sign-in system or second host, not even "temporarily".
4. No service that stores Crea's user data other than Cloudflare, WorkOS, Stripe, Resend and Sentry. Do not send personal data to Sentry.
5. Every record belongs to one organization. Every signed-in request checks the person's current membership in that organization. No vendor does this for us.
6. Only a published event's latest approved version is ever public.
7. The repository stays private.

## Accounts

The founder owns every account. Agents never create accounts, enter passwords or create keys. Cloudflare and WorkOS start on the founder's personal logins and move to business logins later.

## Changing this file

Only the founder changes what is allowed. An agent may edit this file for one reason: to record the framework choice from the first M1 PR, or a change the founder has approved in words.
