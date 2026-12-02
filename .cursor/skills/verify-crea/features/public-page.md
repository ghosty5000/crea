# Read the public page

The public page is the guest record of the screening. The guest opens one link and does not get an account.

## Sub-features

- `public-hidden` keeps the link empty while the proposal is pending.
- `public-visible` shows the screening after Publish.

## How to get to it (user POV)

- Open `http://127.0.0.1:4317/events/winter-screening` after a lead has chosen Publish in this server process.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.mjs doctor` prints `proposal=200`.
- For `public-visible`, Publish has already succeeded in this process. The seed alone is not enough. If Publish has not happened, the journey stops at `public-hidden` and reports that precondition.

- **Open the link before Publish.** Request `GET /events/winter-screening` on a fresh server. The status is 404 and the body does not contain `Winter screening`.
- **Open the link after Publish.** Run `node .cursor/skills/verify-crea/verify.mjs drive-publish`. Then the same GET returns 200. The heading is `Winter screening`, the host text is `Film Club`, the time is `December 20, 2026, 7:00 PM`, the place is `Student center room 1`, and the summary is `One public screening of a student film.`
- **Proof.** The after file `.cursor/skills/verify-crea/evidence/publish/after-public.txt` is the visible page. The before file is the hidden page.

## Gotchas

- A restart returns the proposal to pending. The guest link 404s again even though an earlier process had published it.
- The host line is uppercase on screen because of CSS. The HTML text remains `Film Club`.
- `GET /` is 404. There is no list of events.
