# Operator commands

The operator, the person who runs Crea, makes a team, invites people to it, takes a person off it and takes an event's page down, with four commands run from a terminal. A person invited gets WorkOS's email, sets a password on WorkOS's page, and lands on their team's empty Events page. A person removed is refused on their very next request, and signing in again does not bring them back until the operator invites them again.

- Live scripts: `test/live/operator-commands.ts`

## Sub-features

- `create-team` is `npm run ops -- create-team <name> <slug> <time zone>`. It saves the team in D1 (members may propose, a lead must approve, no minimum lead time), then makes a WorkOS organization whose external id is the team's id, and saves that organization's id on the team as `workos_org_id`. Run again, it finds the team and the WorkOS organization and changes nothing. A time zone the platform does not know is refused and nothing is made.
- `invite` is `npm run ops -- invite <slug> <email> <lead|member>`. WorkOS emails an invitation with that role, which expires in 7 days. Run again with the same role it sends nothing; with the other role it revokes the pending invitation and sends a new one. For a person removed before it first writes an `invited` row to `membership_changes`, which is what lets the sign-in callback add them again, with that role. For a person whose WorkOS membership was left behind by a removal whose WorkOS step failed, it sets that membership's role to the one given and sends no email. A person already on the team is left alone.
- `remove-member` is `npm run ops -- remove-member <slug> <email or WorkOS user id>`. It deletes the `memberships` row and writes a `removed` row first, in one batch, then deletes the person's WorkOS membership and revokes any pending invitation of the email. If a WorkOS step fails it prints `ok: false`, that the WorkOS step needs a retry, and the same command as the next one to run; the row is gone already. If WorkOS cannot say who the email is, nothing is removed and the next command takes the WorkOS user id instead.
- `take-down` is `npm run ops -- take-down <slug> <event id>`. It sets the event's status to `taken_down` and writes one `took_down` history row naming the operator, in one batch. The public page stops showing it. Run again, it changes nothing. It asks WorkOS nothing.
- `output`: each command prints `using the local database in <folder>` or `using the remote database crea-test on Cloudflare`, one line for each thing it did, then one JSON line with `ok`. A failure prints `ok: false. <what went wrong>` and `next: <command>`, and exits 1.

## How to get to it (user POV)

- The operator runs the commands from the repository root. `--local [folder]` (the default) uses a local database, by default the one `npm run dev` serves; `--remote` uses the D1 database `wrangler.jsonc` names, on Cloudflare, and needs `wrangler login`.
- The commands that ask WorkOS need its key: `doppler run -p crea -c stg -- npm run ops -- invite ops-club someone@example.com member --remote`.
- A person invited opens the email from WorkOS, sets a password, and lands on `/o/<slug>`, headed `Events`, with the team's name and theirs in the top bar.
- A person removed who clicks anything on their team's page sees `404 Not Found`.

## Driving it with verify-crea

Preconditions:

- `node .cursor/skills/verify-crea/verify.ts launch` printed `ok: true` and a `url`, with `WORKOS_COOKIE_PASSWORD` set (Doppler config `dev`, or the placeholder of `.github/workflows/checks.yml`).
- Playwright's Chromium is installed for the version in `package-lock.json`.

- **All four commands.** Run `node .cursor/skills/verify-crea/verify.ts drive operator-commands`. It runs `test/live/operator-commands.ts` against the launched runner with its state folder as `CREA_STATE_DIR`, and a stand-in for WorkOS on a local port. The output has `ok: true` and one entry with `runner: "given"`, a `team` such as `ops-club-3f9a1c2e` (the drive's own team, `ops-club-` and eight random characters), `workosOrganizations: 1`, `invitationExpiresInDays: 7`, `newcomerJoined: ["added"]`, `landedOn: "/o/<team>"`, `newcomerPage: 200`, a `seen` that starts `Ops Club Events New event Noor Newcomer Sign out`, `design: []`, `takeDown: { publicBefore: true, publicAfter: false, tookDownRows: 1 }`, `removedNextRequest: 404`, `removedSignInAgain: "removed"`, `changes: ["added member", "removed", "invited lead"]`, `invitedBack: 200` and `invitationsSent: 3` (the newcomer, the lead, the newcomer again).
- **Proof.** `evidence/operator-commands/ops-01-create-team.txt` to `ops-11-invite.txt` hold each command line, what it printed and its exit code: the second `create-team` says `already linked`, the second `invite` says `already has a pending invitation`, the second `take-down` says `already taken down`, the first `remove-member` ends `exit 1` with `the WorkOS step needs a retry` and `next: npm run ops -- remove-member <team> newcomer@example.com`, and the last `invite` says `wrote an invited row`. `page-1-teams-newcomer.txt` starts `302 GET /teams` and holds `< Location: /o/<team>`; `page-2-events-newcomer.txt` starts `200` and holds `Events`, `Ops Club` and `Noor Newcomer`; `page-3-events-removed.txt` and `page-4-events-removed-signed-in-again.txt` start `404`; `page-5-events-invited-back.txt` starts `200`. `page-events-newcomer-375.png` and `-1280.png` show the newcomer's empty Events page. No file holds a cookie value or a key.
- **Twice on one launch.** Run the same `drive operator-commands` again without a new `launch`. It prints `ok: true` again, with another `team`. Each drive makes its own team, and each WorkOS stand-in gives out ids no other does, so the first drive's team, people and events are still in the launched database and the second drive does not meet them.
- **Kept after cleanup.** Run `node .cursor/skills/verify-crea/verify.ts cleanup`. It prints `ok: true`, and `evidence/operator-commands/` still holds every file above.

## Gotchas

- WorkOS is a stand-in (`test/lib/workos-stand-in.ts`) in every check, so nothing is emailed and no key is needed. It answers as WorkOS's API reference says the real one does, which nobody has yet compared with WorkOS staging. By hand, with Doppler config `stg`: `create-team` a test team, `invite` your own address, open the email, set a password, and land on the team's Events page; the link works once.
- "Accepts the invitation" and "signs in" in the script are the stand-in turning the invitation into a membership and the callback's copy of it (`addMemberFromWorkos`), then a session sealed with `WORKOS_COOKIE_PASSWORD`. WorkOS's hosted page is not driven.
- `--remote` has not been run by any check: no check holds Cloudflare credentials. `test/ops-cli.test.ts` proves only the config it writes. It never applies migrations.
- WorkOS must hold the roles `lead` and `member` (WorkOS dashboard, Roles). An invitation with a role WorkOS does not have is refused by WorkOS, and `invite` prints its answer.
- `remove-member` by WorkOS user id does not look for pending invitations, which WorkOS lists by email; it says so. Run it with the email to revoke them.
- The rows these commands write name the actor `operator`, or `CREA_OPERATOR` when it is set.
- In a checkout whose `node_modules` is a link, as in a worktree, the page's script does not load in the browser; the screenshots show the server's page, which is the same.
