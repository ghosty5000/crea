// npm run ops -- invite <slug> <email> <role>
// Invites a person to a team as `lead` or `member`. WorkOS emails the invitation, which expires in 7 days; the person
// sets a password on WorkOS's page, and their first sign-in copies the membership into Crea (app/lib/landing.ts).
//
// For a person WorkOS already knows:
//   - already on the team in Crea: nothing is sent; changing a role is not this command.
//   - removed from the team before: an `invited` row naming the role is written to membership_changes first, which is
//     what lets the sign-in callback add them again, with that role.
//   - still holding a WorkOS membership in the team, as after a removal whose WorkOS step failed: no email is sent,
//     because WorkOS already lets them in, and that membership's role is set to the role given, so WorkOS and the
//     `invited` row agree (docs/plan-fixes.md, m1-08's last line). They can sign in now.
// Otherwise an invitation is sent, unless one for this email is already pending with the same role; a pending one
// with another role is revoked and a new one sent. So a second run sends nothing.
import type { Role } from "../../app/lib/rules.ts";
import { operatorAccess, recordInvite } from "../../app/lib/store.ts";
import { type Done, isEmail, type Ops, run, Usage } from "./command.ts";

export async function invite(ops: Ops, args: string[]): Promise<Done> {
  const [slug, email, role] = args;
  if (args.length !== 3 || !slug || !email || !role) throw new Usage("invite <slug> <email> <role>");
  const again = run(["invite", slug, email, role]);
  if (role !== "lead" && role !== "member") return { ok: false, error: `the role must be lead or member, not ${role}`, next: run(["invite", slug, email, "member"]), facts: {} };
  if (!isEmail(email)) return { ok: false, error: `${email} is not an email address`, next: run(["invite", slug, "<email>", role]), facts: {} };
  const access = await operatorAccess(ops.db, slug);
  if (!access) return { ok: false, error: `there is no team ${slug}`, next: run(["create-team", "<name>", slug, "<time zone>"]), facts: {} };
  const workosOrg = access.organization.workos_org_id;
  if (workosOrg === null) {
    return { ok: false, error: `team ${slug} has no WorkOS organization yet, so nobody can be invited to it`, next: run(["create-team", access.organization.name, slug, access.organization.time_zone]), facts: {} };
  }
  const workos = ops.workos();
  const failed = (err: Error, saved: string): Done => ({ ok: false, error: `${err.message}; ${saved}`, next: again, retry: true, facts });
  const facts: Record<string, unknown> = { slug, role };

  const userId = await workos.userByEmail(email).catch((err: Error) => err);
  if (userId instanceof Error) return failed(userId, "nothing was changed");
  facts.knownToWorkos = userId !== null;
  if (userId !== null) {
    const recorded = await recordInvite(access, userId, role as Role, ops.actor, ops.now());
    facts.database = recorded;
    if (recorded === "member") {
      ops.say(`${email} is already on team ${slug}; nothing was sent`);
      return { ok: true, facts };
    }
    if (recorded === "invited") ops.say(`wrote an invited row for ${email} as ${role}, so their next sign-in adds them to team ${slug} again`);
    if (recorded === "already_invited") ops.say(`${email} already has an invited row as ${role}; the database was left as it is`);
    const held = await workos.memberships(userId, workosOrg).catch((err: Error) => err);
    if (held instanceof Error) return failed(held, "the database step is saved");
    const active = held.filter((m) => m.status === "active");
    if (active.length > 0) {
      for (const membership of active) {
        if (membership.role === role) continue;
        const set = await workos.setRole(membership.id, role as Role).then(() => null, (err: Error) => err);
        if (set) return failed(set, "the database step is saved");
        ops.say(`set the role of ${email}'s WorkOS membership ${membership.id} to ${role}`);
        facts.roleSet = true;
      }
      ops.say(`${email} still has a WorkOS membership in team ${slug}, so no invitation was sent; they can sign in now`);
      return { ok: true, facts: { ...facts, sent: false } };
    }
  }

  const pending = await workos.pendingInvitations(email, workosOrg).catch((err: Error) => err);
  if (pending instanceof Error) return failed(pending, userId === null ? "nothing was changed" : "the database step is saved");
  const same = pending.find((i) => i.role === role);
  if (same) {
    ops.say(`${email} already has a pending invitation to team ${slug} as ${role}, which expires ${same.expires_at}; nothing was sent`);
    return { ok: true, facts: { ...facts, sent: false } };
  }
  for (const other of pending) {
    const revoked = await workos.revokeInvitation(other.id).then(() => null, (err: Error) => err);
    if (revoked) return failed(revoked, "no new invitation was sent");
    ops.say(`revoked ${email}'s pending invitation ${other.id} as ${other.role ?? "no role"}`);
  }
  const sent = await workos.sendInvitation(email, workosOrg, role as Role).catch((err: Error) => err);
  if (sent instanceof Error) return failed(sent, "no invitation was sent");
  ops.say(`invited ${email} to team ${slug} as ${role}; WorkOS emails the invitation, which expires ${sent.expires_at || "in 7 days"}`);
  return { ok: true, facts: { ...facts, sent: true, invitation: sent.id } };
}
