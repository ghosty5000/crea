// What happens between WorkOS saying who signed in and the person seeing a page: their WorkOS memberships are
// copied into Crea's own memberships table, and they land on their team's page, or on the short list at /teams when
// they are on several teams or on none.
//
// This is the only place outside app/lib/auth.ts that asks WorkOS anything, and it does so once per sign-in. After
// that every request is decided by the row in memberships alone (app/lib/gate.ts).
import type { SignedIn } from "./auth.ts";
import { addMemberFromWorkos, teamsFor } from "./store.ts";
import type { Role } from "./rules.ts";

const WORKOS = "https://api.workos.com";
// WorkOS gives at most 100 memberships a page. Five pages is far more teams than one person is on, and a list that
// is still not finished after that is reported and left there.
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
// A WorkOS role slug Crea knows becomes that role. Any other slug, such as one added in WorkOS's dashboard, gives
// no membership: the least it could mean.
const ROLES: Record<string, Role> = { lead: "lead", member: "member" };

export type LandingEnv = { DB: D1Database; WORKOS_API_KEY: string };

// The address a person with these teams lands on: their one team's page, or the short list.
export function homeOf(teams: { slug: string }[]): string {
  return teams.length === 1 ? `/o/${encodeURIComponent(teams[0].slug)}` : "/teams";
}

// The name a membership is saved with: the one WorkOS holds, or the email when it holds none, cut to the 200
// characters the store keeps.
function memberName(person: SignedIn): string {
  return [...(person.name.trim() || person.session.email)].slice(0, 200).join("");
}

// The person's active memberships at WorkOS, as WorkOS's organization id and role slug. WorkOS's answer comes from
// outside, so each item is read as unknown, and one that is not this person's, not active or not text is left out.
// Throws when WorkOS cannot be reached, refuses or answers something that is not a list.
async function workosMemberships(userId: string, apiKey: string): Promise<{ workosOrgId: string; role: string }[]> {
  const found: { workosOrgId: string; role: string }[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const address = new URL(`${WORKOS}/user_management/organization_memberships`);
    address.search = new URLSearchParams({ user_id: userId, limit: String(PAGE_SIZE), ...(after ? { after } : {}) }).toString();
    // 10 s, as for the code: one small request, and the person is waiting on the redirect.
    const answer = await fetch(address, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
    if (!answer.ok) throw new Error(`WorkOS answered ${answer.status}`);
    const { data, list_metadata } = (await answer.json()) as { data?: unknown; list_metadata?: { after?: unknown } };
    if (!Array.isArray(data)) throw new Error("WorkOS answered without a list");
    for (const item of data as Record<string, unknown>[]) {
      if (typeof item !== "object" || item === null) continue;
      const role = (item.role as { slug?: unknown } | null | undefined)?.slug;
      if (item.user_id !== userId || item.status !== "active") continue;
      if (typeof item.organization_id !== "string" || !item.organization_id || item.organization_id.length > 200 || typeof role !== "string") continue;
      found.push({ workosOrgId: item.organization_id, role });
    }
    const next = list_metadata?.after;
    if (typeof next !== "string" || !next) return found;
    after = next;
  }
  throw new Error(`WorkOS listed more than ${MAX_PAGES * PAGE_SIZE} memberships`);
}

// The callback's `arrive` (app/lib/auth.ts, finishSignIn). Copies each active WorkOS membership into memberships
// through the store, which writes a membership_changes row for each one it adds and never adds a person whose latest
// change in that team is a removal. Then it answers with the address to land on, read from memberships as they now
// are.
//
// If WorkOS cannot list the memberships, the failure is logged and the person still lands, on what memberships
// already holds: someone who was on a team yesterday is not locked out by an outage, and a new member lands on the
// empty list until they sign in again. A failure of the database is not caught, and ends the sign-in.
export async function arrive(env: LandingEnv, person: SignedIn): Promise<string> {
  const userId = person.session.userId;
  let held: { workosOrgId: string; role: string }[] = [];
  try {
    held = await workosMemberships(userId, env.WORKOS_API_KEY);
  } catch (err) {
    console.error(`sign-in: WorkOS could not list the person's memberships, so none were copied (${err instanceof Error ? `${err.name}: ${err.message}` : "not an Error"})`);
  }
  for (const { workosOrgId, role } of held) {
    const known = Object.hasOwn(ROLES, role) ? ROLES[role] : undefined;
    if (!known) {
      console.error("sign-in: a WorkOS membership has a role that is neither lead nor member, so it was not copied");
      continue;
    }
    await addMemberFromWorkos(env.DB, workosOrgId, { workos_user_id: userId, role: known, name: memberName(person) });
  }
  return homeOf(await teamsFor(env.DB, userId));
}
