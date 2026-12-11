# Health

The health address tells a person or a monitor that Crea is up and which commit it runs. Beside it, Crea serves the root page: the Crea Blue top bar over the heading `Crea`, which `shell.md` proves.

## Sub-features

- `health-ok` answers `GET /health` with 200 and `{"ok":true,"release":"<commit>"}`. `<commit>` is the 40-character hash Vite read when it started: `WORKERS_CI_COMMIT_SHA` on Cloudflare's Workers Builds, and `git rev-parse HEAD` locally and in GitHub Actions.
- `home-page` answers `GET /` with 200 and a page that contains `<h1>Crea</h1>`.
- `https-only` answers every request that reaches the Worker over plain `http://` with a 301 to the same address on `https://`, path and query kept and any port dropped (`http://host:8080/x` goes to `https://host/x`), and adds `Strict-Transport-Security: max-age=31536000` to answers over `https://`. The built files under `/assets/` are served by Cloudflare before the Worker runs, so they still answer over `http://`, which is accepted for now because no page is ever served over `http://`, browsers refuse a plain-HTTP script on an HTTPS page, and `m1-24-go-live` turns on Cloudflare's "Always Use HTTPS" for Crea's own domain. Only a development build (`npm run dev`, `npm run live`, `verify.ts launch`) serves `localhost`, `127.0.0.1` and `[::1]` over `http://` as they are, so the local runner needs no certificate; a deployed build exempts no address.

## How to get to it (user POV)

- Run `npm run dev` and open `/health` on the address it prints, usually `http://localhost:5173/health`.
- Open `/` on the same address to see the root page, with the top bar over the heading `Crea`.
- Type `http://<deployed address>/health`, such as `http://crea.amuir8274.workers.dev/health`, into a browser. It lands on the same address over `https://`.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true` and `health: 200`.

- **Health and page.** Run `node .cursor/skills/verify-crea/verify.ts drive health`. It runs `test/live/health.ts` against the launched runner. The output has `ok: true` and one entry in `results` with `script: "health"`, `health: 200`, `page: 200`, a `body` whose `release` is 40 hexadecimal characters, `redirect: 301` with `location: "https://192.0.2.1/health?from=http"`, `https: 200` and `hsts: "max-age=31536000"`. The last two requests send `Host: 192.0.2.1`, a documentation address, so the Worker sees a public host as it does on Cloudflare; the second also sends `X-Forwarded-Proto: https`, which the local runner turns into an `https://` address.
- **Proof.** `evidence/health/health.txt` starts with `200 GET /health` and holds the JSON. `evidence/health/home.txt` starts with `200 GET /` and contains `<h1>Crea</h1>`. `evidence/health/redirect.txt` starts with `301 GET /health?from=http` and holds `< Location: https://192.0.2.1/health?from=http`. `evidence/health/https.txt` starts with `200 GET /health` and holds `< Strict-Transport-Security: max-age=31536000`. `evidence/health/result.json` holds the output of `drive`.
- **Speed.** Run `npm run live -- health --bench`. It starts its own runner, sends 1 warmup and 10 timed `GET /health`, and prints `script: "health"`, `median`, `range`, `min` and `max` in milliseconds, `errors`, and `n: 10`. A response that is not 200 with `ok: true` and a 40-character `release` counts as an error. It does not use the launched runner.

## Gotchas

- `release` is the commit that was checked out when the runner started. A commit made after `launch` does not change it, so relaunch to see the new one. Uncommitted edits are served but `release` does not show them.
- `npm run dev` keeps its state in `.wrangler/state` and opens the debugger port 9229. A second `npm run dev` beside it prints `Default inspector port 9229 not available, using 9230 instead` and serves on the next free port, such as 5174, so check which address it printed. `launch` and `npm run live` use a fresh temporary state folder and no debugger port, so they never share local state with `npm run dev` or with each other.
- `/health` does not check the database yet. `m1-22a-health-and-logs` adds that.
- A browser never shows the 301 on a `workers.dev` address: every `.dev` name is on the browsers' HSTS preload list, so the browser switches to `https://` before it sends anything. Use `curl -sI http://<address>/health` to see the redirect.
- A production build served on this laptop (`npm run build`, then `npx vite preview`) is not a development build, so it redirects `http://localhost:<port>/health` to `https://localhost/health`, where nothing answers. To look at it anyway, send the header the local runner reads as HTTPS: `curl -sS -H 'X-Forwarded-Proto: https' http://localhost:<port>/health` answers 200 with the HSTS header.
