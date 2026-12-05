-- UTC-day global Workers AI reservations only. No questions or graph data.
-- Reserve with a conditional UPSERT ... RETURNING before invoking Workers AI.
-- Failed and malformed model responses consume the reservation; never refund.
CREATE TABLE IF NOT EXISTS ai_daily_usage (
  day TEXT PRIMARY KEY NOT NULL CHECK (
    length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  ),
  reserved INTEGER NOT NULL CHECK (typeof(reserved) = 'integer' AND reserved BETWEEN 1 AND 40)
) STRICT;
