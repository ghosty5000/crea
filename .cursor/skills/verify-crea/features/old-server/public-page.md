# Read the public page

The public page is the guest record of the screening. The guest opens one link and does not get an account. The link never asks for sign-in, before or after Publish.

## Sub-features

- `public-hidden` keeps the link empty while the proposal is pending. The response is 404, not a redirect to `/sign-in`.
- `public-visible` shows the screening after Publish to a guest with no cookie.

## How to get to it (user POV)

- Open `http://127.0.0.1:4317/events/winter-screening` after a lead has chosen Publish in this server process. You do not sign in.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.mjs doctor` prints `proposal=200`. It prints that after Publish too, so it does not show that the proposal is pending; a fresh `launch` does.
- Start from a fresh `launch`. `drive-publish` does Publish itself, and it fails when the guest link is already public, so run it once per launch.

- **Open the link before Publish.** On a fresh server, run `curl -si http://127.0.0.1:4317/events/winter-screening`. The `drive-publish` run in the next step also sends this request first and records it as `beforePublic` and `evidence/publish/before-public.txt`, so that one run proves both steps; never run `drive-publish` twice in one launch. The status is 404 and the body does not contain `Winter screening`.
- **Open the link after Publish.** Run `node .cursor/skills/verify-crea/verify.mjs drive-publish`. Then the same GET with no cookie returns 200. `drive-publish` checks the status, the heading `Winter screening` and that there is no Publish button. It does not check the other four fields, so read them in the after file: the host text is `Film Club`, the time is `December 20, 2026, 7:00 PM`, the place is `Student center room 1`, and the summary is `One public screening of a student film.`
- **Proof.** The after file `.cursor/skills/verify-crea/evidence/publish/after-public.txt` is the visible page. The before file is the hidden page. `drive-publish` sends both requests with no cookie.

## Gotchas

- The guest link does not read the `crea-session` cookie. A request with a member's cookie gets the same response as a request with no cookie.
- The page has no sign-in link and no navigation.
- A restart returns the proposal to pending. The guest link 404s again even though an earlier process had published it.
- The host line is uppercase on screen because of CSS. The HTML text remains `Film Club`.
- `GET /` is 404. There is no list of events.
