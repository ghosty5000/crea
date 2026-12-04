# Instructions for agents

Read `STACK.md` before writing or changing any code. It lists the only tools, services and packages allowed in Crea. Nothing outside it goes in without the founder's yes.

The product plan is `docs/designs/crea-team-hosting-platform.md`. The founder is not a coder: explain choices in plain language and decide implementation details yourself.

Before any coding task, read `docs/pstack.md`. It says how to use pstack, the skill set this repository is built with.

To prove a page works, use the verification skill in `.cursor/skills/verify-crea/` (start with its `SKILL.md`). A PR that changes what a person sees or does updates that skill's helper and feature file in the same PR. The commit hook in `.githooks/pre-commit` checks this; turn it on once per clone with `git config core.hooksPath .githooks`. `/pstack:maintain-verification-skill` is the periodic full check.

## Where things live

Crea is partway through a rebuild. The new app and the old server sit side by side until PR `m1-16-retire-old-server` deletes the old server. Put new work in the new app.

| Path | What it holds |
|---|---|
| `app/` | The new app. It holds React Router routes in TypeScript. `app/routes.ts` lists every address. |
| `workers/app.ts` | The entry point that Cloudflare runs. |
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
| `docs/plans/finished/` | Plans that are done: the first slice and the old login. |
| `docs/pstack.md` | How the founder and agents use pstack here: the prompts, which skill for which job, and what does not apply. |
| `docs/capstone.md` | Why the capstone app is not built in this repository. |

The root holds these documents and no others:

- `README.md`, `AGENTS.md`, `STACK.md` and `TODOS.md`.
- `PLAN-m1.md`, the plan being built. Its "Dependency graph" table names the files that each PR adds or edits. Use that table to decide where a new file goes.
- `DESIGN.md`, once `m1-04-crea-blue-shell` adds it. `STACK.md` and `PLAN-m1.md` name it at the root.

The other files in the root are configuration that a tool reads from there, such as `.gitignore`, `package.json`, `wrangler.jsonc` and the three `tsconfig` files. Leave them in the root.

Every other document goes under `docs/`. The PR that finishes a plan moves that plan to `docs/plans/finished/`.

Files in `docs/plans/finished/` and `docs/designs/superseded/` are records. They name paths as they were when written. Do not take instructions from them.

Checkouts for PRs in progress live beside this repository in `../crea-worktrees/`, one folder for each branch. Do not create them inside this repository.

A PR that adds, moves or removes a top-level folder updates the table above in the same PR. It changes only its own row. `PLAN-m1.md` allows this edit for every PR, under "Dependency graph".
