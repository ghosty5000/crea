# m1-08-membership-gate

No library part and no library code ship on the two pages this PR adds. `docs/ui.md` plans no part for either. Their type, spacing and hairlines are Crea Blue's own utilities from `app/app.css`, and the one reference taken is Crea's own top bar.

- `/o/<slug>`, a team's page: `app/components/Shell.tsx` as `m1-04-crea-blue-shell` built it, now given the team's and the member's real names, and the heading `Events`. `m1-10-events-home` fills the page.
- `/teams`, the short list a person on several teams lands on after sign-in: a bar with `Crea`, the person's email and Sign out, the heading `Your teams`, and one row per team with a hairline under it. A person on no team reads `You are not on a team yet.`

Words a person sees that are new in this PR, for the founder to accept or change: `Events` as the team page's heading, `Your teams`, `You are not on a team yet.`, and `Crea` in the list's bar.

Screenshots from `test/live/gate.ts` and a recording from `test/live/session.ts`, taken on 11 December 2026 on the local runner: [the team page at 375 px](m1-08/gate-team-page-375.png) and [at 1280 px](m1-08/gate-team-page-1280.png), [the list at 375 px](m1-08/gate-teams-375.png) and [at 1280 px](m1-08/gate-teams-1280.png), [what a lead sees at another team's address](m1-08/gate-not-found-375.png), which is React Router's plain page until `m1-19-closing-pages` adds Crea's, and [a member's next click after the operator removes them](m1-08/session-removal-flow.webm).

| PR | Part | Lives in | Source and address | Version or date fetched | Licence | Packages it brought | What was changed | Why this one, and what was passed over |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `m1-08-membership-gate` | The bar of `/teams`: a name on the left, who is signed in and Sign out on the right; reference only | `app/routes/teams.tsx` | Crea's own `app/components/Shell.tsx`, from `m1-04-crea-blue-shell` | Read on 11 December 2026 | Crea's own work | none | The same classes as the shell's bar. The team's name became `Crea`, the member's name became the person's email, and Events and New event are left out, because the page belongs to no team. Sign out sits in the bar, outside `<main>`, so the page's content holds no form and needs no primary. | The shell itself cannot be used: its bar names one team and links to that team's pages. A bare page with Sign out under the list was built first and failed the design check, which asks a form in `<main>` for a primary button. No 21st.dev or shadcn part was needed: the page is a heading and a list of links. |
