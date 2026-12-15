// npm run ops -- remove-member <slug> <email or WorkOS user id>
// Takes a person off a team. The database step comes first: their memberships row is deleted and a `removed` row is
// written, in one batch, so their very next request is refused and the sign-in callback never adds them back, whatever
// WorkOS still holds. Then WorkOS: their membership in the team's WorkOS organization is deleted, and any pending
// invitation of their email to it is revoked. If a WorkOS step fails the command says so and that it needs a retry:
// running it again finds the database step done and does the rest.
//
// The email is looked up at WorkOS to find the person's id. If WorkOS cannot be asked, nothing is removed, and the
// command names the way round it: give the WorkOS user id (user_…), which needs no lookup for the database step.
//
// A person invited who has not signed up yet has no WorkOS user, so there is no id to write a `removed` row under:
// revoking their pending invitation is what keeps them out. If that fails, the command says the invitation is still
// open and they can still accept it, and asks for a retry. An email that matches no WorkOS user and no invitation to
// the team, as a mistyped one, is answered ok: false, so the operator does not take the person for gone.
import { operatorAccess, removeMember as removeFromTeam } from "../../app/lib/store.ts";
import { type Done, isEmail, type Ops, run, Usage } from "./command.ts";

export async function removeMember(ops: Ops, args: string[]): Promise<Done> {
  const [slug, who] = args;
  if (args.length !== 2 || !slug || !who) throw new Usage("remove-member <slug> <email or WorkOS user id>");
  const again = run(["remove-member", slug, who]);
  const byId = /^user_[A-Za-z0-9]+$/.test(who);
  if (!byId && !isEmail(who)) return { ok: false, error: `${who} is neither an email address nor a WorkOS user id`, next: run(["remove-member", slug, "<email>"]), facts: {} };
  const access = await operatorAccess(ops.db, slug);
  if (!access) return { ok: false, error: `there is no team ${slug}`, next: run(["remove-member", "<slug>", who]), facts: {} };
  const workosOrg = access.organization.workos_org_id;
  const facts: Record<string, unknown> = { slug };

  let userId: string | null = byId ? who : null;
  if (!byId) {
    const found = await ops.workos().userByEmail(who).catch((err: Error) => err);
    if (found instanceof Error) {
      return { ok: false, error: `${found.message}, so nothing was removed. Run it again, or give the person's WorkOS user id`, next: run(["remove-member", slug, "<WorkOS user id>"]), facts };
    }
    userId = found;
  }

  if (userId === null) {
    const invited = await removeInvited(ops, slug, who, workosOrg, again, facts);
    if (!("accepted" in invited)) return invited;
    // The invitation was accepted after the lookup above, so the person now has a WorkOS user and membership: remove
    // them as any member, D1 first.
    userId = invited.accepted;
    ops.say(`${who} accepted their invitation while this ran; removing them as a member`);
  }
  const { deleted, recorded } = await removeFromTeam(access, userId, ops.actor, ops.now());
  facts.database = deleted ? "removed" : recorded ? "recorded" : "already_removed";
  if (deleted) ops.say(`removed ${who} from team ${slug} in the database; their next request is refused`);
  else if (recorded) ops.say(`${who} had no membership row in team ${slug}; recorded the removal, so signing in cannot add them`);
  else ops.say(`${who} was already removed from team ${slug} in the database; nothing changed there`);

  if (workosOrg === null) {
    ops.say(`team ${slug} has no WorkOS organization, so there is nothing to remove at WorkOS`);
    return { ok: true, facts: { ...facts, workos: "no_organization" } };
  }
  const workos = ops.workos();
  const retry = (err: Error): Done => ({
    ok: false,
    error: `${err.message}. The database step is saved, so ${who} cannot get in, but the WorkOS step needs a retry: until then they can still sign in to WorkOS`,
    next: again,
    retry: true,
    facts,
  });
  let deletedAtWorkos = 0;
  const held = await workos.memberships(userId, workosOrg).catch((err: Error) => err);
  if (held instanceof Error) return retry(held);
  for (const membership of held) {
    const gone = await workos.deleteMembership(membership.id).then(() => null, (err: Error) => err);
    if (gone) return retry(gone);
    deletedAtWorkos++;
    ops.say(`deleted ${who}'s WorkOS membership ${membership.id}`);
  }
  let revoked = 0;
  if (!byId) {
    const pending = await workos.pendingInvitations(who, workosOrg).catch((err: Error) => err);
    if (pending instanceof Error) return retry(pending);
    for (const invitation of pending) {
      const done = await workos.revokeInvitation(invitation.id).then(() => null, (err: Error) => err);
      if (done) return retry(done);
      revoked++;
      ops.say(`revoked ${who}'s pending invitation ${invitation.id}`);
    }
  }
  if (byId) ops.say("a WorkOS user id was given, not an email, so pending invitations were not looked for; run it with the email to revoke them");
  if (deletedAtWorkos === 0 && revoked === 0) ops.say(`${who} has no membership or pending invitation in team ${slug} at WorkOS; nothing changed there`);
  return { ok: true, facts: { ...facts, workosMembershipsDeleted: deletedAtWorkos, invitationsRevoked: revoked } };
}

// remove-member for an email WorkOS has no user for: only an invitation can let them in, so it is revoked. Nothing is
// written to D1, which keys its rows by WorkOS user id. If an invitation is found accepted, the person may have
// accepted it after the user lookup (Codex on #37), so WorkOS is asked again; a user found now is answered as
// { accepted: id }, for the caller to remove as a member.
async function removeInvited(ops: Ops, slug: string, email: string, workosOrg: string | null, again: string, facts: Record<string, unknown>): Promise<Done | { accepted: string }> {
  const nobody: Done = {
    ok: false,
    error: `nobody by that email in this team: WorkOS has no account for ${email} and no invitation of it to team ${slug}, so nothing was changed. Check the spelling`,
    next: run(["remove-member", slug, "<email>"]),
    facts: { ...facts, database: "nobody" },
  };
  if (workosOrg === null) return nobody;
  const all = await ops.workos().invitations(email, workosOrg).catch((err: Error) => err);
  if (all instanceof Error) return { ok: false, error: `${all.message}, so nothing was changed`, next: again, retry: true, facts };
  if (all.length === 0) return nobody;
  if (all.some((i) => i.state === "accepted")) {
    const now = await ops.workos().userByEmail(email).catch((err: Error) => err);
    if (now instanceof Error) return { ok: false, error: `${now.message}, so nothing was changed`, next: again, retry: true, facts };
    if (now !== null) return { accepted: now };
  }
  ops.say(`WorkOS has no account for ${email} yet, so the database holds nothing for them; only their invitation can let them in`);
  facts.database = "no_account";
  let revoked = 0;
  for (const invitation of all.filter((i) => i.state === "pending")) {
    const failed = await ops.workos().revokeInvitation(invitation.id).then(() => null, (err: Error) => err);
    if (failed) {
      return {
        ok: false,
        error:
          `${failed.message}. ${email}'s invitation is still open, so they can still accept it and get into team ${slug}: ` +
          "nothing in the database can stop them, because WorkOS has no account for them yet. Run this again until it prints ok: true",
        next: again,
        retry: true,
        facts: { ...facts, invitationsRevoked: revoked },
      };
    }
    revoked++;
    ops.say(`revoked ${email}'s pending invitation ${invitation.id}`);
  }
  if (revoked === 0) ops.say(`${email} has no pending invitation to team ${slug}; nothing changed`);
  return { ok: true, facts: { ...facts, workosMembershipsDeleted: 0, invitationsRevoked: revoked } };
}
