# Shell

The root page shows the Crea Blue top bar and a heading in Host Grotesk, and loads nothing from any other company's server. The same live script proves `test/live/lib/design-checks.ts`, the design check every page's live script calls, by showing that each of its seven conditions fails a copy of the page that breaks it, that it checks a signed-in page when given the session cookie, and that it fails when the page sends it to sign in instead.

## Sub-features

- `top-bar` shows, in this order, the organization's name, Events, New event as the one primary button, the member's name and Sign out. On `/`, which belongs to no team, the names are the placeholders `Your team` and `Your name`. A team's page, `/o/<slug>`, shows the real names; `features/sign-in.md` covers it. The live script proves the order; `test/shell.test.ts` (`npm test`) proves that New event is the one primary. A page with its own main action passes `pageHasMainAction` to `Shell`, and New event then looks like Events; `test/shell.test.ts` proves that state too, because the root page never passes it.
- `own-host` loads every address the page asks for, fonts included, from the runner's own host, and no latin-ext font file.
- `heading-font` sets the page's `<h1>Crea</h1>` in Host Grotesk, and Host Grotesk loads. The script does not require Inter, but `fonts.loaded` shows it.
- `phone-wrap` puts the top bar on one row at 1280 px and on two rows at 375 px, with all five items on screen and no menu.
- `long-names` keeps the page 320 px wide at 320 px when both names are 40 characters with no spaces.
- `polish-names` draws the organization's name `Łódzki Klub Filmowy` only in Host Grotesk and the member's name `Paweł Śliwiński-Żółć` only in Inter, every letter from a served file and none from a device font.
- `design-checks` passes the root page and two fine copies of it, and reports its own reason on each broken copy. The broken copies cover the seven conditions: `scroll`, `height`, `label`, `focus`, `colour-and-weight`, `primary` and `accessibility`, plus `form` and `form-main-action` for a form in `<main>` with no primary of its own, with and without `pageHasMainAction`. `fine` holds an autofocused title field labelled through `aria-labelledby`, an underlined inline link, a date-and-time field followed by a button, a disabled button with `tabindex="0"`, a gradient in a token colour, separate date and time fields and a radio group; `main-action` is the top bar of a page with its own main action and no form. Two copies sit behind a sign-in gate: `signed-in` is checked with the session cookie and reports its own break, and `signed-out` is checked without it and reports the redirect.
- `first-load-bytes` keeps the CSS (gzipped) and fonts of a first load with an empty cache at or under 250,000 bytes.

## How to get to it (user POV)

- Run `npm run dev` and open `/` on the address it prints, usually `http://localhost:5173/`.
- On a phone, open the PR's preview address, `https://<branch>-crea.amuir8274.workers.dev/`, such as `https://m1-04-crea-blue-shell-crea.amuir8274.workers.dev/`. The local runner serves plain `http://` only to the laptop's own addresses, so a phone on the same Wi-Fi is sent to `https://`, which the local runner does not answer.
- On `/`, Events leads to `/o/your-team`, a team nobody made: the team gate sends a signed-out browser to `/sign-in` and answers a signed-in one with 404. New event leads to a page that `m1-11-propose` adds, and answers 404 until then. Sign out posts to `/sign-out`, which `features/sign-in.md` covers.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- Playwright's Chromium is installed for the version in `package-lock.json`: `npx playwright install chromium`, once per machine.

- **Shell.** Run `node .cursor/skills/verify-crea/verify.ts drive shell`. It runs `test/live/shell.ts` against the launched runner. The output has `ok: true` and one result with `script: "shell"`, `status: 200`, `requests` (the number of addresses the page asked for), `elsewhere: []`, `fonts` (whose `heading` starts with `"Host Grotesk"` and whose `loaded` includes `Host Grotesk`), `rows: {"375":2,"1280":1}`, `design: []`, `longNamesWidth: 320`, `polish: [["Host Grotesk Light"],["Inter"]]`, and a `copies` object. The top bar's order and the absence of latin-ext font files print no field: a break shows in `error`. In `copies`, `fine` and `main-action` are `[]` and each broken copy lists its own failure, at one or both widths unless it says otherwise:
  - `scroll`: `375 px: the page scrolls sideways`;
  - `height`: `"Too small"`, `"Disabled"` and the inline `"Painted link"`, each `under 44`;
  - `label`: `name=unlabelled`, `name=reader-only`, `name=off-screen` and `name=transparent` (a label with `opacity:0`), each `has no visible label`;
  - `focus`: `focus is not visible on <button> "No ring"`, which comes after a date-and-time field, `focus is not visible on <a> "Skip to content": it stays off-screen when focused`, and `1 of 7 controls cannot be reached with Tab (<button> "Skipped by Tab")`. That button has `tabindex="-1"`, so it also shows no ring;
  - `colour-and-weight`: `rgb(51, 51, 51) on <p> "Grey words" is not a Crea Blue token`, the same for the gradient `<p> "Grey band"`, and `"Heavy words" is set at weight 600, above 500`;
  - `primary` and `signed-in`: `2 primary buttons`;
  - `form` and `form-main-action`: `the page has a form in <main> but no primary button there`;
  - `accessibility`: `accessibility: list`;
  - `signed-out`, once, with no width: `http://127.0.0.1:<port>/copy/signed-out went to http://127.0.0.1:<port>/sign-in, so it was not checked`.
- **Proof.** `evidence/shell/shell.txt` starts with `200 GET /` and holds the page. `evidence/shell/shell-1280.png` and `evidence/shell/shell-375.png` show the page at each width, `evidence/shell/long-names-320.png` the long names wrapping, and `evidence/shell/polish-names-320.png` the Polish names. `evidence/shell/result.json` holds the output of `drive`.
- **Bytes.** Run `npm run live -- shell --bench`. It starts its own runner, loads `/` once to warm up and then 10 times, each with an empty cache, and prints `median`, `range`, `min` and `max` in bytes, the `css`, `fonts` and `fontFiles` of one load, `errors`, and `n: 10`. It fails when a load is not 200 or the median is over 250,000. `fontFiles` should list only the two latin files; the bench does not check that, so read it. It does not use the launched runner.

## Gotchas

- A drive opens Chromium 15 times (the script's own checks, the design check on the page, and the design check on each of the 13 copies) and takes about 45 seconds.
- The copies are not routes of the app. The script serves them on a free port beside the runner, with the page's scripts removed so hydration cannot undo a change: `/copy/<id>` adds the copy's HTML to `<main>`, `/names?org=…&member=…` swaps the two placeholders, and `/sign-in` is the root page unchanged. A copy marked `session` answers a request without the cookie `session=copy` with a redirect to `/sign-in`. A copy marked `mainAction` gives New event the class of Events, which is what `pageHasMainAction` does.
- A signed-in page's own live script passes `designChecks` the session cookie it built, as `[{ name, value, url }]` with `url` the runner's address. Without it the check reports that the page went to the sign-in page, and checks nothing else.
- The stylesheet holds only classes written in `app/`, because `app/app.css` imports Tailwind with `source(".")`. A copy can use only classes the app already uses; anything else needs an inline style.
- On the local runner the CSS arrives twice: once as the stylesheet `/@react-router/critical.css`, and again inside the page's scripts for hot reload. `--bench` counts stylesheets and fonts only, so the dev-only copy is not counted.
- Playwright starts Chromium in its own process group, which the 5-minute limit's kill does not reach. Chromium still exits within about 200 ms of its script, because its control pipe closes. If a `chrome-headless-shell` process outlives a drive, that has changed.
- The design check reads the allowed colours from `app/app.css`. A colour written anywhere else fails it, even if it looks right.
- `polish` names the fonts as the font files call themselves: Host Grotesk's variable file calls itself `Host Grotesk Light`. A device font shows as `(device)`.
