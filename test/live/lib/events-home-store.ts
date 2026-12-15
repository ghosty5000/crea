// node test/live/lib/events-home-store.ts <state folder> seed <run tag> | approve <run tag> <event key>
// The database writes test/live/events-home.ts needs, made in a process of its own: the local database engine prints
// its own notices, which must not mix with the live script's one JSON line. It opens the database in <state folder>,
// the folder the local runner serves, while the runner has it open, and prints one JSON line last.
//   seed     makes the three teams below, their people and their events, through the store, under slugs that end in
//            the run tag, so a second drive on the same runner starts from new teams. Prints {"ids": {<key>: <id>}}.
//   approve  approves revision 1 of one of the seeded events as its team's lead. Prints approveEvent's answer.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import type { OrgAccess } from "../../../app/lib/store.ts";
import { accessFor, addMember, approveEvent, createOrganization, fileEvent, newFormToken } from "../../../app/lib/store.ts";

export const TEAMS = {
  film: { slug: "film-society", name: "Film Society", time_zone: "America/New_York" },
  tokyo: { slug: "tokyo-crafts", name: "Tokyo Crafts", time_zone: "Asia/Tokyo" },
  // A team with no events, for the empty page.
  empty: { slug: "night-owls", name: "Night Owls", time_zone: "Europe/London" },
} as const;
export type TeamKey = keyof typeof TEAMS;

// The four people the plan's live box loads the page as, a second Film Society member whose proposal the first must
// never see, and one lead of the empty team. Their ids are stand-ins
// that WorkOS never issued. The names are docs/ui.md's awkward fixtures.
export const PEOPLE = {
  filmLead: { id: "user_events_film_lead", email: "ana@example.com", name: "Ana Ruiz", team: "film", role: "lead" },
  filmMember: { id: "user_events_film_member", email: "zoe@example.com", name: "Zoë Núñez-Ångström", team: "film", role: "member" },
  filmMember2: { id: "user_events_film_member_2", email: "priya@example.com", name: "Priya Raman", team: "film", role: "member" },
  tokyoLead: { id: "user_events_tokyo_lead", email: "misaki@example.com", name: "佐藤 美咲", team: "tokyo", role: "lead" },
  tokyoMember: { id: "user_events_tokyo_member", email: "kenji@example.com", name: "Kenji", team: "tokyo", role: "member" },
  emptyLead: { id: "user_events_empty_lead", email: "owen@example.com", name: "Owen", team: "empty", role: "lead" },
} as const;
export type PersonKey = keyof typeof PEOPLE;

// What happens to each event after it is filed by `by`: a member's filing waits for a lead ("pending"), and the lead
// approves it ("approved") or approves it and the operator takes it down ("takenDown"). A lead's filing publishes at
// once ("lead").
export const EVENTS = {
  winter: { by: "filmMember", title: "Winter screening of the restored 1962 print, with a talk by the archivists and a reception", starts_at: "2026-12-21T00:00:00.000Z", outcome: "pending" },
  arabic: { by: "filmMember", title: "عرض أفلام الشتاء", starts_at: "2026-12-19T00:00:00.000Z", outcome: "approved" },
  spring: { by: "filmLead", title: "Spring shorts night", starts_at: "2027-03-12T23:00:00.000Z", outcome: "lead" },
  poster: { by: "filmMember", title: "Poster workshop", starts_at: "2027-01-15T23:30:00.000Z", outcome: "takenDown" },
  quiz: { by: "filmMember2", title: "Film quiz night", starts_at: "2027-02-05T00:00:00.000Z", outcome: "pending" },
  kintsugi: { by: "tokyoMember", title: "Kintsugi repair evening", starts_at: "2026-12-20T10:00:00.000Z", outcome: "pending" },
  lantern: { by: "tokyoLead", title: "Paper lantern making", starts_at: "2027-01-09T06:00:00.000Z", outcome: "lead" },
} as const;
export type EventKey = keyof typeof EVENTS;

export const slugOf = (team: TeamKey, tag: string) => `${TEAMS[team].slug}-${tag}`;

const leadOf = (team: TeamKey): PersonKey => (Object.keys(PEOPLE) as PersonKey[]).find((key) => PEOPLE[key].team === team && PEOPLE[key].role === "lead") as PersonKey;

async function main(): Promise<void> {
  const [stateDir, command, tag, eventKey] = process.argv.slice(2);
  if (!stateDir || !tag || !/^[a-z0-9]+$/.test(tag) || !(command === "seed" || (command === "approve" && eventKey && eventKey in EVENTS))) {
    throw new Error("use: events-home-store.ts <state folder> seed <run tag> | approve <run tag> <event key>");
  }
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
  try {
    const db = proxy.env.DB;
    const access = async (person: PersonKey): Promise<OrgAccess> => {
      const found = await accessFor(db, PEOPLE[person].id, slugOf(PEOPLE[person].team, tag));
      if (!found) throw new Error(`${PEOPLE[person].id} has no access to ${slugOf(PEOPLE[person].team, tag)}`);
      return found;
    };
    if (command === "approve") {
      const event = EVENTS[eventKey as EventKey];
      const by = await access(event.by);
      const id = await db
        .prepare("SELECT e.id FROM events e JOIN event_revisions r ON r.event_id = e.id AND r.number = 1 WHERE e.organization_id = ? AND r.title = ?")
        .bind(by.organization.id, event.title)
        .first<string>("id");
      if (!id) throw new Error(`there is no event ${eventKey} in ${by.organization.slug}, run seed first`);
      console.log(JSON.stringify(await approveEvent(await access(leadOf(PEOPLE[event.by].team)), id, 1)));
      return;
    }
    const operator = { kind: "operator", id: "events-home-live-script" } as const;
    for (const team of Object.keys(TEAMS) as TeamKey[]) {
      await createOrganization(db, { ...TEAMS[team], slug: slugOf(team, tag), who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 });
    }
    for (const person of Object.values(PEOPLE)) {
      const organizationId = (await db.prepare("SELECT id FROM organizations WHERE slug = ?").bind(slugOf(person.team, tag)).first<string>("id")) as string;
      await addMember(db, organizationId, { workos_user_id: person.id, role: person.role, name: person.name }, operator);
    }
    const ids: Record<string, string> = {};
    for (const [key, event] of Object.entries(EVENTS) as [EventKey, (typeof EVENTS)[EventKey]][]) {
      const by = await access(event.by);
      const filed = await fileEvent(by, { title: event.title, starts_at: event.starts_at, place: "Room 1", summary: "" }, await newFormToken(by));
      if (!filed.ok) throw new Error(`filing ${key} was refused: ${filed.reason}`);
      ids[key] = filed.id;
      if (event.outcome === "approved" || event.outcome === "takenDown") {
        const approved = await approveEvent(await access(leadOf(PEOPLE[event.by].team)), filed.id, 1);
        if (!approved.ok) throw new Error(`approving ${key} was refused: ${approved.reason}`);
      }
      if (event.outcome === "takenDown") {
        // The operator's take-down comes with m1-09-operator-commands. Until then it is written here as that command
        // will: the status and one history row, in one batch.
        const at = new Date().toISOString();
        await db.batch([
          db.prepare("UPDATE events SET status = 'taken_down' WHERE organization_id = ? AND id = ?").bind(by.organization.id, filed.id),
          db
            .prepare("INSERT INTO history (organization_id, event_id, revision_number, action, actor_kind, actor_id, at) VALUES (?, ?, NULL, 'took_down', 'operator', 'events-home-live-script', ?)")
            .bind(by.organization.id, filed.id, at),
        ]);
      }
    }
    console.log(JSON.stringify({ ids }));
  } finally {
    await proxy.dispose();
  }
}

// The live script imports the fixtures above; only a run of this file writes.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
