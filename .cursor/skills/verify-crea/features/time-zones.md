# Time zones

An event's time is typed as a date and time on the wall, in a zone the form names, and is saved as one exact moment with that zone beside it; every page then shows it in the event's own zone with the zone named, such as "7:00 PM Eastern Time". The live script files one event per team at the same wall time, 19:00 on 20 December 2026, through the New event form as each team's lead, and reads both public pages as a guest in a real browser.

- Live scripts: `test/live/time-zones.ts`

## Sub-features

- `zone-beside-the-field`: the New event form's Time zone picker starts on the team's zone and names it, "Eastern Time (America/New_York)" for Film Society and "Japan Standard Time (Asia/Tokyo)" for Tokyo Crafts.
- `same-wall-time`: 19:00 on 20 December 2026 is saved as `2026-12-21T00:00:00.000Z` in New York and `2026-12-20T10:00:00.000Z` in Tokyo (`instantOf` in `app/lib/time.ts`).
- `each-names-its-zone`: Film Society's public page reads "7:00 PM Eastern Time" and Tokyo Crafts' reads "7:00 PM Japan Standard Time", and their two `datetime` attributes differ by 14 hours.
- `picked-zone`: a lead who picks another zone in the picker files the event in that zone, and its pages show that zone's time.
- `skipped-time`: 02:30 on 14 March 2027 in New York, when the clocks go forward, returns the form with "The clocks go forward at that time, so it does not exist on that day. Pick another time." under the time. Nothing is saved.
- `repeated-time`: 01:30 on 7 November 2027 in New York, when the clocks go back, returns the form with "The clocks go back at that time, so it happens twice on that day. Pick another time." Nothing is saved.
- `no-zone-in-source`: no source file names a zone outside tests and the dev seed; the zones come from the platform's `Intl` (`test/time.test.ts`).

## How to get to it (user POV)

- Open New event from a team page: the Time zone picker is beside the Date and time field.
- Open any event's public page or host view, or the Events page: each time is followed by its zone's name.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- `WORKOS_COOKIE_PASSWORD` is set (any value of 32 characters or more on the local runner), so the script can seal sessions.
- Playwright's Chromium is installed for the version in `package-lock.json`.

- **Drive.** Run `node .cursor/skills/verify-crea/verify.ts drive time-zones`. It runs `test/live/time-zones.ts` against the launched runner. The output has `ok: true`; `pages.film.when` ending "7:00 PM Eastern Time" with `datetime: "2026-12-21T00:00:00.000Z"`; `pages.tokyo.when` ending "7:00 PM Japan Standard Time" with `datetime: "2026-12-20T10:00:00.000Z"`; `hoursApart: 14`; `pickedZone` with Tokyo's instant and zone; `messages.skipped` and `messages.repeated` each with the message and the typed time kept; and `runner: "given"`.
- **Proof.** In `evidence/time-zones/`: `public-page-film.txt` and `public-page-tokyo.txt` are the two public pages as a guest got them, `public-page-film-in-tokyo.txt` the page of the event filed with Tokyo's zone picked; `time-zones-film-375.png` and `time-zones-tokyo-375.png` are their screenshots on a phone; `time-zones-skipped-time-375.png` is the form with the message for the skipped time. `result.json` holds the output of `drive`.
- **Without launch.** `WORKOS_COOKIE_PASSWORD=<value> npm run live -- time-zones` runs the same script; it then starts a runner of its own and says `runner: "own"`.

## Gotchas

- The zone names come from the runtime's `Intl`. A runtime with other names for the zones changes the words and the script fails on `when`.
- The script adds no page, so it runs no design checks: the form's and the host view's run in `test/live/propose.ts`, the public page's in `test/live/public-page.ts`.
- Each run makes new teams whose slugs end in a random tag, so a second drive on the same runner starts clean.
- A lead's filing publishes at once, which is why the script files as each team's lead: the public page exists without an approval.
