import { env } from "cloudflare:workers";
import { redirect } from "react-router";
import { gate } from "../lib/gate.ts";
import { readForm } from "../lib/propose.ts";
import { approveEvent } from "../lib/store.ts";
import type { Approved } from "../lib/store.ts";
import type { Route } from "./+types/approve";

// Every answer here depends on who asked, so no cache may keep it.
const NO_STORE = "private, no-store";

const hostView = (slug: string, id: string) => `/o/${slug}/events/${encodeURIComponent(id)}`;

// The revision number the Approve button sent: a whole number from 1, written in digits and nothing else. Anything
// else, or no number at all, is NaN, which approveEvent answers as an event it cannot find.
const revisionOf = (sent: string | null) => (sent !== null && /^[1-9]\d{0,8}$/.test(sent) ? Number(sent) : Number.NaN);

// The address has nothing to show: it only takes the Approve button's POST. A person who opens it, as with the
// back button, is sent to the event's host view, which decides what they may see. The gate comes first.
export async function loader({ request, params }: Route.LoaderArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  headers.set("Cache-Control", NO_STORE);
  return redirect(hostView(access.organization.slug, params.id), { headers });
}

// POST /o/<slug>/events/<id>/approve: a lead accepts the revision their page showed ("m1-13-approve" in PLAN-m1.md).
// The gate comes first, so only a member of this team gets any further, and the event is looked for through the
// access the gate gave, so only this team's events can be approved here (STACK.md hard limit 5). The store's
// approveEvent decides and writes, by rules.approve; this route only turns its answer into a page:
//   * approved, or already approved, as after a second press: the event's public page;
//   * stale, because the event changed after the lead's page was drawn: the host view again, which shows the event
//     as it is now and says "This changed since you opened it.";
//   * no such event or revision in this team: the gate's own 404, so another team's event reads as one nobody has;
//   * not a lead: 403. A member is answered before the form or the event is read, so the answer is the same for
//     every id and tells them nothing about events they may not open.
export async function action({ request, params }: Route.ActionArgs) {
  const { access, headers } = await gate(request, params.slug, env, import.meta.env.DEV);
  headers.set("Cache-Control", NO_STORE);
  let approved: Approved = { ok: false, reason: "not_allowed" };
  if (access.member.role === "lead") {
    const form = await readForm(request);
    // A body that is not this form names no revision.
    approved = await approveEvent(access, params.id, revisionOf(typeof form === "string" ? null : form.get("revision")));
  }
  const { slug } = access.organization;
  if (approved.ok) return redirect(`/o/${slug}/e/${encodeURIComponent(params.id)}`, { headers });
  // ?changed marks the one arrival that follows a refused approval, where the host view says what happened.
  if (approved.reason === "stale") return redirect(`${hostView(slug, params.id)}?changed=1`, { headers });
  if (approved.reason === "not_found") throw new Response(null, { status: 404, statusText: "Not Found", headers });
  throw new Response(null, { status: 403, statusText: "Forbidden", headers });
}
