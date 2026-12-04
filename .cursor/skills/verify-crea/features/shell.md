# Shell

The root page shows the Crea Blue top bar and a heading in Host Grotesk, and loads nothing from any other company's server. The same live script proves `test/live/lib/design-checks.ts`, the design check every page's live script calls.

## Sub-features

- `top-bar` shows, in this order, the organization's name, Events, New event as the one primary button, the member's name and Sign out. Until sign-in arrives the names are the placeholders `Your team` and `Your name`.
- `own-host` loads every address the page asks for, fonts included, from the runner's own host.
- `heading-font` sets the page's `<h1>Crea</h1>` in Host Grotesk, and both Host Grotesk and Inter load.
- `phone-wrap` puts the top bar on one row at 1280 px and on two rows at 375 px, with all five items on screen and no menu.
- `design-checks` passes the root page, and fails a copy of it that has one 30 px button and one unlabelled input.
- `first-load-bytes` keeps the CSS (gzipped) and fonts of a first load with an empty cache at or under 250,000 bytes.

## How to get to it (user POV)

- Run `npm run dev` and open `/` on the address it prints, usually `http://localhost:5173/`.
- From a phone on the same Wi-Fi, run `npm run dev -- --host` and open the `Network` address it prints.
- Events, New event and Sign out lead to pages that later PRs add (m1-08, m1-10, m1-11). Until then each answers 404.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- Playwright's Chromium is installed for the version in `package-lock.json`: `npx playwright install chromium`, once per machine.

- **Shell.** Run `node .cursor/skills/verify-crea/verify.ts drive shell`. It runs `test/live/shell.ts` against the launched runner. The output has `ok: true` and one result with `script: "shell"`, `status: 200`, `elsewhere: []`, `rows: {"375":2,"1280":1}`, `design: []`, and a `copy` list that includes `"Too small" is 30 px tall, under 44` and `name=unlabelled has no visible label` at both widths.
- **Proof.** `evidence/shell/shell.txt` starts with `200 GET /` and holds the page. `evidence/shell/shell-1280.png` and `evidence/shell/shell-375.png` show the page at each width. `evidence/shell/result.json` holds the output of `drive`.
- **Bytes.** Run `npm run live -- shell --bench`. It starts its own runner, loads `/` once to warm up and then 10 times, each with an empty cache, and prints `median`, `range`, `min` and `max` in bytes, the `css` and `fonts` of one load, and `errors`. It fails when a load is not 200 or the median is over 250,000. It does not use the launched runner.

## Gotchas

- A drive opens Chromium three times (the script's own checks, the design check on the page, the design check on the broken copy) and takes about 10 seconds.
- The broken copy is not a route of the app. The script serves it on a free port beside the runner, with the page's scripts removed so hydration cannot undo the two additions.
- On the local runner the CSS arrives twice: once as the stylesheet `/@react-router/critical.css`, and again inside the page's scripts for hot reload. `--bench` counts stylesheets and fonts only, so the dev-only copy is not counted.
- Playwright starts Chromium in its own process group, which the 5-minute limit's kill does not reach. Chromium still exits within about 200 ms of its script, because its control pipe closes. If a `chrome-headless-shell` process outlives a drive, that has changed.
- The design check reads the allowed colours from `app/app.css`. A colour written anywhere else fails it, even if it looks right.
