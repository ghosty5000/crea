# Sign-in

A person signs in on WorkOS's hosted page and comes back to Crea, which remembers them with a sealed session cookie and shows their email at `/whoami`. `m1-08-membership-gate` extends this file with sign-out and the team gate, and deletes `/whoami`.

## Sub-features

- `sign-in-redirect` answers `GET /sign-in` with a 302 to `https://api.workos.com/user_management/authorize`. Its `redirect_uri` is `/callback` on the address the request came in on, so the local runner, each preview and the deployed site each get sent back to themselves. It sets the one-time cookie `crea-sign-in`, which is `HttpOnly`, `SameSite=Lax`, lasts 10 minutes, and is `Secure` when the address is `https://`. The answer carries `Cache-Control: no-store`.
- `callback` answers `GET /callback?code=…&state=…`. It accepts the code only when `state` is the one in this browser's `crea-sign-in` cookie. Then it asks WorkOS once who the code belongs to and for the session id, sets `crea-session`, clears `crea-sign-in` and sends the browser to `/whoami`. Any other request gets a 400 with `Sign-in did not finish. Open /sign-in to try again.` and no session. Both answers carry `Cache-Control: no-store`.
- `session-cookie` is `crea-session`: the person's WorkOS id and email and the id WorkOS gave this sign-in (the `sid` claim of its access token), sealed with `WORKOS_COOKIE_PASSWORD`. Its value starts with the version mark `v1.`. The mark is sealed in with the session, so a cookie whose mark was changed does not open. It is `HttpOnly`, `SameSite=Lax`, lasts 7 days, and is `Secure` when the address is `https://`. Crea reads it without asking WorkOS.
- `whoami` answers `GET /whoami` with a page headed `Your account` that says `Signed in as <email>`. It has no top bar, because sign-in alone knows no team. With no cookie, a garbled cookie, a cookie without the `v1.` mark, a cookie sealed with another password, one with no session id or one older than 7 days, it answers with a 302 to `/sign-in`. Both answers carry `Cache-Control: private, no-store`.

## How to get to it (user POV)

- Open `/sign-in` on Crea's address. WorkOS's page asks for the email and the password. After that the browser lands on `/whoami`.
- Open `/whoami` while signed out. The browser goes to `/sign-in`, then to WorkOS's page.
- No page links to `/sign-in` yet. Type the address.

## Driving it with verify-crea

Preconditions:

- Every command here runs under `doppler run -p crea -c dev --`, which hands the local runner and the live script the WorkOS staging keys, the cookie password and the test person from Doppler config `dev`. `launch` needs it too, because the runner reads the keys when it starts.
- `doppler run -p crea -c dev -- node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`.
- `node .cursor/skills/verify-crea/verify.ts doctor` printed `ok: true`.
- The WorkOS staging environment allows the redirect URI `http://127.0.0.1:*/callback`, and the test person's email is verified there.

- **Crea's half and WorkOS's two answers.** Run `doppler run -p crea -c dev -- node .cursor/skills/verify-crea/verify.ts drive sign-in`. It runs `test/live/sign-in.ts` against the launched runner. The output has `ok: true` and one entry in `results` with `script: "sign-in"`, `signedOut: 302`, `garbled: 302`, `signIn: 302`, a `callbackAddress` that is the runner's own address followed by `/callback`, `wrongState: 400`, `whoami: 200`, an `email` equal to `WORKOS_TEST_EMAIL`, `callbackAddressAllowed: true` and `passwordAcceptedByApi: true`. The script also opens `/whoami` signed in, in a real browser at 375 and 1280 px, and runs the design check of `DESIGN.md` on it. A page that breaks it gives `ok: false` and an `error` that starts `the design checks failed on /whoami signed in`.
- **Proof.** `evidence/sign-in/1-whoami-signed-out.txt` and `2-whoami-garbled-cookie.txt` each start with `302 GET /whoami` and hold `< Location: /sign-in`. `3-sign-in.txt` starts with `302 GET /sign-in` and holds the WorkOS address and the flags of `crea-sign-in`. `4-sign-in-https.txt` is the same request posed as `https://192.0.2.1`, and its cookie line ends in `Secure`. `5-callback-wrong-state.txt` starts with `400 GET /callback`. `6-workos-authorize.txt` holds where WorkOS sent the browser. `workos-password.txt` holds WorkOS's status and the email it answered with. `7-whoami-signed-in.txt` starts with `200 GET /whoami` and contains `Signed in as`. Files 1, 2 and 7 hold `< Cache-Control: private, no-store`, and files 3, 4 and 5 hold `< Cache-Control: no-store`. `result.json` holds the output of `drive`. No file holds a cookie value, a code or a password.
- **Without the test person.** With `WORKOS_TEST_EMAIL` or `WORKOS_TEST_PASSWORD` unset, as on GitHub, the script asks WorkOS nothing. It prints a notice that starts `sign-in: the WorkOS round trip was skipped` and the output has `roundTrip: "skipped: …"`, `ok: true` and `email: "live-script@example.com"`.
- **Speed.** Run `doppler run -p crea -c dev -- npm run live -- sign-in --bench`. It starts its own runner, sends 1 warmup and 10 timed `GET /whoami` with a session cookie, and prints `median`, `range`, `min` and `max` in milliseconds, and `errors`.

## Gotchas

- The script does not type the password into WorkOS's hosted page, and so never reaches `/callback` with a real code. That page needs a real browser. Every run says so in `roundTrip`. Until a browser drives it, the full round trip is proven by hand: open `/sign-in` on the address `npm run dev` prints, under `doppler run -p crea -c dev --`, and sign in as the test person.
- What stands in for the hosted page: the script asks WorkOS's API whether `WORKOS_TEST_PASSWORD` belongs to `WORKOS_TEST_EMAIL`, then seals a session for the person WorkOS answered with and reads the email back from `/whoami`. `test/auth.test.ts` covers the callback's exchange against a stand-in for WorkOS.
- Without `doppler run -p crea -c dev --` the runner has no cookie password, `/whoami` answers 500 and the drive fails with `WORKOS_COOKIE_PASSWORD is not set`.
- The cookie password in `.github/workflows/checks.yml` is a placeholder that anyone can read. The local runner accepts it, which is how GitHub's checks run without a secret. A deployed build that holds it, or any cookie password with `placeholder` in it in any letter case, answers `/whoami` and `/callback` with a 500 and sets no session.
- The local runner picks a free port for every launch, so WorkOS must allow `http://127.0.0.1:*/callback`, with the `*` in place of the port. WorkOS answers an address it does not allow with a redirect to its own `/redirect-uri-invalid` page, and the drive fails with the address to add.
- WorkOS asks for a code sent by email the first time a person with an unverified email signs in. The API answers 403 for that person until the email is verified, and may send the email again on every run.
- The session cookie is a working sign-in for 7 days wherever the same cookie password is in use. The script never prints or saves it.
- Never add a `.dev.vars` file. Keys reach the runner only through `doppler run -p crea -c dev --`.
