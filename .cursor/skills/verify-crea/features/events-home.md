# Events home

A member of a team opens `/o/<slug>`, where sign-in lands them, and sees the team's Events page inside the shell: "Needs your approval" first for a lead with proposals waiting, then "Your proposals", then "Published", each hidden when empty, each row the event's title and when it is in the event's own zone, and under "Your proposals" its status as a dot and a word. A person shown no event at all, on a team with none or with only other members' proposals, sees "No events yet." and "Propose the first one." with New event as the page's one primary. The live script seeds two teams through the store and opens the page in a real browser as each of their four people, as a second Film Society member, and as the lead of a third, empty team.

- Live scripts: `test/live/events-home.ts`

## Sub-features

- `sections`: the sections come in the order "Needs your approval", "Your proposals", "Published". Each heading has a hairline to its count. Every event is in one section at most, the first that fits it (`sectionsFor` in `app/lib/events-home.ts`).
- `needs-approval`: a lead sees every event of their team that waits for a lead, here and nowhere else, with no status word (the heading says it). A member never sees the section. A lead with nothing waiting does not see it either: it is hidden when empty.
- `your-proposals`: the events the person filed that are not public, with their status: "Sent to a lead" (orange dot) or "Taken down" (`label-2` grey dot). Hidden when empty. A lead's own filings publish at once, so a lead's list is usually hidden. Another member's proposal is never here, nor anywhere in the page's HTML or data.
- `published`: every published event of the team, whoever filed it, in the words of its published revision, never a newer one still waiting. No status word. Hidden when empty.
- `rows`: each row is the title through `UserText` (`dir="auto"`, `self-start`, so a right-to-left title sits above its date), then the time as `<time datetime>`, such as "Sun, Dec 20 · 7:00 PM Eastern Time" (the year is shown only for another year: "Fri, Jan 15, 2027 · ..."), then, under "Your proposals" only, the status. A zone the runtime does not know shows the time in UTC, named ("12:00 AM UTC"), and the page still loads. Soonest first in each section. Each row is one link to the event's host view, `/o/<slug>/events/<id>` (`features/propose.md`), so the whole row can be pressed.
- `empty-team`: a team with no events at all, or with none this person may see, says "No events yet." (`t-title3`) and "Propose the first one." (`t-sub`, `label-2`) with New event as a primary button inside the page; the top bar's New event steps down to a plain word, so the page has one primary.
- `own-team-only`: each person sees only their own team's rows; the other team's page is the gate's 404 (`test/events-home.test.ts`, "the page for team A contains no title from team B").
- `first-thing`: on a 375 x 667 phone, the lead's first section is "Needs your approval" and its first row, the waiting proposal with the 90-character title, ends above the bottom of the screen.
- `after-approval`: once a lead approves the proposal (through the store until `m1-13-approve`), the lead's page loses "Needs your approval" and the event moves to "Published" in date order.
- `design-checks`: the lead's page, the member's page and the empty page pass `designChecks` at 375 and 1280 px.

## How to get to it (user POV)

- Sign in. A person on one team lands on `/o/<slug>`; a person on several picks the team on `/teams`.
- Press Events in the top bar from any team page.
- Locally, `npm run dev-seed` and `npm run dev` make teams with stand-in people that cannot sign in on WorkOS's page; the live script reaches the page with sessions it seals itself.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- `WORKOS_COOKIE_PASSWORD` is set (any value of 32 characters or more on the local runner), so the script can seal sessions.
- Playwright's Chromium and ffmpeg are installed for the version in `package-lock.json`. ffmpeg makes the recording.

- **Drive.** Run `node .cursor/skills/verify-crea/verify.ts drive events-home`. It runs `test/live/events-home.ts` against the launched runner with `CREA_STATE_DIR` set, so the store writes land in the database the runner serves. The output has `ok: true`, `seen` with the sections and rows of each of the four people and the second Film Society member, `first.heading: "Needs your approval"` and `first.bottom` at most 667, `first.empty.primaries` with one New event inside the page, `afterApproval` with "Needs your approval" holding only the quiz night, and "Published" with the winter screening between the other two, `design: {"lead":[],"member":[],"empty":[]}` and `runner: "given"`.
- **Proof.** In `evidence/events-home/`: `events-<person>.txt` is each page as fetched (no cookie values); `events-<person>-at-other-team.txt` is the other team's 404; `events-lead-375.png`, `events-member-375.png`, `events-empty-375.png` and their `-1280.png` pairs are the screenshots at 2 device pixels to each CSS pixel; `events-lead-after-approval-375.png` is the lead's page after the approval; `events-home-flow.webm` records the lead's page on a phone, the approval and the reload. `result.json` holds the output of `drive`.
- **Without launch.** `WORKOS_COOKIE_PASSWORD=<value> npm run live -- events-home` runs the same script; it then starts a runner of its own and says `runner: "own"`.

## Gotchas

- Each run makes three new teams whose slugs end in a random tag (`film-society-<tag>`, `tokyo-crafts-<tag>`, `night-owls-<tag>`), so a second drive on the same runner starts clean and never meets the gate or public-page scripts' Film Club.
- The poster workshop is taken down by a plain SQL write in `test/live/lib/events-home-store.ts`, as `m1-09-operator-commands`' `take-down` will do it, until that command exists.
- A drive opens Chromium about 14 times and takes about a minute.
- The times come from the runtime's `Intl`. A runtime with other zone names changes the rows' words and the script fails on `when`.
