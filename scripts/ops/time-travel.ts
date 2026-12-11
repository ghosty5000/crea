// node scripts/ops/time-travel.ts now [--database <name> [--production]]
// node scripts/ops/time-travel.ts restore <time> [--database <name> [--production]]
//
// D1 Time Travel, on a remote database only. `now` notes the time and the bookmark D1 gives for it, and changes
// nothing. `restore` puts the whole database back as it was at <time>, a UTC time such as 2026-12-11T19:04:00Z.
// Everything written after that time is undone, in every table, for every organization. The answer names the bookmark
// from just before the restore, so a restore can itself be undone. Cloudflare's free plan reaches back 7 days.
import { describe, guard, main, parseTarget, Refused, wrangler, type Target } from "./d1.ts";

// A time that D1 can restore to: a full UTC date and time, not in the future and at most 7 days back.
export function checkTime(text: string | undefined, now = new Date()): string {
  const shape = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
  const at = text && shape.test(text) ? new Date(text) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 16) !== text?.slice(0, 16)) throw new Refused(`"${text ?? ""}" is not a UTC time such as 2026-12-11T19:04:00Z`);
  if (at.getTime() > now.getTime()) throw new Refused(`${text} is in the future`);
  if (now.getTime() - at.getTime() > 7 * 24 * 60 * 60_000) throw new Refused(`${text} is more than 7 days ago, which the free plan cannot reach. Load the newest export instead (docs/runbook.md).`);
  return at.toISOString();
}

function remote(target: Target): string {
  if (target.where !== "remote") throw new Refused("Time Travel works only on a remote database, so it cannot go with --local");
  return target.database;
}

export function bookmarkAt(target: Target, at: string): string {
  const printed = wrangler(["d1", "time-travel", "info", remote(target), "--timestamp", at, "--json"]);
  const bookmark: unknown = JSON.parse(printed).bookmark;
  if (typeof bookmark !== "string" || bookmark === "") throw new Error(`wrangler gave no bookmark for ${at}:\n${printed}`);
  return bookmark;
}

export function restoreTo(target: Target, bookmark: string): { bookmark: string; previous_bookmark: string } {
  const printed = wrangler(["d1", "time-travel", "restore", remote(target), "--bookmark", bookmark, "--json"], 15);
  const answer = JSON.parse(printed) as { bookmark?: unknown; previous_bookmark?: unknown };
  if (typeof answer.bookmark !== "string") throw new Error(`wrangler did not say the restore finished:\n${printed}`);
  return { bookmark: answer.bookmark, previous_bookmark: String(answer.previous_bookmark ?? "") };
}

if (import.meta.main) {
  await main(async () => {
    const { target, production, rest } = parseTarget(process.argv.slice(2));
    const [job, time, ...extra] = rest;
    if (job === "now" && time === undefined) {
      remote(target);
      await guard(target, production, "read the Time Travel bookmark of");
      const at = new Date().toISOString();
      return { database: describe(target), noted: at, bookmark: bookmarkAt(target, at) };
    }
    if (job === "restore" && time !== undefined && extra.length === 0) {
      remote(target);
      const at = checkTime(time);
      await guard(target, production, `undo every change made since ${at} in`);
      const bookmark = bookmarkAt(target, at);
      const done = restoreTo(target, bookmark);
      return {
        database: describe(target),
        restored_to: at,
        ...done,
        undo: `npx wrangler d1 time-travel restore ${target.database} --bookmark=${done.previous_bookmark}`,
      };
    }
    throw new Error("usage: node scripts/ops/time-travel.ts now | restore <UTC time such as 2026-12-11T19:04:00Z> [--database <name> [--production]]");
  });
}
