# Crea

Crea is a shared workspace where a team plans its events, agrees on every change, and publishes them. It works like Linear and Notion, made simple enough for someone who has never used either. Its purpose is people meeting in person.

Everyone on the team can see what is planned, what is being changed, and who changed it. In a shared document, anyone who can edit changes the live version. In Crea, when the organization's policy requires approval, a change waits until a lead approves it, and then Crea publishes it. The published event is one public page that the host sends everywhere.

## What a team does in Crea

- **Plan.** Every event the organization is working on lives in one workspace. A calendar shows them all as blocks, so the team sees clashes and gaps.
- **Ask.** Anyone on the team files a request on an event, such as "the room moved" or "the flyer needs the new date". A request can be assigned to someone and discussed.
- **Change.** Someone takes a request and proposes a change to the event. Several proposed changes can be open on one event at once. Each shows exactly what it changes.
- **Approve.** The organization's publish policy says whether a change needs approval and who gives it. When it does, a lead accepts each proposed change, and the event's history records who did what and when. If two proposed changes edit the same detail, Crea says they conflict and the lead chooses one. The lead can message the people who made them before choosing.
- **Publish.** Once approved, or at once when the policy needs no approval, the event becomes one public page. A guest opens the link. The guest does not install an app or create an account.
- **Send.** That page is the record of the event. The host sends the same page to email and to other networks, such as Instagram and Facebook. The host does not recreate the event on each network.
- **Learn.** Guests sign up and check in through Crea. The dashboard shows views, sign-ups, check-ins and headcount for each event, so the team plans the next one with better information.

The screens never use words like branch, merge or pull request. A host who has never written code can do all of this.

## AI

A person can connect their own AI assistant, such as Claude, to Crea. The assistant can file requests, propose changes and read an event's history. Everything it proposes waits for a lead's approval, whatever the publish policy. No AI model runs inside Crea.

Crea is not a design tool. A host makes a flyer elsewhere and uploads it.

## Who it is for

Any organization that hosts can sign up on its own: a nonprofit, a chapter, a community group, a small company. It fits best an organization that hosts many events. A university adopts Crea as a parent organization above its clubs, with one view of their approvals and attendance.

Crea goes deep on hosting before it goes wide. The same request, change, approve and publish loop could later serve other team work, such as content. Events come first.

## The publish policy

The organization's publish policy decides what happens to a proposal. It has three fields.

- Who may propose.
- Who must approve.
- An optional minimum lead time, such as ten days.

If the policy requires approval, a lead accepts the proposal and Crea publishes it. A lead's own proposal publishes at once. If there is no approval rule, Crea publishes immediately. That is the default for a new organization until it tightens its policy.

The same event form is used either way. The policy is the gate. The form contains only fields the public page uses.

## Order

The product plan, `docs/designs/crea-team-hosting-platform.md`, has the detail. `PLAN-m1.md` is the milestone being built now.

1. **M1, real base.** Durable storage, many organizations, real accounts, one public address, Crea Blue on every page, and a public page ready to share.
2. **M2, team hosting.** Anyone creates an organization and invites a team. Proposal, approval and publishing under the policy, an activity history on every event, proposed changes to published events, sign-up with no guest account, plans and payment, and the first connection for AI assistants.
3. **M3, the door.** A guest pass, check-in, the attendee list and email to attendees.
4. **M4, dashboard.** Insights for each event and each organization, and the first modules an organization can turn on.
5. **M5 and M6, organizations of organizations.** Parent organizations, then single sign-on and what an institution needs before it buys.
6. **M7, guests.** Guest accounts, browsing events published on Crea, and people hosting without an organization.

Requests, several open proposed changes on one event, and the calendar were decided on 5 December 2026. Their milestone is not set yet.

## Running the checks

GitHub runs four checks on every pull request, as written in `.github/workflows/checks.yml`. To run the same checks on your machine, install Node 22.23.1, run `npm ci` and `npx playwright install chromium` once (the live checks open pages in that browser), then run these four commands from the repository root. Each one passes when it exits without an error.

```
npm run typecheck
npm test
doppler run -p crea -c dev -- npm run live
npm audit --omit=dev
```

To look at Crea with something in it, run `npm run dev-seed`. It fills the local database that `npm run dev` uses with two sample teams, a lead and a member each, and one pending event per team, and prints what it holds. It never touches a deployed database, and it is safe to run twice.

The live scripts need Crea's keys. `doppler run -p crea -c dev --` hands them over from config `dev` of the Doppler project `crea`, so no plain-text key file sits in the repository. Doppler itself keeps an encrypted fallback copy of the config in its own folder on this machine, so a run still works when Doppler cannot be reached. Build and deploy without `doppler run`: under it, the build copies the keys into `build/server/.dev.vars`. It needs the Doppler CLI installed and `doppler login` run once. GitHub uses placeholder values, and the one script that talks to WorkOS skips that part there.
