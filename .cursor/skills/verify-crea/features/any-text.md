# Any text

A person can type an event's title, place and summary in any script, and every page shows the text as typed, laid out in its own direction. The limits are counted in characters as a person sees them, never in bytes: 200 for the title, 200 for the place and 5,000 for the summary. The live script files "冬の上映会", "Зимний показ", "عرض الشتاء" and "Café ☕ night" through the New event form as a lead and reads each public page as a guest in a real browser.

- Live scripts: `test/live/any-text.ts`

## Sub-features

- `byte-for-byte`: each title is stored, sent by the server and drawn by the browser with the same bytes that were typed.
- `direction`: the public page's heading carries `dir="auto"` (`UserText`), so the browser lays the Arabic title out right to left and the others left to right.
- `counted-as-seen`: a 460-character Japanese summary, 1,380 bytes, is saved whole and shown whole.
- `over-a-limit`: a 5,001-character summary returns the form holding all 5,001 characters and the other fields, with "Shorten the summary to 5,000 characters or fewer. It has 5,001." under the summary. Nothing is saved.
- `blank-title`: a title of only spaces, control characters or characters that draw nothing is refused with "Enter a title." (`test/propose.test.ts`).
- `too-long-to-read`: a request body over 64 KB answers 413 with a page inside the shell (`test/live/propose.ts`).

## How to get to it (user POV)

- Open New event from a team page and type in any language.
- Open the event's public page, its host view or the team's Events page.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- `WORKOS_COOKIE_PASSWORD` is set (any value of 32 characters or more on the local runner), so the script can seal sessions.
- Playwright's Chromium is installed for the version in `package-lock.json`.

- **Drive.** Run `node .cursor/skills/verify-crea/verify.ts drive any-text`. It runs `test/live/any-text.ts` against the launched runner. The output has `ok: true`; under `read`, for each of `japanese`, `russian`, `arabic` and `cafe`, `status: 200`, the title three times over (`stored`, `sent.text`, `drawn.text`) and `dir: "auto"`, with `drawn.direction: "rtl"` for `arabic` and `"ltr"` for the others; `japaneseSummary: {"characters":460,"bytes":1380}`; `tooLong.summaryCharacters: 5001` with the message under `said.summary`; and `runner: "given"`.
- **Proof.** In `evidence/any-text/`: `any-text-japanese.txt`, `any-text-russian.txt`, `any-text-arabic.txt` and `any-text-cafe.txt` are the public pages as a guest got them; `any-text-<key>-375.png` are their screenshots on a phone and `any-text-arabic-1280.png` the Arabic one on a laptop; `any-text-summary-too-long-375.png` is the form holding the summary that is too long. `result.json` holds the output of `drive`.
- **Without launch.** `WORKOS_COOKIE_PASSWORD=<value> npm run live -- any-text` runs the same script; it then starts a runner of its own and says `runner: "own"`.

## Gotchas

- The script compares bytes, so a font that lacks a script does not fail it: open the screenshots to see that each title is drawn in real letters and not in boxes.
- The script adds no page, so it runs no design checks: the form's and the host view's run in `test/live/propose.ts`, the public page's in `test/live/public-page.ts`.
- Each run makes new teams whose slugs end in a random tag, so a second drive on the same runner starts clean.
