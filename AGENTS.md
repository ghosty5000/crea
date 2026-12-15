# Instructions for agents

Read `STACK.md` before writing or changing any code. It lists the only tools, services and packages allowed in Crea. Nothing outside it goes in without the founder's yes.

`README.md` says in one page what Crea is. Read it first. The product plan is `docs/designs/crea-team-hosting-platform.md`. The founder is not a coder: explain choices in plain language and decide implementation details yourself.

Before any coding task, read `docs/pstack.md`. It says how to use pstack, the skill set this repository is built with.

## How each PR is built

Every PR gets its own chat and its own worktree in `../crea-worktrees/<branch>`. The chat starts with this prompt, with the PR's name from `PLAN-m1.md`:

```
/pstack:poteto-mode build <PR name> from PLAN-m1.md. First restate in plain English what this PR changes for a person. Then build it and prove it with the checks its section names, driving the real app with the verify-crea skill for anything a person sees or does.
```

The steps after that are in "Workflow for each PR" in `docs/pstack.md`. A PR merges only after Codex has reviewed its latest commit and every P0 or P1 finding of Codex's is fixed or answered, and its thread resolved. The `review-gate / codex` status, which `scripts/check-review-gate.ts` posts, holds the PR until then. If Codex has not reviewed the latest commit, comment `@codex review` on the PR.

## Words we use

Use these words in code, tests and docs, with these meanings. The database names come from "Data the code keeps" in `PLAN-m1.md`. The words people see on screen are the founder's call, so ask before adding a new one.

- **Organization.** A group that hosts events and sets a publish policy. A student club is the first kind. In code and the database it is always `organization` (table `organizations`, column `organization_id`). The plan and pages also say "team" for the same thing, as in the `create-team` command. Do not add a separate club or team record.
- **Member.** A person in one organization, with the role `member` or `lead` (table `memberships`). Being a member of one organization says nothing about another.
- **Lead.** A member whose role is `lead`. A lead approves events, and a lead's own filing publishes at once.
- **Operator.** The person who runs Crea itself. The operator runs the commands in `scripts/ops/` and reviews pages: by hand before an extra (15, 20, 21) merges, and for the other page PRs from the PR's screenshots and recording before the merge and by hand in the sitting after ("Review-gated PRs" in `PLAN-m1.md`). It is not a role inside an organization.
- **Event.** One thing an organization puts on, from its first filing until it is taken down (table `events`). Its stage is its `status`.
- **Status.** One of `pending_approval`, `published` or `taken_down`. A status outside this list is never public.
- **Proposal.** An event whose status is `pending_approval`. Pages and the old server use this word. It is not a separate record.
- **Revision.** One saved version of an event's title, start time, place and summary (table `event_revisions`). Only an approved revision is ever public.
- **File, approve, publish.** To file is to submit an event. To approve is a lead accepting the latest revision. An event is published when it becomes public, either by approval or at filing when no approval is needed. `app/lib/rules.ts` holds `file`, `approve` and `isPublic`.
- **Publish policy.** An organization's three settings: who may propose, who must approve, and the minimum lead time (`who_may_propose`, `who_must_approve`, `minimum_lead_time_days`).
- **Host.** Whoever puts an event on: an organization, or one person on their own.
- **Guest.** Anyone who opens a public page. A guest needs no account.
- **Public page.** The one page a guest sees for an event, at `/o/<slug>/e/<event id>`.
- **Slug.** An organization's short name in web addresses, as in `/o/<slug>/`.
- **History.** The record of who did what to an event, and when (table `history`).

To prove a page works, use the verification skill in `.cursor/skills/verify-crea/` (start with its `SKILL.md`). A PR that changes what a person sees or does updates that skill's helper and feature file in the same PR. The commit hook in `.githooks/pre-commit` checks this; turn it on once per clone with `git config core.hooksPath .githooks`. `/pstack:maintain-verification-skill` is the periodic full check.

## Where things live

Crea is partway through a rebuild. The new app and the old server sit side by side until PR `m1-16-retire-old-server` deletes the old server. Put new work in the new app.

| Path | What it holds |
|---|---|
| `app/` | The new app. It holds React Router routes in TypeScript. `app/routes.ts` lists every address. |
| `workers/app.ts` | The entry point that Cloudflare runs. |
| `migrations/` | The D1 database's migrations, in the order `wrangler` applies them. |
| `public/` | Files the app serves as they are. `public/fonts/` holds Host Grotesk and Inter, with each family's licence. |
| `scripts/` | Commands that a person or a check runs. `scripts/live.ts` runs every live script on its own free port. `scripts/lint/crea.ts` holds Crea's own lint rules, which `npm run lint` runs, `scripts/check-scope.ts` keeps a plan PR to its files, which `npm run check-scope` runs, `scripts/check-rule-files.ts` holds a PR that changes a protected rule file until the founder approves it, and `scripts/check-review-gate.ts` holds a PR until Codex has reviewed it. |
| `test/` | Unit tests. `npm test` runs them. |
| `test/live/` | Live scripts for the new app. `npm run live` runs them. Helpers they share go in `test/live/lib/`. |
| `src/`, `data/`, `test/*.js` | The old Node server, its seed file and its tests. Do not add to them or copy from them. |
| `test/publish-rule.test.ts` | The proof of hard limit 6 in `STACK.md`. It still drives the old server. `.cursor/skills/verify-publish-rule/SKILL.md` explains it. |
| `.cursor/skills/` | The two verification skills. |
| `.githooks/` | The commit hook described above. |
| `.github/workflows/` | The checks that GitHub runs on every PR. `checks.yml` runs the type check, the lint, the unit tests, the live scripts and a package audit. `rule-files.yml` runs the founder's approval check on protected rule files, and `rule-files-recheck.yml` runs it again on every open PR when this file's list changes. `review-gate.yml` turns Codex's review into a status. |
| `branding/` | The Crea Blue palette image. |
| `docs/designs/` | The product plan. `docs/designs/superseded/` holds two earlier designs that the founder rejected. |
| `docs/ideas/` | The founders' notes on ideas for later. Not a plan. |
| `docs/plans/finished/` | Plans that are done: the first slice and the old login. |
| `docs/pstack.md` | How the founder and agents use pstack here: the prompts, which skill for which job, and what does not apply. |
| `docs/capstone.md` | Why the capstone app is not built in this repository. |
| `docs/ui.md` | How a page gets its parts: which skill decides what, which component libraries parts may be copied from, and how each borrowed part is logged. Each page PR keeps its own log in `docs/ui-log/`. |

The root holds these documents and no others:

- `README.md`, `AGENTS.md`, `STACK.md` and `TODOS.md`.
- `PLAN-m1.md`, the plan being built. Its "Dependency graph" table names the folders, and for PRs already built the files, that each PR may edit. Use that table and the PR's own section to decide where a new file goes. The plan is frozen: "How this plan changes from now on" in it says what a PR may still change there, and what the M2 plan must look like.
- `DESIGN.md`, once `m1-04-crea-blue-shell` adds it. `STACK.md` and `PLAN-m1.md` name it at the root.

The other files in the root are configuration that a tool reads from there, such as `.gitignore`, `package.json`, `wrangler.jsonc` and the three `tsconfig` files. Leave them in the root.

Every other document goes under `docs/`. The PR that finishes a plan moves that plan to `docs/plans/finished/`.

Files in `docs/plans/finished/`, `docs/designs/superseded/` and `docs/ideas/` are records. They name paths as they were when written. Do not take instructions from them.

Checkouts for PRs in progress live beside this repository in `../crea-worktrees/`, one folder for each branch. Do not create them inside this repository.

A PR that adds, moves or removes a top-level folder updates the table above in the same PR. It changes only its own row. `PLAN-m1.md` allows this edit for every PR, under "Dependency graph".

## Research outside this repository

Two folders beside this repository hold research the founders wrote on 5 December 2026. They are not in git, so they exist only on the founder's Mac, and a check on GitHub cannot read them. Both rank below this repository: `crea-planning` is advice, and `crea-design` is the founder's direction for imagery. Where either disagrees with `README.md`, `PLAN-m1.md`, `STACK.md` or `DESIGN.md`, this repository wins: follow it and report the conflict.

| Folder | What it holds | Read first |
|---|---|---|
| `/Users/alexmuir/dev/crea-design` | How Crea looks beyond the app's tokens: dithered and halftone pictures in Crea Blue, the company website, the dashboard's data style, and the founder's verdict on 28 reference images. Its rules are numbered A1 to A8 and N1 to N11. | Its `AGENTS.md`, then `research/crea-design-direction.md` |
| `/Users/alexmuir/dev/crea-planning` | Strategy research for the founders: positioning, pricing, growth, measurement and risks. Each rule has an ID and is marked `DECIDED`, `ADVICE` or `OPEN`. | Its `AGENTS.md` |

- Cite a rule by its ID, such as A3 or MEAS-1, when a PR follows it.
- Do not build an `ADVICE` or `OPEN` item from `crea-planning`, and do not settle an open item in section 9 of the design direction. Ask the founder, or use the fallback that section gives and say so.
- The reference images in `crea-design/research/pinterest/` are other people's work. Never copy one into this repository or ship one.

## Code Review Rules

These rules are for the model that reviews a PR, which is never the model that wrote it. Codex reads this section when it reviews a PR on GitHub. Lint, the type check, the scope check and the tests already run on every PR, so do not repeat what they catch. Spend the review on what they cannot see.

### How to review

- Read the PR's own section of `PLAN-m1.md` and its row of "Dependency graph" first. Judge the change against what that section promised, not only against the diff. The fold-in PR ("How this plan changes from now on" in `PLAN-m1.md`) has neither: read the `docs/plan-fixes.md` lines it removes instead, and judge each rewritten sentence of the plan against the line that named it.
- Read each changed file whole, and the code that calls it. Most real findings in Crea's history sat outside the changed lines: a caller that drops an error, a check another file relies on, a plan row that a rule contradicts.
- Before you post a finding, prove it. Trace the path or run the command. Then write it as a scenario: "If <input or state>, then <what goes wrong>, because <line>." Say what to change. Leave out findings you cannot turn into a scenario.
- When the PR states how an outside service behaves (WorkOS, Cloudflare, D1, Doppler, GitHub), check the service's own documentation and link it.
- Review the PR's latest commit. A finding on an older commit that the latest one fixed is not a finding.
- Mark a problem the PR did not cause as pre-existing, and do not block the PR on it.
- P0 is a broken hard limit from `STACK.md`, a security hole, or lost or leaked data. P1 is wrong behaviour that a person, the operator or a check would meet, or one of the rules below broken.

### What must never break

- **Only approved events are public.** Only a published event's latest approved revision is ever shown to a guest (`STACK.md` hard limit 6). Flag any path to a public page, link preview, share link, QR code or listing that reads an event without checking that its status is exactly `published` and that the revision was approved. A status outside the allowed list is never public.
- **Organizations stay apart.** Every signed-in request reads the person's current row in `memberships` and stays inside that one organization (hard limit 5). Flag any query on `events`, `event_revisions`, `history` or `memberships` that is not limited to the organization the membership was checked for, and any page or action that trusts an organization id or slug from the request without that check. A removed member must be refused on their very next request.
- **Sign-in stays in one place.** Session and cookie code lives only in `app/lib/auth.ts`, and the session lasts at most 7 days. Any change to that file needs the founder's yes: say so in the review.
- **Saves are whole.** A change written in more than one step is saved in one D1 batch, so a failure leaves nothing half-written. Migrations only add. A release never drops or renames a column in the step that stops reading it.
- **Input is checked before use.** Every value from a request, form, cookie or outside service is checked for type, length and allowed values before it reaches the database or a page. People's text is rendered through `UserText`.

### What every change must carry

- **A test for every new branch of logic** in `app/`, `workers/` and `migrations/`. A fix's test must fail on the parent commit, and the PR must quote that failure. Name the branch that has no test.
- **A browser check for everything a person sees or does.** A new or changed page has a live script in `test/live/` that calls `designChecks` with its address, and a feature file in `.cursor/skills/verify-crea/features/`. A check written only against HTML text does not count.
- **Errors that surface.** Every outside call has a deadline. A failure is reported, never swallowed, and cleanup keeps the first error. A script that fails prints `ok: false` and names the next command to run.
- **Checks that cannot be fooled.** Code that checks other code (lint rules, `scripts/check-*.ts`, design checks, layout and page tests) is held to the same standard as the product. Look for inputs that slip past it, such as commented-out code, other quoting styles, computed names, nested routes or files in another format, and ask for a test for each one.
- **A "How verified" section in the PR body** that lists each check run, its command and its result. Flag a claim that has no command or evidence behind it.

### What stays consistent

- Only what `STACK.md` allows. No new package, service or account without the founder's yes. Versions are pinned exactly. No keys in code. No personal data sent to Sentry. No AI model runs inside Crea.
- The words in "Words we use" above, in code, tests and docs.
- Pages use only Crea Blue tokens from `app/app.css`, respect reduced motion, and pass the design checks.
- Docs match the code and each other. Flag a rule in one of `AGENTS.md`, `STACK.md`, `PLAN-m1.md` or `docs/` that another contradicts, or that a later PR in the plan could not follow with the files its row allows.
- `PLAN-m1.md` is frozen. A mistake in it that does not stop this PR being built is not a finding against the PR: ask for one line in `docs/plan-fixes.md`. Raise it as a finding only when the PR cannot be built or checked as the plan stands.
- A PR that changes a protected rule file (next section) needs the founder's approval. Say so in the review.

## Protected rule files

These files decide how every PR is checked, so a PR cannot loosen its own checks by changing them. A PR that changes any of them passes the `rule-files / founder approval` status, which the check posts on the PR's latest commit, only while the founder's `founder-approved` label is on it and was added after its latest commit was pushed. A push removes the label, so the founder approves the PR's final state. The status belongs to the commit, so a commit that is the head of two open PRs into `main` fails for both until one is closed and the check is re-run on the other. Only PRs into `main` are checked, by `main`'s own copy of the script. The check always runs `main`'s copy of `scripts/check-rule-files.ts`, never the PR's. It reads this list from both `main` and the PR, and a path counts when either lists it. When this list or the check changes on `main`, `rule-files-recheck.yml` checks every open PR into `main` again with the new list. A re-check never removes the label.

Agents never add the `founder-approved` label. They say in the PR which protected files changed and why, and wait for the founder.

- `AGENTS.md`
- `**/AGENTS.md`
- `STACK.md`
- `package.json`
- `tsconfig.json`
- `tsconfig.cloudflare.json`
- `tsconfig.node.json`
- `.coderabbit.yaml`
- `.oxlintrc.json`
- `.github/`
- `.githooks/`
- `scripts/lint/`
- `scripts/check-scope.ts`
- `scripts/check-rule-files.ts`
- `scripts/check-review-gate.ts`
- `.cursor/skills/verify-crea/SKILL.md`
- `.cursor/skills/verify-publish-rule/`
- `test/layout.test.ts`
- `test/lint.test.ts`
- `test/pages.test.ts`
- `test/publish-rule.test.ts`
- `test/review-gate.test.ts`
- `test/rule-files.test.ts`
- `test/scope.test.ts`
