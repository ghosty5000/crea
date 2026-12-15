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
   ( key="$(openssl rand -base64 48)" && [ -n "$key" ] && printf '%s' "$key" | doppler secrets set WORKOS_COOKIE_PASSWORD -p crea -c <config> --silent ) && echo "saved the new current key" || { echo "STOP: the new key was not saved. Do not run step 3." >&2; false; }

   Go on only when it prints `saved the new current key`.
   ```

3. Push both keys. Name every preview that is open, because a preview that already exists keeps its old keys until it is named:

   ```
   node scripts/ops/push-secrets.ts <config> deployed
   node scripts/ops/push-secrets.ts <config> previews <preview name> <preview name>
   ```

   Each run must end without an error and print, for every target, a line that starts `pushed WORKOS_COOKIE_PASSWORD_PREVIOUS from Doppler config <config>`. If a run ends with an error, it names the targets that did not get the keys: run the same command again for those names until it ends without an error. If it prints `left no WORKOS_COOKIE_PASSWORD_PREVIOUS` instead, step 1 did not save the key: everyone has just been signed out, and there is nothing more to do but tell them.

4. Check. In a browser that was signed in before step 3, open any page of Crea. It must still show you signed in. From then on that browser holds a cookie sealed with the new key.

5. Write down the date of step 3. Seven days later, every session sealed with the old key has ended. Delete the previous key and push again:

   ```
   doppler secrets delete WORKOS_COOKIE_PASSWORD_PREVIOUS -p crea -c <config>
   node scripts/ops/push-secrets.ts <config> deployed
   node scripts/ops/push-secrets.ts <config> previews <preview name> <preview name>
   ```

   Each run must end without an error and print, for every target, a line that starts `left no WORKOS_COOKIE_PASSWORD_PREVIOUS`. If a run ends with an error, it names the targets that did not get the keys: run the same command again for those names until it ends without an error. Never drop a failed name, because a preview left out keeps the old key.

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
   ( key="$(openssl rand -base64 48)" && [ -n "$key" ] && printf '%s' "$key" | doppler secrets set WORKOS_COOKIE_PASSWORD -p crea -c <config> --silent ) && echo "saved the new current key" || { echo "STOP: the new key was not saved. Do not run step 3." >&2; false; }

   Go on only when it prints `saved the new current key`.
   ```

3. Push to the deployed Worker and to every preview by name. A preview you leave out still opens sessions sealed with the leaked key:

   ```
   node scripts/ops/push-secrets.ts <config> deployed
   node scripts/ops/push-secrets.ts <config> previews <preview name> <preview name>
   ```

   Each run must end without an error and print, for every target, a line that starts `left no WORKOS_COOKIE_PASSWORD_PREVIOUS`. If a run ends with an error, it names the targets that did not get the keys: run the same command again for those names until it ends without an error. Never drop a failed name, because a preview left out keeps the old key. If a run prints `pushed WORKOS_COOKIE_PASSWORD_PREVIOUS`, the leaked key is still accepted: go back to step 1.

4. Check. In a browser that was signed in before step 3, open any page of Crea. It must send you to sign-in.

5. Write down what leaked, where it was seen, and the time of step 3. If the leak came from a place that also holds `WORKOS_API_KEY`, change that key in the WorkOS dashboard and in Doppler too, and push again.

If the same key is used in more than one Doppler config, do steps 1 to 4 for each config.

### What to know before you rely on this

- The Doppler commands above were written from Doppler's own description of its CLI and have not yet been run against Crea's project. The first real run is the drill in `PLAN-m1.md`, `m1-25-session-hardening`, "Result". If `doppler secrets set` ever prints the key, close that Terminal window afterwards.
- The push command removes the previous key by sending Cloudflare a delete in the same request as the other keys. It does this on every run where Doppler holds no previous key, whether or not the Worker had one.
- The local runner (`npm run dev`) never holds a previous key. It only reads the keys that `wrangler.jsonc` requires. Try a planned change on the test copy, not on this machine.
- A session sealed with the previous key keeps the end it had. A key change never gives anyone a longer session.
## Before any database job

Every command below acts on the test database, `crea-test`, unless you name another with `--database <name>`. Any other name counts as production. A command refuses production unless you add `--production` and then type the database's name when it asks. A wrong name, or no name, stops it before it touches anything. Until `m1-24-go-live` creates the production database, `crea-test` is the only one, and the live site and every preview use it. So the two commands that delete or undo data, the restore and the drill, also refuse `crea-test` unless you add `--yes-crea-test`. Tell anyone using the site before you add it.

Each command ends by printing a block that starts with `"ok": true` or `"ok": false`. When it says `false`, the `error` line says what went wrong and what to run next. Nothing printed before that block is the answer.

Times are always UTC and written like `2026-12-11T19:04:00Z`. To see the time in UTC now, run `date -u +%Y-%m-%dT%H:%M:%SZ`.

## Restore the database to an earlier minute

Use this when data was lost or damaged: an event, a member or a whole organization that should be there is not, or rows were changed wrongly. Cloudflare keeps every change for 7 days on the free plan (30 on the paid plan) and can put the whole database back as it was at any minute in that window. This is D1 Time Travel.

What to know first. A restore puts back the whole database, every table and every organization. Everything anyone saved after the minute you choose is undone. Requests running at that moment are cancelled. A restore can itself be undone: the answer names the bookmark from just before it.

1. Find the last minute when the data was right. If you are not sure, choose a minute a little earlier rather than later. Write it down in UTC, for example `2026-12-11T18:55:00Z`.
2. If you can, find one event that was lost and note its id. It is the part after `/e/` in the event's address.
3. Make a copy of the database as it is now, in case you need anything written since:

   ```
   node scripts/ops/export.ts
   ```

   For production add `--database <name> --production` and type the name when asked.
4. Restore:

   ```
   node scripts/ops/time-travel.ts restore 2026-12-11T18:55:00Z --yes-crea-test
   ```

   For production use `--database <name> --production` in place of `--yes-crea-test`. The answer gives `restored_to`, the `bookmark` it restored to, and an `undo` line.
5. Check that the lost event is back:

   ```
   node scripts/ops/restore-check.ts <event id>
   ```

   For production add `--database <name> --production`, the same database as step 4; without it the check reads `crea-test`. It prints the event, its organization and every revision, and ends `"ok": true`. If it ends `"ok": false`, read the `error` line first. A mistyped database name or a failed `wrangler` call also ends `false`; fix that and run the check again. Only when the error says the event is not in the database was the minute in step 1 already too late: then go back to step 1 with an earlier minute.

   `restore-check` looks at that one event only. It does not check the rest of the database. Only the drill ("The restore drill" below) compares every table, column and row with a copy from before.
6. Open the event's page, or the team's Events page, in a browser and check that it looks right.
7. If the restore made things worse, run the `undo` line from step 4. It puts the database back as it was just before the restore.
8. Write down what was lost, the minute you restored to, and what was undone by the restore.

If the minute you need is more than 7 days ago, Time Travel cannot reach it. Load the newest export from before the loss instead ("Load an export into a new database" below).

## Export a full copy to a file

A copy is a single `.sql` file that holds every table and every row. It holds people's names, so it is kept out of the repository, in a folder called `crea-backups` in your home folder. Only you can read the file, and only you can open a folder the command makes for it.

1. Run:

   ```
   node scripts/ops/export.ts
   ```

   For production add `--database <name> --production` and type the name when asked. To keep the copy somewhere else, add `--out <folder>`.
2. The answer gives the `file` it wrote, named after the database and the time, such as `~/crea-backups/crea-crea-test-2026-12-11T19-04-05Z.sql`, and its size in `bytes`. Before it keeps the file, the command loads it into a scratch database on your machine and compares every table, column and row with the database it read. If the copy does not load, or loads differently, it keeps no file and ends `"ok": false` with the reason, naming the table and row when one row is too long to load. Run it again; if it fails twice, ask for help.
3. Keep the file somewhere safe that only you can open. Do not put it in the repository, a chat, an issue or a shared folder.

While a remote export runs, Cloudflare holds the database's other requests, so on production run it when the site is quiet. It takes seconds for a small database.

Use `export.ts` and not `wrangler d1 export` on its own. Wrangler's own file writes each table followed by its rows, and Crea's events and revisions point at each other, so that file does not load into an empty database, and an event's text with many NUL characters in it does not load at all. `export.ts` reads every row itself and writes a file that loads: every table first, then the rows, then the database's own rules. A text that is not plain, such as one with a NUL character, is written as its exact bytes.

## Load an export into a new database

Use this when Time Travel cannot help, because the loss is more than 7 days old. The copy goes into a new, empty database, never into one that holds data: `load-export.ts` refuses a database that has any tables.

1. Make a new, empty database on Cloudflare, named for the day, for example:

   ```
   npx wrangler d1 create crea-restore-2026-12-11
   ```

2. Load the copy into it. The new database is not `crea-test`, so it counts as production:

   ```
   node scripts/ops/load-export.ts ~/crea-backups/<file>.sql --database crea-restore-2026-12-11 --production
   ```

   Type the database's name when asked. The answer lists how many rows each table now holds.
3. Check one event that should be there:

   ```
   node scripts/ops/restore-check.ts <event id> --database crea-restore-2026-12-11 --production
   ```

4. The live site still reads the old database. Pointing it at the new one is a change to `wrangler.jsonc` and a deploy, so ask for it as a PR.

## Remove a member

Use this when a person must lose access to an organization at once. Their very next request is refused.

The command comes with `m1-09-operator-commands`. If `npm run ops` says it does not know `remove-member`, that PR has not merged yet.

1. Find the organization's slug (the part after `/o/` in its addresses) and the person's email.
2. Run:

   ```
   npm run ops -- remove-member <slug> <email>
   ```

   It removes the person from Crea first, then from the organization on WorkOS. If it says the WorkOS step needs a retry, run the same command again. The person is already refused by Crea in the meantime.
3. Running it twice is safe.
4. To check, ask the person to reload any page of the organization. They should be sent away from it.

## Take a page down

Use this when an event's public page must stop showing at once, for example because it is wrong or harmful.

The command comes with `m1-09-operator-commands`, like "Remove a member".

1. Find the organization's slug and the event id from the page's address, `/o/<slug>/e/<event id>`.
2. Run:

   ```
   npm run ops -- take-down <slug> <event id>
   ```

   It sets the event to `taken_down` and writes who did it to the event's history. Running it twice is safe.
3. Open the public page in a private browser window. It must no longer show the event.

## The restore drill

The drill proves that "Restore the database to an earlier minute" works, by deleting one event on purpose and bringing it back. It is done once on the test database before launch (`m1-23-restore-drill`), and once on production before the first outside team is invited (`m1-24-go-live`).

`scripts/ops/drill.ts` runs the whole drill in one command: it checks the event is there, copies every row, notes the time and its Time Travel bookmark, deletes the event with its revisions, history and form tokens, checks it is gone, restores to the noted time, checks it is back, and compares every table, column and row with the copy from the start. That last step is the only check of the whole database: `restore-check` on its own looks at one event. Each step prints with its time and the command it stands for. If a step fails, the error says how to put the database back.

The database refuses to delete an event's revisions and history. The drill lifts those two rules, deletes, and puts them back in the same step. The restore brings back the database as it was before the delete, rules included.

Every other change saved to the database during the drill, about a minute, is undone by the restore. The live site and every preview use `crea-test` too, and telling people is not enough: ask everyone using the site or a preview to stop saving anything before you start, and wait until the drill prints its result before they carry on. Anything saved in between is lost.

1. Pick an event to delete. On the test database any event will do. To list the newest:

   ```
   npx wrangler d1 execute crea-test --remote --command "SELECT id, status, created_at FROM events ORDER BY created_at DESC LIMIT 5"
   ```

2. Run the drill:

   ```
   node scripts/ops/drill.ts <event id> --yes-crea-test
   ```

3. It ends `"ok": true` with each step, its command and its seconds, and `total_seconds`. Paste that block under "Drill record" below, with the date, and commit it in a PR.

On production, use `--database <name> --production` in place of `--yes-crea-test`, type the name when asked, use an event made for the drill, and run it when nobody is using the site.

The same drill runs on a local database, where Time Travel does not exist: it exports a copy at the noted time, deletes the event, wipes the local database and loads the copy. `test/restore-drill.test.ts` runs that, and the remote steps against a stand-in for Cloudflare, on every `npm test`. With a local runner's state folder:

```
node scripts/ops/drill.ts <event id> --local --state <folder>
```

### Drill record

Test database, `crea-test`: not run yet. It needs `wrangler login` on the founder's machine, which the agent that built this PR does not have. The founder runs:

```
wrangler login
npx wrangler d1 execute crea-test --remote --command "SELECT id, status, created_at FROM events ORDER BY created_at DESC LIMIT 5"
node scripts/ops/drill.ts <one of those ids> --yes-crea-test
node scripts/ops/export.ts
```

and pastes the drill's answer and the export's `file` and `bytes` here.

Local database, 11 December 2026, as `test/restore-drill.test.ts` runs it, with one event of three revisions in a database of about 300 events. Each step and its seconds (`node --test --test-name-pattern "local drill" test/restore-drill.test.ts` prints them):

| Step | Command | Seconds |
|---|---|---|
| 1. Check the event is there | `node scripts/ops/restore-check.ts drill-event --local --state <folder>` | 1.7 |
| 2. Copy every row | (inside the drill) | 5.1 |
| 3. Note the time | `node scripts/ops/export.ts --out <folder> --local --state <folder>` | 13.2 (with the copy loaded into a scratch database and checked) |
| 4. Delete the event | (inside the drill) | 3.4 |
| 5. Check it is gone | `node scripts/ops/restore-check.ts drill-event --local --state <folder>` | 1.5 |
| 6. Wipe and load the copy | `node scripts/ops/load-export.ts <file> --local --state <folder>` | 9.8 |
| 7. Check it is back | `node scripts/ops/restore-check.ts drill-event --local --state <folder>` | 1.7 |
| 8. Compare every row | (inside the drill) | 5.4 |
| Total | | 43 |
