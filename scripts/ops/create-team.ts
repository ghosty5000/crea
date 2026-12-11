// npm run ops -- create-team <name> <slug> <time zone>
// Makes a team: its row in D1, then its WorkOS organization, then saves the WorkOS organization's id on the row, which
// is how the sign-in callback knows which team a WorkOS membership is for. Safe to run twice: a team whose slug is
// taken is left as it is, a WorkOS organization is found by its external id (the team's id in D1) before one is made,
// and a row already linked is not touched.
//
// A new team's publish policy: members may propose, a lead must approve, and there is no minimum lead time. M1 has no
// page to change it (docs/plan-fixes.md).
import { createOrganization, linkWorkosOrganization, operatorAccess, Refusal } from "../../app/lib/store.ts";
import { type Done, type Ops, run, Usage } from "./command.ts";

export async function createTeam(ops: Ops, args: string[]): Promise<Done> {
  const [name, slug, timeZone] = args;
  if (args.length !== 3 || !name || !slug || !timeZone) throw new Usage("create-team <name> <slug> <time zone>");
  let made;
  try {
    made = await createOrganization(ops.db, { slug, name, time_zone: timeZone, who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 }, ops.now());
  } catch (err) {
    if (err instanceof Refusal) return { ok: false, error: `the team was not made: ${err.message}`, next: run(["create-team", "<name>", "<slug>", "<time zone>"]), facts: {} };
    throw err;
  }
  const { organization, created } = made;
  if (created) ops.say(`made team ${organization.slug} (${organization.name}, ${organization.time_zone}) in the database`);
  else {
    ops.say(`team ${organization.slug} is already in the database, as ${organization.name} in ${organization.time_zone}; it was left as it is`);
    if (organization.name !== name || organization.time_zone !== timeZone) ops.say(`note: that is not the name or time zone given here (${name}, ${timeZone})`);
  }
  const access = await operatorAccess(ops.db, organization.slug);
  if (!access) throw new Error(`team ${organization.slug} was made but cannot be read back`);
  const facts: Record<string, unknown> = { slug: organization.slug, teamCreated: created };
  if (access.organization.workos_org_id !== null) {
    ops.say(`team ${organization.slug} is already linked to WorkOS organization ${access.organization.workos_org_id}`);
    return { ok: true, facts: { ...facts, workosOrganization: access.organization.workos_org_id, workosCreated: false, linked: false } };
  }
  const workos = ops.workos();
  let workosOrg = await workos.organizationByExternalId(organization.id).catch((err: Error) => err);
  if (workosOrg instanceof Error) return { ok: false, error: `${workosOrg.message}; the team is in the database but has no WorkOS organization yet`, next: run(["create-team", name, slug, timeZone]), retry: true, facts };
  let workosCreated = false;
  if (workosOrg) ops.say(`found WorkOS organization ${workosOrg.id}, made for this team by an earlier run`);
  else {
    const madeAtWorkos = await workos.createOrganization(organization.name, organization.id).catch((err: Error) => err);
    if (madeAtWorkos instanceof Error) return { ok: false, error: `${madeAtWorkos.message}; the team is in the database but has no WorkOS organization yet`, next: run(["create-team", name, slug, timeZone]), retry: true, facts };
    workosOrg = { id: madeAtWorkos.id, name: organization.name };
    workosCreated = true;
    ops.say(`made WorkOS organization ${workosOrg.id} for team ${organization.slug}`);
  }
  await linkWorkosOrganization(access, workosOrg.id);
  ops.say(`linked team ${organization.slug} to WorkOS organization ${workosOrg.id}`);
  return { ok: true, facts: { ...facts, workosOrganization: workosOrg.id, workosCreated, linked: true } };
}
