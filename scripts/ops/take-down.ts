// npm run ops -- take-down <slug> <event id>
// Takes one event of a team down: its status becomes taken_down, so its public page answers as if it never existed,
// and one took_down history row names the operator. Both in one batch. Safe to run twice: an event already taken down
// is left as it is, with no second history row. It asks WorkOS nothing.
import { operatorAccess, takeDown as takeDownEvent } from "../../app/lib/store.ts";
import { type Done, type Ops, run, Usage } from "./command.ts";

export async function takeDown(ops: Ops, args: string[]): Promise<Done> {
  const [slug, eventId] = args;
  if (args.length !== 2 || !slug || !eventId) throw new Usage("take-down <slug> <event id>");
  const access = await operatorAccess(ops.db, slug);
  if (!access) return { ok: false, error: `there is no team ${slug}`, next: run(["take-down", "<slug>", "<event id>"]), facts: {} };
  const outcome = await takeDownEvent(access, eventId, ops.actor, ops.now());
  if (outcome === "not_found") return { ok: false, error: `team ${slug} has no event ${eventId}`, next: run(["take-down", slug, "<event id>"]), facts: { outcome } };
  ops.say(outcome === "taken_down" ? `took down event ${eventId} of team ${slug}, and wrote one history row` : `event ${eventId} of team ${slug} was already taken down; nothing changed`);
  return { ok: true, facts: { outcome } };
}
