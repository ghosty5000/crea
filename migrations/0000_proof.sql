-- Throwaway tables for m1-03-batch-proof: an event and its history line, saved together.
-- UNIQUE (event_id, what) gives a batch a rule its second write can break.
CREATE TABLE proof_events (id TEXT PRIMARY KEY, title TEXT NOT NULL);
CREATE TABLE proof_history (event_id TEXT NOT NULL, what TEXT NOT NULL, UNIQUE (event_id, what));
