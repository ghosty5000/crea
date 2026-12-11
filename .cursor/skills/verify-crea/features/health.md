# Health

The health address tells a person or a monitor that Crea is up and which commit it runs. Beside it, Crea serves the root page: the Crea Blue top bar over the heading `Crea`, which `shell.md` proves.

## Sub-features

- `health-ok` answers `GET /health` with 200 and `{"ok":true,"release":"<commit>","database":"ok"}` once one read of the database has answered. `<commit>` is the 40-character hash Vite read when it started: `WORKERS_CI_COMMIT_SHA` on Cloudflare's Workers Builds, and `git rev-parse HEAD` locally and in GitHub Actions.
- `health-database-down` answers `GET /health` with 503 and `{"ok":false,"release":"<commit>","database":"unreachable"}` when the database is not bound, its read fails, or it has not answered within 5 seconds. A monitor reads the 503 as down.
- `request-log` prints one JSON line for every request the Worker answers, the HTTPS redirect included: `{"kind":"request","method":"GET","path":"/o/:slug","status":200,"ms":12,"organization":"<organization id>","member":"<WorkOS user id>"}`, with `"event"` and `"error"` added when they are known. The path keeps only the app's own words (`health`, `sign-in`, `callback`, `sign-out`, `teams`, `o`, `e`, and React Router's `_root` and `__manifest`) and a trailing `.data`; the team becomes `:slug`, the event at `/o/<slug>/e/<event id>` becomes `:id`, and every other segment `*`. The query string is dropped. `organization` and `member` are set only when the team gate let a member through; `event` holds an event's id only once a page has found that event in the database. `error` never holds any text of the error: it is the error's standard class and a fixed category, such as `"Error (database)"`, `"TimeoutError (timeout)"` or `"Error (unexpected)"`, or, for a WorkOS failure during sign-in, one of the fixed reasons `workos_unreachable`, `workos_no_person`, `workos_memberships_failed` and `workos_role_unknown` (`app/lib/log.ts`). A line never holds a cookie, a header, the query, form text or an email address. On the local runner the lines appear in the runner's output (`run/runner.log` for `launch`); on Cloudflare, in `wrangler tail` and the Worker's logs.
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

- **Health and page.** Run `node .cursor/skills/verify-crea/verify.ts drive health`. It runs `test/live/health.ts` against the launched runner. The output has `ok: true` and one entry in `results` with `script: "health"`, `health: 200`, `page: 200`, a `body` whose `release` is 40 hexadecimal characters and whose `database` is `"ok"`, `redirect: 301` with `location: "https://192.0.2.1/health?from=http"`, `https: 200` and `hsts: "max-age=31536000"`. The last two requests send `Host: 192.0.2.1`, a documentation address, so the Worker sees a public host as it does on Cloudflare; the second also sends `X-Forwarded-Proto: https`, which the local runner turns into an `https://` address.
- **Log lines.** The same drive starts a runner of its own whose output it keeps, loads `/?code=…`, `/health` and `/teams?code=…` with a made-up session cookie, and reads the three request lines they left: `logLines` in the result holds them, with paths `/`, `/health` and `/teams` and statuses 200, 200 and 302, and the output holds neither the cookie value nor the code. Saved as `evidence/health/log-lines.txt`.
- **Database down.** The same drive starts a third runner from a copy of the app whose `wrangler.jsonc` binds the database under another name, so the Worker has no `DB`. Its `/health` gives `noDatabase: 503` and a `noDatabaseBody` with `"database":"unreachable"`. Saved as `evidence/health/no-database.txt`. The two extra runners add about 20 seconds.
- **Doctor.** `verify.ts doctor` prints `ok: false` and names the database when `/health` reports it as anything but `"ok"`.
- **Proof.** `evidence/health/health.txt` starts with `200 GET /health` and holds the JSON. `evidence/health/home.txt` starts with `200 GET /` and contains `<h1>Crea</h1>`. `evidence/health/redirect.txt` starts with `301 GET /health?from=http` and holds `< Location: https://192.0.2.1/health?from=http`. `evidence/health/https.txt` starts with `200 GET /health` and holds `< Strict-Transport-Security: max-age=31536000`. `evidence/health/result.json` holds the output of `drive`.
- **Speed.** Run `npm run live -- health --bench`. It starts its own runner, sends 1 warmup and 10 timed `GET /health`, and prints `script: "health"`, `median`, `range`, `min` and `max` in milliseconds, `errors`, and `n: 10`. A response that is not 200 with `ok: true` and a 40-character `release` counts as an error. It does not use the launched runner.

## Gotchas

- `release` is the commit that was checked out when the runner started. A commit made after `launch` does not change it, so relaunch to see the new one. Uncommitted edits are served but `release` does not show them.
- `npm run dev` keeps its state in `.wrangler/state` and opens the debugger port 9229. A second `npm run dev` beside it prints `Default inspector port 9229 not available, using 9230 instead` and serves on the next free port, such as 5174, so check which address it printed. `launch` and `npm run live` use a fresh temporary state folder and no debugger port, so they never share local state with `npm run dev` or with each other.
- The local runner prints a request line a moment after it answers, so read the log a second later. `startRunner` and `launch` ask `/health` until it answers, so a runner's output starts with a few `/health` lines nobody typed.
- A route added after `m1-22a-health-and-logs` shows its own words as `*` in the log until they are added to `WORDS` in `app/lib/log.ts`.
- Errors no longer print their stack to the runner's output: the root `ErrorBoundary` in `app/root.tsx` replaces React Router's fallback, which printed every error, and `handleError` in `app/entry.server.tsx` puts a cut-down reason on the request's line. To see a stack, run the failing request in a unit test.
- A browser never shows the 301 on a `workers.dev` address: every `.dev` name is on the browsers' HSTS preload list, so the browser switches to `https://` before it sends anything. Use `curl -sI http://<address>/health` to see the redirect.
- A production build served on this laptop (`npm run build`, then `npx vite preview`) is not a development build, so it redirects `http://localhost:<port>/health` to `https://localhost/health`, where nothing answers. To look at it anyway, send the header the local runner reads as HTTPS: `curl -sS -H 'X-Forwarded-Proto: https' http://localhost:<port>/health` answers 200 with the HSTS header.
