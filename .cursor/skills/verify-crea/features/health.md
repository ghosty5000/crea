# Health

The health address tells a person or a monitor that Crea is up and which commit it runs. Beside it, Crea serves the root page: the Crea Blue top bar over the heading `Crea`, which `shell.md` proves.

## Sub-features

- `health-ok` answers `GET /health` with 200 and `{"ok":true,"release":"<commit>"}`. `<commit>` is the 40-character hash Vite read when it started: `WORKERS_CI_COMMIT_SHA` on Cloudflare's Workers Builds, and `git rev-parse HEAD` locally and in GitHub Actions.
- `home-page` answers `GET /` with 200 and a page that contains `<h1>Crea</h1>`.

## How to get to it (user POV)

- Run `npm run dev` and open `/health` on the address it prints, usually `http://localhost:5173/health`.
- Open `/` on the same address to see the root page, with the top bar over the heading `Crea`.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true` and `health: 200`.

- **Health and page.** Run `node .cursor/skills/verify-crea/verify.ts drive health`. It runs `test/live/health.ts` against the launched runner. The output has `ok: true` and one entry in `results` with `script: "health"`, `health: 200`, `page: 200`, and a `body` whose `release` is 40 hexadecimal characters.
- **Proof.** `evidence/health/health.txt` starts with `200 GET /health` and holds the JSON. `evidence/health/home.txt` starts with `200 GET /` and contains `<h1>Crea</h1>`. `evidence/health/result.json` holds the output of `drive`.
- **Speed.** Run `npm run live -- health --bench`. It starts its own runner, sends 1 warmup and 10 timed `GET /health`, and prints `median`, `range`, `min` and `max` in milliseconds, and `errors`. A response that is not 200 with `ok: true` and a 40-character `release` counts as an error. It does not use the launched runner.

## Gotchas

- `release` is the commit that was checked out when the runner started. A commit made after `launch` does not change it, so relaunch to see the new one. Uncommitted edits are served but `release` does not show them.
- `npm run dev` keeps its state in `.wrangler/state` and opens the debugger port 9229. A second `npm run dev` beside it prints `Default inspector port 9229 not available, using 9230 instead` and serves on the next free port, such as 5174, so check which address it printed. `launch` and `npm run live` use a fresh temporary state folder and no debugger port, so they never share local state with `npm run dev` or with each other.
- `/health` does not check the database yet. `m1-22-health-and-logs` adds that.
