# Publish a proposal

Publish lets the signed-in lead open the seeded screening, choose Publish, and land on the public page a guest can open.

## Sub-features

- `proposal-signed-out` answers the proposal page and the Publish POST with a 303 to `/sign-in` when the request has no `crea-session` cookie. The POST does not publish.
- `proposal-open` shows the lead the pending screening and one Publish button.
- `proposal-member` shows a `member` the five guest fields and no Publish button. A Publish POST from a `member` returns 403 and does not publish.
- `proposal-publish` confirms the screening and reveals the public page.
- `proposal-again` confirms an already published screening and stays on the same public path.

## How to get to it (user POV)

- Open `http://127.0.0.1:4317/sign-in`.
- Sign in as `film-club-lead` with the lead's password from `data/seed.json`. The sign-in lands on `http://127.0.0.1:4317/proposals/winter-screening`.
- Choose the Publish button on that page.
- To see the page without Publish, sign in as `film-club-member` instead.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.mjs doctor` prints `proposal=200` and `publish=yes`.
- The server was started from the pending seed in this run. A restart is required if an earlier Publish already ran in the process. `doctor` cannot tell: the lead's proposal page keeps its Publish button after Publish, so `doctor` still prints `publish=yes`.

- **Choose Publish with no cookie.** `drive-publish` first sends `POST /proposals/winter-screening/approve` with no cookie. The status is 303 and the location is `/sign-in`.
- **See the hidden guest link.** The same command requests `GET /events/winter-screening` with no cookie. The status is 404 and the body does not contain `Winter screening`.
- **Sign in as the lead.** The command posts `film-club-lead` and the lead's password from `data/seed.json` to `/sign-in`. It keeps the `crea-session` cookie for the next two requests.
- **Open the proposal.** The command requests `GET /proposals/winter-screening` with the lead's cookie. The status is 200 and the body contains `>Publish</button>`. The command checks only the button. `doctor` checks the title `Winter screening`.
- **Choose Publish.** The command sends `POST /proposals/winter-screening/approve` with the lead's cookie and does not follow the redirect. The status is 303 and the location is `/events/winter-screening`.
- **Land on the public page.** The command requests `GET /events/winter-screening` with no cookie. The status is 200, the heading is `Winter screening`, and the body has no Publish button.
- **Read the result.** The command prints one JSON object with the status of each step: `{"ok":true,"unsigned":303,"beforePublic":404,"signIn":303,"proposal":200,"post":303,"afterPublic":200}`.
- **Proof.** Read `.cursor/skills/verify-crea/evidence/publish/before-public.txt`, `before-proposal.txt`, `post.txt`, and `after-public.txt`. `post.txt` is the lead's POST. The POST with no cookie has no file, and its status is the `unsigned` field.
- **Try Publish as a member.** Run `node .cursor/skills/verify-crea/verify.mjs approve-as --member film-club-member`. The command signs in with that member's password from `data/seed.json` and sends the Publish POST with the cookie. Then it requests the public page with no cookie. It prints `ok`, `member`, `status`, and `public`, where `public` is the status of the public page. For `film-club-member`, `ok` is false and `status` is 403, and the command exits 1. `public` is 404 unless the lead already published in this process.
- **Publish as the lead.** Run the same command with `--member film-club-lead`. It prints `{"ok":true,"member":"film-club-lead","status":303,"public":200}`. `ok` is true only for a 303 to `/events/winter-screening` and a 200 public page.
- **Measure it.** Run `node .cursor/skills/verify-crea/verify.mjs cleanup` first, because the command exits 1 when port 4317 is open. Then run `node .cursor/skills/verify-crea/verify.mjs bench-approve`. It runs 1 warmup and then 10 lead sequences. Each sequence starts a fresh server and signs in as the lead before the timer starts. The timer covers one Publish POST and one GET of the public page. Then the sequence stops the server. The output has `ok`, `median`, `range`, `errors`, and `n`. The median and the range are in milliseconds. A POST that is not a 303 to `/events/winter-screening` counts as an error, and so does a public GET that is not 200. A pass has `errors` 0 and `n` 10. The command leaves no server running and writes no file under `run/`.

When `drive-publish`, `approve-as`, or `bench-approve` fails, it prints one JSON object with `ok` set to false and an `error` that names the next command to run. It then exits 1.

## Gotchas

- The public link returns 404 until Publish. A 200 from a previous process is not this run.
- Restarting the server loads the pending seed again and hides the public page.
- Sessions live in server memory. After `cleanup` and `launch`, an old cookie gets the same 303 to `/sign-in` as no cookie.
- A cookie value the server did not issue also gets a 303 to `/sign-in`.
- The proposal page that a `member` sees has the same body as the public page after Publish. Read `GET /events/winter-screening` to learn whether Publish ran.
- A second Publish from the lead in the same process returns 303 to the same path. `drive-publish` does not send that second request.
- Do not start a second server. Port 4317 is already taken by the process this skill launched. `bench-approve` needs that port free and starts its own servers.
