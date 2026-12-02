# Crea verification map

This directory is the maintained source for the user-facing behavior of Crea. Read this index, then use the feature file as the recipe.

## Baseline preconditions

- Start the server with `node .cursor/skills/verify-crea/verify.mjs launch` from the repository root.
- The server loads `data/seed.json` into memory. The seed is one pending proposal, Winter screening, for Film Club. Film Club has two members, `film-club-member` and `film-club-lead`.
- Run `node .cursor/skills/verify-crea/verify.mjs doctor`. Doctor signs in as the lead with the password from `data/seed.json` and sends that cookie with the proposal request. Require pid running, proposal status 200, and a Publish button.
- Do not drive a process that this launch did not start. Port 4317 cannot be shared.

## Driving conventions

- Start from the pending seed unless the feature file says otherwise.
- Treat each `verify.mjs` command as literal.
- The proposal control is the button named Publish. Its form posts to `/proposals/<id>/approve`. The seeded id is `winter-screening`.
- The guest page of a proposal is `GET /events/<id>`.
- Cleanup stops the server this run started. Do not remove files under `evidence/`.

## Proof and skip reporting

- Record the response before the action and the response after it.
- A 200 public page is not proof of Publish unless the earlier public response was 404.
- Report an unreachable path with the command and the unmet precondition.
- Do not call a guest page verified when it was only read after a different process had already published.

## Feature entry contract

Each feature file has one H1, one opening paragraph, and these four H2 sections in order.

1. `Sub-features`
2. `How to get to it (user POV)`
3. `Driving it with verify-crea`
4. `Gotchas`

## Features

- [Sign in](./sign-in.md) covers the sign-in page, a correct lead sign-in, and a wrong password.
- [Publish a proposal](./publish.md) covers the proposal page, the Publish button, and the public page that appears after it.
- [Read the public page](./public-page.md) covers the guest link before and after Publish.
- [File a proposal](./file.md) covers the form at `/proposals/new`, filing Spring screening, a second POST of the same title, a refused form, and the guest link after the lead publishes the filed proposal.
