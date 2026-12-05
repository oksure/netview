-- Existing D1 databases with the old 1..40 constraint only.
-- Apply every statement together in one transactional D1 batch (or migrations apply).
-- D1 owns the transaction. Do not execute these statements as separate requests.
CREATE TABLE ai_daily_usage_1000 (
  day TEXT PRIMARY KEY NOT NULL CHECK (
    length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  ),
  reserved INTEGER NOT NULL CHECK (typeof(reserved) = 'integer' AND reserved BETWEEN 1 AND 1000)
) STRICT;

INSERT INTO ai_daily_usage_1000 (day, reserved)
SELECT day, reserved FROM ai_daily_usage;

DROP TABLE ai_daily_usage;

ALTER TABLE ai_daily_usage_1000 RENAME TO ai_daily_usage;
