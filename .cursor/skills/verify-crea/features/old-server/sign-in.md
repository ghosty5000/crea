# Sign in

Sign in lets a Film Club member type a member id and a password, get a `crea-session` cookie, and land on the proposal page.

## Sub-features

- `sign-in-open` shows the Film Club host line, the heading `Sign in`, a member id field, a password field, and one Sign in button.
- `sign-in-pass` opens a session for a correct member id and password, sets `crea-session`, and redirects to the proposal page.
- `sign-in-wrong` refuses a wrong password or an unknown member id, sets no cookie, and shows the form again with the typed member id.

## How to get to it (user POV)

- Open `http://127.0.0.1:4317/sign-in`.
- Type `film-club-lead` as the member id and the lead's password from `data/seed.json`.
- Choose the Sign in button.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.mjs doctor` prints `proposal=200` and `publish=yes`. Doctor signs in as the lead and requires a 303 with a cookie, but does not read the redirect's location, so `sign-in-pass` needs the `sign-in` step below.
- The server was started by `launch` in this run. `sign-in` and `bench-sign-in` do not check that: they drive whatever listens on port 4317.

- **Open the page.** Run `curl -si http://127.0.0.1:4317/sign-in`. It returns 200. The body contains `<h1>Sign in</h1>`, a form that posts to `/sign-in`, the inputs `member` and `password`, and `<button type="submit">Sign in</button>`. It does not contain `Publish`.
- **Sign in as the lead.** Run `node .cursor/skills/verify-crea/verify.mjs sign-in --member film-club-lead --password lead-secret`. The command sends `POST /sign-in` and does not follow the redirect. It prints `{"ok":true,"member":"film-club-lead","location":"/proposals/winter-screening"}` and saves the cookie value to `.cursor/skills/verify-crea/run/session.cookie`.
- **Use a wrong password.** Run the same command with `--password nope`. It prints one JSON object with `ok` false and `status` 401, and exits 1. The cookie file is gone.
- **Measure it.** Run `node .cursor/skills/verify-crea/verify.mjs bench-sign-in`. It sends 1 warmup and 10 lead sign-ins, then prints `ok`, `median`, `range`, `errors`, and `n`. The median and the range are in milliseconds. A pass has `errors` 0 and `n` 10.
- **Proof.** Keep the JSON line that each command prints. The cookie file exists only after a `sign-in` that passed.

## Gotchas

- Sessions live in server memory. A restart drops them, so a saved cookie stops working after `cleanup` and `launch`.
- `sign-in` deletes the old cookie file before it posts. A failed sign-in leaves no cookie file.
- `sign-in` prints the member id it was given. The server does not send the member id back.
- The page never shows the password. The member id field keeps what was typed.
- Member ids are lowercase and case-sensitive. The server refuses `Film-club-lead`.
- A POST body over 4096 bytes returns 413.
- The cookie has no `Secure` attribute, because the server is plain http on 127.0.0.1.
