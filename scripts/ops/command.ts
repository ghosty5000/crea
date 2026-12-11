// What the four operator commands share: what they are given to work with, and the shape of what they answer.
import type { Workos } from "./workos.ts";

export type Ops = {
  db: D1Database;
  // Made only when a command first asks WorkOS something, so take-down needs no WorkOS key.
  workos: () => Workos;
  // Who the history and membership_changes rows name as the operator.
  actor: string;
  now: () => Date;
  // One line of what the command did, for the operator to read.
  say: (line: string) => void;
};

// ok: false names the next command to run in `next`. `retry` says a WorkOS step failed after the database step was
// saved, so running the same command again finishes it.
export type Done = { ok: true; facts: Record<string, unknown> } | { ok: false; error: string; next: string; retry?: boolean; facts: Record<string, unknown> };

export class Usage extends Error {}

// The command line to run next. An argument with a space or a shell character is put in single quotes, inside which
// the shell expands nothing ($, backticks, \ and ! stay as they are); a ' in it is written '\''. A placeholder such as
// <slug> is left for the operator to fill in. (Double quotes, as JSON gives, leave $ and backticks live: Codex on #37.)
export const quote = (arg: string) => (/^[\w@.:/+-]+$|^<[^<>]+>$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`);
export const run = (args: string[]) => `npm run ops -- ${args.map(quote).join(" ")}`;

// A plain email address: one @, something on each side, no spaces, at most 254 characters.
export const isEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
