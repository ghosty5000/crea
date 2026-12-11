# M2 plan: team hosting

Status: DRAFT for the founder's review, 12 December 2026. No M2 work starts until he approves it. It sits in `docs/plans/` while a draft, because the root holds only the documents `AGENTS.md` lists; `m2-00-start` moves it.

## What M2 delivers

At the end of M2 a team can find Crea, set itself up and run its events without the operator. A stranger signs up, creates a team, invites a teammate and chooses who has to approve. A teammate proposes an event, the lead gets an email and approves it, and the public page goes up, all in under five minutes with no help. After that, changes to a live event wait for approval while the old version stays up, and a person's own AI assistant can propose changes through Crea's MCP interface. Guests can say they are coming with just a name and an email, and the host can cap the places. Payment comes last, once prices are set and a team has come back for a second event.

## How M2 is split

The plan review of 9 December 2026 found M2 as written is really three milestones. This plan builds it in four parts, each ending in something a real host can use and a session with an outside host.

| Part | Name | What a host can do at the end | Starts when |
| --- | --- | --- | --- |
| M2a | Teams run themselves | Sign up, create a team, invite people, set the approval rule, get emails, decline and cancel | `m1-24-go-live` has merged |
| M2b | Changes to live events | Edit a published event without taking it down, add a cover, use an AI assistant | M2a's outside session's fixes have merged |
| M2c | Guests say yes | Collect RSVPs, with a cap on places | The outside session after 08, and its fixes |
| M2d | Plans and payment | Pay for a plan | The founder sets prices (R18) and one team has used Crea for two events in a row |

Two departures from the product plan need the founder's yes: payment moves to the end and waits for prices, although R18 says prices come "before the M2 plan"; and until M2d everything is free, so "the free tier" in the five-minute test means "no plan at all".

## Rules this plan keeps from M1

- Under 20 KB: per PR, what a person sees, the data it changes and its tests. The table below names folders. Frozen once approved, changed the way `PLAN-m1.md` is ("How this plan changes from now on").
- The schema only adds: no drop, no rename, no weakened trigger. Every new revision column gets a trigger that keeps it fixed, because the existing content trigger names its columns.
- Codex, never the writing agent, reviews every PR. Page PRs show screenshots and a headless-browser recording; the founder's hands-on sitting comes once per part.
- Tests are unit (`npm test`), property (`fast-check`, thousands of generated cases) and live (the real app in a headless browser).
- `main` deploys to the live site after go-live, so nothing half-built is switched on. Where a feature spans two PRs, the first builds it hidden and the second switches it on.

## The founder's label is the real limit

`m1-25-session-hardening` adds `app/lib/auth.ts`, `rules.ts`, `store.ts` and `migrations/` to the protected rule files. After it, almost every M2 PR needs the founder's `founder-approved` label after its last push: all but 05 and 06. To keep this to one label per PR: finish Codex's review, then ask for the label, and merge at once or with auto-merge on.

## Parallel lanes

Threads can build M2 side by side where their files do not overlap. Three shared things decide the lanes:

- **`app/lib/store.ts`** is the only file allowed to reach the database, held by a lint rule and the private `OrgAccess` class. It stays one file. PRs that each add their own functions to it can run side by side; the second to merge updates its branch first.
- **`app/lib/rules.ts` and `wrangler.jsonc`**: PRs that edit the same one go one after the other.
- **Migrations** are numbered, and two PRs both writing `0002_…` collide. Each PR's number is fixed in its section below. A dropped PR leaves a gap, which is harmless.

Lanes: in M2a, A (01 → 02), B (03 → 04) and C (05). In M2b, the change loop (07 → 08 → 09 → 11) and keys (10). In M2c, RSVP (12 → 13) beside M2b's 09 to 11. So two or three threads at a time, merging one after another.

## Dependency graph

Same columns as `PLAN-m1.md`'s, so the scope check can read it.

| PR | Waits for | What it may edit |
| --- | --- | --- |
| `m2-00-start` | founder's yes on this plan, 24 | `docs/`, `PLAN-m2.md`, `AGENTS.md`, `STACK.md`, `README.md`, `scripts/check-scope.ts`, `test/`, `.cursor/skills/verify-publish-rule/` |
| `m2-01-new-team` | 00 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-02-members` | 01 | `app/`, `test/`, `docs/` |
| `m2-03-policy` | 01 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-04-decline-and-cancel` | 03 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-05-emails` | 00; wired in after 02 and 04 | `app/`, `workers/`, `test/`, `docs/`, `wrangler.jsonc` |
| `m2-06-five-minute-test` | 01 to 05 | `test/`, `docs/` |
| `m2-07-propose-change` | 06 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-08-accept-change` | 07 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-09-end-time-and-cover` | 08 | `app/`, `migrations/`, `test/`, `docs/`, `wrangler.jsonc` |
| `m2-10-assistant-keys` | 06 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-11-mcp` | 09, 10 | `app/`, `workers/`, `test/`, `docs/`, `package.json`, `package-lock.json`, `wrangler.jsonc` |
| `m2-12-rsvp` | 08's outside session | `app/`, `migrations/`, `scripts/ops/`, `test/`, `docs/`, `wrangler.jsonc` |
| `m2-13-capacity` | 12 | `app/`, `migrations/`, `test/`, `docs/` |
| `m2-14-plans-and-payment` | 13 and R18 | `app/`, `workers/`, `migrations/`, `test/`, `docs/`, `package.json`, `package-lock.json`, `wrangler.jsonc` |

12 also waits on 09 (`wrangler.jsonc`). Feedback PRs (`m2-fb-01` on) get rows in a fold-in after each outside session.

## M2a: teams run themselves

### m2-00-start

- **What a person sees:** nothing.
- **Change:** gathers M2's rule-file edits into one PR, so the founder labels once:
  - Moves this plan to the root as `PLAN-m2.md`. `PLAN-m1.md` stays until its three extras (15, 20, 21) merge.
  - `scripts/check-scope.ts` reads the rows of both plans.
  - `AGENTS.md`: the root documents, the prompts and review rules that name `PLAN-m1.md`, and "Words we use" for M2's words: event statuses `declined`, `withdrawn`, `cancelled`; revision state `withdrawn`; change; assistant key; RSVP. The founder approves the words on screen.
  - `README.md` and `verify-publish-rule`, which name `PLAN-m1.md`.
  - `STACK.md` hard limit 6 for the cancelled notice (see 04), with a `docs/plan-fixes.md` line for `PLAN-m1.md`'s "never public" line, which is frozen; `STACK.md`'s Code review section, which still requires up-to-date branches though the founder turned that off on 11 December 2026.
- **Tests:** the layout test passes with the new root file; the scope test passes an `m2-` branch inside its row and fails one outside it.

### m2-01-new-team

- **What a person sees:** someone signed in with no team sees "Create your team", gives a name, an address (`/o/<slug>`) and a time zone, and lands on the empty Events page as its lead.
- **Data:** a WorkOS organization per team, its id in `organizations.workos_org_id`. A new store function, for a signed-in person rather than the operator, writes the team, the lead's membership and a `membership_changes` row in one batch. Migration 0002 adds `organizations.created_by`. If the sign-in flow has to change, that is an `auth.ts` change and needs outside review.
- **Tests:**
  - Unit: a taken slug, a slug with spaces or capitals, and an unknown time zone are refused, and the form comes back with what was typed. If WorkOS fails, no team row is left.
  - Property: for any generated name and slug, a team either exists with exactly one lead or does not exist.
  - Live: a new account creates a team. A second account cannot open it.

### m2-02-members

- **What a person sees:** a Members page. A lead invites by email: WorkOS sends the invite, and Crea also shows the link on screen so the lead can send it another way. A lead changes roles and removes people. Pending invites are listed from WorkOS. A member sees the list only.
- **Data:** no new table; invites stay in WorkOS, as in `m1-09-operator-commands`. Every role change and removal writes a `membership_changes` row in the same batch.
- **Tests:**
  - Unit: a member cannot invite, change a role or remove. The last lead cannot leave or step down.
  - Live: a removed person is refused on their next click (finding 3, kept). An invite accepted in a second browser adds exactly one membership.

### m2-03-policy

- **What a person sees:** a Settings page where a lead chooses who may propose (members, or leads only), whether a lead must approve, and how many days ahead an event must be proposed. The rules apply from the next proposal.
- **Data:** the three fields already exist on `organizations`, but `rules.file()` enforces only `who_must_approve`. This PR enforces all three (R9). Migration 0003 adds `organization_changes(id, organization_id, field, old_value, new_value, actor_kind, actor_id, at)`, never changed or deleted, like `history`.
- **Tests:**
  - Unit: a member proposing under "leads only" is refused, and so is an event sooner than the lead time. A lead's own event still publishes at once (finding 1).
  - Property: for any generated policy, role and start time, `file()` and the page agree on whether filing is allowed and whether it publishes.

### m2-04-decline-and-cancel

- **What a person sees:**
  - A lead declines a proposal, with an optional reason, using the key `m1-15-keyboard` keeps free. The proposer sees it.
  - A host cancels a published event. Its public page shows the title, the date and "This event is cancelled".
- **Data:** a declined first proposal gets the event status `declined`, and its revision the existing `declined` state. Cancelling sets the status `cancelled`. Both lists are checked by the store, so no trigger changes. Migration 0004 adds `history.note` for the reason; it never holds guest data, because history can never be deleted.
- **Decided (12 Dec, revertible):** the notice shows the title and date, which were public before. 00 rewords hard limit 6, `AGENTS.md`'s "never public" rule, the design doc's public-page rule and the `verify-publish-rule` skill's promise and steps to allow exactly this (and logs `PLAN-m1.md`'s for the fold-in), and `test/publish-rule.test.ts` covers it. Reverting means the page says "not available".
- **Tests:**
  - Unit: a member cannot decline or cancel. A declined revision can never be accepted.
  - Property: no status but `published` (and `cancelled`, if allowed) returns anything from `publicEvent`.
  - Live: a cancelled page shows none of the summary or place.

### m2-05-emails

- **What a person sees:** a lead gets an email when something waits for approval, and the proposer when it is decided. Each email links to the event.
- **Data:** none. Crea keeps no member's email address: it asks WorkOS for the address at send time, with a deadline. Emails go through Resend's web API with `fetch` (no package), the key lives in Doppler and `wrangler.jsonc`'s secrets, and an email carries no event content beyond the title.
- **Tests:**
  - Unit: a failing WorkOS or Resend call never fails the approval itself, and is logged without the address. A lead who proposes their own event gets no email.
  - Live (test copy): the email reaches a test inbox.

### m2-06-five-minute-test

- **What a person sees:** proof that the M2a promise holds.
- **Change:** a headless-browser test on the test copy, with two new accounts: one creates a team with "lead must approve" and invites the other, who proposes; the first approves and a guest opens the page. It fails without an approval, or past five minutes. Whether a script can drive WorkOS's sign-up and email check is unproven; if not, the test starts from two signed-in accounts. The product plan's version, a stranger on the live address, is the founder's outside session.

## M2b: changes to live events

### m2-07-propose-change

- **What a person sees (switched on in 08):** someone edits a published event. Under "lead must approve", a member's edit shows "Waiting for approval" and the public page does not change. A lead's edit, or anyone's when no approval is needed, publishes at once. The event page shows each open change field by field, as in the `crea-app-screens` designs (a separate repository). The author can withdraw.
- **Data:**
  - A change is a new `proposed` revision whose `based_on` is the published revision, never another change (decided 5 December 2026).
  - Several can be open, one per author: an author's second edit marks their first `replaced`. This settles R9's "one pending change per event" in favour of the later decision.
  - Withdrawing sets the revision state `withdrawn`, the history action `withdrew`, and for a first proposal the event status `withdrawn`. Migration 0005 adds an index for open changes.
- **Tests:**
  - Property: for any sequence of edits by any authors, the public page shows exactly the published revision.
  - Unit: another team's member cannot see or withdraw a change.

### m2-08-accept-change

- **What a person sees:** a lead accepts or declines each change. When two open changes edit the same field, both show "Conflict"; the lead picks one and the other is declined with a note. The lead can email the authors first.
- **Data:** if the published revision moved on since the change was written, accepting writes a new `accepted` revision: current published content plus only the fields the change edited. The change is marked `replaced`. No saved content ever changes, so the existing triggers hold. Migration 0006 adds `event_revisions.source_revision` and a trigger that keeps it fixed.
- **Tests:**
  - Property: changes to different fields, accepted in any order, give the same published content. A field no accepted change touched never changes.
  - Unit: accepting a withdrawn, declined or replaced change is refused.
  - Live: two members change different fields, the lead accepts both, the public page shows both.

### m2-09-end-time-and-cover

- **What a person sees:** events have an end time. A host uploads a cover photo, shown on the public page. Under "lead must approve", a new cover is a change like any other.
- **Data:** migration 0007 adds `event_revisions.ends_at` and `cover_key`, null for old rows, and a trigger that keeps them fixed. Covers go to Cloudflare R2 under a key holding the team's id: JPEG, PNG or WebP by their bytes, at most 5 MB. Location data is removed by code written in the PR, with no package.
- **Tests:** an end time before the start is refused; a file that is not an image is refused, whatever its name; a member's cover is not public until accepted; one team's photo cannot be read through another team's address.

### m2-10-assistant-keys

- **What a person sees:** in Settings, a person makes a key for their AI assistant, copies it once, and can revoke it. A key works for one person in one team.
- **Data:** migration 0008 adds `assistant_keys(id, organization_id, workos_user_id, name, key_hash, created_at, last_used_at, revoked_at)` and a per-key, per-minute call count for the rate limit. Only a hash is stored. A key stops working when revoked or when its person leaves (R1).
- **Tests:** a revoked key, a removed person's key and a changed byte are refused; any generated key opens only its own team (property); the key never appears in a log line.

### m2-11-mcp

- **What a person sees:** a person connects Claude or another assistant with their key. It can list events, read an event and its history, and propose an event or a change. Everything it proposes waits for a lead, whatever the policy or role (R1). History shows "Claude, for Sam".
- **Data:** proposals carry `actor_kind = 'assistant'`, already in the schema. `@modelcontextprotocol/sdk` is added at an exact version, on its stateless HTTP transport at one route: no Durable Objects, which `STACK.md` does not list. If the SDK does not fit a Worker, the fallback is the protocol written by hand, as WorkOS was in `m1-02`. 60 calls a minute per key; a refusal gives the reason and is logged with the person.
- **Tests:** an assistant's proposal never publishes at once, even for a lead; a team A key reading a team B event gets nothing; live, an MCP client files a proposal that a lead approves in the browser.

## M2c: guests say yes

### m2-12-rsvp

- **What a person sees:** a guest gives a name and an email on a public page and is on the list, with no account. They get a confirmation email with a cancel link. The host sees who is coming and can delete a guest who asks. A short privacy notice sits under the form (R8).
- **Data:** migration 0009 adds `rsvps(id, organization_id, event_id, name, email, cancel_token_hash, created_at, cancelled_at)`. RSVP rows stay deletable (R8), and a guest's name or email never goes into `history`. Deleting removes the row from Crea at once; it leaves the 7 days of database backups and the weekly copies as they cycle, which the runbook and notice say. The operator also gets a delete command. Cloudflare Turnstile guards the form.
- **Tests:** the same email on the same event makes one RSVP; a cancelled or unpublished event refuses RSVPs; another team's host cannot read the list; after deletion no table holds the email; live, a guest RSVPs and cancels from the email.

### m2-13-capacity

- **What a person sees:** a host caps the places. Guests see how many are left, and the form closes with "This event is full".
- **Data:** migration 0010 adds `event_revisions.capacity` (null is no cap), kept fixed by a trigger. Under "lead must approve", changing it is a change like any other. The last place is taken in one conditional write.
- **Tests:** for any cap and any number of guests replying at the same moment, the list never passes the cap (property); lowering the cap below the count is refused; live, the form closes at the cap.

## M2d: plans and payment

### m2-14-plans-and-payment

- **What a person sees:** a team on the free plan meets its limit and upgrades through Stripe. The page says "pending" until Stripe confirms.
- **Data:** migration 0011 adds `subscriptions(organization_id, stripe_customer_id, plan, status, updated_at)`. The plan Crea shows follows Stripe's current record, never the order its notices arrive in (R9). `stripe` at an exact version, using its fetch client and its async signature check, which Workers need.
- **Tests:** a notice with a bad signature is refused; the same notice twice changes nothing; a late "cancelled" after a newer "active" leaves the team active.

## Feedback from real hosts

After M2a and after 08, one outside host, ideally a club that hosts several events a term, uses Crea while the founder watches without helping. Each hesitation becomes an `m2-fb-` PR: a small fix with a live test, merged before the next part. A note that needs a new feature goes to the founder. The signals to watch: by the end of February one team has used Crea for two events in a row, and by 30 April another organization has published a real event.

## Not in M2

From the iOS screen designs or the founders' notes, waiting for a later plan:

- Requests with comments and assignees, the Inbox, My work, Search, the team calendar with clashes.
- Per-person permissions and an Owner role. M2 keeps lead and member and the team-wide policy.
- Photo galleries beyond one cover. Deleting a whole team: the triggers forbid deleting history, so it needs its own design.
- Drafts, visitor counts, scheduled reminders (Cron Triggers are M3), Slack, a native app.

## Founder actions

| When | What |
| --- | --- |
| Before M2 | Approve this plan |
| Every PR but 05, 06 | Add the label once Codex's review is done |
| Before 05 | A Resend account with Crea's domain. Its free plan has a daily cap that RSVPs may outgrow |
| Before 09 | An R2 bucket. It may ask for a card even on the free plan |
| Before 12 | Turnstile keys, and a yes on the privacy notice |
| Before 14 | Prices and the free tier (R18), and a Stripe account |
| After M2a and after 08 | One session with an outside host |
