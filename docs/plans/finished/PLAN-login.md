# Organization login plan

The goal is one signed-in member who files one proposal, and one signed-in lead who approves it. A guest still opens the public link with no account. You run this plan box by box. You do not start the next PR until the current PR has its unit, live, and perf boxes checked.

This turn does not build those pages. The guest page stays the five fields you already reviewed. It does not gain navigation, a poster, or a sign-in link. The sign-in page in `pr-login-3-sign-in` is the first new page, and it is not in the repository until that PR is executed.

The verification harness is `.cursor/skills/verify-crea/verify.mjs`. Each PR that changes a page updates that harness and the feature file in the same commit. The installed create-verification-skill layout is `features/`. This plan keeps that directory. It does not add a browser-debug client, screenshots, traces, cloud agents, or a second server port.

## Landing order

1. `pr-login-1-members`
2. `pr-login-2-session`
3. `pr-login-3-sign-in`
4. `pr-login-4-gate`
5. `pr-login-5-file`

## Dependency graph

No PR is independent of the one before it. Only `pr-login-1-members` branches from trunk, which is `main` at `01b13b3`.

| PR | Waits for | Files it may edit |
| --- | --- | --- |
| `pr-login-1-members` | trunk | `data/seed.json`, `src/records.js`, `test/records.test.js` |
| `pr-login-2-session` | `pr-login-1-members` | `src/session.js`, `test/session.test.js` |
| `pr-login-3-sign-in` | `pr-login-2-session` | `src/server.js`, `test/sign-in.test.js`, `test/live-sign-in.js`, `.cursor/skills/verify-crea/verify.mjs`, `.cursor/skills/verify-crea/SKILL.md`, `.cursor/skills/verify-crea/features/sign-in.md`, `.cursor/skills/verify-crea/features/README.md` |
| `pr-login-4-gate` | `pr-login-3-sign-in` | `src/server.js`, `test/approval.test.js`, `test/live-approval.js`, `.cursor/skills/verify-crea/verify.mjs`, `.cursor/skills/verify-crea/features/publish.md`, `.cursor/skills/verify-crea/features/public-page.md` |
| `pr-login-5-file` | `pr-login-4-gate` | `src/server.js`, `test/file-page.test.js`, `test/live-file.js`, `.cursor/skills/verify-crea/verify.mjs`, `.cursor/skills/verify-crea/features/file.md`, `.cursor/skills/verify-crea/features/README.md` |

`pr-login-3-sign-in`, `pr-login-4-gate`, and `pr-login-5-file` each change a page a person uses. Wait for operator review before you merge any of them. The first two PRs merge on the checked boxes.

## Data the code keeps

The organization gains two members. The policy strings stay `members` and `lead`. They now name who can file and who can approve. `minimumLeadTimeDays` stays stored and unread.

```json
{
	"members": [
		{
			"id": "film-club-member",
			"name": "Film Club member",
			"role": "member",
			"password": "member-secret"
		},
		{
			"id": "film-club-lead",
			"name": "Film Club lead",
			"role": "lead",
			"password": "lead-secret"
		}
	]
}
```

A role is `member` or `lead`. Both roles may file. Only `lead` may approve. A guest has no member record and no cookie.

`loadSeed` rejects a missing member field, a role outside those two values, a duplicate member id, and a password that is empty. After parse, callers trust the record.

`openSession(members, memberId, password)` returns `{ token, member }` or fails. The token is 32 random bytes, hex encoded. A second successful call for the same member returns a new token for that same member id. The password compare uses `crypto.timingSafeEqual`. The token table lives in memory.

`ponytail:` a restart drops every session and returns the proposal to the seed. The upgrade path is a later store. Do not add that store in this plan.

The cookie name is `crea-session`. It is `HttpOnly` and `SameSite=Lax`. It is not `Secure`, because this server is `http://127.0.0.1:4317`.

The filed proposal id is `spring-screening`. Its guest fields are the title `Spring screening`, the start `2026-04-12T19:00:00-04:00`, the place `Student center room 1`, and the summary `One public screening of a student film.` The visible time is `April 12, 2026, 7:00 PM`.

## Checks that every PR runs

Run the probe on the parent commit first. Record the error or the median. Then run it on the PR.

Each fail number was chosen before any measurement. A miss means the PR waited on a database, a remote call, or a framework this slice does not need. Do not lower the number in the same PR.

Follow the benchmark checklist when you fill a perf box. Use 10 runs. Report the median, the range, the error count, and the limiter. Take the profile from one extra run, and keep that run out of the median. If the range is wider than the gap between the median and the fail number, mark the perf box failed as noise.

New harness commands print one JSON object on stdout when they pass. A failure prints one JSON object with `ok` set to `false` and an `error` string that names the next command to run. `drive-publish` stays green at the end of `pr-login-4-gate` and `pr-login-5-file`.

The runtime stays Node with no new dependency. The server stays on port 4317. The harness refuses to launch when that port is open.

## pr-login-1-members

### Depends on

- [x] Trunk is `main` at `01b13b3`. The guest page and Publish already exist. No member list exists.

### Files

- [x] Edit only `data/seed.json`, `src/records.js`, and `test/records.test.js`.

### Change

- [x] Add the two members to the seed and the parser. Add `mayFile(member)` and `mayApprove(member)`.

### Result

- [x] You can print Film Club member and Film Club lead. A member may file and may not approve. A lead may file and may approve.

### Verification

Unit

- [x] `node --test test/records.test.js` exits 0.
- [x] The test reads both member ids, names, roles, and passwords from `data/seed.json`.
- [x] The test rejects a duplicate member id, an empty password, and a role other than `member` or `lead`.
- [x] `mayFile` is true for both roles. `mayApprove` is true only for `lead`.

Live

- [x] Run `node src/records.js`.
- [x] Pass predicate. Stdout still contains `organization: Film Club`, `proposal: Winter screening`, `status: pending_approval`, and `public: none`. It also contains `member: Film Club member role=member` and `member: Film Club lead role=lead`.

Perf

- [x] Metric. Median milliseconds of 10 seed parses after 1 warmup, inside one process.
- [x] Probe. `node src/records.js --bench` prints `parse_ms median=… range=… errors=0 n=10`.
- [x] Trunk baseline, measured first. On `01b13b3`, run the same probe and record that median.
- [x] Fail number. Median above 20, `errors` other than 0, or a range wider than the gap to 20.

Evidence. Commit `052ebae`, merged to `main`. Unit: 23 of 23 pass. Live: the six lines print. Perf: trunk `01b13b3` median 0.049 ms, this PR 0.076 ms, each the median of 5 probe runs taken in turn (trunk 0.043 to 0.055, PR 0.053 to 0.104), errors 0, widest in-probe range 0.25 ms against a gap of 19.9 ms to the fail number. The limiter is the file read: `readFileSync` is 80% of a warm `loadSeed` call. The machine load average was 23 on 14 cores during the runs.

## pr-login-2-session

### Depends on

- [x] `pr-login-1-members` is merged, and its three boxes are checked.

### Files

- [x] Edit only `src/session.js` and `test/session.test.js`.

### Change

- [x] Add `openSession`. A wrong password fails. A second open for the same member returns a new token and the same member id.

### Result

- [x] You can open a session for Film Club lead and fail an open for a wrong password.

### Verification

Unit

- [x] `node --test test/session.test.js` exits 0.
- [x] The right password returns a token and the member id `film-club-lead`.
- [x] The wrong password throws. No token is readable afterward for that attempt.
- [x] A second open returns a different token and the same member id.
- [x] The tests assert the returned member id and the failure. They do not assert helper call order.

Live

- [x] Run `node src/session.js`.
- [x] Pass predicate. The first block prints `session: film-club-lead`. The second block prints `session: film-club-lead` and `same-member: yes`. The third block prints `session: denied`.

Perf

- [x] Metric. Median milliseconds of 10 `openSession` calls for the lead after 1 warmup.
- [x] Probe. `node src/session.js --bench` prints `session_ms median=… range=… errors=0 n=10`.
- [x] Trunk baseline, measured first. On the `pr-login-1-members` commit the probe fails because `src/session.js` is absent. Record that error.
- [x] Fail number. Median above 5, `errors` other than 0, or a range wider than the gap to 5.

Evidence. Commit `2101ce4`, merged to `main`. Unit: 27 of 27 pass. Live: the four lines print. Perf: on `052ebae` the probe fails with `Cannot find module src/session.js`. On this PR the median of 5 probe runs is 0.029 ms (0.027 to 0.037), errors 0, widest in-probe range 0.148 ms against a gap of 4.97 ms to the fail number. The limiter in a warm call is the two SHA-256 digests and the compare at 52%, then `randomBytes` at 39%. The 10 timed calls run before the JIT warms up, so the probe reads about 7 times a warm call (0.004 ms). The machine load average was 36 on 14 cores.

## pr-login-3-sign-in

### Depends on

- [x] `pr-login-2-session` is merged, and its three boxes are checked.

### Files

- [x] Edit only the files in the dependency graph for this PR.

### Change

- [x] Add `GET /sign-in` and `POST /sign-in`. The page uses the same document styles as the public page. The heading is `Sign in`. The form has the member id, the password, and one button named `Sign in`. A correct POST sets `crea-session` and returns 303 to `/proposals/winter-screening`. A wrong POST returns 401 and sets no cookie. Add `verify.mjs sign-in`, which saves the cookie and prints JSON.

### Result

- [x] You open the sign-in page, sign in as the lead, and the next response is the proposal page.

### Verification

Unit

- [x] `node --test test/sign-in.test.js` exits 0.
- [x] `GET /sign-in` returns 200 and the body contains `Sign in` and does not contain `Publish`.
- [x] The correct lead POST returns 303 to `/proposals/winter-screening` and a `set-cookie` header for `crea-session`.
- [x] A wrong password returns 401 and no `set-cookie` header.

Live

- [x] Run `node .cursor/skills/verify-crea/verify.mjs launch`.
- [x] Run `node .cursor/skills/verify-crea/verify.mjs sign-in --member film-club-lead --password lead-secret`.
- [x] Pass predicate. The JSON has `ok` true, `member` set to `film-club-lead`, and `location` set to `/proposals/winter-screening`.
- [x] Run `node .cursor/skills/verify-crea/verify.mjs cleanup`.

Perf

- [x] Metric. Median milliseconds of 10 correct sign-in POSTs after 1 warmup. Restart is not required between them.
- [x] Probe. `node .cursor/skills/verify-crea/verify.mjs bench-sign-in` prints one JSON object with `median`, `range`, `errors`, and `n` equal to 10.
- [x] Trunk baseline, measured first. On the `pr-login-2-session` commit, POST `/sign-in` and record 404.
- [x] Fail number. Median above 50, any sample other than 303, or a range wider than the gap to 50.

Operator review

- [x] The operator has opened `http://127.0.0.1:4317/sign-in` and approved the merge.

Evidence. Commit `53a7e4d` on `pr-login-3-sign-in`, not merged. Unit: 33 of 33 pass. Live: `sign-in` prints `ok` true, `member` `film-club-lead`, `location` `/proposals/winter-screening`, and a wrong password prints `ok` false with status 401. The body of the approved guest page is byte-identical to `main` at `01b13b3`. Perf: on `2101ce4`, `POST /sign-in` returns 404. On this PR the median of 5 bench runs is 1.03 ms (0.93 to 1.49), errors 0, widest in-run range 1.80 ms against a gap of 49 ms to the fail number. The limiter is the HTTP round trip: in an extra run a GET that returns 404 takes 0.36 ms, the sign-in POST takes 0.42 ms, and the handler alone takes 0.01 ms. The machine load average was 21 on 14 cores. `test/live-sign-in.js` was not created, because no check runs it.

Evidence. Merged to `main` by fast-forward on 2026-12-02. The operator tested on a server at `95d5bdf` and approved the merge in chat. `main` now has the same tree as `95d5bdf`, and 64 of 64 unit tests pass there.

## pr-login-4-gate

### Depends on

- [x] `pr-login-3-sign-in` is merged, its three boxes are checked, and the operator approved that page.

### Files

- [x] Edit only the files in the dependency graph for this PR.

### Change

- [x] A request with no cookie for `GET /proposals/winter-screening` or `POST /proposals/winter-screening/approve` returns 303 to `/sign-in` and does not publish. A member cookie can read the proposal and cannot approve. A lead cookie can approve. The guest path `/events/winter-screening` never redirects to sign-in. `drive-publish` signs in as the lead before Publish.

### Result

- [x] A guest still cannot see the screening before Publish. A member cannot publish it. The lead can.

### Verification

Unit

- [x] `node --test test/approval.test.js` exits 0.
- [x] No cookie. The proposal GET returns 303 to `/sign-in`. The approve POST returns 303 to `/sign-in`, and the proposal status stays `pending_approval`.
- [x] A member cookie. The proposal GET returns 200. The approve POST returns 403, and the status stays `pending_approval`.
- [x] A lead cookie. The approve POST returns 303 to `/events/winter-screening`, and the following GET returns the public page.
- [x] `GET /events/winter-screening` with no cookie stays 404 before that approval and 200 after it.

Live

- [x] Run `node .cursor/skills/verify-crea/verify.mjs drive-publish` on a fresh launch.
- [x] Pass predicate. The JSON has `ok` true. The saved `before-public.txt` starts with `404`. The saved `post.txt` starts with `303`. The saved `after-public.txt` starts with `200` and contains `<h1>Winter screening</h1>`.
- [x] A second command, `node .cursor/skills/verify-crea/verify.mjs approve-as --member film-club-member`, prints JSON with `ok` false and `status` 403.

Perf

- [x] Metric. Median milliseconds of 10 lead sequences of one approve POST and the followed GET, after 1 warmup. Restart the server for each sequence.
- [x] Probe. `node .cursor/skills/verify-crea/verify.mjs bench-approve` prints JSON with `n` equal to 10.
- [x] Trunk baseline, measured first. On the `pr-login-3-sign-in` commit, run `node test/live-approval.js --bench` and record that median. Also record that an unsigned approve POST still publishes, which this PR removes.
- [x] Fail number. Median above 100, any lead POST other than 303, any followed GET other than 200, or a range wider than the gap to 100.

Operator review

- [x] The operator has signed in as the lead, chosen Publish, and approved the merge.

Evidence. Commit `308259c` on `pr-login-4-gate`, stacked on the unmerged `pr-login-3-sign-in`. Unit: 37 of 37 pass. Live: on a fresh launch `drive-publish` prints `ok` true with `unsigned` 303, `beforePublic` 404, `post` 303, `afterPublic` 200, and the three evidence files match the predicate. `approve-as --member film-club-member` prints `ok` false and `status` 403. On a second fresh launch the same member command leaves the guest link at 404, and the lead command then makes it 200. The guest page and the lead proposal page are byte-identical to `main` at `01b13b3`. Perf: on `53a7e4d`, `node test/live-approval.js --bench` reads 5.82 ms (5.51 to 5.84 over 3 runs), and an approve POST with no cookie returns 303 and publishes. On this PR the median of 5 `bench-approve` runs is 2.61 ms (2.15 to 2.93), errors 0, widest in-run range 3.00 ms against a gap of 97 ms to the fail number. The two numbers are not like for like: the lead sign-in now warms each fresh server before the timer starts. The limiter is first-request cost in a new process: the same POST and GET take 1.08 ms on a warm server. The machine load average was 21 on 14 cores.

Evidence. Merged to `main` by fast-forward on 2026-12-02. The operator tested on a server at `95d5bdf` and approved the merge in chat. `main` now has the same tree as `95d5bdf`, and 64 of 64 unit tests pass there.

## pr-login-5-file

### Depends on

- [x] `pr-login-4-gate` is merged, its three boxes are checked, and the operator approved that page.

### Files

- [x] Edit only the files in the dependency graph for this PR.

### Change

- [x] Add `GET /proposals/new` and `POST /proposals/new` for a signed-in member. The form fields are the title, the start, the place, and the summary. The POST files `spring-screening` and returns 303 to `/proposals/spring-screening`. A second POST in the same process returns 303 to that same path and does not create another proposal. The lead approves it. The guest path is `/events/spring-screening`. No cookie on that path. Add `verify.mjs file-proposal` and `features/file.md`.

### Result

- [x] The member files Spring screening. The lead publishes it. A guest opens that link with no account.

### Verification

Unit

- [x] `node --test test/file-page.test.js` exits 0.
- [x] No cookie. `GET /proposals/new` returns 303 to `/sign-in`.
- [x] A member cookie. The first POST returns 303 to `/proposals/spring-screening`, and the proposal status is `pending_approval`.
- [x] The second POST returns 303 to that same path, and the stored id is still `spring-screening`.
- [x] A lead cookie then approves it. `GET /events/spring-screening` with no cookie returns 200 and contains `Spring screening`.

Live

- [x] Run `node .cursor/skills/verify-crea/verify.mjs file-proposal` on a fresh launch.
- [x] Pass predicate. The JSON has `ok` true, `id` set to `spring-screening`, and `publicStatus` 200. The body contains `Spring screening` and does not contain a Publish button.
- [x] `GET /events/winter-screening` in that same run is still 404 until the seeded proposal is approved. This command does not approve the seeded proposal.

Perf

- [x] Metric. Median milliseconds of 10 sequences of one file POST and the followed proposal GET, after 1 warmup. Restart the server for each sequence.
- [x] Probe. `node .cursor/skills/verify-crea/verify.mjs bench-file` prints JSON with `n` equal to 10.
- [x] Trunk baseline, measured first. On the `pr-login-4-gate` commit, POST `/proposals/new` and record 404.
- [x] Fail number. Median above 100, any file POST other than 303, any followed GET other than 200, or a range wider than the gap to 100.

Operator review

- [x] The operator has signed in as the member, filed Spring screening, signed in as the lead, published it, and opened the guest link with no cookie.

Evidence. Commit `95d5bdf` on `pr-login-5-file`, stacked on the unmerged `pr-login-4-gate`. Unit: 64 of 64 pass. Live: on a fresh launch `file-proposal` prints `ok` true, `id` `spring-screening`, `publicStatus` 200, and `winterStatus` 404. `evidence/file/after-public.txt` starts with `200`, contains `Spring screening`, and has no Publish button. `drive-publish` still prints `ok` true on a fresh launch. The Winter screening guest page and lead proposal page are byte-identical to `main` at `01b13b3`. The same journey also passed in a browser: the member filed through the form, the lead chose Publish, and the guest link opened. Perf: on `308259c`, `POST /proposals/new` returns 404. On this PR the median of 5 `bench-file` runs is 3.17 ms (2.95 to 3.64), errors 0, widest in-run range 7.27 ms against a gap of 97 ms to the fail number. The limiter is first-request cost in a new process: the same POST and GET take 0.90 ms on a warm server. The machine load average was 20 on 14 cores. Outside the file list: the three generated files under `evidence/file/`. Not created: `test/live-file.js`, because no check runs it. The start field is a `datetime-local` wall time in `America/New_York`, which the plan did not settle.

Evidence. Merged to `main` by fast-forward on 2026-12-02. The operator tested on a server at `95d5bdf` and approved the merge in chat. `main` now has the same tree as `95d5bdf`, and 64 of 64 unit tests pass there.

## Out of this plan

Login does not add payments, a discovery feed, email, or a send-to-network action. It does not enforce `minimumLeadTimeDays`. It does not add a second organization, a password reset, or an outside identity provider.

The guest page does not gain a sign-in link. The capstone prototype stays out of this repository.

A browser-debug client, a screenshot command, a performance trace, and cloud agents stay out. They do not earn a place in a one-port server whose proof is already the response status and the response body. `/maintain-verification-skill` is the later catch-up. It is not a substitute for updating `verify.mjs` and the feature file in the PR that changes the page.
