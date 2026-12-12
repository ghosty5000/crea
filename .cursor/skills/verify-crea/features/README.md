# Crea verification map

This directory is the maintained source for what a person can see and do in Crea. Each feature has one file, and that file is the recipe for proving it with `verify.ts`. The exception is `old-server/`: its four files are recipes for `verify.mjs` and the old server, which m1-16 deletes. `features` lists them as `old-server/<name>`, but `drive` refuses those names. For the index, run `node .cursor/skills/verify-crea/verify.ts features`. It reads the feature files themselves, so a PR that adds a feature adds its file and edits no shared list.

## Baseline preconditions

- Run every command from the repository root, after `npm install`.
- `node .cursor/skills/verify-crea/verify.ts launch` starts Cloudflare's local runner on a free port with an empty state folder. Drive only the runner this launch started.
- `node .cursor/skills/verify-crea/verify.ts doctor` prints `ok: true` before the first drive and after any failed drive.

## Driving conventions

- `drive <feature>` runs the feature's live scripts against the launched runner. By default that is `test/live/<feature>.ts`. A feature that needs other scripts names them on one line that starts with `Live scripts:` or, as a bullet, `- Live scripts:`, each in backticks, for example ``Live scripts: `test/live/gate.ts`, `test/live/session.ts` ``. A feature with no live script has no drive command.
- One drive at a time. The scripts of a drive write to the launched runner's database, so a second `drive` started while one is running is refused, with the pid of the running one, and touches no evidence. Run it again when the first has finished. A drive that was killed does not block the next one.
- The skill never copies a live script's logic. To change what a feature proves, change its live script.
- A live script reads the runner's address from `CREA_URL`. When `CREA_EVIDENCE_DIR` is set, it saves each page it fetches there. Scripts that share a feature use different file names.
- A live script passes only when it prints `ok: true` and exits 0 within 5 minutes.
- Code that live scripts share, such as `test/live/lib/design-checks.ts`, goes in `test/live/lib/`. `npm run live` runs every `.ts` file directly in `test/live/` as a script and does not look inside `lib/`.
- Live scripts that change data run only against a local runner, never against the deployed site.
- Treat every command as literal.

## Proof and skip reporting

- Every command except `features` prints one JSON object. On a failure, `ok` is false, `error` names the next command to run, and the exit code is 1.
- Record the response before an action and the response after it. A page that shows a result proves the action only when the earlier response did not show it.
- Report an unreachable path with the command and the unmet precondition. Do not report a path as verified through a different one.
- `cleanup` stops what `launch` started and keeps `evidence/`.
- `evidence/` is local proof and is not committed; `.gitignore` ignores it. The old server's evidence files stay in git until m1-16.

## Feature entry contract

Each new feature file is `features/<feature>.md`, never under `old-server/`, where `<feature>` is made of letters, digits, `-` and `_`, because `drive` accepts no other name. It has one H1 and one opening paragraph, whose first sentence `features` prints. Then come these four H2 sections, in this order.

1. `Sub-features` lists short ids, one line per behavior.
2. `How to get to it (user POV)` lists every way a person reaches the feature.
3. `Driving it with verify-crea` starts with `Preconditions:`, then pairs each step with its exact command and the result that proves it.
4. `Gotchas` lists traps that waste or invalidate a run.
