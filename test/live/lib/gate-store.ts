// node test/live/lib/gate-store.ts <state folder> seed | add <slug> <person id> <role> <name> | remove <slug> <person id>
// The database writes test/live/gate.ts and test/live/session.ts need, made in a process of its own: the local
// database engine prints its own notices, which must not mix with a live script's one JSON line. It opens the
// database in <state folder>, the folder the local runner serves, while the runner has it open, and prints one JSON
// line last.
//   seed    makes sure the two teams and their people below are there. Safe to run twice.
//   add     makes sure one more person is on one of those teams. A person already on the team keeps the name and role
//           they have. Prints {"created": <bool>, "name": <the name the team's row holds>}.
//   remove  takes one person off one team the way the operator's remove-member will (m1-09-operator-commands):
//           the memberships row is deleted and a `removed` row is written to membership_changes, in one batch.
//           Prints {"removed": <rows deleted>}.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { addMember, createOrganization } from "../../../app/lib/store.ts";

export const FILM_CLUB = { slug: "film-club", name: "Film Club", time_zone: "America/New_York" };
export const TOKYO_MAKERS = { slug: "tokyo-makers", name: "Tokyo Makers", time_zone: "Asia/Tokyo" };
// The people of the gate's matrix. Their ids are stand-ins that WorkOS never issued. The names are long or hold
// letters outside ASCII where a top bar must still fit them.
export const PEOPLE = {
  lead: { id: "user_gate_film_lead", email: "ana@example.com", name: "Ana Łukasiewicz-Żółć", team: FILM_CLUB.slug, role: "lead" },
  member: { id: "user_gate_film_member", email: "sam@example.com", name: "Sam", team: FILM_CLUB.slug, role: "member" },
  otherLead: { id: "user_gate_tokyo_lead", email: "yuki@example.com", name: "Yuki", team: TOKYO_MAKERS.slug, role: "lead" },
  // Added by `seed`, then taken off the team by the live script.
  leaving: { id: "user_gate_film_leaving", email: "rex@example.com", name: "Rex", team: FILM_CLUB.slug, role: "member" },
  // On both teams, so the short list at /teams has two rows.
  both: { id: "user_gate_both", email: "kai@example.com", name: "Kai", team: FILM_CLUB.slug, role: "member" },
  // On no team.
  nobody: { id: "user_gate_nobody", email: "nobody@example.com", name: "Nobody", team: null, role: null },
} as const;

async function main(): Promise<void> {
  const [stateDir, command, slug, userId, role, name] = process.argv.slice(2);
  const complete = command === "seed" || (command === "remove" && slug && userId) || (command === "add" && slug && userId && role && name);
  if (!stateDir || !complete) throw new Error("use: gate-store.ts <state folder> seed | add <slug> <person id> <role> <name> | remove <slug> <person id>");
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
  try {
    const db = proxy.env.DB;
    const operator = { kind: "operator", id: "gate-live-script" } as const;
    if (command === "seed") {
      const teams: Record<string, string> = {};
      for (const team of [FILM_CLUB, TOKYO_MAKERS]) {
        const { organization } = await createOrganization(db, { ...team, who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 });
        teams[team.slug] = organization.id;
      }
      for (const person of Object.values(PEOPLE)) {
        if (person.team) await addMember(db, teams[person.team], { workos_user_id: person.id, role: person.role, name: person.name }, operator);
      }
      await addMember(db, teams[TOKYO_MAKERS.slug], { workos_user_id: PEOPLE.both.id, role: "member", name: PEOPLE.both.name }, operator);
      console.log(JSON.stringify({ teams }));
      return;
    }
    const organizationId = await db.prepare("SELECT id FROM organizations WHERE slug = ?").bind(slug).first<string>("id");
    if (!organizationId) throw new Error(`there is no team ${slug}, run seed first`);
    if (command === "add") {
      const { created, member } = await addMember(db, organizationId, { workos_user_id: userId, role: role as "lead" | "member", name }, operator);
      console.log(JSON.stringify({ created, name: member.name }));
    } else {
      const at = new Date().toISOString();
      const [deleted] = await db.batch([
        db.prepare("DELETE FROM memberships WHERE organization_id = ? AND workos_user_id = ?").bind(organizationId, userId),
        db
          .prepare("INSERT INTO membership_changes (organization_id, workos_user_id, action, role, actor_kind, actor_id, at) SELECT ?, ?, 'removed', NULL, 'operator', 'gate-live-script', ? WHERE changes() = 1")
          .bind(organizationId, userId, at),
      ]);
      console.log(JSON.stringify({ removed: deleted.meta.changes }));
    }
  } finally {
    await proxy.dispose();
  }
}

// The live scripts import the fixtures above; only a run of this file writes.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
