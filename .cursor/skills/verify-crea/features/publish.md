# Publish a proposal

Publish lets a lead open the seeded screening, choose Publish, and land on the public page a guest can open.

## Sub-features

- `proposal-open` shows the pending screening and one Publish button.
- `proposal-publish` confirms the screening and reveals the public page.
- `proposal-again` confirms an already published screening and stays on the same public path.

## How to get to it (user POV)

- Open `http://127.0.0.1:4317/proposals/winter-screening`.
- Choose the Publish button on that page.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.mjs doctor` prints `proposal=200` and `publish=yes`.
- The server was started from the pending seed in this run. A restart is required if an earlier Publish already ran in the process.

- **Open the proposal.** Open the proposal URL. `drive-publish` requests `GET /proposals/winter-screening`. The status is 200 and the body contains `Winter screening` and `<button type="submit">Publish</button>`.
- **See the hidden guest link.** Open the public URL before Publish. The same command requests `GET /events/winter-screening`. The status is 404 and the body does not contain `Winter screening`.
- **Choose Publish.** Choose Publish. The command sends `POST /proposals/winter-screening/approve` and does not follow the redirect. The status is 303 and the location is `/events/winter-screening`.
- **Land on the public page.** Open the location. The command requests `GET /events/winter-screening`. The status is 200, the heading is `Winter screening`, and the body has no Publish button.
- **Proof.** Read `.cursor/skills/verify-crea/evidence/publish/before-public.txt`, `before-proposal.txt`, `post.txt`, and `after-public.txt`.

## Gotchas

- The public link returns 404 until Publish. A 200 from a previous process is not this run.
- Restarting the server loads the pending seed again and hides the public page.
- A second Publish in the same process returns 303 to the same path. `drive-publish` does not send that second request.
- Do not start a second server. Port 4317 is already taken by the process this skill launched.
