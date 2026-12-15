// node test/live/lib/operator-store.ts <state folder> <command> ...
// What test/live/operator-commands.ts does to and reads from the runner's database besides the operator's commands,
// in a process of its own, as test/live/lib/gate-store.ts does. Prints one JSON line last.
//   arrive <WorkOS organization id> <person id> <role> <name>  what the sign-in callback does with one WorkOS
//                                                              membership (addMemberFromWorkos). Prints {"joined"}.
//   file <slug> <person id>                                     the person files an event, as the New event form
//                                                              does. Prints {"id", "status"}.
//   public <slug> <event id>                                    what a guest is shown. Prints {"public": <title or null>}.
//   history <event id>                                          the event's history. Prints {"history": [...]}.
//   changes <slug> <person id>                                  the person's membership_changes. Prints {"changes"}.
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { accessFor, addMemberFromWorkos, fileEvent, newFormToken, publicEvent } from "../../../app/lib/store.ts";

// The team one drive of test/live/operator-commands.ts makes. Its slug is new each time: the database of a launched
// runner outlives a drive, and the WorkOS stand-in does not, so a second drive that asked for the first one's team
// would find it linked to a WorkOS organization its own stand-in never made.
export function driveTeam(tag = randomBytes(4).toString("hex")): { name: string; slug: string; zone: string } {
  return { name: "Ops Club", slug: `ops-club-${tag}`, zone: "America/Chicago" };
}

async function main(): Promise<void> {
  const [stateDir, command, ...args] = process.argv.slice(2);
  if (!stateDir || !command) throw new Error("use: operator-store.ts <state folder> arrive | file | public | history | changes ...");
  const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") }, remoteBindings: false });
  try {
    const db = proxy.env.DB;
    if (command === "arrive") {
      const [workosOrg, userId, role, name] = args;
      console.log(JSON.stringify({ joined: await addMemberFromWorkos(db, workosOrg, { workos_user_id: userId, role: role as "lead" | "member", name }) }));
    } else if (command === "file") {
      const [slug, userId] = args;
      const access = await accessFor(db, userId, slug);
      if (!access) throw new Error(`${userId} is not on ${slug}`);
      const filed = await fileEvent(access, { title: "Open night", starts_at: "2027-01-15T00:00:00.000Z", place: "Main hall", summary: "Everyone welcome." }, await newFormToken(access));
      if (!filed.ok) throw new Error(`the filing was refused: ${filed.reason}`);
      console.log(JSON.stringify({ id: filed.id, status: filed.status }));
    } else if (command === "public") {
      const [slug, eventId] = args;
      console.log(JSON.stringify({ public: (await publicEvent(db, slug, eventId))?.title ?? null }));
    } else if (command === "history") {
      const { results } = await db.prepare("SELECT revision_number, action, actor_kind, actor_id FROM history WHERE event_id = ? ORDER BY id").bind(args[0]).all();
      console.log(JSON.stringify({ history: results }));
    } else if (command === "changes") {
      const [slug, userId] = args;
      const { results } = await db
        .prepare("SELECT c.action, c.role, c.actor_kind FROM membership_changes c JOIN organizations o ON o.id = c.organization_id WHERE o.slug = ? AND c.workos_user_id = ? ORDER BY c.id")
        .bind(slug, userId)
        .all();
      console.log(JSON.stringify({ changes: results }));
    } else throw new Error(`there is no command ${command}`);
  } finally {
    await proxy.dispose();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
