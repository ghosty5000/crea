# Propose

A member of a team opens New event at `/o/<slug>/events/new`, fills in a title, a date and time, a place and a summary, and presses the form's one button, which says "Propose" when a lead must approve the event and "Publish" when the filing publishes at once. They land on the event's host view at `/o/<slug>/events/<id>`, whose first line says "Sent to a lead" or "Published". A form with a field at fault comes back with everything typed and one message under each such field. In a team where only leads may propose, a member gets a page that says so and holds no form. The live script makes three teams through the store and files every event through the page, in a real browser.

- Live scripts: `test/live/propose.ts`

## Sub-features

- `form`: the fields are Title, Date and time, Time zone, Place (optional) and Summary (optional), each with its label above it, then one sentence saying what the button does, the button, and Cancel. The form's button is the page's one primary; the top bar's New event steps down to a plain word.
- `button-by-rule`: the button says "Publish" for a lead, and for anyone in a team where nobody must approve; otherwise "Propose" (`outcomeFor` in `app/lib/propose.ts`, which asks `rules.file`).
- `time-zone`: the picker starts on the team's zone, named as the public page names it, such as "Eastern Time (America/New_York)". Every other zone the platform knows is listed by its IANA name.
- `field-errors`: a form sent with a field at fault answers 400 and comes back with what was typed, one message under each field at fault (`role="alert"`, tied to the field with `aria-describedby`, the field marked `aria-invalid`), and the focus on the first such field. The messages: "Enter a title.", "Enter a date and time.", "Pick a time zone from the list.", "Shorten the title to 200 characters or fewer. It has 201." (and the same for the place, 200, and the summary, 5,000).
- `files-once`: the form holds a token good for one submit by this person in this team for an hour. A double press, or the same request sent again, lands on the event the first one made. A form open for more than an hour comes back with "This form was open for more than an hour, so it was not sent. Press Propose again to send it." and a new token.
- `host-view`: `/o/<slug>/events/<id>` shows the status as a dot and a word ("Sent to a lead" in orange, "Published" in green, "Taken down" in grey), then the title, the time in the event's zone, the place and the summary, as guests see them. A published event has the link "Open the public page". A lead opens every event of the team; a member opens the published ones and their own; anything else is the gate's 404 (`hostViewOf` in `app/lib/host-view.ts`).
- `acknowledgement`: on the landing that follows a filing (`?filed=1`) the status line arrives once, a 160 ms fade and 4 px rise (`arrive` in `app/app.css`); with reduced motion it only fades.
- `leads-only`: where the team's `who_may_propose` is "leads", a member's New event page answers 403 and says "Only leads can add events in this team." and "Ask a lead to add your event.", with a link back to the events and no form, no button and no token. A form posted by hand as that member is refused the same way and saves nothing. The lead's form says Publish.
- `too-long`: a request body over 64 KB answers 413 with "This form was too long to send." inside the shell, and saves nothing.
- `rows-open`: on the Events page each row is one link to the event's host view.
- `design-checks`: the form, the form with its messages, the "only leads" page, both host views and the Events page with its links pass `designChecks` at 375 and 1280 px.

## How to get to it (user POV)

- Press New event in the top bar of any team page, or the New event button on a team's empty Events page.
- Press a row on the Events page to open that event's host view.
- After pressing Propose or Publish the browser lands on the new event's host view.
- Locally, `npm run dev-seed` and `npm run dev` make teams with stand-in people that cannot sign in on WorkOS's page; the live script reaches the pages with sessions it seals itself.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- `WORKOS_COOKIE_PASSWORD` is set (any value of 32 characters or more on the local runner), so the script can seal sessions.
- Playwright's Chromium and ffmpeg are installed for the version in `package-lock.json`. ffmpeg makes the recordings.

- **Drive.** Run `node .cursor/skills/verify-crea/verify.ts drive propose`. It runs `test/live/propose.ts` against the launched runner. The output has `ok: true`; `memberForm.button: "Propose"` and `leadForm.button: "Publish"`; `messages` with one message for the title and one for the time; `memberLanded.status: "Sent to a lead"` and `leadLanded.status: "Published"`; `yourProposals` and `needsApproval` each holding the proposal with its host view's address; `saved` with the proposal as the store holds it (`pending_approval`, `2026-12-21T00:00:00.000Z`); `leadsOnly.status: 403` with `forms: 0`, and `leadsOnlyEvents: 0`; `doubles: {"doublePress":1,"sentThrice":1,"events":4}`; `tooLong: 413`; every list in `design` empty; and `runner: "given"`.
- **Proof.** In `evidence/propose/`: `new-event-375.png`, `new-event-errors-375.png`, `new-event-filled-375.png`, `new-event-lead-375.png`, `host-view-sent-375.png`, `host-view-published-375.png`, `events-member-375.png`, `leads-only-375.png` and `public-page-after-publish-375.png` are the phone's screenshots at 2 device pixels to each CSS pixel, and `new-event-1280.png`, `new-event-errors-1280.png`, `host-view-sent-1280.png`, `host-view-published-1280.png`, `events-member-1280.png` and `leads-only-1280.png` the laptop's. `propose-member-flow.webm` records the member from the Events page through the messages to "Sent to a lead" and back to "Your proposals"; `propose-lead-flow.webm` records the lead from "Needs your approval" through Publish to the public page. `1-proposal-public-address.txt` is the guest's 404 for the proposal, `2-published-public-page.txt` the guest's 200 for the lead's event, `3-leads-only-*.txt` the "only leads" pages, `5-too-long.txt` the 413. `result.json` holds the output of `drive`.
- **Without launch.** `WORKOS_COOKIE_PASSWORD=<value> npm run live -- propose` runs the same script; it then starts a runner of its own and says `runner: "own"`.

## Gotchas

- Each run makes three new teams whose slugs end in a random tag (`film-society-<tag>`, `tokyo-crafts-<tag>`, `print-shop-<tag>`), so a second drive on the same runner starts clean.
- The script files nothing through the store: every event is made by the form. It reads what was saved through `test/live/lib/propose-store.ts`, in a process of its own.
- The form with its messages has no address of its own. Its design check opens the empty form and presses the button first (`designChecks`' third argument).
- The Approve button comes with `m1-13-approve`: the lead here opens the proposal's host view and reads it, and approves nothing.
- A drive opens Chromium about 20 times and takes about a minute and a half.
- The dates are fixed in the script. The store accepts a start time in the past, so the script keeps passing after 20 December 2026.
