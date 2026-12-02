---
name: verify-crea
description: "Drive the Crea web page on 127.0.0.1:4317. Use to prove the seeded proposal page, the Publish button, and the public screening page."
---

# Verify Crea

Crea is one web server. The primary surface is the page in a browser. `node src/records.js` and `node src/publish.js` print records and are not the page.

The server binds only `127.0.0.1:4317`. A second process cannot listen. Do not drive a server this skill did not start.

There is no login and no database. `node src/server.js` loads `data/seed.json` into memory. The seed is Film Club and the pending proposal Winter screening. A restart loads that seed again, so a restart hides the public page.

Ready means stdout contains `listening` and `GET /proposals/winter-screening` returns 200 with a Publish button.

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

Doctor checks that the pid from the launch file is running, and that `GET /proposals/winter-screening` returns 200 with `Winter screening` and a `Publish` button. Run doctor before a drive whenever the page looks wrong.

## Drive

The harness is `verify.mjs`. It sends the same requests as the page. The proposal button is `<button type="submit">Publish</button>` in a form whose action is `/proposals/winter-screening/approve`.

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

Cleanup sends SIGTERM to the pid in `run/server.pid` and deletes that file. It does not delete `evidence/`.

## Helpers

`verify.mjs` is the only helper. The commands are `launch`, `doctor`, `drive-publish`, and `cleanup`.
