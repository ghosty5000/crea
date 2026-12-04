// A proof-only address for m1-03-batch-proof. app/routes.ts registers it only on the local runner,
// so no build has it. test/live/batch.ts writes through it to reach the Worker's own D1 binding.
import { env } from "cloudflare:workers";
import { batch } from "../lib/db.ts";

export async function loader() {
  const events = await env.DB.prepare("SELECT id, title FROM proof_events ORDER BY id").all();
  const history = await env.DB.prepare("SELECT event_id, what FROM proof_history ORDER BY event_id").all();
  return Response.json({ events: events.results, history: history.results });
}

// Saves event `event` and the history line (`history`, filed) in one batch. Naming another event's
// line as `history` makes the second write break the UNIQUE rule once that line exists.
export async function action({ request }: { request: Request }) {
  const form = await request.formData();
  const event = form.get("event");
  const history = form.get("history");
  if (typeof event !== "string" || typeof history !== "string") {
    return Response.json({ ok: false, error: "send the form fields event and history" }, { status: 400 });
  }
  try {
    await batch(env.DB, [
      env.DB.prepare("INSERT INTO proof_events (id, title) VALUES (?, ?)").bind(event, `Event ${event}`),
      env.DB.prepare("INSERT INTO proof_history (event_id, what) VALUES (?, 'filed')").bind(history),
    ]);
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ ok: false, error: (err as Error).message }, { status: 409 });
  }
}
