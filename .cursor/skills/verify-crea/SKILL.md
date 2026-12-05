---
name: verify-crea
description: "Drive Crea, the React Router app on Cloudflare's local runner, with verify.ts: launch it on a free port, check it, drive a feature's live scripts, and keep the proof. Use to prove /health and every feature in features/. Until m1-16 it also drives the old Node server on 127.0.0.1:4317 with verify.mjs: sign-in, the proposal page, Publish, filing a proposal, and the public screening page."
---

# Verify Crea

Crea is a React Router app that runs on Cloudflare Workers. People use it through pages in a browser. On this laptop it runs on Cloudflare's local runner: `react-router dev` with Cloudflare's Vite plugin, which runs the server code in `workerd`, the Workers runtime.

`verify.ts` is the helper. It starts one runner on a free port with its own empty state folder, so it never collides with `npm run dev`, with `npm run live`, or with another checkout. It uses the runner code in `scripts/live.ts` and the live scripts in `test/live/`, so a drive proves exactly what `npm run live` proves.

The old Node server in `src/` stays until `m1-16-retire-old-server` deletes it. Its instructions are in the last section, "Old server (deleted in m1-16)".

Ready means `launch` printed `ok: true` and `doctor` passes.

## Launch

From the repository root, after `npm install`:

```
node .cursor/skills/verify-crea/verify.ts launch
```

It picks a free port and starts `react-router dev --host 127.0.0.1 --port <port> --strictPort` in its own process group, with `CREA_STATE_DIR` set to a new folder in the system temp folder. Before the runner starts, `wrangler d1 migrations apply DB --local` gives that folder an empty database with every file in `migrations/` applied, so each launch starts with no rows. It returns once `GET /health` answers with any status, and fails after about 30 seconds without an answer. Whether the answer is healthy is for `doctor` to say. It prints `{"ok":true,"pid":<pid>,"url":"http://127.0.0.1:<port>"}`. The pid, the address, and the state folder go to `.cursor/skills/verify-crea/run/runner.json`, and the runner's output goes to `run/runner.log`. After a failed launch the log stays, so you can read why, until `cleanup`. When `runner.json` already exists, it exits 1 and names `cleanup`.

## Doctor

```
node .cursor/skills/verify-crea/verify.ts doctor
```

Doctor checks that the launched pid is running and that `GET /health` on its address returns 200 with `"ok":true`. It prints the pid, the address, and the health body, whose `release` is the commit the runner started from. Run it before the first drive and after any failed drive.

## Drive

```
node .cursor/skills/verify-crea/verify.ts features
node .cursor/skills/verify-crea/verify.ts drive <feature>
```

`features` prints one line per feature file under `features/`, with its name and what it covers. `drive <feature>` runs that feature's live scripts against the launched runner, by default `test/live/<feature>.ts`. `features/README.md` says how a feature names other scripts. The output is `{"ok":<bool>,"feature":"<feature>","results":[...]}`, with one result per script in the shape `npm run live` prints. A feature with no live script has no drive command.

Each feature file holds the recipe and the expected output. To prove the health address, run `drive health`.

## Evidence

`drive <feature>` sets `CREA_EVIDENCE_DIR` to `.cursor/skills/verify-crea/evidence/<feature>/`. Each live script saves the pages it fetched there. Once `features/<feature>.md` exists, every drive first writes `ok: false` with "did not finish" to `result.json` in the same folder and, when its scripts end, replaces that with its own output, pass or fail. So `result.json` always belongs to the latest drive, and a drive cut short by Ctrl-C or a timeout leaves "did not finish", never an older pass. A page file changes only when a script fetches that page again, so after a failed drive a page can be older than `result.json`. `cleanup` never deletes these files.

A pass is `ok: true` in `result.json`, together with the saved pages that the feature file names.

These files are local proof and are not committed: `.gitignore` ignores `evidence/`, because the `release` in them changes with every commit and PRs built side by side would collide on them. The old server's files under `evidence/publish/` and `evidence/file/` stay in git until m1-16.

## Cleanup

```
node .cursor/skills/verify-crea/verify.ts cleanup
```

Cleanup sends SIGTERM to the runner's process group, which also holds its `workerd` processes, waits for every process in the group to exit, and sends SIGKILL after 5 seconds. It deletes the state folder, `run/runner.json`, and `run/runner.log`, including the log a failed launch left. It prints `{"ok":true,"stopped":<pid>}`, or `"stopped":null` when nothing was launched. If the pid is still running, it prints `ok: false` with the kill command.

## Helpers

- `verify.ts` takes `launch`, `doctor`, `drive <feature>`, `features`, and `cleanup`. Every command except `features` prints one JSON object. On a failure, `ok` is false, `error` names the next command to run, and the exit code is 1.
- `npm run live [-- <name>... [--bench]]` runs live scripts without `launch`, each on its own fresh runner. With `--bench`, a script sends 1 warmup and 10 timed requests.
- `verify.mjs` drives the old server, below.

## Old server (deleted in m1-16)

The old server is one web server. People use it through the page in a browser. `node src/records.js` and `node src/publish.js` print records and are not the page. Its feature files are in `features/old-server/`.

The server binds only `127.0.0.1:4317`. A second process cannot listen. Do not drive a server this skill did not start.

There is no database. `node src/server.js` loads `data/seed.json` into memory. The seed is Film Club, its two members, and the pending proposal Winter screening. A restart loads that seed again, so a restart hides the public page and drops every session.

The members are `film-club-member`, whose role is `member`, and `film-club-lead`, whose role is `lead`. Each password is the `password` field of that member in `data/seed.json`.

Ready means stdout contains `listening` and `doctor` passes.

### Launch

From the repository root:

```
node .cursor/skills/verify-crea/verify.mjs launch
```

The command exits 1 when port 4317 is already open. It writes the child pid to `.cursor/skills/verify-crea/run/server.pid` and the server log to `.cursor/skills/verify-crea/run/server.log`. It returns after that log contains `listening`. Cleanup deletes both files.

### Doctor

```
node .cursor/skills/verify-crea/verify.mjs doctor
```

Doctor checks that the pid from the launch file is running. Then it signs in as `film-club-lead` with the password from `data/seed.json` and requires a 303 with a `crea-session` cookie. With that cookie, it requests `GET /proposals/winter-screening` and requires 200, `Winter screening`, and a `Publish` button. Doctor prints `doctor pid=<pid> proposal=200 publish=yes`. It does not save the cookie. Run doctor before a drive whenever the page looks wrong.

### Sign in

`GET /sign-in` is the sign-in page. It has the Film Club host line, the heading `Sign in`, a member id field, a password field, and one button named `Sign in`. The form posts to `/sign-in`.

A correct member id and password return 303 to `/proposals/winter-screening` and set `crea-session=<token>; HttpOnly; SameSite=Lax; Path=/`. A wrong password or an unknown member id returns 401, sets no cookie, and shows the page again with `Wrong member id or password.`

Sign in as the lead:

```
node .cursor/skills/verify-crea/verify.mjs sign-in --member film-club-lead --password lead-secret
```

The command prints `{"ok":true,"member":"film-club-lead","location":"/proposals/winter-screening"}`. The cookie value goes to `.cursor/skills/verify-crea/run/session.cookie` and never to stdout. The file holds the value without the cookie name, so send it as `Cookie: crea-session=<value>`. Before it posts, the command deletes the old file, so the file exists only after a sign-in that passed.

Measure sign-in:

```
node .cursor/skills/verify-crea/verify.mjs bench-sign-in
```

The bench reads the lead's password from `data/seed.json`. It sends 1 warmup and then 10 lead sign-ins to the running server, with no restart between them. The output has `ok`, `median`, `range`, `errors`, and `n`. The median and the range are in milliseconds. A sample that is not a 303 with a `crea-session` cookie counts as an error. Any error sets `ok` to false.

When `sign-in` or `bench-sign-in` fails, it prints one JSON object with `ok` set to false and an `error` that names the next command to run. It then exits 1.

### Drive

`verify.mjs` sends the same requests as the page. The proposal button is `<button type="submit">Publish</button>` in a form whose action is `/proposals/winter-screening/approve`.

Publish, which also reveals the public page:

```
node .cursor/skills/verify-crea/verify.mjs drive-publish
```

The guest page alone is `GET /events/winter-screening`. It returns 404 until Publish, then 200 with the heading `Winter screening`.

File a proposal as the member, then publish it as the lead:

```
node .cursor/skills/verify-crea/verify.mjs file-proposal
```

It files Spring screening through the form at `/proposals/new`. Run it once per launch, and before `drive-publish` or after a `cleanup` and `launch`. It requires `GET /events/winter-screening` to return 404, so it fails once Winter screening is published. A second run in the same process also fails, because Spring screening is already public.

Try Publish as one member, to prove who may publish:

```
node .cursor/skills/verify-crea/verify.mjs approve-as --member film-club-member
```

The member gets 403 and the command exits 1. With `--member film-club-lead` it publishes.

`bench-approve` and `bench-file` measure Publish and filing. Each needs port 4317 free, so run `cleanup` first. Each starts and stops its own servers.

`sign-in`, `bench-sign-in` and the drive and bench commands print one JSON object; on a failure, `ok` is false, `error` names the next command to run, and the exit code is 1. `launch`, `doctor` and `cleanup` print one plain line, such as `launch pid=<pid>`; on a failure they print only the message to stderr and exit 1. The files under `features/old-server/` hold the full recipe and the expected output for each feature.

Start from the pending seed unless the feature file says otherwise. A 200 public page is not proof of Publish unless the earlier public response was 404. Do not call a guest page verified when it was only read after a different process had already published.

### Evidence

`drive-publish` writes these files and does not delete them:

- `.cursor/skills/verify-crea/evidence/publish/before-public.txt`
- `.cursor/skills/verify-crea/evidence/publish/before-proposal.txt`
- `.cursor/skills/verify-crea/evidence/publish/post.txt`
- `.cursor/skills/verify-crea/evidence/publish/after-public.txt`

`file-proposal` writes `before-public.txt`, `post.txt`, and `after-public.txt` under `.cursor/skills/verify-crea/evidence/file/`.

Each drive overwrites its files, and a drive that fails after its requests ran does too. A drive that fails before its requests, because no server is launched or a sign-in failed, writes nothing and leaves the older files. The files are in git, so `git diff` on `evidence/` after a drive shows any change in what the page returned. After a failed drive, run `cleanup`, `launch`, and the drive again before you read them.

A Publish pass has a 404 public response that does not contain `Winter screening`, a 200 proposal response that contains the Publish button, a 303 whose location is `/events/winter-screening`, and a 200 public response whose heading is `Winter screening` and which has no Publish button.

### Cleanup

```
node .cursor/skills/verify-crea/verify.mjs cleanup
```

Cleanup sends SIGTERM to the pid in `run/server.pid` and does not wait for it to exit. It deletes `run/server.pid`, `run/server.log`, and `run/session.cookie`. It does not delete `evidence/`. With nothing launched there is no `run/server.pid`, so it prints an `ENOENT` error and exits 1; that is safe to ignore.

### Helpers

Run `verify.mjs` with no command to print every command it accepts. It prints them to stderr and exits 1.
