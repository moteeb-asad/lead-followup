-- A lead's timeline: one row for each thing that happened to it.
CREATE TABLE activity_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id     bigint NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('created', 'status_changed')),
  from_status text CHECK (from_status IN ('new', 'contacted', 'won', 'lost')),
  to_status   text CHECK (to_status IN ('new', 'contacted', 'won', 'lost')),
  -- Who made the change. NULL when the system did it, such as a lead arriving.
  user_id     bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (type = 'created' AND from_status IS NULL AND to_status IS NULL)
    OR (type = 'status_changed' AND from_status IS NOT NULL AND to_status IS NOT NULL)
  )
);

CREATE INDEX activity_log_lead_id_created_at_idx ON activity_log (lead_id, created_at);

-- Leads saved before this migration get their "created" row too.
INSERT INTO activity_log (lead_id, type, created_at)
SELECT id, 'created', created_at FROM leads;
