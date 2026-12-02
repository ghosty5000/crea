---
name: verify-crea
description: "Drive the Crea web page on 127.0.0.1:4317. Use to prove the sign-in page, the seeded proposal page, the Publish button, and the public screening page."
---

# Verify Crea

Crea is one web server. People use it through the page in a browser. `node src/records.js` and `node src/publish.js` print records and are not the page.

The server binds only `127.0.0.1:4317`. A second process cannot listen. Do not drive a server this skill did not start.

There is no database. `node src/server.js` loads `data/seed.json` into memory. The seed is Film Club, its two members, and the pending proposal Winter screening. A restart loads that seed again, so a restart hides the public page and drops every session.

The members are `film-club-member`, whose role is `member`, and `film-club-lead`, whose role is `lead`. Each password is the `password` field of that member in `data/seed.json`.

Ready means stdout contains `listening` and `doctor` passes.

## Launch

From the repository root:

```
node .cursor/skills/verify-crea/verify.mjs launch
```

The command exits 1 when port 4317 is already open. It writes the child pid to `.cursor/skills/verify-crea/run/server.pid` and the server log to `.cursor/skills/verify-crea/run/server.log`. It returns after that log contains `listening`. Cleanup deletes both files.

## Doctor

```
node .cursor/skills/verify-crea/verify.mjs doctor
```

Doctor checks that the pid from the launch file is running. Then it signs in as `film-club-lead` with the password from `data/seed.json` and requires a 303 with a `crea-session` cookie. With that cookie, it requests `GET /proposals/winter-screening` and requires 200, `Winter screening`, and a `Publish` button. Doctor prints `doctor pid=<pid> proposal=200 publish=yes`. It does not save the cookie. Run doctor before a drive whenever the page looks wrong.

## Sign in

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

## Drive

`verify.mjs` sends the same requests as the page. The proposal button is `<button type="submit">Publish</button>` in a form whose action is `/proposals/winter-screening/approve`.

Publish, which also reveals the public page:

```
node .cursor/skills/verify-crea/verify.mjs drive-publish
```

The guest page alone is `GET /events/winter-screening`. It returns 404 until Publish, then 200 with the heading `Winter screening`.

## Evidence

`drive-publish` writes these files and does not delete them:

- `.cursor/skills/verify-crea/evidence/publish/before-public.txt`
- `.cursor/skills/verify-crea/evidence/publish/before-proposal.txt`
- `.cursor/skills/verify-crea/evidence/publish/post.txt`
- `.cursor/skills/verify-crea/evidence/publish/after-public.txt`

A pass has a 404 public response that does not contain `Winter screening`, a 200 proposal response that contains the Publish button, a 303 whose location is `/events/winter-screening`, and a 200 public response whose heading is `Winter screening` and which has no Publish button.

## Cleanup

```
node .cursor/skills/verify-crea/verify.mjs cleanup
```

Cleanup sends SIGTERM to the pid in `run/server.pid`. It deletes `run/server.pid`, `run/server.log`, and `run/session.cookie`. It does not delete `evidence/`.

## Helpers

`verify.mjs` is the only helper. Run it with no command to print every command it accepts.
