// A stand-in for the part of WorkOS's API the operator's commands use (scripts/ops/workos.ts), on a local port, with
// its state in memory. It answers the way WorkOS's reference says the real API does
// (https://workos.com/docs/reference/organization, https://workos.com/docs/reference/authkit): lists as
// { data, list_metadata }, 404 for an organization no external id names, and an invitation that is `pending` until it
// is accepted or revoked. It never sends an email: `sent` records each invitation WorkOS would have emailed.
//
// `failing` makes it refuse requests, to prove what a command does when WorkOS fails: each entry is "<METHOD> <path
// prefix>", and a matching request gets a 500 until the entry is removed.
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";

export type StandInMembership = { id: string; user_id: string; organization_id: string; status: string; role: string };
export type StandInInvitation = { id: string; email: string; organization_id: string; state: string; role_slug: string; expires_at: string; accepted_user_id: string | null };
export type StandIn = {
  url: string;
  key: string;
  organizations: { id: string; name: string; external_id: string }[];
  users: { id: string; email: string }[];
  memberships: StandInMembership[];
  invitations: StandInInvitation[];
  sent: { email: string; organization_id: string; role_slug: string }[];
  failing: Set<string>;
  // Every request, as "<METHOD> <path>".
  requests: string[];
  // What WorkOS does when the person opens the email's link and sets a password: the user is made if need be, and
  // the invitation becomes a membership with its role. Returns the person's WorkOS user id.
  accept(invitationId: string): string;
  // A person WorkOS knows, as after a sign-up.
  addUser(email: string): string;
  // Everything WorkOS holds, for comparing one run with two.
  snapshot(): string;
  close(): Promise<void>;
};

const read = (req: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });

export async function startWorkosStandIn(key = "sk_test_stand_in"): Promise<StandIn> {
  // WorkOS never gives the same id twice, so neither do two stand-ins: each start has its own random tag in every id.
  // A database that outlives one stand-in, as a launched runner's does between two drives, then never meets an
  // organization or a person of the next stand-in under an id it already holds.
  // Like WorkOS's own ids, each is a prefix, one underscore, then letters and digits only.
  const tag = randomBytes(4).toString("hex");
  let n = 0;
  const next = (prefix: string) => `${prefix}_standin${tag}n${String(++n).padStart(4, "0")}`;
  const state = {
    organizations: [] as StandIn["organizations"],
    users: [] as StandIn["users"],
    memberships: [] as StandInMembership[],
    invitations: [] as StandInInvitation[],
    sent: [] as StandIn["sent"],
  };
  const failing = new Set<string>();
  const requests: string[] = [];
  const membershipJson = (m: StandInMembership) => ({ object: "organization_membership", ...m, role: { slug: m.role }, roles: [{ slug: m.role }] });
  const invitationJson = (i: StandInInvitation) => ({ object: "invitation", ...i });

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://stand-in");
    const line = `${req.method} ${url.pathname}`;
    requests.push(`${line}${url.search}`);
    const answer = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? {} : { "Content-Type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${key}`) return answer(401, { code: "unauthorized", message: "Unauthorized" });
    if ([...failing].some((f) => line.startsWith(f))) return answer(500, { code: "server_error", message: "stand-in told to fail" });
    const body = req.method === "POST" || req.method === "PUT" ? JSON.parse((await read(req)) || "{}") : {};
    const list = (data: unknown[]) => answer(200, { object: "list", data, list_metadata: { before: null, after: null } });
    const parts = url.pathname.split("/").filter(Boolean);
    const q = url.searchParams;

    if (req.method === "GET" && parts[0] === "organizations" && parts[1] === "external_id" && parts.length === 3) {
      const found = state.organizations.find((o) => o.external_id === decodeURIComponent(parts[2]));
      return found ? answer(200, { object: "organization", ...found }) : answer(404, { code: "entity_not_found", message: "Organization not found" });
    }
    if (req.method === "POST" && url.pathname === "/organizations") {
      if (typeof body.name !== "string" || !body.name) return answer(422, { code: "invalid", message: "name is required" });
      if (body.external_id && state.organizations.some((o) => o.external_id === body.external_id)) return answer(409, { code: "external_id_taken", message: "external_id is taken" });
      const made = { id: next("org"), name: body.name, external_id: body.external_id ?? "" };
      state.organizations.push(made);
      return answer(201, { object: "organization", ...made });
    }
    if (req.method === "GET" && url.pathname === "/user_management/users") {
      const email = q.get("email")?.toLowerCase();
      return list(state.users.filter((u) => email === undefined || u.email.toLowerCase() === email).map((u) => ({ object: "user", ...u })));
    }
    if (req.method === "GET" && url.pathname === "/user_management/organization_memberships") {
      const statuses = q.getAll("statuses");
      const wanted = statuses.length > 0 ? statuses : ["active"];
      return list(
        state.memberships
          .filter((m) => (!q.has("user_id") || m.user_id === q.get("user_id")) && (!q.has("organization_id") || m.organization_id === q.get("organization_id")) && wanted.includes(m.status))
          .map(membershipJson),
      );
    }
    if (parts[0] === "user_management" && parts[1] === "organization_memberships" && parts.length === 3) {
      const found = state.memberships.find((m) => m.id === parts[2]);
      if (!found) return answer(404, { code: "entity_not_found", message: "Membership not found" });
      if (req.method === "PUT") {
        if (typeof body.role_slug === "string") found.role = body.role_slug;
        return answer(200, membershipJson(found));
      }
      if (req.method === "DELETE") {
        state.memberships.splice(state.memberships.indexOf(found), 1);
        return answer(202);
      }
    }
    if (req.method === "GET" && url.pathname === "/user_management/invitations") {
      return list(
        state.invitations.filter((i) => (!q.has("email") || i.email.toLowerCase() === q.get("email")?.toLowerCase()) && (!q.has("organization_id") || i.organization_id === q.get("organization_id"))).map(invitationJson),
      );
    }
    if (req.method === "POST" && url.pathname === "/user_management/invitations") {
      if (!state.organizations.some((o) => o.id === body.organization_id)) return answer(404, { code: "entity_not_found", message: "Organization not found" });
      if (!["lead", "member"].includes(body.role_slug)) return answer(422, { code: "invalid_role", message: "role not found" });
      const user = state.users.find((u) => u.email.toLowerCase() === String(body.email).toLowerCase());
      if (user && state.memberships.some((m) => m.user_id === user.id && m.organization_id === body.organization_id && m.status === "active")) {
        return answer(400, { code: "user_already_organization_member", message: "already a member" });
      }
      const days = body.expires_in_days ?? 7;
      const made: StandInInvitation = {
        id: next("invitation"),
        email: body.email,
        organization_id: body.organization_id,
        state: "pending",
        role_slug: body.role_slug,
        expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
        accepted_user_id: null,
      };
      state.invitations.push(made);
      state.sent.push({ email: made.email, organization_id: made.organization_id, role_slug: made.role_slug });
      return answer(201, invitationJson(made));
    }
    if (req.method === "POST" && parts[0] === "user_management" && parts[1] === "invitations" && parts[3] === "revoke") {
      const found = state.invitations.find((i) => i.id === parts[2]);
      if (!found) return answer(404, { code: "entity_not_found", message: "Invitation not found" });
      if (found.state !== "pending") return answer(400, { code: "invite_not_pending", message: "not pending" });
      found.state = "revoked";
      return answer(200, invitationJson(found));
    }
    return answer(404, { code: "not_in_stand_in", message: `${line} is not part of the stand-in` });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the WorkOS stand-in has no port");

  const addUser = (email: string) => {
    const known = state.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (known) return known.id;
    const user = { id: next("user"), email };
    state.users.push(user);
    return user.id;
  };
  return {
    url: `http://127.0.0.1:${address.port}`,
    key,
    ...state,
    failing,
    requests,
    addUser,
    accept(invitationId) {
      const invitation = state.invitations.find((i) => i.id === invitationId);
      if (!invitation || invitation.state !== "pending") throw new Error(`invitation ${invitationId} is not pending`);
      const userId = addUser(invitation.email);
      invitation.state = "accepted";
      invitation.accepted_user_id = userId;
      state.memberships.push({ id: next("om"), user_id: userId, organization_id: invitation.organization_id, status: "active", role: invitation.role_slug });
      return userId;
    },
    snapshot: () => JSON.stringify(state),
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
