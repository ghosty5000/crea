// node test/live/lib/public-page-store.ts <state folder> file | approve <event id>
// The store writes test/live/public-page.ts needs, made in a process of its own: the local database engine prints
// its own notices, which must not mix with the live script's one JSON line. It opens the database in <state folder>,
// the same folder the local runner serves, and prints one JSON line last.
//   file     makes sure Film Club, its lead Ana and its member Sam are there, then files one event as Sam, which waits
//            for a lead. Prints {"id": <event id>, "status": "pending_approval"}.
//   approve  approves revision 1 of that event as Ana. Prints approveEvent's answer.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { accessFor, addMember, approveEvent, createOrganization, fileEvent, newFormToken } from "../../../app/lib/store.ts";

export const FILM_CLUB = { slug: "film-club", name: "Film Club", time_zone: "America/New_York" };
// 19:00 on 20 December 2026 in New York ("m1-17-time-zones" in PLAN-m1.md). The title is the 90-character awkward
// fixture from docs/ui.md, so the phone screenshot shows a long name wrapping.
export const EVENT = {
  title: "Winter screening of the restored 1962 print, with a talk by the archivists and a reception",
  starts_at: "2026-12-21T00:00:00.000Z",
  place: "Student center room 1",
  summary: "One public screening of a student film.\nDoors open at 6:30 PM.",
};

async function main(): Promise<void> {
  const [stateDir, command, eventId] = process.argv.slice(2);
  if (!stateDir || !["file", "approve"].includes(command ?? "")) throw new Error("use: public-page-store.ts <state folder> file | approve <event id>");
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
  try {
    const db = proxy.env.DB;
    const operator = { kind: "operator", id: "public-page" } as const;
    const { organization } = await createOrganization(db, { ...FILM_CLUB, who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 });
    await addMember(db, organization.id, { workos_user_id: "user_public_page_lead", role: "lead", name: "Ana" }, operator);
    await addMember(db, organization.id, { workos_user_id: "user_public_page_member", role: "member", name: "Sam" }, operator);
    if (command === "file") {
      const sam = await accessFor(db, "user_public_page_member", FILM_CLUB.slug);
      if (!sam) throw new Error("Sam has no access to film-club");
      const filed = await fileEvent(sam, EVENT, await newFormToken(sam));
      if (!filed.ok) throw new Error(`the filing was refused: ${filed.reason}`);
      console.log(JSON.stringify({ id: filed.id, status: filed.status }));
    } else {
      const ana = await accessFor(db, "user_public_page_lead", FILM_CLUB.slug);
      if (!ana) throw new Error("Ana has no access to film-club");
      console.log(JSON.stringify(await approveEvent(ana, eventId ?? "", 1)));
    }
  } finally {
    await proxy.dispose();
  }
}

// The live script imports the fixture above; only a run of this file writes.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
