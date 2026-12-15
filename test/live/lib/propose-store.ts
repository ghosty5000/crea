// node test/live/lib/propose-store.ts <state folder> seed <run tag> | events <run tag> <team> | approve <run tag> <team> <event id> | change <run tag> <team> <event id>
// The database work test/live/propose.ts, test/live/time-zones.ts, test/live/any-text.ts and test/live/approve.ts need, made in a process
// of its own: the local database engine prints its own notices, which must not mix with a live script's one JSON
// line. It opens the database in <state folder>, the folder the local runner serves, while the runner has it open,
// and prints one JSON line last.
//   seed     makes the three teams below and their people, through the store, under slugs that end in the run tag,
//            so a second drive on the same runner starts from new teams. It files nothing: the scripts file through
//            the pages. Prints {"ok": true}.
//   events   reads one team's events as its lead, through the store. Prints {"events": [{id, status, created_by,
//            title, starts_at, time_zone, place, summary, history}]}, oldest first.
//   approve  approves revision 1 of one event as its team's lead (the Approve button comes with m1-13-approve).
//            Prints approveEvent's answer.
//   change   changes the words of one event that waits for a lead, the way an edit will once Crea has one (M2):
//            revision 1 becomes `replaced` and a new revision 2 waits, titled CHANGED_TITLE. No page can do this
//            yet, so it is written in SQL, as test/publish-rule-store.test.ts does. test/live/approve.ts uses it to
//            make a lead's open page stale. Prints {"ok": true, "changed": <rows written>}.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import type { OrgAccess } from "../../../app/lib/store.ts";
import { accessFor, addMember, approveEvent, createOrganization, eventFor, eventsFor, historyFor } from "../../../app/lib/store.ts";

// who_may_propose and who_must_approve are each team's publish policy. Print Shop is the "leads only" team: its
// members may not propose.
export const TEAMS = {
  film: { slug: "film-society", name: "Film Society", time_zone: "America/New_York", who_may_propose: "members", who_must_approve: "lead" },
  tokyo: { slug: "tokyo-crafts", name: "Tokyo Crafts", time_zone: "Asia/Tokyo", who_may_propose: "members", who_must_approve: "lead" },
  print: { slug: "print-shop", name: "Print Shop", time_zone: "Europe/London", who_may_propose: "leads", who_must_approve: "lead" },
} as const;
export type TeamKey = keyof typeof TEAMS;

// Stand-in people WorkOS never issued. The names are docs/ui.md's awkward fixtures.
export const PEOPLE = {
  filmLead: { id: "user_propose_film_lead", email: "ana@example.com", name: "Ana Ruiz", team: "film", role: "lead" },
  filmMember: { id: "user_propose_film_member", email: "zoe@example.com", name: "Zoë Núñez-Ångström", team: "film", role: "member" },
  tokyoLead: { id: "user_propose_tokyo_lead", email: "misaki@example.com", name: "佐藤 美咲", team: "tokyo", role: "lead" },
  printLead: { id: "user_propose_print_lead", email: "owen@example.com", name: "Owen", team: "print", role: "lead" },
  printMember: { id: "user_propose_print_member", email: "priya@example.com", name: "Priya Raman", team: "print", role: "member" },
} as const;
export type PersonKey = keyof typeof PEOPLE;

// The title `change` gives an event's second revision.
export const CHANGED_TITLE = "Winter screening, now in the main hall";

export const slugOf = (team: TeamKey, tag: string) => `${TEAMS[team].slug}-${tag}`;

const leadOf = (team: TeamKey): PersonKey => (Object.keys(PEOPLE) as PersonKey[]).find((key) => PEOPLE[key].team === team && PEOPLE[key].role === "lead") as PersonKey;

async function main(): Promise<void> {
  const [stateDir, command, tag, team, eventId] = process.argv.slice(2);
  const known = command === "seed" || ((command === "events" || ((command === "approve" || command === "change") && eventId)) && team && team in TEAMS);
  if (!stateDir || !tag || !/^[a-z0-9]+$/.test(tag) || !known) {
    throw new Error("use: propose-store.ts <state folder> seed <run tag> | events <run tag> <team> | approve <run tag> <team> <event id> | change <run tag> <team> <event id>");
  }
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
  try {
    const db = proxy.env.DB;
    if (command === "seed") {
      const operator = { kind: "operator", id: "propose-live-script" } as const;
      for (const key of Object.keys(TEAMS) as TeamKey[]) await createOrganization(db, { ...TEAMS[key], slug: slugOf(key, tag), minimum_lead_time_days: 0 });
      for (const person of Object.values(PEOPLE)) {
        const organizationId = (await db.prepare("SELECT id FROM organizations WHERE slug = ?").bind(slugOf(person.team, tag)).first<string>("id")) as string;
        await addMember(db, organizationId, { workos_user_id: person.id, role: person.role, name: person.name }, operator);
      }
      console.log(JSON.stringify({ ok: true }));
      return;
    }
    const lead: OrgAccess | null = await accessFor(db, PEOPLE[leadOf(team as TeamKey)].id, slugOf(team as TeamKey, tag));
    if (!lead) throw new Error(`the lead of ${team} has no access to ${slugOf(team as TeamKey, tag)}, run seed first`);
    if (command === "approve") {
      console.log(JSON.stringify(await approveEvent(lead, eventId as string, 1)));
      return;
    }
    if (command === "change") {
      // One batch, so the event never has two revisions that wait. Both statements name the lead's own team, and act
      // only while revision 1 still waits and is the only revision.
      const org = lead.organization.id;
      const [replaced, added] = await db.batch([
        db
          .prepare(
            `INSERT INTO event_revisions (organization_id, event_id, number, state, based_on, title, starts_at, time_zone, place, summary, created_by, decided_by, decided_at, created_at)
             SELECT organization_id, event_id, 2, 'proposed', NULL, ?3, starts_at, time_zone, place, summary, created_by, NULL, NULL, created_at
             FROM event_revisions WHERE organization_id = ?1 AND event_id = ?2 AND number = 1 AND state = 'proposed'`,
          )
          .bind(org, eventId, CHANGED_TITLE),
        db.prepare("UPDATE event_revisions SET state = 'replaced' WHERE organization_id = ?1 AND event_id = ?2 AND number = 1 AND state = 'proposed' AND changes() = 1").bind(org, eventId),
      ]);
      const changed = replaced.meta.changes + added.meta.changes;
      if (changed !== 2) throw new Error(`event ${eventId} of ${team} was not changed: ${changed} rows written, not 2`);
      console.log(JSON.stringify({ ok: true, changed }));
      return;
    }
    const events = [];
    for (const listed of (await eventsFor(lead)).reverse()) {
      const detail = await eventFor(lead, listed.id);
      const first = detail?.revisions[0];
      events.push({
        id: listed.id,
        status: listed.status,
        created_by: listed.created_by,
        revisions: detail?.revisions.length ?? 0,
        title: first?.title,
        starts_at: first?.starts_at,
        time_zone: first?.time_zone,
        place: first?.place,
        summary: first?.summary,
        history: (await historyFor(lead, listed.id)).map((row) => `${row.action} by ${row.actor_id}`),
      });
    }
    console.log(JSON.stringify({ events }));
  } finally {
    await proxy.dispose();
  }
}

// The live scripts import the fixtures above; only a run of this file writes.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
