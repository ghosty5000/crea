# Instructions for agents

Read `STACK.md` before writing or changing any code. It lists the only tools, services and packages allowed in Crea. Nothing outside it goes in without the founder's yes.

`README.md` says in one page what Crea is. Read it first. The product plan is `docs/designs/crea-team-hosting-platform.md`. The founder is not a coder: explain choices in plain language and decide implementation details yourself.

Before any coding task, read `docs/pstack.md`. It says how to use pstack, the skill set this repository is built with.

## How each PR is built

Every PR gets its own chat and its own worktree in `../crea-worktrees/<branch>`. The chat starts with this prompt, with the PR's name from `PLAN-m1.md`:

```
/pstack:poteto-mode build <PR name> from PLAN-m1.md. First restate in plain English what this PR changes for a person. Then build it and prove it with the checks its section names, driving the real app with the verify-crea skill for anything a person sees or does.
```

The steps after that are in "Workflow for each PR" in `docs/pstack.md`. A PR merges only after CodeRabbit has reviewed its code. If CodeRabbit skips the review, ask it for one before merging.

## Words we use

Use these words in code, tests and docs, with these meanings. The database names come from "Data the code keeps" in `PLAN-m1.md`. The words people see on screen are the founder's call, so ask before adding a new one.

- **Organization.** A group that hosts events and sets a publish policy. A student club is the first kind. In code and the database it is always `organization` (table `organizations`, column `organization_id`). The plan and pages also say "team" for the same thing, as in the `create-team` command. Do not add a separate club or team record.
- **Member.** A person in one organization, with the role `member` or `lead` (table `memberships`). Being a member of one organization says nothing about another.
- **Lead.** A member whose role is `lead`. A lead approves events, and a lead's own filing publishes at once.
- **Operator.** The person who runs Crea itself. The operator runs the commands in `scripts/ops/` and reviews pages before review-gated PRs merge. It is not a role inside an organization.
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
| `public/` | Files the app serves as they are. `public/fonts/` holds Host Grotesk and Inter, with each family's licence. |
| `scripts/` | Commands that a person or a check runs. `scripts/live.ts` runs every live script on its own free port. |
| `test/` | Unit tests. `npm test` runs them. |
| `test/live/` | Live scripts for the new app. `npm run live` runs them. Helpers they share go in `test/live/lib/`. |
| `src/`, `data/`, `test/*.js` | The old Node server, its seed file and its tests. Do not add to them or copy from them. |
| `test/publish-rule.test.ts` | The proof of hard limit 6 in `STACK.md`. It still drives the old server. `.cursor/skills/verify-publish-rule/SKILL.md` explains it. |
| `.cursor/skills/` | The two verification skills. |
| `.githooks/` | The commit hook described above. |
| `.github/workflows/checks.yml` | The checks that GitHub runs on every PR: the type check, the unit tests, the live scripts and a package audit. |
| `branding/` | The Crea Blue palette image. |
| `docs/designs/` | The product plan. `docs/designs/superseded/` holds two earlier designs that the founder rejected. |
| `docs/ideas/` | The founders' notes on ideas for later. Not a plan. |
| `docs/plans/finished/` | Plans that are done: the first slice and the old login. |
| `docs/pstack.md` | How the founder and agents use pstack here: the prompts, which skill for which job, and what does not apply. |
| `docs/capstone.md` | Why the capstone app is not built in this repository. |
| `docs/ui.md` | How a page gets its parts: which skill decides what, which component libraries parts may be copied from, and how each borrowed part is logged. Each page PR keeps its own log in `docs/ui-log/`. |

The root holds these documents and no others:

- `README.md`, `AGENTS.md`, `STACK.md` and `TODOS.md`.
- `PLAN-m1.md`, the plan being built. Its "Dependency graph" table names the files that each PR adds or edits. Use that table to decide where a new file goes.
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
