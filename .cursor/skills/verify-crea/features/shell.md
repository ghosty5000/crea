# Shell

The root page shows the Crea Blue top bar and a heading in Host Grotesk, and loads nothing from any other company's server. The same live script proves `test/live/lib/design-checks.ts`, the design check every page's live script calls, by showing that each of its seven conditions fails a copy of the page that breaks it.

## Sub-features

- `top-bar` shows, in this order, the organization's name, Events, New event as the one primary button, the member's name and Sign out. Until sign-in arrives the names are the placeholders `Your team` and `Your name`. A page with its own main action passes `pageHasMainAction` to `Shell`, and New event then looks like Events; `test/shell.test.ts` proves that state, because the root page never passes it.
- `own-host` loads every address the page asks for, fonts included, from the runner's own host, and no latin-ext font file.
- `heading-font` sets the page's `<h1>Crea</h1>` in Host Grotesk, and both Host Grotesk and Inter load.
- `phone-wrap` puts the top bar on one row at 1280 px and on two rows at 375 px, with all five items on screen and no menu.
- `long-names` keeps the page 320 px wide at 320 px when both names are 40 characters with no spaces.
- `polish-names` draws the organization's name `Łódzki Klub Filmowy` only in Host Grotesk and the member's name `Paweł Śliwiński-Żółć` only in Inter, every letter from a served file and none from a device font.
- `design-checks` passes the root page and a fine copy of it, and reports its own reason on each of seven broken copies, one per condition: `scroll`, `height`, `label`, `focus`, `colour-and-weight`, `primary` and `accessibility`.
- `first-load-bytes` keeps the CSS (gzipped) and fonts of a first load with an empty cache at or under 250,000 bytes.

## How to get to it (user POV)

- Run `npm run dev` and open `/` on the address it prints, usually `http://localhost:5173/`.
- From a phone on the same Wi-Fi, run `npm run dev -- --host` and open the `Network` address it prints on the line that ends in `en0`, such as `http://192.168.1.20:5173/`. A line that ends in `lo0` is the laptop's own.
- Events, New event and Sign out lead to pages that later PRs add (m1-08, m1-10, m1-11). Until then each answers 404.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- Playwright's Chromium is installed for the version in `package-lock.json`: `npx playwright install chromium`, once per machine.

- **Shell.** Run `node .cursor/skills/verify-crea/verify.ts drive shell`. It runs `test/live/shell.ts` against the launched runner. The output has `ok: true` and one result with `script: "shell"`, `status: 200`, `elsewhere: []`, `rows: {"375":2,"1280":1}`, `design: []`, `longNamesWidth: 320`, `polish: [["Host Grotesk Light"],["Inter"]]`, and a `copies` object. In `copies`, `fine` is `[]` and each of the seven broken copies lists its own failure at one or both widths:
  - `scroll`: `375 px: the page scrolls sideways`;
  - `height`: `"Too small"`, `"Disabled"` and the inline `"Painted link"`, each `under 44`;
  - `label`: `name=unlabelled`, `name=sr-only` and `name=off-screen`, each `has no visible label`;
  - `focus`: `focus is not visible on <button> "No ring"` and on `<a> "Skip to content": it stays off-screen when focused`;
  - `colour-and-weight`: `rgb(51, 51, 51) on <p> "Grey words" is not a Crea Blue token` and `"Heavy words" is set at weight 600, above 500`;
  - `primary`: `2 primary buttons`;
  - `accessibility`: `accessibility: list`.
- **Proof.** `evidence/shell/shell.txt` starts with `200 GET /` and holds the page. `evidence/shell/shell-1280.png` and `evidence/shell/shell-375.png` show the page at each width, `evidence/shell/long-names-320.png` the long names wrapping, and `evidence/shell/polish-names-320.png` the Polish names. `evidence/shell/result.json` holds the output of `drive`.
- **Bytes.** Run `npm run live -- shell --bench`. It starts its own runner, loads `/` once to warm up and then 10 times, each with an empty cache, and prints `median`, `range`, `min` and `max` in bytes, the `css`, `fonts` and `fontFiles` of one load, and `errors`. `fontFiles` lists only the two latin files. It fails when a load is not 200 or the median is over 250,000. It does not use the launched runner.

## Gotchas

- A drive opens Chromium ten times (the script's own checks, the design check on the page, and the design check on each of the eight copies) and takes about 35 seconds.
- The copies are not routes of the app. The script serves them on a free port beside the runner, with the page's scripts removed so hydration cannot undo a change: `/copy/<id>` adds the copy's HTML to `<main>`, and `/names?org=…&member=…` swaps the two placeholders.
- Tailwind takes class names from every file in the repository, tests and Markdown included, not only from `app/`. A class written only in a copy would grow the stylesheet every visitor downloads, so the copies use the app's own classes and inline styles.
- On the local runner the CSS arrives twice: once as the stylesheet `/@react-router/critical.css`, and again inside the page's scripts for hot reload. `--bench` counts stylesheets and fonts only, so the dev-only copy is not counted.
- Playwright starts Chromium in its own process group, which the 5-minute limit's kill does not reach. Chromium still exits within about 200 ms of its script, because its control pipe closes. If a `chrome-headless-shell` process outlives a drive, that has changed.
- The design check reads the allowed colours from `app/app.css`. A colour written anywhere else fails it, even if it looks right.
- `polish` names the fonts as the font files call themselves: Host Grotesk's variable file calls itself `Host Grotesk Light`. A device font shows as `(device)`.
