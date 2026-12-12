# Runbook

Steps the operator follows to keep Crea running. Each job is numbered so that someone who does not write code can follow it. Run every command from the repository root, on a machine where `doppler login` and `wrangler login` have been run.

`m1-23-restore-drill` adds the jobs for restoring the database, exporting a copy, removing a member and taking a page down.

## Changing the cookie key

When a person signs in, Crea gives their browser a sealed session cookie. The cookie key seals it and opens it. The key is the secret `WORKOS_COOKIE_PASSWORD` in the Doppler project `crea`. Whoever holds that key can seal a session for any member of any organization, because the cookie alone says who a request is from. A session lasts at most 7 days.

There are two ways to change the key. They end differently for the people who are signed in, so choose before you start.

### Which one applies

Ask one question: **could anyone who should not have the key have seen it?**

It is a **leak** if any of these is true:

- The key was pasted into a chat, an email, a document, a screenshot, an issue or a pull request.
- The key was committed to a repository or written to a log, even for a moment and even if it was deleted after.
- A laptop or an account that could read the Doppler project or the Cloudflare account was lost, stolen, shared or broken into.
- Someone who could read the key no longer should, and you cannot be sure they kept no copy.
- Doppler or Cloudflare told you about a break-in on their side.
- You are not sure.

It is a **planned change** only when none of those is true: you are changing the key on a schedule, or tidying up, and nobody outside has seen it.

If in doubt, treat it as a leak. The cost of the leak procedure is that everyone signs in once more. The cost of treating a leak as a planned change is that a stranger can sign in as any member for another 7 days.

### The two procedures side by side

`<config>` is the Doppler config whose key you are changing: `stg` for the test copies, `prd` for the live site. Until `m1-24-go-live`, the deployed Worker and every preview both use `stg`.

| | Planned change | Leak |
|---|---|---|
| What signed-in people notice | Nothing. Their next click still works. | Their next click goes to sign-in. Everyone signs in again. |
| The old key | Kept as the previous key for 7 days, then deleted. | Never kept. It stops opening anything at once. |
| Step 1 | Copy the current key into `WORKOS_COOKIE_PASSWORD_PREVIOUS`. | Delete `WORKOS_COOKIE_PASSWORD_PREVIOUS` if Doppler holds one. |
| Step 2 | Set a new `WORKOS_COOKIE_PASSWORD`. | Set a new `WORKOS_COOKIE_PASSWORD`. |
| Step 3 | Push to the deployed Worker and the previews. | Push to the deployed Worker and to every preview, by name. |
| Step 4 | Check that a signed-in person's next click still works. | Check that a signed-in person's next click goes to sign-in. |
| Step 5 | 7 days later, delete `WORKOS_COOKIE_PASSWORD_PREVIOUS` and push again. | Nothing more. Write down what leaked and when. |

A new key must be at least 32 characters, must be random, and must not contain the word `placeholder`. Crea refuses a key that breaks those rules, and so does the push command. The commands below make the key and store it without showing it. Never paste a key anywhere but Doppler.

### Planned change

1. Keep the current key as the previous key:

   ```
   ( current="$(doppler secrets get WORKOS_COOKIE_PASSWORD --plain -p crea -c <config>)" && [ -n "$current" ] && printf '%s' "$current" | doppler secrets set WORKOS_COOKIE_PASSWORD_PREVIOUS -p crea -c <config> --silent ) && echo "saved the current key as the previous key" || { echo "STOP: the previous key was not saved. Do not run step 2." >&2; false; }
   ```

   Go on to step 2 only when this prints `saved the current key as the previous key`. If it prints `STOP`, the read or the write failed and the command ends with a failing status. Stop here: step 2 would replace the only copy of the current key and sign everyone out. Fix what Doppler reported and run step 1 again.

   If the read fails or gives nothing, nothing is written, so a failed read can never blank the previous key and sign everyone out.

2. Make a new current key. It must differ from the previous one:

   ```
   openssl rand -base64 48 | doppler secrets set WORKOS_COOKIE_PASSWORD -p crea -c <config> --silent
   ```

3. Push both keys. Name every preview that is open, because a preview that already exists keeps its old keys until it is named:

   ```
   node scripts/ops/push-secrets.ts <config> deployed
   node scripts/ops/push-secrets.ts <config> previews <preview name> <preview name>
   ```

   Each run must print a line that starts `pushed WORKOS_COOKIE_PASSWORD_PREVIOUS from Doppler config <config>`. If it prints `left no WORKOS_COOKIE_PASSWORD_PREVIOUS` instead, step 1 did not save the key: everyone has just been signed out, and there is nothing more to do but tell them.

4. Check. In a browser that was signed in before step 3, open `/teams`. It must show your teams, or take you to your team's page, and not to sign-in. From then on that browser holds a cookie sealed with the new key. Use `/teams` or a team's page under `/o/`: the front page at `/` reads no session, so it proves nothing here.

5. Write down the date of step 3. Seven days later, every session sealed with the old key has ended. Delete the previous key and push again:

   ```
   doppler secrets delete WORKOS_COOKIE_PASSWORD_PREVIOUS -p crea -c <config>
   node scripts/ops/push-secrets.ts <config> deployed
   node scripts/ops/push-secrets.ts <config> previews <preview name> <preview name>
   ```

   Each run must print a line that starts `left no WORKOS_COOKIE_PASSWORD_PREVIOUS`.

Crea keeps one previous key, not a list. Do not start a second planned change until step 5 of the first is done. If you do, sessions sealed with the oldest key end early and those people sign in again.

If you learn during the 7 days that the old key did leak, switch to the leak procedure at once. Its step 1 removes the previous key.

### Leak

Do these steps as soon as you know. Do not wait for a quiet hour.

1. Make sure no previous key is kept. If Doppler holds none, the command has nothing to delete, and that is fine:

   ```
   doppler secrets delete WORKOS_COOKIE_PASSWORD_PREVIOUS -p crea -c <config>
   ```

2. Make a new current key:

   ```
   openssl rand -base64 48 | doppler secrets set WORKOS_COOKIE_PASSWORD -p crea -c <config> --silent
   ```

3. Push to the deployed Worker and to every preview by name. A preview you leave out still opens sessions sealed with the leaked key:

   ```
   node scripts/ops/push-secrets.ts <config> deployed
   node scripts/ops/push-secrets.ts <config> previews <preview name> <preview name>
   ```

   Each run must print a line that starts `left no WORKOS_COOKIE_PASSWORD_PREVIOUS`. If a run prints `pushed WORKOS_COOKIE_PASSWORD_PREVIOUS`, the leaked key is still accepted: go back to step 1.

4. Check. In a browser that was signed in before step 3, open `/teams`. It must send you to sign-in. The front page at `/` reads no session, so it would look the same before and after.

5. Write down what leaked, where it was seen, and the time of step 3. If the leak came from a place that also holds `WORKOS_API_KEY`, change that key in the WorkOS dashboard and in Doppler too, and push again.

If the same key is used in more than one Doppler config, do steps 1 to 4 for each config.

### What to know before you rely on this

- The Doppler commands above were written from Doppler's own description of its CLI and have not yet been run against Crea's project. The first real run is the drill in `PLAN-m1.md`, `m1-25-session-hardening`, "Result". If `doppler secrets set` ever prints the key, close that Terminal window afterwards.
- The push command removes the previous key by sending Cloudflare a delete in the same request as the other keys. It does this on every run where Doppler holds no previous key, whether or not the Worker had one.
- The local runner (`npm run dev`) never holds a previous key. It only reads the keys that `wrangler.jsonc` requires. Try a planned change on the test copy, not on this machine.
- A session sealed with the previous key keeps the end it had. A key change never gives anyone a longer session.
