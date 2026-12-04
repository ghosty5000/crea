# First slice plan

The goal is one seeded organization, one seeded proposal, one approval, and one public link. You run this plan box by box. You do not start the next PR until the current PR has its unit, live, and perf boxes checked.

This plan does not add the capstone prototype. `CAPSTONE.md` stays as it is. Guest pass, check-in, insights, and fast publish stay in the capstone folder.

## Landing order

1. `pr-1-seed`
2. `pr-2-publish`
3. `pr-3-public-page`
4. `pr-4-approval`

## Dependency graph

No PR is independent of the one before it. Only `pr-1-seed` branches from trunk.

| PR | Waits for | Files it may edit |
| --- | --- | --- |
| `pr-1-seed` | trunk | `package.json`, `data/seed.json`, `src/records.js`, `test/records.test.js` |
| `pr-2-publish` | `pr-1-seed` | `package.json`, `src/publish.js`, `test/publish.test.js` |
| `pr-3-public-page` | `pr-2-publish` | `package.json`, `src/server.js`, `test/server.test.js`, `test/live-public.js` |
| `pr-4-approval` | `pr-3-public-page` | `package.json`, `src/server.js`, `test/approval.test.js`, `test/live-approval.js` |

`pr-3-public-page` and `pr-4-approval` each change a page a person uses. Wait for operator review before you merge either one. `pr-1-seed` and `pr-2-publish` merge on the checked boxes.

## Data the code keeps

The seed file is the only product data. The process loads it at start and keeps the result in memory. A restart loads the seed again, so a restart returns the proposal to `pending_approval`.

`ponytail:` in-memory state loses an approval on restart. The upgrade path is a later slice that stores the published record. Do not add that store in this plan.

```json
{
	"organization": {
		"id": "film-club",
		"name": "Film Club",
		"publishPolicy": {
			"whoMayPropose": "members",
			"whoMustApprove": "lead",
			"minimumLeadTimeDays": 10
		}
	},
	"proposal": {
		"id": "winter-screening",
		"title": "Winter screening",
		"startsAt": "2026-12-20T19:00:00-05:00",
		"place": "Student center room 1",
		"summary": "One public screening of a student film.",
		"status": "pending_approval"
	}
}
```

A proposal status is `pending_approval` or `published`. The public link is not a stored field. `publicPath` returns null for `pending_approval`. It returns `/events/` plus the proposal id for `published`. For this seed, that path is `/events/winter-screening`.

`whoMayPropose` and `minimumLeadTimeDays` are stored. No function in this plan reads them. `whoMustApprove` is the only policy field the transition reads. A non-empty string means the proposal stays `pending_approval` until approval. `null` means filing publishes it. The seeded policy uses `"lead"`, so the seeded proposal stays pending until approval.

`loadSeed` parses the seed file and any snapshot the server loads. It rejects all of the following.

- A missing field.
- An id outside `[a-z0-9-]`.
- A `startsAt` value that is not an ISO instant with a numeric offset.
- A status outside `pending_approval` and `published`.
- Status `pending_approval` when `whoMustApprove` is `null`.

After a record parses, callers trust it.

`file` and `approve` are pure functions. `file` uses the policy. `approve` publishes a `pending_approval` proposal. A second `approve` on a `published` proposal returns that same proposal and the same path.

The public page and the proposal record use the same guest fields. Those fields are the title, the start, the place, the summary, and the organization name.

## Checks that every PR runs

Run the probe on the parent commit first. Record the error or the median. Then run it on the PR.

Each fail number was chosen before any measurement. A miss means the PR waited on a database, a remote call, or a framework this slice does not need. The number is not a tuned budget. Do not lower it in the same PR.

Follow the benchmark checklist when you fill a perf box. Use 10 runs. Report the median, the range, the error count, and the limiter. Take the profile from one extra run, and keep that run out of the median. If the range is wider than the gap between the median and the fail number, mark the perf box failed as noise. Confirm that the timed work happened. Confirm that the responses match the live pass predicate.

The old server runs on Node with `node:test`, `node:http`, and `node:fs`. Outside packages and the build step now follow "Outside packages" in `PLAN-m1.md`, which replaces the ban on dependencies and a compile step.

## pr-1-seed

### Depends on

- [ ] Trunk contains `README.md` and `CAPSTONE.md`, and no application files.

### Files

- [ ] Edit only `package.json`, `data/seed.json`, `src/records.js`, and `test/records.test.js`.

### Change

- [ ] Add the seed and the parser. `package.json` sets `"type": "module"` and a `test` script of `node --test`. It has no dependencies.

### Result

- [ ] You can print one organization, `Film Club`, and one proposal, `Winter screening`, with status `pending_approval` and no public link.

### Verification

Unit

- [ ] `node --test test/records.test.js` exits 0.
- [ ] The test loads `data/seed.json` and reads `Film Club`, `members`, `lead`, `10`, `Winter screening`, `pending_approval`, and a null public path.
- [ ] The test rejects a seed that is `pending_approval` while `whoMustApprove` is `null`.

Live

- [ ] Run `node src/records.js`.
- [ ] Pass predicate. Stdout contains `organization: Film Club`, `proposal: Winter screening`, `status: pending_approval`, and `public: none`.

Perf

- [ ] Metric. Median milliseconds of 10 seed parses after 1 warmup, inside one process.
- [ ] Probe. `node src/records.js --bench` prints `parse_ms median=… range=… errors=0 n=10`.
- [ ] Trunk baseline, measured first. On trunk the probe fails because `src/records.js` is absent. Record that error.
- [ ] Fail number. Median above 20, `errors` other than 0, or a range wider than the gap to 20.

## pr-2-publish

### Depends on

- [ ] `pr-1-seed` is merged, and its three boxes are checked.

### Files

- [ ] Edit only `package.json`, `src/publish.js`, and `test/publish.test.js`.

### Change

- [ ] Add `file` and `approve`. Add a `publish` script that runs `node src/publish.js`.

### Result

- [ ] Approving the seeded proposal once yields status `published` and path `/events/winter-screening`. Approving it again yields that same path.

### Verification

Unit

- [ ] `node --test test/publish.test.js` exits 0.
- [ ] `file` with `whoMustApprove` set to `lead` returns `pending_approval` and a null public path.
- [ ] `file` with `whoMustApprove` set to `null` returns `published` and `/events/` plus the proposal id.
- [ ] `approve` on the seeded proposal returns `published` and `/events/winter-screening`.
- [ ] A second `approve` returns the same status and the same path.
- [ ] The tests assert returned records. They do not assert helper call order.

Live

- [ ] Run `node src/publish.js`.
- [ ] Pass predicate. The first block prints `status: pending_approval` and `public: none`. The second block prints `status: published` and `public: /events/winter-screening`. The third block prints those same two lines.

Perf

- [ ] Metric. Median milliseconds of 10 in-process `approve` calls on the seeded proposal, after 1 warmup.
- [ ] Probe. `node src/publish.js --bench` prints `approve_ms median=… range=… errors=0 n=10`.
- [ ] Trunk baseline, measured first. On the `pr-1-seed` commit the probe fails because `src/publish.js` is absent. Record that error.
- [ ] Fail number. Median above 5, `errors` other than 0, or a range wider than the gap to 5.

## pr-3-public-page

### Depends on

- [ ] `pr-2-publish` is merged, and its three boxes are checked.

### Files

- [ ] Edit only `package.json`, `src/server.js`, `test/server.test.js`, and `test/live-public.js`.

### Change

- [ ] Serve the public page from the loaded record. `GET /` returns 404. `GET /events/winter-screening` returns 404 while the proposal is `pending_approval`. The same path returns 200 after `approve`. The 200 document shows the guest fields and no publish control.

### Result

- [ ] A guest who opens the public link before approval gets 404. A guest who opens it after approval sees the screening.

### Verification

Unit

- [ ] `node --test test/server.test.js` exits 0.
- [ ] `handle('GET', '/', state)` returns 404.
- [ ] `handle('GET', '/events/winter-screening', seededState)` returns 404, and the body does not contain `Winter screening`.
- [ ] `handle('GET', '/events/winter-screening', approvedState)` returns 200.
- [ ] The 200 body contains `Film Club`, `Winter screening`, `Student center room 1`, `One public screening of a student film.`, `datetime="2026-12-20T19:00:00-05:00"`, and `December 20, 2026, 7:00 PM`. The event title is the heading.
- [ ] The 200 body does not contain `Publish`.

Live

- [ ] Run `node test/live-public.js`.
- [ ] The script starts `node src/server.js` on port 4317 with `data/seed.json`.
- [ ] It requests `GET /` and `GET /events/winter-screening`, then stops that process.
- [ ] It writes a snapshot by calling `approve` on the seeded proposal.
- [ ] It starts `node src/server.js` again on that snapshot and repeats the two GETs.
- [ ] Pass predicate. Both `GET /` responses are 404. The first public response is 404 and its body does not contain `Winter screening`. The second public response is 200 and its body contains the six strings from the unit box.

Perf

- [ ] Metric. Median milliseconds of 10 `GET /events/winter-screening` requests on the approved snapshot, after 1 warmup. This GET is the whole guest wait.
- [ ] Probe. `node test/live-public.js --bench` prints `get_ms median=… range=… errors=0 n=10`.
- [ ] Trunk baseline, measured first. On the `pr-2-publish` commit, connect to `127.0.0.1:4317` and record connection refused.
- [ ] Fail number. Median above 50, any sample other than 200, or a range wider than the gap to 50.

Operator review

- [ ] The operator has opened the 200 page and approved the merge.

## pr-4-approval

### Depends on

- [ ] `pr-3-public-page` is merged, its three boxes are checked, and the operator approved that page.

### Files

- [ ] Edit only `package.json`, `src/server.js`, `test/approval.test.js`, and `test/live-approval.js`.

### Change

- [ ] Add the approval page for the seeded proposal. The page shows the guest fields and one **Publish** control. `POST /proposals/winter-screening/approve` runs `approve` and responds 303 to `/events/winter-screening`. A second POST in the same process returns 303 to that same path and leaves the proposal `published`.

### Result

- [ ] You open the proposal, choose **Publish**, and land on the public page. A guest can open that same link.

### Verification

Unit

- [ ] `node --test test/approval.test.js` exits 0.
- [ ] `GET /proposals/winter-screening` returns 200 and the body contains `Winter screening` and `Publish`.
- [ ] The first POST returns 303 to `/events/winter-screening`, and the following GET returns the 200 public page.
- [ ] The second POST returns 303 to the same path, and the proposal status stays `published`.

Live

- [ ] Run `node test/live-approval.js`.
- [ ] The script starts one `node src/server.js` process on port 4317 from `data/seed.json`.
- [ ] It leaves that process running for both approvals.
- [ ] Pass predicate. `GET /` is 404. Before the first POST, `GET /events/winter-screening` is 404. The first POST is 303 to `/events/winter-screening`, and the followed GET is 200 with `Winter screening`. The second POST is 303 to that same path.

Perf

- [ ] Metric. Median milliseconds of 10 sequences of one POST and the followed GET, after 1 warmup. Restart the server for each sequence so each one approves the pending seed. This sequence is the whole lead wait.
- [ ] Probe. `node test/live-approval.js --bench` prints `approve_get_ms median=… range=… errors=0 n=10`.
- [ ] Trunk baseline, measured first. On the `pr-3-public-page` commit, run `node test/live-public.js --bench` and record that GET median. Also POST the approval path and record 404.
- [ ] Fail number. Median above 100, any POST other than 303, any followed GET other than 200, or a range wider than the gap to 100.

Operator review

- [ ] The operator has chosen **Publish** in the browser and approved the merge.

## Out of this plan

Login, payments, and a discovery feed stay out. Sending the page to email or to another network stays out. Comments, an agent filing a proposal, event templates, a parent organization, and browsing published events stay out.

The UI does not file a second proposal, does not create an organization, and does not enforce `whoMayPropose` or `minimumLeadTimeDays`. `file` with a null approver is a unit result only. There is no page for that case.

The capstone prototype stays out of this repository.
