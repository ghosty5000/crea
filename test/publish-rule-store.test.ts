// The publish rule (STACK.md hard limit 6) proved on the new app's store, the way test/publish-rule.test.ts proves it
// on the old server. .cursor/skills/verify-publish-rule/SKILL.md says the check moves when the store first calls
// app/lib/rules.ts, which m1-07-store-writes does, and that the three checks are kept:
//   1. Every event a guest can open was approved: by a lead's approveEvent, or by a filing that published at once
//      (a lead's own, or anyone's under a null policy).
//   2. What a guest sees is exactly the revision as it was when it was approved.
//   3. A guest, a stranger or a lead of another team changed nothing, and no read changed anything.
// m1-11-propose adds a fourth, for who_may_propose ("leads" means members may not file; docs/plan-fixes.md, m1-07):
//   4. Every filing is answered as the plan says for that team's two policies and that person's role: refused where
//      the person may not propose, published at once for a lead or under a null approval policy, and held for a lead
//      otherwise. A refused filing changed nothing, and no event on record was filed by a person the policy does not
//      let propose.
// The old check walks every state breadth first, copying the state at each step. A D1 database cannot be copied per
// step, so this one has fast-check make up sequences of the same kind of requests from the same kinds of actors and
// checks after every step. Each sequence gets its own new organization, so runs do not see each other's events.
// test/publish-rule.test.ts stays until m1-16 deletes the old server, and the skill's coverage record, a protected
// file, is brought up to this file in a PR of its own.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { accessFor, approveEvent, eventFor, eventsFor, fileEvent, historyFor, newFormToken, publicEvent } from "../app/lib/store.ts";
import type { OrgAccess, PublicEvent } from "../app/lib/store.ts";
import { freshDatabase, memberInsert, organizationInsert, revisionInsert } from "./lib/database.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

// Another team, whose lead tries everything on this run's team's events.
await db.batch([organizationInsert(db, "org-other", "other-team", "Other team"), memberInsert(db, "org-other", "olu", "lead")]);

const NOW = new Date("2026-12-11T12:00:00.000Z");
const TITLES = ["Movie night", "movie night!", "Winter screening"];

// Everything the database holds for one organization, as text, so "changed nothing" is one comparison. Every table
// carries organization_id, and organizations its own id.
async function snapshot(organizationId: string): Promise<string> {
  const tables = ["memberships", "membership_changes", "events", "event_revisions", "history", "form_tokens"];
  const statements = [db.prepare("SELECT * FROM organizations WHERE id = ?").bind(organizationId), ...tables.map((table) => db.prepare(`SELECT * FROM ${table} WHERE organization_id = ? ORDER BY rowid`).bind(organizationId))];
  return JSON.stringify((await db.batch(statements)).map((r) => r.results));
}

type Actor = "guest" | "member" | "lead" | "otherLead";
const ACTORS: Actor[] = ["guest", "member", "lead", "otherLead"];
const request = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("file" as const), actor: fc.constantFrom(...ACTORS), title: fc.constantFrom(...TITLES) }) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant("approve" as const), actor: fc.constantFrom(...ACTORS), pick: fc.nat({ max: 2 }), revision: fc.integer({ min: 1, max: 2 }) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("read" as const), actor: fc.constantFrom(...ACTORS), pick: fc.nat() }) },
  // Two writes the store does not have yet, made with plain SQL the way their PRs will make them: a proposed change to
  // an event (M2, when editing comes), written by a person the team lets propose, and the operator taking an event
  // down (m1-09).
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("change" as const), actor: fc.constant("member" as Actor), pick: fc.nat({ max: 2 }), title: fc.constantFrom(...TITLES) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("takeDown" as const), actor: fc.constant("guest" as Actor), pick: fc.nat({ max: 2 }) }) },
);

let runs = 0;
const TEAMS = (["lead", null] as const).flatMap((policy) => (["members", "leads"] as const).map((propose) => ({ policy, propose })));
for (const { policy, propose } of TEAMS) {
  test(`publish rule on the store, policy ${policy === null ? "null (filing publishes)" : '"lead" (a lead approves)'}, ${propose === "leads" ? "only leads" : "every member"} may propose: only what was approved is public, exactly as approved, and only those who may propose have filed`, async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(request, { minLength: 1, maxLength: 12 }), async (requests) => {
        const run = `run-${policy ?? "open"}-${propose}-${runs++}`;
        await db.batch([organizationInsert(db, `org-${run}`, run, run, policy, propose), memberInsert(db, `org-${run}`, `member-${run}`, "member"), memberInsert(db, `org-${run}`, `lead-${run}`, "lead")]);
        const access: Record<Exclude<Actor, "guest">, OrgAccess | null> = {
          member: await accessFor(db, `member-${run}`, run),
          lead: await accessFor(db, `lead-${run}`, run),
          otherLead: await accessFor(db, "olu", "other-team"),
        };
        // An actor's access to this run's team: the other team's lead has none here, and asking is the point.
        const own = (actor: Actor) => (actor === "member" || actor === "lead" ? access[actor] : null);
        // Who the plan lets file in this run's team: a lead always, a member only where every member may propose.
        const mayPropose = (actor: Actor) => actor === "lead" || (actor === "member" && propose === "members");
        const ids: string[] = [];
        // What was approved, as the approver saw it at that moment: the event id and the revision's content.
        const approved = new Map<string, PublicEvent>();
        const log: string[] = [];
        const shown = async (id: string, number: number): Promise<PublicEvent | null> => {
          const lead = access.lead;
          assert.ok(lead);
          const revision = (await eventFor(lead, id))?.revisions.find((r) => r.number === number);
          if (!revision) return null;
          return { id, title: revision.title, starts_at: revision.starts_at, time_zone: revision.time_zone, place: revision.place, summary: revision.summary, organization: { slug: run, name: run } };
        };
        for (const r of requests) {
          const before = await snapshot(`org-${run}`);
          let changes = true;
          if (r.kind === "file") {
            const who = own(r.actor) ?? access.otherLead;
            if (r.actor === "guest") {
              changes = false; // A guest has no access to file with: nothing to call.
            } else if (who) {
              const token = await newFormToken(who, NOW);
              // Taken after the form token is made, so a refused filing can be held to "changed nothing".
              const withToken = await snapshot(`org-${run}`);
              const filed = await fileEvent(who, { title: r.title, starts_at: "2026-12-21T00:00:00.000Z", place: "Room A", summary: "A film." }, token, NOW);
              log.push(`${r.actor} files "${r.title}" -> ${filed.ok ? filed.status : filed.reason}`);
              if (filed.ok && who === own(r.actor)) {
                ids.push(filed.id);
                // Approval at filing is what the plan allows, not what the store answered: a lead's own filing, or anyone's under
                // a null policy, and only from a person who may propose at all. A filing the store published for anyone else
                // is not recorded, so check 1 catches it.
                if (filed.status === "published" && mayPropose(r.actor) && (r.actor === "lead" || policy === null)) {
                  // Built from what was submitted, not read back, so a filing that saved other words is caught by check 2.
                  approved.set(filed.id, { id: filed.id, title: r.title, starts_at: "2026-12-21T00:00:00.000Z", time_zone: "America/New_York", place: "Room A", summary: "A film.", organization: { slug: run, name: run } });
                }
              }
              if (who === own(r.actor)) {
                // Check 4: the answer is the plan's for this team and this person, not whatever the store decided.
                const planned = !mayPropose(r.actor) ? "not_allowed" : r.actor === "lead" || policy === null ? "published" : "pending_approval";
                assert.equal(filed.ok ? filed.status : filed.reason, planned, `check 4: ${r.actor}'s filing was answered wrongly.\nPath:\n  ${log.join("\n  ")}`);
                if (!mayPropose(r.actor)) assert.equal(await snapshot(`org-${run}`), withToken, `check 4: a refused filing changed this team's records.\nPath:\n  ${log.join("\n  ")}`);
              }
              // The other team's lead files in their own team: this run's team must not change, which check 3 covers
              // by comparing only this run's rows below.
            }
          } else if (r.kind === "approve" && ids.length > 0) {
            const id = ids[r.pick % ids.length];
            const who = r.actor === "guest" ? null : r.actor === "otherLead" ? access.otherLead : own(r.actor);
            if (who) {
              const seen = await shown(id, r.revision);
              const result = await approveEvent(who, id, r.revision, NOW);
              log.push(`${r.actor} approves ${id} revision ${r.revision} -> ${result.ok ? (result.replay ? "replay" : "accepted") : result.reason}`);
              // Only this team's lead approves. An approval the store let anyone else make is not recorded, so check 1 catches it.
              if (result.ok && !result.replay && seen && r.actor === "lead") approved.set(id, seen);
            } else changes = false;
          } else if (r.kind === "change" && ids.length > 0) {
            const id = ids[r.pick % ids.length];
            const event = await db.prepare("SELECT published_revision, (SELECT max(number) FROM event_revisions WHERE event_id = ?1) AS last FROM events WHERE id = ?1").bind(id).first<{ published_revision: number | null; last: number }>();
            if (event && event.published_revision !== null && event.last < 2) {
              const author = propose === "leads" ? "lead" : "member";
              await revisionInsert(db, { id, organization_id: `org-${run}` }, { number: event.last + 1, state: "proposed", based_on: event.published_revision, title: `${r.title} (changed)`, created_by: `${author}-${run}`, decided_by: null }).run();
              log.push(`${author} proposes a change to ${id}: "${r.title} (changed)"`);
            } else changes = false;
          } else if (r.kind === "takeDown" && ids.length > 0) {
            const id = ids[r.pick % ids.length];
            await db.prepare("UPDATE events SET status = 'taken_down' WHERE id = ?").bind(id).run();
            // Taken down is no longer approved to be public, whatever was approved before.
            approved.delete(id);
            log.push(`the operator takes ${id} down`);
          } else if (r.kind === "read" && ids.length > 0) {
            const id = ids[r.pick % ids.length];
            await publicEvent(db, run, id);
            const who = r.actor === "otherLead" ? access.otherLead : own(r.actor);
            if (who) {
              await eventsFor(who);
              await eventFor(who, id);
              await historyFor(who, id);
            }
            log.push(`${r.actor} reads ${id}`);
            changes = false;
          }
          const after = await snapshot(`org-${run}`);
          // Check 3: a guest, a stranger, the other team's lead on this team's events, and every read change nothing.
          if (!changes || (r.actor === "guest" && r.kind !== "takeDown") || (r.actor === "otherLead" && r.kind === "approve")) {
            assert.equal(after, before, `check 3: ${r.actor} changed this team's records.\nPath:\n  ${log.join("\n  ")}`);
          }
          // Checks 1 and 2, over every event of this run.
          for (const id of ids) {
            const page = await publicEvent(db, run, id);
            if (page === null) continue;
            const was = approved.get(id);
            assert.ok(was, `check 1: ${id} is public without approval.\nPath:\n  ${log.join("\n  ")}`);
            assert.deepEqual(page, was, `check 2: ${id} shows a version that differs from the one approved.\nPath:\n  ${log.join("\n  ")}`);
          }
          // Check 4, on the records themselves: whatever the store answered, no event of this team was filed by a
          // person the team does not let propose.
          const { results: filers } = await db.prepare("SELECT id, created_by FROM events WHERE organization_id = ?").bind(`org-${run}`).all<{ id: string; created_by: string }>();
          const allowedFilers = propose === "leads" ? [`lead-${run}`] : [`lead-${run}`, `member-${run}`];
          for (const event of filers) assert.ok(allowedFilers.includes(event.created_by), `check 4: ${event.id} was filed by ${event.created_by}, who may not propose in this team.\nPath:\n  ${log.join("\n  ")}`);
          // And a guest of the other team's address never sees this team's event.
          for (const id of ids) assert.equal(await publicEvent(db, "other-team", id), null);
        }
      }),
      { numRuns: 40 },
    );
  });
}
