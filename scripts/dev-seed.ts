// npm run dev-seed [-- --persist-to <folder>] [--json]
// Fills a local database with two teams, a lead and a member each, and one pending event per team, then prints what
// the database now holds. It only ever touches a local database: by default the one `npm run dev` uses.
// Safe to run twice: what is already there is left alone, and the print is the same.
//
// Everything printed is read back through the store, each team's events with that team's own lead's access, so the
// print shows what the app would see and not what this script meant to write.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { batch } from "../app/lib/db.ts";
import { accessFor, addMember, createOrganization, eventsFor, newId } from "../app/lib/store.ts";
import type { NewMember, NewOrganization } from "../app/lib/store.ts";
import { migrate, repo } from "./live.ts";

type Team = { organization: NewOrganization; members: NewMember[]; event: { title: string; starts_at: string; place: string; summary: string } };

// Both events start at 7:00 PM local time on 20 December 2026, which is a different moment in each zone.
const TEAMS: Team[] = [
  {
    organization: { slug: "film-club", name: "Film Club", time_zone: "America/New_York", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 },
    members: [
      { workos_user_id: "user_seed_film_lead", role: "lead", name: "Ana" },
      { workos_user_id: "user_seed_film_member", role: "member", name: "Sam" },
    ],
    event: { title: "Winter screening", starts_at: "2026-12-21T00:00:00.000Z", place: "Student center room 1", summary: "One public screening of a student film." },
  },
  {
    organization: { slug: "tokyo-makers", name: "Tokyo Makers", time_zone: "Asia/Tokyo", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 },
    members: [
      { workos_user_id: "user_seed_tokyo_lead", role: "lead", name: "Yuki" },
      { workos_user_id: "user_seed_tokyo_member", role: "member", name: "Ren" },
    ],
    event: { title: "Solder night", starts_at: "2026-12-20T10:00:00.000Z", place: "Workshop 2F", summary: "Bring a kit and build it together." },
  },
];

const SEED = { kind: "operator", id: "dev-seed" } as const;

export type Seeded = {
  // The ids and filing times are made once, when a row is first saved. A later run that prints the same ones read the
  // rows an earlier run saved. A run that had to save them again would print new ones.
  teams: {
    id: string;
    slug: string;
    name: string;
    time_zone: string;
    members: { name: string; role: string }[];
    events: { id: string; created_at: string; title: string; status: string; state: string; starts_at: string; time_zone: string }[];
  }[];
};

export async function seed(db: D1Database): Promise<Seeded> {
  const teams: Seeded["teams"] = [];
  for (const team of TEAMS) {
    const { organization } = await createOrganization(db, team.organization);
    for (const member of team.members) await addMember(db, organization.id, member, SEED);
    const [lead, member] = team.members;
    const access = await accessFor(db, lead.workos_user_id, organization.slug);
    if (!access) throw new Error(`the seed's lead has no access to ${organization.slug}`);
    if ((await eventsFor(access)).length === 0) {
      // shortcut: plain SQL, because the store's fileEvent arrives in m1-07-store-writes, which switches this to it.
      const [id, at] = [newId(), new Date().toISOString()];
      await batch(db, [
        db.prepare("INSERT INTO events (id, organization_id, created_by, status, created_at) VALUES (?, ?, ?, 'pending_approval', ?)").bind(id, organization.id, member.workos_user_id, at),
        db
          .prepare(
            `INSERT INTO event_revisions (organization_id, event_id, number, state, title, starts_at, time_zone, place, summary, created_by, created_at)
             VALUES (?, ?, 1, 'proposed', ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(organization.id, id, team.event.title, team.event.starts_at, organization.time_zone, team.event.place, team.event.summary, member.workos_user_id, at),
        db
          .prepare("INSERT INTO history (organization_id, event_id, revision_number, action, actor_kind, actor_id, at) VALUES (?, ?, 1, 'proposed', 'person', ?, ?)")
          .bind(organization.id, id, member.workos_user_id, at),
      ]);
    }
    const members = [];
    for (const person of team.members) {
      const theirs = await accessFor(db, person.workos_user_id, organization.slug);
      if (!theirs) throw new Error(`${person.name} has no access to ${organization.slug}`);
      members.push({ name: theirs.member.name, role: theirs.member.role });
    }
    teams.push({
      id: access.organization.id,
      slug: access.organization.slug,
      name: access.organization.name,
      time_zone: access.organization.time_zone,
      members,
      events: (await eventsFor(access)).map((e) => ({ id: e.id, created_at: e.created_at, title: e.latest.title, status: e.status, state: e.latest.state, starts_at: e.latest.starts_at, time_zone: e.latest.time_zone })),
    });
  }
  return { teams };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--persist-to");
  // Where `npm run dev` keeps its local state when nothing else is said.
  const stateDir = at === -1 ? join(repo, ".wrangler/state") : args[at + 1];
  const json = args.includes("--json");
  try {
    if (!stateDir) throw new Error("--persist-to needs a folder");
    await migrate(stateDir);
    const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
    let seeded: Seeded;
    try {
      seeded = await seed(proxy.env.DB);
    } finally {
      await proxy.dispose();
    }
    if (json) console.log(JSON.stringify({ ok: true, ...seeded }));
    else {
      const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
      const memberships = seeded.teams.reduce((n, team) => n + team.members.length, 0);
      console.log(`${count(seeded.teams.length, "team")}, ${count(memberships, "membership")}`);
      for (const team of seeded.teams) {
        console.log(`\n${team.name} (/o/${team.slug}, ${team.time_zone})`);
        for (const member of team.members) console.log(`  ${member.role}: ${member.name}`);
        for (const event of team.events) console.log(`  ${event.status}: ${event.title}, ${event.starts_at} in ${event.time_zone}`);
      }
    }
  } catch (err) {
    const error = `${(err as Error).message}, run npm run dev-seed`;
    if (json) console.log(JSON.stringify({ ok: false, error }));
    else console.error(error);
    process.exitCode = 1;
  }
}
