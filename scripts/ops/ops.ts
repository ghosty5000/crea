// npm run ops -- <command> <arguments> [--local <state folder> | --remote]
//
//   create-team <name> <slug> <time zone>      makes the team in D1 and its WorkOS organization
//   invite <slug> <email> <lead|member>         WorkOS emails an invitation that expires in 7 days
//   remove-member <slug> <email | user id>      deletes the D1 row first, then the WorkOS membership
//   take-down <slug> <event id>                 sets the event taken_down, with one history row
//
// Each prints a line for each thing it did, then one JSON line with ok. Each is safe to run twice. A failure prints
// ok: false, what went wrong and the next command to run, and exits 1.
//
// Which database:
//   --local [folder]  a local D1 in that state folder; with no folder, the one `npm run dev` uses (.wrangler/state).
//                     Migrations are applied first. This is the default.
//   --remote          the D1 database named in wrangler.jsonc, on Cloudflare. It needs `wrangler login` on this
//                     machine, and never applies migrations.
// WorkOS: the key is WORKOS_API_KEY, so run the commands that ask WorkOS under `doppler run -p crea -c <config> --`.
// CREA_WORKOS_URL points them at another address than https://api.workos.com, as the tests do with a stand-in.
// The rows these commands write name the operator as `operator`, or as CREA_OPERATOR when it is set.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import { migrate, repo } from "../live.ts";
import { type Done, type Ops, quote, run, Usage } from "./command.ts";
import { createTeam } from "./create-team.ts";
import { invite } from "./invite.ts";
import { removeMember } from "./remove-member.ts";
import { takeDown } from "./take-down.ts";
import { WORKOS, workos } from "./workos.ts";

export const COMMANDS: Record<string, (ops: Ops, args: string[]) => Promise<Done>> = {
  "create-team": createTeam,
  invite,
  "remove-member": removeMember,
  "take-down": takeDown,
};

const USAGE = `usage: npm run ops -- <${Object.keys(COMMANDS).join(" | ")}> <arguments> [--local <state folder> | --remote]`;

export type Target = { kind: "local"; stateDir: string } | { kind: "remote" };

// Splits the database flags off the command's own arguments.
export function parse(argv: string[]): { command: string | undefined; args: string[]; target: Target } {
  const rest: string[] = [];
  let target: Target = { kind: "local", stateDir: join(repo, ".wrangler/state") };
  let chosen = 0;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--remote") {
      target = { kind: "remote" };
      chosen++;
    } else if (argv[i] === "--local") {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        target = { kind: "local", stateDir: next };
        i++;
      }
      chosen++;
    } else if (argv[i].startsWith("--")) throw new Usage(`${argv[i]} is not a flag these commands take`);
    else rest.push(argv[i]);
  }
  if (chosen > 1) throw new Usage("give --local or --remote once");
  const [command, ...args] = rest;
  return { command, args, target };
}

// The database flags as they were given, so a command printed to run next goes to the same database: a retry after a
// failure with --remote must not run on the local database.
export function databaseFlags(argv: string[]): string[] {
  const flags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--remote") flags.push("--remote");
    else if (argv[i] === "--local") {
      flags.push("--local");
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) flags.push(argv[++i]);
    }
  }
  return flags;
}

// `next` with the database flags of `argv` after it, when it is an npm run ops line.
export function withFlags(next: string, argv: string[]): string {
  const flags = databaseFlags(argv);
  return next.startsWith("npm run ops -- ") && flags.length > 0 ? `${next} ${flags.map(quote).join(" ")}` : next;
}

// The wrangler config for --remote: the D1 binding of wrangler.jsonc, marked remote, so the platform proxy sends
// queries to the database on Cloudflare. Nothing else of the Worker is needed.
export function remoteConfig(): Record<string, unknown> {
  const config = unstable_readConfig({ config: join(repo, "wrangler.jsonc") });
  const d1 = config.d1_databases.find((binding) => binding.binding === "DB");
  if (!d1?.database_id) throw new Error("wrangler.jsonc has no D1 binding named DB with a database_id");
  return {
    name: `${config.name}-ops`,
    compatibility_date: config.compatibility_date,
    d1_databases: [{ binding: "DB", database_name: d1.database_name, database_id: d1.database_id, remote: true }],
  };
}

export async function openDatabase(target: Target): Promise<{ db: D1Database; close: () => Promise<void>; where: string }> {
  if (target.kind === "local") {
    await migrate(target.stateDir);
    const proxy = await getPlatformProxy<Env>({ persist: { path: join(target.stateDir, "v3") }, remoteBindings: false });
    return { db: proxy.env.DB, close: () => proxy.dispose(), where: `the local database in ${target.stateDir}` };
  }
  const dir = mkdtempSync(join(tmpdir(), "crea-ops-"));
  try {
    const config = remoteConfig();
    const configPath = join(dir, "wrangler.json");
    writeFileSync(configPath, JSON.stringify(config));
    const proxy = await getPlatformProxy<Env>({ configPath, persist: false, remoteBindings: true });
    const d1 = (config.d1_databases as { database_name: string }[])[0];
    return {
      db: proxy.env.DB,
      close: async () => {
        try {
          await proxy.dispose();
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
      where: `the remote database ${d1.database_name} on Cloudflare`,
    };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

// The WorkOS client, from the environment. A placeholder key is refused before WorkOS is asked anything, and so is a
// production key (WorkOS's start sk_live_, from Doppler's `prd` config) unless the database is --remote: the live
// site's people at WorkOS go with the database on Cloudflare, never with a local one.
export function workosFromEnv(env: Record<string, string | undefined>, target: Target = { kind: "local", stateDir: "" }): () => ReturnType<typeof workos> {
  return () => {
    const key = env.WORKOS_API_KEY;
    if (!key) throw new Usage("WORKOS_API_KEY is not set; run this under doppler run -p crea -c <config> --");
    if (target.kind !== "remote" && key.toLowerCase().startsWith("sk_live_")) {
      throw new Usage("WORKOS_API_KEY is a production key (sk_live_) but the database is local; give --remote for the live site, or use the stg config for a local database");
    }
    const base = env.CREA_WORKOS_URL || WORKOS;
    if (base === WORKOS && key.toLowerCase().includes("placeholder")) throw new Usage("WORKOS_API_KEY is a placeholder; run this under doppler run -p crea -c <config> --");
    return workos(key, base);
  };
}

export async function main(argv: string[], env: Record<string, string | undefined>, print: (line: string) => void, open: typeof openDatabase = openDatabase): Promise<Done> {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (err) {
    return { ok: false, error: (err as Error).message, next: USAGE, facts: {} };
  }
  const { command, args, target } = parsed;
  const handler = command !== undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!handler) return { ok: false, error: command ? `there is no command ${command}` : "no command was given", next: USAGE, facts: {} };
  const opened = await open(target);
  print(`using ${opened.where}`);
  // The command's answer, or what it threw. Closing the database comes after either, and never takes its place.
  let done: Done | undefined;
  let thrown: { error: unknown } | undefined;
  try {
    let made: ReturnType<typeof workos> | undefined;
    const fromEnv = workosFromEnv(env, target);
    const ops: Ops = { db: opened.db, workos: () => (made ??= fromEnv()), actor: env.CREA_OPERATOR || "operator", now: () => new Date(), say: print };
    const answered = await handler(ops, args);
    done = answered.ok ? answered : { ...answered, next: withFlags(answered.next, argv) };
  } catch (err) {
    if (err instanceof Usage) {
      // A handler's Usage is the shape of its arguments, which starts with its name. Any other is a missing key.
      const shape = err.message.startsWith(`${command} `);
      done = shape
        ? { ok: false, error: `${command} takes ${err.message.slice(String(command).length + 1)}`, next: withFlags(`npm run ops -- ${err.message}`, argv), facts: {} }
        : { ok: false, error: err.message, next: `doppler run -p crea -c stg -- ${withFlags(run([String(command), ...args]), argv)}`, facts: {} };
    } else thrown = { error: err };
  }
  let closing: string | undefined;
  try {
    await opened.close();
  } catch (err) {
    closing = `closing ${opened.where} failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  // What the command threw comes first, with the closing failure after it.
  if (thrown) {
    if (closing === undefined) throw thrown.error;
    throw new Error(`${thrown.error instanceof Error ? thrown.error.message : String(thrown.error)}; also, ${closing}`, { cause: thrown.error });
  }
  if (done === undefined) throw new Error(`${command} gave no answer`);
  if (closing === undefined) return done;
  // A failed command keeps its error, its next command, what it saved and its retry mark; the closing failure is
  // added to the error. A command that finished is not ok when the database did not close: every command is safe to
  // run twice, so the next command is the same one, which says what is already done.
  if (!done.ok) return { ...done, error: `${done.error}; also, ${closing}` };
  return { ok: false, error: `${command} finished, but ${closing}`, next: withFlags(run([String(command), ...args]), argv), facts: done.facts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let done: Done;
  try {
    done = await main(process.argv.slice(2), process.env, (line) => console.log(line));
  } catch (err) {
    done = { ok: false, error: (err as Error).message, next: `npm run ops -- ${process.argv.slice(2).map(quote).join(" ")}`, facts: {} };
  }
  if (!done.ok) console.log(`ok: false. ${done.error}\nnext: ${done.next}`);
  console.log(JSON.stringify(done));
  if (!done.ok) process.exitCode = 1;
}
