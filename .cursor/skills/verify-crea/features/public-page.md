# Public page

A guest with no account opens `/o/<slug>/e/<event id>` and sees a published event's name, when and where, summary and hosting organization, in that order; every other event, and every address that names none, shows the same 404 page saying "This event is not available." The live script files an event through the store, sees its page answer 404, approves it through the store, sees the page answer 200, and drives the page in a real browser on a phone and a laptop.

- Live scripts: `test/live/public-page.ts`

## Sub-features

- `hidden-until-approved`: a pending event's page answers 404 with "This event is not available." and none of the event's words. After a lead approves it, the same address answers 200.
- `five-fields`: the published page shows the event name, the day and the time with its zone named ("7:00 PM Eastern Time"), the place, the summary and "Hosted by" the organization's name, in that order. The time sits in `<time datetime="2026-12-21T00:00:00.000Z">`.
- `phone-first`: at 375 x 667 px the name, the time and the place end above the bottom of the screen, with the 90-character title from `docs/ui.md`'s awkward fixtures wrapping to five lines.
- `user-text`: the heading carries `dir="auto"`, so a right-to-left title reads right to left. `test/public-page.test.ts` proves this for the Arabic, Japanese and Cyrillic titles of `m1-18-any-text`, and that a `<script>` title shows escaped.
- `no-cookie-read`: a request with a session cookie gets the same page, byte for byte, as one without.
- `not-available`: pending, taken down, a status this release does not know, an unknown id, and a right id under another team's slug all answer the same 404 page (`test/public-page.test.ts`). The live script checks the pending event and an unknown id.
- `design-checks`: the public page and the "not available" page pass `designChecks` at 375 and 1280 px.
- `tab-title`: the published page's tab reads "<event name> · <organization> · Crea" and every 404 reads "Event not available · Crea", with one `<title>` in the document. The live script checks both in the browser; `test/public-page.test.ts` checks the route's `meta` for a hidden event, an unknown id and another team's slug.
- `summary-lines`: each line of the summary is its own `dir="auto"` paragraph, so an Arabic line under an English one reads right to left; a blank line keeps its height (`test/public-page.test.ts`).
- `repeated-hour`: in the hour that happens twice when clocks go back, the zone is named in full ("1:30 AM Eastern Daylight Time" or "Eastern Standard Time"); every other hour keeps the everyday name (`test/time.test.ts`).
- `no-host-controls`: neither page has a form, a button, Sign out, New event, Approve or Propose (`test/public-page.test.ts`).

## How to get to it (user POV)

- A guest opens the link a host sent: `/o/<slug>/e/<event id>`, on the deployed site or on a PR's preview address. No sign-in.
- Locally: run `npm run dev-seed` and `npm run dev`. The seed's two events are pending, so their pages answer "This event is not available." until a lead approves one. Until `m1-13-approve` adds the Approve button there is no page that approves; the live script approves through the store.
- No page links here yet. `m1-10-events-home` and `m1-20-share-links` add the links a host copies.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- Playwright's Chromium and ffmpeg are installed for the version in `package-lock.json`: `npx playwright install chromium ffmpeg`, once per machine. ffmpeg makes the recording.

- **Drive.** Run `node .cursor/skills/verify-crea/verify.ts drive public-page`. It runs `test/live/public-page.ts` against the launched runner, with `CREA_STATE_DIR` set to that runner's state folder so the store writes land in the database it serves. The output has `ok: true` and one result with `script: "public-page"`, `before: 404`, `after: 200`, `approved: {"ok":true,"status":"published","published_revision":1,"replay":false}`, `phone` (the `bottoms` of the name, time and place, each at most 667, `headingDir: "auto"`, `scrollWidth: 375`), `design: {"public":[],"notAvailable":[]}` and `runner: "given"`.
- **Proof.** In `evidence/public-page/`: `1-pending.txt` starts with `404 GET /o/film-club/e/<id>` and holds "This event is not available."; `2-published.txt` starts with `200` and holds the five fields; `3-published-with-cookie.txt` holds the same page; `not-available-375.png`, `public-page-375.png`, `public-page-1280.png` and `not-available-1280.png` are the screenshots, at 2 device pixels to each CSS pixel; `public-page-flow.webm` records the phone visiting the pending page, then the published one after the approval. `result.json` holds the output of `drive`.
- **Without launch.** `npm run live -- public-page` runs the same script. `npm run live` does not pass a state folder, so the script starts a second runner of its own and drives that; its result then says `runner: "own"`.

## Gotchas

- Each drive files a new event in Film Club on the launched runner, so a second drive without `cleanup` and `launch` still passes, with a new id. Film Club, Ana (lead) and Sam (member) are made the first time and kept.
- The store writes run in a child process, `test/live/lib/public-page-store.ts`, because the local database engine prints notices of its own that would spoil the script's one JSON line. It opens the runner's database folder while the runner has it open; the runner sees each write on its next request.
- The "not available" page at 1280 px is an unknown id (`nosucheventid000`), because by then the filed event is public. Every hidden event gets the same page.
- A drive opens Chromium 5 times (the phone with its recording, the laptop, and two design checks that each open their own) and takes about 30 seconds.
- Without `CREA_EVIDENCE_DIR` the script records no video and saves no files.
- The times come from the runtime's `Intl`. A runtime with different time zone names would change "Eastern Time" in the page, and the script would say the published page does not show `7:00 PM Eastern Time`.
