# Crea verification map

This directory is the maintained source for the user-facing behavior of Crea. Read this index, then use the feature file as the recipe.

## Baseline preconditions

- Start the server with `node .cursor/skills/verify-crea/verify.mjs launch` from the repository root.
- The server loads `data/seed.json` into memory. The seed is one pending proposal, Winter screening, for Film Club.
- Run `node .cursor/skills/verify-crea/verify.mjs doctor` and require pid running, proposal status 200, and a Publish button.
- Do not drive a process that this launch did not start. Port 4317 cannot be shared.

## Driving conventions

- Start from the pending seed unless the feature file says otherwise.
- Treat each `verify.mjs` command as literal.
- The proposal control is the button named Publish. Its form posts to `/proposals/winter-screening/approve`.
- The guest page is `GET /events/winter-screening`.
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

- [Publish a proposal](./publish.md) covers the proposal page, the Publish button, and the public page that appears after it.
- [Read the public page](./public-page.md) covers the guest link before and after Publish.
