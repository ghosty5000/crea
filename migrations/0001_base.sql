-- Crea's base tables (m1-05-schema). "Data the code keeps" in PLAN-m1.md describes them in plain language.
--
-- What this file enforces, and what it leaves to app/lib/store.ts:
--   * The database refuses what must never be true whatever code is running: a row whose organization is not its
--     event's (the composite foreign keys), a published event with no accepted revision behind it, a change to a saved
--     revision's content, and a change to, a replacement of or a removal of a history or membership-change row.
--   * Lists that later releases add to (an event's status, a revision's state, a history action, a role, an actor
--     kind) are checked by the store, not here. SQLite cannot widen a CHECK without rebuilding its table, and this
--     schema may only ever add.
--   * Every table is STRICT, so a column holds only its declared type.
--   * Every time is one moment in UTC, as text shaped 2026-12-21T00:00:00.000Z. The shape is fixed-width, so text order
--     is time order. An event's own zone is kept beside its start time, in event_revisions.time_zone. Each time column's
--     CHECK writes the value back out with strftime and requires the same text, which refuses another shape, an
--     offset such as -05:00, and a date that does not exist. `IS` is used because strftime gives NULL for text it
--     cannot read, and a CHECK that works out to NULL passes. (D1 refuses a GLOB pattern over 50 bytes, so the shape
--     is not checked with GLOB.)

-- The throwaway tables of m1-03-batch-proof. They never held real data. 0000_proof.sql stays in this folder because
-- the test database has already applied it.
DROP TABLE IF EXISTS proof_history;
DROP TABLE IF EXISTS proof_events;

CREATE TABLE organizations (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) > 0),
  name TEXT NOT NULL CHECK (length(name) > 0),
  -- An IANA zone name. The default zone of the organization's events.
  time_zone TEXT NOT NULL CHECK (length(time_zone) > 0),
  who_may_propose TEXT NOT NULL CHECK (length(who_may_propose) > 0),
  -- 'lead', or NULL when filing publishes at once. The store refuses an organization that leaves it out (R12).
  who_must_approve TEXT,
  minimum_lead_time_days INTEGER NOT NULL CHECK (minimum_lead_time_days >= 0),
  -- NULL until the operator's create-team command has made the WorkOS organization.
  workos_org_id TEXT UNIQUE CHECK (workos_org_id IS NULL OR length(workos_org_id) > 0),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at)
) STRICT;

-- Crea's own copy of who is on which team. Every signed-in request reads it. One row per person per organization.
CREATE TABLE memberships (
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  workos_user_id TEXT NOT NULL CHECK (length(workos_user_id) > 0),
  role TEXT NOT NULL CHECK (length(role) > 0),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  PRIMARY KEY (organization_id, workos_user_id)
) STRICT;

-- "Which teams is this person on?", asked after sign-in.
CREATE INDEX memberships_by_user ON memberships (workos_user_id);

-- Who added or removed a member or changed a role, and when. Written in the same batch as the change itself.
CREATE TABLE membership_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  -- The member the change is about.
  workos_user_id TEXT NOT NULL CHECK (length(workos_user_id) > 0),
  action TEXT NOT NULL CHECK (length(action) > 0),
  -- The member's role after the change. NULL when they were removed.
  role TEXT,
  actor_kind TEXT NOT NULL CHECK (length(actor_kind) > 0),
  actor_id TEXT NOT NULL CHECK (length(actor_id) > 0),
  at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', at) IS at)
) STRICT;

CREATE INDEX membership_changes_by_organization ON membership_changes (organization_id, id);

CREATE TABLE events (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  created_by TEXT NOT NULL CHECK (length(created_by) > 0),
  status TEXT NOT NULL CHECK (length(status) > 0),
  -- The number of the accepted revision guests see, or NULL when nothing is public.
  published_revision INTEGER,
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  -- What the composite foreign keys of the tables below point at, so a row naming this event must name its organization.
  UNIQUE (organization_id, id),
  FOREIGN KEY (id, published_revision) REFERENCES event_revisions (event_id, number),
  -- STACK.md hard limit 6, first half: nothing is published without a revision to show.
  CHECK (status <> 'published' OR published_revision IS NOT NULL)
) STRICT;

-- A team's Events page lists its events, newest first.
CREATE INDEX events_by_organization ON events (organization_id, created_at);

-- One saved version of an event's details. Its content never changes. A change is a new revision.
CREATE TABLE event_revisions (
  organization_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  -- proposed, accepted, declined or replaced. The store holds the list.
  state TEXT NOT NULL CHECK (length(state) > 0),
  -- The revision this one was written from. NULL for an event's first.
  based_on INTEGER CHECK (based_on IS NULL OR based_on < number),
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', starts_at) IS starts_at),
  time_zone TEXT NOT NULL CHECK (length(time_zone) > 0),
  place TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_by TEXT NOT NULL CHECK (length(created_by) > 0),
  -- Who accepted or declined it, and when. Both NULL until then.
  decided_by TEXT CHECK (decided_by IS NULL OR length(decided_by) > 0),
  decided_at TEXT CHECK (decided_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', decided_at) IS decided_at),
  created_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
  PRIMARY KEY (event_id, number),
  FOREIGN KEY (organization_id, event_id) REFERENCES events (organization_id, id),
  FOREIGN KEY (event_id, based_on) REFERENCES event_revisions (event_id, number),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  -- An accepted revision always names who accepted it.
  CHECK (state <> 'accepted' OR decided_by IS NOT NULL)
) STRICT;

-- Structured facts about what happened to an event. Pages turn a row into words.
CREATE TABLE history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  organization_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  -- The revision the action touched. NULL for an action on the event as a whole, such as a take-down.
  revision_number INTEGER,
  action TEXT NOT NULL CHECK (length(action) > 0),
  -- person, assistant (an AI assistant acting for the person in actor_id) or operator. The store holds the list.
  actor_kind TEXT NOT NULL CHECK (length(actor_kind) > 0),
  actor_id TEXT NOT NULL CHECK (length(actor_id) > 0),
  at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', at) IS at),
  FOREIGN KEY (organization_id, event_id) REFERENCES events (organization_id, id),
  FOREIGN KEY (event_id, revision_number) REFERENCES event_revisions (event_id, number)
) STRICT;

CREATE INDEX history_by_event ON history (organization_id, event_id, id);

-- One token per form shown to one person, so a form sent twice makes one event. event_id is the event it made.
CREATE TABLE form_tokens (
  token TEXT PRIMARY KEY CHECK (length(token) > 0),
  organization_id TEXT NOT NULL,
  workos_user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) IS expires_at),
  used_at TEXT CHECK (used_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', used_at) IS used_at),
  event_id TEXT,
  -- A removed member's tokens go with the membership.
  FOREIGN KEY (organization_id, workos_user_id) REFERENCES memberships (organization_id, workos_user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, event_id) REFERENCES events (organization_id, id),
  CHECK (event_id IS NULL OR used_at IS NOT NULL)
) STRICT;

-- Expired tokens are found by time when they are cleared.
CREATE INDEX form_tokens_by_expiry ON form_tokens (expires_at);

-- An event is first saved with nothing public. Publishing is a later write in the same batch, once its revision exists.
CREATE TRIGGER events_start_unpublished
BEFORE INSERT ON events
WHEN NEW.published_revision IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'an event is saved with no published revision; publish it once its revision exists');
END;

-- STACK.md hard limit 6, second half: the revision guests see is an accepted revision of this event.
CREATE TRIGGER events_publish_only_accepted
BEFORE UPDATE OF published_revision ON events
WHEN NEW.published_revision IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM event_revisions
    WHERE organization_id = NEW.organization_id AND event_id = NEW.id AND number = NEW.published_revision AND state = 'accepted'
  )
BEGIN
  SELECT RAISE(ABORT, 'only an accepted revision of this event can be published');
END;

-- And it stays accepted for as long as the event points at it.
CREATE TRIGGER event_revisions_published_stays_accepted
BEFORE UPDATE OF state ON event_revisions
WHEN NEW.state <> 'accepted'
  AND EXISTS (SELECT 1 FROM events WHERE id = OLD.event_id AND published_revision = OLD.number)
BEGIN
  SELECT RAISE(ABORT, 'the published revision stays accepted; point the event at another revision first');
END;

-- What guests were shown, and what a lead accepted, cannot be edited afterwards.
CREATE TRIGGER event_revisions_content_is_fixed
BEFORE UPDATE OF organization_id, event_id, number, based_on, title, starts_at, time_zone, place, summary, created_by, created_at ON event_revisions
BEGIN
  SELECT RAISE(ABORT, 'a saved revision''s content never changes; save a new revision');
END;

-- A decision is recorded once.
CREATE TRIGGER event_revisions_decided_once
BEFORE UPDATE OF decided_by, decided_at ON event_revisions
WHEN OLD.decided_by IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'this revision was already decided');
END;

-- An event never moves to another organization, and its author and filing time are facts.
CREATE TRIGGER events_identity_is_fixed
BEFORE UPDATE OF id, organization_id, created_by, created_at ON events
BEGIN
  SELECT RAISE(ABORT, 'an event''s id, organization, author and filing time never change');
END;

CREATE TRIGGER history_is_never_changed
BEFORE UPDATE ON history
BEGIN
  SELECT RAISE(ABORT, 'a history row is never changed');
END;

CREATE TRIGGER membership_changes_are_never_changed
BEFORE UPDATE ON membership_changes
BEGIN
  SELECT RAISE(ABORT, 'a membership-change row is never changed');
END;

-- The rules above are written for UPDATE. INSERT OR REPLACE is the other way to change a row: it removes the row with
-- the same key and saves a new one, and no UPDATE rule sees it. These run before that removal and refuse it.
CREATE TRIGGER events_are_never_replaced
BEFORE INSERT ON events
WHEN EXISTS (SELECT 1 FROM events WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'an event is never replaced; this id is already saved');
END;

CREATE TRIGGER event_revisions_are_never_replaced
BEFORE INSERT ON event_revisions
WHEN EXISTS (SELECT 1 FROM event_revisions WHERE event_id = NEW.event_id AND number = NEW.number)
BEGIN
  SELECT RAISE(ABORT, 'a saved revision is never replaced; save a new revision');
END;

CREATE TRIGGER history_is_never_replaced
BEFORE INSERT ON history
WHEN EXISTS (SELECT 1 FROM history WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'a history row is never replaced');
END;

CREATE TRIGGER membership_changes_are_never_replaced
BEFORE INSERT ON membership_changes
WHEN EXISTS (SELECT 1 FROM membership_changes WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'a membership-change row is never replaced');
END;

-- Nor are the two logs, or a saved revision, ever taken away.
CREATE TRIGGER event_revisions_are_never_deleted
BEFORE DELETE ON event_revisions
BEGIN
  SELECT RAISE(ABORT, 'a saved revision is never deleted');
END;

CREATE TRIGGER history_is_never_deleted
BEFORE DELETE ON history
BEGIN
  SELECT RAISE(ABORT, 'a history row is never deleted');
END;

CREATE TRIGGER membership_changes_are_never_deleted
BEFORE DELETE ON membership_changes
BEGIN
  SELECT RAISE(ABORT, 'a membership-change row is never deleted');
END;
