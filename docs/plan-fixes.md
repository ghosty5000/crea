# Plan fixes

Mistakes in `PLAN-m1.md` that did not stop a PR, one line each. The fold-in PR rewrites the sentences they name and removes them ("How this plan changes from now on").

- m1-25, "Live", first box: it assumes the local runner can hold a previous cookie key. It cannot. The runner gives the Worker only the keys under `secrets.required` in `wrangler.jsonc`, and a key named there must be on every deployed Worker, which the previous key is not. Built as: `test/live/sign-in.ts` starts a second runner from a copy of the app whose `wrangler.jsonc` also names `WORKOS_COOKIE_PASSWORD_PREVIOUS` (`test/live/lib/two-key-runner.ts`). Rewrite the box to say so.
- m1-25, "Change", third box: "`docs/runbook.md` gains" a section, but the file does not exist until `m1-23-restore-drill`. m1-25 creates it with that one section. Say so here, and in m1-23 say that it adds its four jobs to the file m1-25 started.
- m1-25, "Change", first box: it does not say how long a session lasts once it is sealed again. Built as: it keeps the end it had, and an end further off than seven days from now is cut to seven days, so a key change gives nobody a longer session and "delete it 7 days later" stays true. Add that sentence.
- m1-08, "Change": the gate replaces `/whoami` as the reader of the session cookie, and the plan does not say that it must hand back the cookie sealed again during a key change. `openSession` in `app/lib/auth.ts` returns it as `resealed`. Say that the gate puts it on its answer.
