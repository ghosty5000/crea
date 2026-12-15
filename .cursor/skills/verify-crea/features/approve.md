# Approve

A lead of a team opens an event that waits for approval at `/o/<slug>/events/<id>`, reads the status line and the details as guests will see them, and presses the page's one button, Approve. The button posts to `/o/<slug>/events/<id>/approve` with the number of the revision the page showed, and the lead lands on the event's public page, `/o/<slug>/e/<id>`, which a guest can now open. If the event changed after the lead's page was drawn, nothing is approved and the lead sees the event again with "This changed since you opened it." A member sees no button, and nobody outside the team can approve. The live script makes the teams through the store, files events through the New event form, and approves only by pressing the button or sending its POST.

- Live scripts: `test/live/approve.ts`

## Sub-features

- `button`: a lead's host view of an event that waits shows, in order, the status line, the details and one form with one button, "Approve". The form posts to the event's approve address and holds a hidden `revision` with the number of the revision shown. Approve is the page's one primary; the top bar's New event steps down to a plain word.
- `button-by-rule`: the button is offered exactly when the publish rule would accept the revision shown from this person (`approvableRevision` in `app/lib/host-view.ts`, which asks `rules.approve`). A member, a published event, a taken-down event and a revision that is not waiting get no button.
- `approve`: the POST calls the store's `approveEvent`. The revision becomes accepted by this lead, the event published, and the history gains one `accepted` row. The answer is a redirect to the public page.
- `second-approve`: the same POST again, by this lead or another lead of the team, is answered with the same redirect and writes nothing.
- `stale`: an approve for a revision that no longer waits (the words changed, or the operator took the event down) approves nothing and redirects to `/o/<slug>/events/<id>?changed=1`. That page says "This changed since you opened it." in orange above the status line (`role="alert"`), shows the event as it is now, and its button carries the new revision's number, or is gone when there is nothing to approve.
- `member-refused`: a member's POST is answered 403 before the form or the event is read, the same for every id.
- `other-team`: another team's lead, and anyone not on the team, gets the gate's 404 at the approve address. The team's own lead gets the same 404 for another team's event id, an id nobody has, and a POST that names no revision the event has. With no session the POST is sent to `/sign-in`.
- `get`: opening the approve address in a browser sends a member of the team to the event's host view.
- `design-checks`: the host view with the Approve button, and with the "changed" message, pass `designChecks` at 375 and 1280 px.

## How to get to it (user POV)

- As a lead, press a row under "Needs your approval" on the Events page. The event's host view has the Approve button.
- Press Approve. The browser lands on the event's public page.
- Locally, `npm run dev-seed` and `npm run dev` make teams with stand-in people that cannot sign in on WorkOS's page; the live script reaches the pages with sessions it seals itself.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- `WORKOS_COOKIE_PASSWORD` is set (any value of 32 characters or more on the local runner), so the script can seal sessions.
- Playwright's Chromium and ffmpeg are installed for the version in `package-lock.json`. ffmpeg makes the recording.

- **Drive.** Run `node .cursor/skills/verify-crea/verify.ts drive approve`. It runs `test/live/approve.ts` against the launched runner. The output has `ok: true`; `memberHostView` with `forms: 0` and `primaries: ["New event"]`; `guestBefore: 404`; `leadHostView` with `button: "Approve"`, `revision: "1"`, `primaries: ["Approve"]` and the event's approve address as `action`; `leadLanded.address` the event's public address; `guestAfter: 200`; `approved.history` ending in `accepted by user_propose_film_lead`; `secondApprove` with `status: 302`, the same public address and the same two history rows; `refusals` with 403 for the member, 404 for Tokyo Crafts' lead at both addresses and for Print Shop's member, and `302 to /sign-in` for nobody signed in; `secondEvent.status: "pending_approval"`; `changed` with `alerts: ["This changed since you opened it."]`, the new title and `revision: "2"`; `afterStale.status: "pending_approval"`; `afterSecondPress.title` the new title; every list in `design` empty; and `runner: "given"`.
- **Proof.** In `evidence/approve/`: `host-view-member-375.png` is the member's host view with no button; `host-view-approve-375.png` and `host-view-approve-1280.png` the lead's with the button; `public-page-after-approve-375.png` where the lead lands; `host-view-changed-375.png` and `host-view-changed-1280.png` the host view with the "changed" message; `host-view-approve-arabic-375.png` the button under a right-to-left title. The phone's screenshots are at 2 device pixels to each CSS pixel. `approve-lead-flow.webm` records the lead on a phone from "Needs your approval" through Approve to the public page, then a stale Approve, the "changed" message and a second Approve. `1-public-before-approve.txt` is the guest's 404 before the approval and `2-public-after-approve.txt` the guest's 200 after it; `4-approve-as-*.txt` are the refused POSTs, `4-public-second-event.txt` the guest's 404 for the event nobody approved, and `5-public-after-stale-approve.txt` the guest's 404 after the stale Approve. `result.json` holds the output of `drive`.
- **Without launch.** `WORKOS_COOKIE_PASSWORD=<value> npm run live -- approve` runs the same script; it then starts a runner of its own and says `runner: "own"`.

## Gotchas

- Each run makes three new teams whose slugs end in a random tag, as `propose` does, so a second drive on the same runner starts clean.
- No page can change an event's words yet (editing comes in M2). The script makes the stale page with `test/live/lib/propose-store.ts change`, which writes a second revision in SQL while the lead's page is open.
- The "changed" message has an address, `?changed=1`, so its design check opens that address as the lead for an event that still waits. Anyone on the team who adds `?changed=1` by hand sees the line too; it changes nothing.
- The approve address is a `.ts` route with no page of its own. A refused POST sent by hand is a bare 403 or 404 with an empty body; a browser that runs the app's scripts draws the app's error page for it.
- A lead reads "Sent to a lead" as the status of an event that waits, the same words the member reads. The Events page names that section "Needs your approval".
- A drive opens Chromium about 10 times and takes about a minute.
