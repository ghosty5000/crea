# Crea

Crea is the event publishing system for an organization. A host files a proposal. Crea publishes one public page. A guest opens the link. The guest does not install an app or create an account.

That page is the record of the event. The host sends that same page to email and to other networks. Instagram and Facebook are examples. The host does not recreate the event on each network.

College clubs are the first organizations. A club pays to use Crea. Every organization uses the same product. A company team can use it later.

A student suite has profiles, organization pages, messaging, discovery, and events. Mason360 is that suite. Crea starts as the event record.

## Who uses it

An organization hosts. A club is the first case. A person can host without an organization.

Guests get the event from a link or a poster the host already shares.

## The loop

1. A person or an agent proposes an event.
2. The organization's publish policy decides what happens next.
3. If the policy requires approval, a lead confirms the proposal in Crea. Then Crea publishes it.
4. If there is no approval rule, Crea publishes it immediately. That is the personal-host case. It is also the default for a new organization until the organization tightens the policy.
5. Guests open the public page.

The same event form is used either way. The policy is the gate. The form contains only fields the public page uses.

A publish policy has three fields.

- Who may propose.
- Who must approve.
- An optional minimum lead time, such as ten days.

Those three fields are the first customization.

## Order

1. First slice. One organization, one proposal, one approval, and one public link. Seeded data. No login, no payments, and no discovery feed.
2. Organization login. Members sign in and file or approve proposals. Guests still do not need an account.
3. Send the published page out from Crea to email and to other networks.
4. Later, after hosts publish here. Comments brought back onto the event. An agent filing the same proposal. Event templates. A parent organization that contains other organizations. A way to browse events that were published here.

Payment stays out of the loop. Creating an organization does not require a billing decision in this codebase yet.

## Running the checks

GitHub runs four checks on every pull request, as written in `.github/workflows/checks.yml`. To run the same checks on your machine, install Node 22.23.1, run `npm ci` and `npx playwright install chromium` once (the live checks open pages in that browser), then run these four commands from the repository root. Each one passes when it exits without an error.

```
npm run typecheck
npm test
doppler run -p crea -c dev -- npm run live
npm audit --omit=dev
```

The live scripts need Crea's keys. `doppler run -p crea -c dev --` hands them over from config `dev` of the Doppler project `crea`, so no plain-text key file sits in the repository. Doppler itself keeps an encrypted fallback copy of the config in its own folder on this machine, so a run still works when Doppler cannot be reached. Build and deploy without `doppler run`: under it, the build copies the keys into `build/server/.dev.vars`. It needs the Doppler CLI installed and `doppler login` run once. GitHub uses placeholder values, and the one script that talks to WorkOS skips that part there.
