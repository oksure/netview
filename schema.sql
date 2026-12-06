-- UTC-day global model reservations only. No questions or graph data.
-- Reserve with a conditional UPSERT ... RETURNING before invoking the model.
-- Failed and malformed model responses consume the reservation; never refund.
CREATE TABLE IF NOT EXISTS ai_daily_usage (
  day TEXT PRIMARY KEY NOT NULL CHECK (
    length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  ),
  reserved INTEGER NOT NULL CHECK (typeof(reserved) = 'integer' AND reserved BETWEEN 1 AND 1000)
) STRICT;

-- Per-client daily reservations. `client` is HMAC-SHA256(secret, day|network prefix):
-- no address is stored, and keys rotate daily. Rows from earlier days are pruned.
CREATE TABLE IF NOT EXISTS ai_client_usage (
  day TEXT NOT NULL CHECK (
    length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  ),
  client TEXT NOT NULL CHECK (length(client) = 64 AND client NOT GLOB '*[^0-9a-f]*'),
  reserved INTEGER NOT NULL CHECK (typeof(reserved) = 'integer' AND reserved BETWEEN 1 AND 500),
  PRIMARY KEY (day, client)
) STRICT;
