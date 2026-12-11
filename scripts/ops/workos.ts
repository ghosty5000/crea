// The WorkOS calls the operator's commands make, and nothing else. Each call has a 10 second deadline, and a refusal,
// a failed connection or an answer of the wrong shape throws a WorkosError that names the call and WorkOS's status,
// never the key. WorkOS's answers come from outside, so every field is read as unknown.
//
// `base` is https://api.workos.com, unless CREA_WORKOS_URL names another address. The tests and the live script point
// it at a stand-in (test/lib/workos-stand-in.ts), so no check needs the real WorkOS or a real key.
// API reference: https://workos.com/docs/reference/organization and https://workos.com/docs/reference/authkit
import type { Role } from "../../app/lib/rules.ts";

export const WORKOS = "https://api.workos.com";
const DEADLINE_MS = 10_000;
// Pages of 100. Ten pages of memberships or invitations for one person in one organization is far more than there are.
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export class WorkosError extends Error {}

export type WorkosMembership = { id: string; status: string; role: string | null };
export type WorkosInvitation = { id: string; state: string; role: string | null; expires_at: string };

export type Workos = {
  // The organization whose external id is `externalId`, or null when WorkOS has none.
  organizationByExternalId(externalId: string): Promise<{ id: string; name: string } | null>;
  createOrganization(name: string, externalId: string): Promise<{ id: string }>;
  // The id of the person with this email, or null when WorkOS knows no one with it.
  userByEmail(email: string): Promise<string | null>;
  // The person's memberships in the organization, in every status.
  memberships(userId: string, organizationId: string): Promise<WorkosMembership[]>;
  setRole(membershipId: string, role: Role): Promise<void>;
  deleteMembership(membershipId: string): Promise<void>;
  // Invitations of this email to the organization, in every state: pending, accepted, revoked or expired.
  invitations(email: string, organizationId: string): Promise<WorkosInvitation[]>;
  // Invitations of this email to the organization that are still pending.
  pendingInvitations(email: string, organizationId: string): Promise<WorkosInvitation[]>;
  // WorkOS emails the invitation. It expires in 7 days.
  sendInvitation(email: string, organizationId: string, role: Role): Promise<WorkosInvitation>;
  revokeInvitation(invitationId: string): Promise<void>;
};

const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

export function workos(apiKey: string, base = WORKOS): Workos {
  // One request. `missing` is the status that means "there is none", answered as null.
  async function call(what: string, method: string, path: string, body?: unknown, missing?: number): Promise<Record<string, unknown> | null> {
    let answer: Response;
    try {
      answer = await fetch(new URL(path, base), {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(DEADLINE_MS),
      });
    } catch (err) {
      throw new WorkosError(`WorkOS could not be reached to ${what} (${err instanceof Error ? err.name : "error"})`);
    }
    if (missing !== undefined && answer.status === missing) return null;
    if (!answer.ok) {
      // WorkOS names what was wrong in `message` or `code`. Neither holds the key.
      const said = record(await answer.json().catch(() => null));
      const reason = [said.code, said.message].filter(text).join(": ").slice(0, 300);
      throw new WorkosError(`WorkOS answered ${answer.status} when asked to ${what}${reason ? ` (${reason})` : ""}`);
    }
    if (answer.status === 202 || answer.status === 204) return {};
    const read = await answer.text();
    if (read === "") return {};
    try {
      return record(JSON.parse(read));
    } catch {
      throw new WorkosError(`WorkOS answered something that is not JSON when asked to ${what}`);
    }
  }

  // Every page of a list, read as unknown.
  // The query may name a key more than once, as the memberships list's `statuses` does.
  async function list(what: string, path: string, query: URLSearchParams): Promise<Record<string, unknown>[]> {
    const found: Record<string, unknown>[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const search = new URLSearchParams(query);
      search.set("limit", String(PAGE_SIZE));
      if (after) search.set("after", after);
      const answer = await call(what, "GET", `${path}?${search}`);
      if (!Array.isArray(answer?.data)) throw new WorkosError(`WorkOS answered without a list when asked to ${what}`);
      found.push(...answer.data.map(record));
      const next = record(answer.list_metadata).after;
      if (!text(next)) return found;
      after = next;
    }
    throw new WorkosError(`WorkOS listed more than ${MAX_PAGES * PAGE_SIZE} items when asked to ${what}`);
  }

  const id = (what: string, answer: Record<string, unknown> | null): string => {
    if (!text(answer?.id)) throw new WorkosError(`WorkOS answered without an id when asked to ${what}`);
    return answer.id;
  };
  const roleOf = (item: Record<string, unknown>) => {
    const slug = record(item.role).slug ?? item.role_slug;
    return text(slug) ? slug : null;
  };
  const invitation = (item: Record<string, unknown>): WorkosInvitation => ({
    id: text(item.id) ? item.id : "",
    state: text(item.state) ? item.state : "",
    role: roleOf(item),
    expires_at: text(item.expires_at) ? item.expires_at : "",
  });

  async function invitations(email: string, organizationId: string): Promise<WorkosInvitation[]> {
    const what = `list the invitations of ${email} to ${organizationId}`;
    const items = await list(what, "/user_management/invitations", new URLSearchParams({ email, organization_id: organizationId }));
    return items
      .filter((item) => item.organization_id === organizationId && text(item.email) && item.email.toLowerCase() === email.toLowerCase())
      .map(invitation)
      .filter((item) => item.id !== "");
  }

  return {
    async organizationByExternalId(externalId) {
      const what = `find the organization with external id ${externalId}`;
      const answer = await call(what, "GET", `/organizations/external_id/${encodeURIComponent(externalId)}`, undefined, 404);
      if (answer === null) return null;
      return { id: id(what, answer), name: text(answer.name) ? answer.name : "" };
    },
    async createOrganization(name, externalId) {
      const what = `create the organization ${JSON.stringify(name)}`;
      return { id: id(what, await call(what, "POST", "/organizations", { name, external_id: externalId })) };
    },
    async userByEmail(email) {
      const what = `find the person with email ${email}`;
      const users = await list(what, "/user_management/users", new URLSearchParams({ email }));
      // WorkOS matches the email whatever its letter case; the one that is this email is taken.
      const match = users.filter((user) => text(user.email) && user.email.toLowerCase() === email.toLowerCase() && text(user.id));
      if (match.length > 1) throw new WorkosError(`WorkOS holds ${match.length} people with email ${email}; give the WorkOS user id instead`);
      return match.length === 1 ? (match[0].id as string) : null;
    },
    async memberships(userId, organizationId) {
      const what = `list the memberships of ${userId} in ${organizationId}`;
      const search = new URLSearchParams({ user_id: userId, organization_id: organizationId });
      for (const status of ["active", "inactive", "pending"]) search.append("statuses", status);
      const all = await list(what, "/user_management/organization_memberships", search);
      return all
        .filter((item) => item.user_id === userId && item.organization_id === organizationId && text(item.id))
        .map((item) => ({ id: item.id as string, status: text(item.status) ? item.status : "", role: roleOf(item) }));
    },
    async setRole(membershipId, role) {
      await call(`set the role of membership ${membershipId} to ${role}`, "PUT", `/user_management/organization_memberships/${encodeURIComponent(membershipId)}`, { role_slug: role });
    },
    async deleteMembership(membershipId) {
      // A membership already deleted is the state this call wants.
      await call(`delete membership ${membershipId}`, "DELETE", `/user_management/organization_memberships/${encodeURIComponent(membershipId)}`, undefined, 404);
    },
    invitations,
    async pendingInvitations(email, organizationId) {
      return (await invitations(email, organizationId)).filter((item) => item.state === "pending");
    },
    async sendInvitation(email, organizationId, role) {
      const what = `invite ${email} to ${organizationId} as ${role}`;
      const answer = await call(what, "POST", "/user_management/invitations", { email, organization_id: organizationId, role_slug: role, expires_in_days: 7 });
      id(what, answer);
      return invitation(answer ?? {});
    },
    async revokeInvitation(invitationId) {
      await call(`revoke invitation ${invitationId}`, "POST", `/user_management/invitations/${encodeURIComponent(invitationId)}/revoke`);
    },
  };
}
