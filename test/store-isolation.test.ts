// Property test for STACK.md hard limits 5 and 6. fast-check makes up sets of organizations, members and events, the
// rows are saved with plain SQL, and every read the store offers is tried for every person against every
// organization and every event. Whatever was made up: a read returns its own organization's rows and no other's,
// and a guest is shown only an accepted revision that a published event points at.
import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import { accessFor, eventFor, eventsFor, historyFor, publicEvent } from "../app/lib/store.ts";
import { eventInserts, freshDatabase, historyInsert, memberInsert, organizationInsert } from "./lib/database.ts";
import type { EventFixture } from "./lib/database.ts";

const { db, dispose } = await freshDatabase();
test.after(dispose);

const PEOPLE = ["ana", "sam", "yuki", "ren", "kim"];
// "owner", "archived" and "withdrawn" stand for values a newer release might write.
const role = fc.constantFrom("lead", "member", "owner");
const status = fc.constantFrom("pending_approval", "published", "taken_down", "archived");
const state = fc.constantFrom("proposed", "accepted", "declined", "replaced", "withdrawn");

const eventShape = fc.record({
  states: fc.array(state, { minLength: 1, maxLength: 4 }),
  status,
  // Which accepted revision the event points at, when it has one. Reduced to a real choice below.
  pick: fc.nat(),
  pointsAtOne: fc.boolean(),
  history: fc.nat({ max: 3 }),
});
const organizationShape = fc.record({
  members: fc.uniqueArray(fc.record({ person: fc.constantFrom(...PEOPLE), role }), { selector: (m) => m.person, maxLength: PEOPLE.length }),
  events: fc.array(eventShape, { maxLength: 3 }),
});
const world = fc.array(organizationShape, { minLength: 2, maxLength: 3 });

type ModelEvent = EventFixture & { history: number; publicTitle: string | null };

let run = 0;

test("no read ever returns another organization's rows, and a guest sees only a published event's accepted revision", async () => {
  await fc.assert(
    fc.asyncProperty(world, async (organizations) => {
      // Each run gets its own ids and slugs, so runs share one database without sharing rows.
      const prefix = `w${run++}`;
      const model = organizations.map((organization, o) => {
        const id = `${prefix}-org${o}`;
        const events: ModelEvent[] = organization.events.map((shape, e) => {
          const eventId = `${prefix}-o${o}-e${e}`;
          const revisions = shape.states.map((s, i) => ({ number: i + 1, state: s, based_on: i === 0 ? null : i, title: `${eventId}#${i + 1}` }));
          const accepted = revisions.filter((r) => r.state === "accepted");
          const published = accepted.length > 0 && (shape.pointsAtOne || shape.status === "published") ? accepted[shape.pick % accepted.length] : null;
          // The database refuses a published event with nothing to show, so such a draw is saved as pending.
          const finalStatus = shape.status === "published" && !published ? "pending_approval" : shape.status;
          return {
            id: eventId,
            organization_id: id,
            status: finalStatus,
            published_revision: published?.number ?? null,
            revisions,
            history: shape.history,
            publicTitle: finalStatus === "published" && published ? published.title : null,
          };
        });
        return { id, slug: `${prefix}-team${o}`, members: organization.members, events };
      });
      await db.batch(
        model.flatMap((organization) => [
          organizationInsert(db, organization.id, organization.slug),
          ...organization.members.map((m) => memberInsert(db, organization.id, m.person, m.role)),
          ...organization.events.flatMap((event) => [
            ...eventInserts(db, event),
            ...Array.from({ length: event.history }, () => historyInsert(db, organization.id, event.id, "proposed")),
          ]),
        ]),
      );

      const allEvents = model.flatMap((organization) => organization.events);
      for (const organization of model) {
        for (const person of PEOPLE) {
          const membership = organization.members.find((m) => m.person === person);
          const access = await accessFor(db, person, organization.slug);
          const shouldEnter = membership !== undefined && (membership.role === "lead" || membership.role === "member");
          assert.equal(access !== null, shouldEnter, `${person} in ${organization.slug} as ${membership?.role}`);
          if (!access) continue;
          assert.equal(access.organization.id, organization.id);
          assert.equal(access.member.role, membership?.role);

          const listed = await eventsFor(access);
          assert.deepEqual(listed.map((e) => e.id).sort(), organization.events.map((e) => e.id).sort());
          for (const summary of listed) {
            const own = organization.events.find((e) => e.id === summary.id);
            assert.equal(summary.latest.title, `${summary.id}#${own?.revisions.length}`);
          }
          for (const event of allEvents) {
            const mine = event.organization_id === organization.id;
            const detail = await eventFor(access, event.id);
            const history = await historyFor(access, event.id);
            if (!mine) {
              assert.equal(detail, null, `${person} of ${organization.slug} read ${event.id}`);
              assert.deepEqual(history, []);
              continue;
            }
            assert.deepEqual(detail?.revisions.map((r) => r.title), event.revisions.map((r) => r.title));
            assert.equal(detail?.status, event.status);
            assert.equal(history.length, event.history);
          }
        }
        // A guest, with each organization's address and every event's id.
        for (const event of allEvents) {
          const shown = await publicEvent(db, organization.slug, event.id);
          const expected = event.organization_id === organization.id ? event.publicTitle : null;
          assert.equal(shown?.title ?? null, expected, `guest at ${organization.slug}/${event.id}`);
          if (shown) assert.equal(shown.organization.slug, organization.slug);
        }
      }
    }),
    { numRuns: 50 },
  );
});
