# File a proposal

Filing lets a signed-in member type a screening into a form and send it to the lead as a pending proposal. The lead publishes it from its proposal page, and a guest then opens its public link with no account.

## Sub-features

- `file-signed-out` answers `GET /proposals/new` and `POST /proposals/new` with a 303 to `/sign-in` when the request has no `crea-session` cookie. The POST files nothing.
- `file-open` shows a `member` or the lead the Film Club host line, the heading `File a proposal`, four required fields, and one File button. The fields are Title, Start, Place, and Summary.
- `file-pass` files a pending proposal and redirects to `/proposals/<id>`. The id is the title in lowercase, with each run of characters other than `a-z` and `0-9` changed to one `-`, and no `-` at either end. `Spring screening` becomes `spring-screening`.
- `file-again` answers a POST whose id already exists, seeded or filed, with a 303 to that proposal. It files nothing and changes nothing. The form is checked first, so a POST with an existing id and a blank field gets the 400 of `file-wrong`.
- `file-wrong` returns 400 and files nothing when the title, the place, or the summary is blank after trimming. It does the same when the start is not a real date and time, and when the title gives an empty id or the id `new`. The form comes back with the typed values and one line in a `role="alert"` element.
- `file-publish` shows the lead a Publish button on `/proposals/<id>`. Publish reveals `/events/<id>` to a guest. A Publish POST from a `member` returns 403.

## How to get to it (user POV)

- Open `http://127.0.0.1:4317/sign-in`.
- Sign in as `film-club-member` with the member's password from `data/seed.json`. The sign-in lands on `http://127.0.0.1:4317/proposals/winter-screening`.
- Type `http://127.0.0.1:4317/proposals/new` into the address bar. No page links to the form.
- Fill in the four fields and choose the File button. The browser lands on the new proposal page.
- To publish it, sign in as `film-club-lead`. Then type the proposal URL, for example `http://127.0.0.1:4317/proposals/spring-screening`, and choose Publish.
- Open `http://127.0.0.1:4317/events/spring-screening` with no account.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.mjs doctor` prints `proposal=200` and `publish=yes`.
- The server was started by `launch` in this run, and nothing was filed or published in this process. After `drive-publish` the command fails, because it requires `GET /events/winter-screening` to return 404. A second `file-proposal` in the same process fails, because the public page is already visible before Publish.

- **Sign in as the member.** `file-proposal` posts `film-club-member` and the member's password from `data/seed.json` to `/sign-in`. It keeps the `crea-session` cookie for the next three requests.
- **Open the form.** The command requests `GET /proposals/new` with the member's cookie. The status is 200 and the body contains `<button type="submit">File</button>`.
- **File Spring screening.** The command posts the title `Spring screening`, the start `2026-04-12T19:00`, the place `Student center room 1`, and the summary `One public screening of a student film.` to `/proposals/new`. It does not follow the redirect. The status is 303 and the location is `/proposals/spring-screening`.
- **File it again.** The command sends the same POST. The status is 303 and the location is the same.
- **See the hidden guest link.** The command requests `GET /events/spring-screening` with no cookie. The status is 404.
- **Publish as the lead.** The command signs in as `film-club-lead` and sends `POST /proposals/spring-screening/approve` with the lead's cookie. The status is 303 and the location is `/events/spring-screening`.
- **Land on the public page.** The command requests `GET /events/spring-screening` with no cookie. The status is 200 and the heading is `Spring screening`. The `time` element has `datetime="2026-04-12T19:00:00-04:00"` and shows `April 12, 2026, 7:00 PM`. The body has no Publish button.
- **Check the seeded screening.** The command requests `GET /events/winter-screening` with no cookie. The status is 404, because the command never publishes Winter screening.
- **Read the result.** The command prints one JSON object with the id and the status of each step: `{"ok":true,"id":"spring-screening","memberSignIn":303,"form":200,"post":303,"again":303,"beforePublic":404,"leadSignIn":303,"approve":303,"publicStatus":200,"winterStatus":404}`.
- **Proof.** Read `.cursor/skills/verify-crea/evidence/file/before-public.txt`, `post.txt`, and `after-public.txt`. `post.txt` is the first file POST. The second POST and the lead's Publish POST have no file, and their statuses are the `again` and `approve` fields.
- **Measure it.** Run `node .cursor/skills/verify-crea/verify.mjs cleanup` first, because the command exits 1 when port 4317 is open. Then run `node .cursor/skills/verify-crea/verify.mjs bench-file`. It runs 1 warmup and then 10 member sequences. Each sequence starts a fresh server and signs in as the member before the timer starts. The timer covers one file POST and one GET of `/proposals/spring-screening` with the member's cookie. Then the sequence stops the server. The output has `ok`, `median`, `range`, `errors`, and `n`. The median and the range are in milliseconds. A POST that is not a 303 to `/proposals/spring-screening` counts as an error, and so does a proposal GET that is not 200. A pass has `errors` 0 and `n` 10. The command leaves no server running and writes no file under `run/`.

When `file-proposal` or `bench-file` fails, it prints one JSON object with `ok` set to false and an `error` that names the next command to run. It then exits 1.

## Gotchas

- No page links to `/proposals/new`. Type the path after sign-in. Sign-in still lands on `/proposals/winter-screening`.
- The Start field is a wall time in `America/New_York`. The server adds the offset in force at that wall time, so `2026-04-12T19:00` is stored as `2026-04-12T19:00:00-04:00` and `2026-12-20T19:00` as `2026-12-20T19:00:00-05:00`. A browser in another time zone sends the same digits and gets the same New York time.
- A start with seconds, such as `2026-04-12T19:00:30`, returns 400.
- The seed's `minimumLeadTimeDays` and `whoMayPropose` are not enforced: a start in the past is filed.
- A start earlier than `1883-11-18T12:04` returns 400. Before that time, the New York offset had seconds, and the server stores only whole minutes.
- The id comes from the title. A second POST with the same title lands on the first proposal, which keeps its start, place, and summary. A title that gives `winter-screening` lands on the seeded proposal.
- A title whose id is `new` returns 400, because `/proposals/new` is the form.
- Filed proposals live in server memory. A restart drops them, the same way it drops sessions.
- A request to `/proposals/<id>` with no cookie gets a 303 to `/sign-in` for any id, so it does not show which ids exist. A signed-in request for an unknown id gets 404.
- The guest link `/events/<id>` does not read the `crea-session` cookie.
- A POST body over 4096 bytes returns 413, so a very long summary fails before the form check.
- Do not start a second server. `bench-file` needs port 4317 free and starts its own servers.
