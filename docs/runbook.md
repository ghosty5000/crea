# Runbook

Steps the operator follows to keep Crea running. Each job is numbered so that someone who does not write code can follow it. Run every command from the repository root, on a machine where `doppler login` and `wrangler login` have been run.

`m1-23-restore-drill` adds the jobs for restoring the database, exporting a copy, removing a member and taking a page down.

## Before any database job

Every command below acts on the test database, `crea-test`, unless you name another with `--database <name>`. Any other name counts as production. A command refuses production unless you add `--production` and then type the database's name when it asks. A wrong name, or no name, stops it before it touches anything. Until `m1-24-go-live` creates the production database, `crea-test` is the only one, and the live site and every preview use it.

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
   node scripts/ops/time-travel.ts restore 2026-12-11T18:55:00Z
   ```

   For production add `--database <name> --production`. The answer gives `restored_to`, the `bookmark` it restored to, and an `undo` line.
5. Check that the lost event is back:

   ```
   node scripts/ops/restore-check.ts <event id>
   ```

   It prints the event, its organization and every revision, and ends `"ok": true`. If it ends `"ok": false`, the minute in step 1 was already too late: go back to step 1 with an earlier minute.
6. Open the event's page, or the team's Events page, in a browser and check that it looks right.
7. If the restore made things worse, run the `undo` line from step 4. It puts the database back as it was just before the restore.
8. Write down what was lost, the minute you restored to, and what was undone by the restore.

If the minute you need is more than 7 days ago, Time Travel cannot reach it. Load the newest export from before the loss instead ("Load an export into a new database" below).

## Export a full copy to a file

A copy is a single `.sql` file that holds every table and every row. It holds people's names, so it is kept out of the repository, in a folder called `crea-backups` in your home folder.

1. Run:

   ```
   node scripts/ops/export.ts
   ```

   For production add `--database <name> --production` and type the name when asked. To keep the copy somewhere else, add `--out <folder>`.
2. The answer gives the `file` it wrote, named after the database and the time, such as `~/crea-backups/crea-crea-test-2026-12-11T19-04-05Z.sql`, and its size in `bytes`.
3. Keep the file somewhere safe that only you can open. Do not put it in the repository, a chat, an issue or a shared folder.

While a remote export runs, Cloudflare holds the database's other requests, so on production run it when the site is quiet. It takes seconds for a small database.

Use `export.ts` and not `wrangler d1 export` on its own. Wrangler's own file writes each table followed by its rows, and Crea's events and revisions point at each other, so that file does not load into an empty database. `export.ts` puts the same lines in an order that loads, and checks that every table is in the file.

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

`scripts/ops/drill.ts` runs the whole drill in one command: it checks the event is there, copies every row, notes the time and its Time Travel bookmark, deletes the event with its revisions, history and form tokens, checks it is gone, restores to the noted time, checks it is back, and compares every table, column and row with the copy from the start. Each step prints with its time and the command it stands for. If a step fails, the error says how to put the database back.

The database refuses to delete an event's revisions and history. The drill lifts those two rules, deletes, and puts them back in the same step. The restore brings back the database as it was before the delete, rules included.

Every other change saved to the database during the drill, about a minute, is undone by the restore. The previews use `crea-test` too, so tell anyone testing to stop for a few minutes.

1. Pick an event to delete. On the test database any event will do. To list the newest:

   ```
   npx wrangler d1 execute crea-test --remote --command "SELECT id, status, created_at FROM events ORDER BY created_at DESC LIMIT 5"
   ```

2. Run the drill:

   ```
   node scripts/ops/drill.ts <event id>
   ```

3. It ends `"ok": true` with each step, its command and its seconds, and `total_seconds`. Paste that block under "Drill record" below, with the date, and commit it in a PR.

On production, add `--database <name> --production`, type the name when asked, use an event made for the drill, and run it when nobody is using the site.

The same drill runs on a local database, where Time Travel does not exist: it exports a copy at the noted time, deletes the event, wipes the local database and loads the copy. `test/restore-drill.test.ts` runs that, and the remote steps against a stand-in for Cloudflare, on every `npm test`. With a local runner's state folder:

```
node scripts/ops/drill.ts <event id> --local --state <folder>
```

### Drill record

Test database, `crea-test`: not run yet. It needs `wrangler login` on the founder's machine, which the agent that built this PR does not have. The founder runs:

```
wrangler login
npx wrangler d1 execute crea-test --remote --command "SELECT id, status, created_at FROM events ORDER BY created_at DESC LIMIT 5"
node scripts/ops/drill.ts <one of those ids>
node scripts/ops/export.ts
```

and pastes the drill's answer and the export's `file` and `bytes` here.

Local database, 11 December 2026, as `test/restore-drill.test.ts` runs it, with one event of three revisions in a database of about 300 events. Each step and its seconds (`node --test --test-name-pattern "local drill" test/restore-drill.test.ts` prints them):

| Step | Command | Seconds |
|---|---|---|
| 1. Check the event is there | `node scripts/ops/restore-check.ts drill-event --local --state <folder>` | 2.3 |
| 2. Copy every row | (inside the drill) | 6.0 |
| 3. Note the time | `node scripts/ops/export.ts --out <folder> --local --state <folder>` | 4.2 |
| 4. Delete the event | (inside the drill) | 4.1 |
| 5. Check it is gone | `node scripts/ops/restore-check.ts drill-event --local --state <folder>` | 1.9 |
| 6. Wipe and load the copy | `node scripts/ops/load-export.ts <file> --local --state <folder>` | 10.4 |
| 7. Check it is back | `node scripts/ops/restore-check.ts drill-event --local --state <folder>` | 1.7 |
| 8. Compare every row | (inside the drill) | 5.4 |
| Total | | 37 |
