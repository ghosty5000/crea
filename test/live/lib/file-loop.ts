// node test/live/lib/file-loop.ts <state folder>
// The process that test/live/store-writes.ts kills. It opens the local database in <state folder> on its own database
// engine, the same one the local runner uses, makes sure Film Club and its member are there, then files events
// through the store one after another, as fast as it can, until it is killed. It prints "filed <id>" after each
// filing the store reported saved, so the parent knows which ids must have survived.
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";
import { accessFor, addMember, createOrganization, fileEvent, newFormToken } from "../../../app/lib/store.ts";
import { migrate } from "../../../scripts/live.ts";

const stateDir = process.argv[2];
if (!stateDir) throw new Error("file-loop.ts needs a state folder");
await migrate(stateDir);
const proxy = await getPlatformProxy<Env>({ persist: { path: join(stateDir, "v3") } });
const db = proxy.env.DB;
const { organization } = await createOrganization(db, { slug: "film-club", name: "Film Club", time_zone: "America/New_York", who_may_propose: "members", who_must_approve: "lead", minimum_lead_time_days: 0 });
await addMember(db, organization.id, { workos_user_id: "sam", role: "member", name: "Sam" }, { kind: "operator", id: "store-writes" });
const sam = await accessFor(db, "sam", "film-club");
if (!sam) throw new Error("sam has no access to film-club");
console.log("ready");
for (let n = 1; ; n++) {
  const filed = await fileEvent(sam, { title: `Filing ${n}`, starts_at: "2026-12-21T00:00:00.000Z", place: "Room 1", summary: "Saved while the process may be killed." }, await newFormToken(sam));
  if (!filed.ok) throw new Error(`filing ${n} was refused: ${filed.reason}`);
  console.log(`filed ${filed.id}`);
}
