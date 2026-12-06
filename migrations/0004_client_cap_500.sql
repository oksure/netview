-- Raises the per-client daily cap from 200 to 500. SQLite cannot alter a CHECK
-- constraint, so the table is rebuilt and today's reservations are copied over.
-- Apply before deploying a Worker whose CLIENT_CAP is 500. Apply every statement together
-- in one transactional D1 batch (or migrations apply) against the remote database; D1 owns
-- the transaction. Never run the statements as separate requests: a reservation made
-- between the copy and the DROP would be lost.
CREATE TABLE ai_client_usage_500 (
  day TEXT NOT NULL CHECK (
    length(day) = 10 AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  ),
  client TEXT NOT NULL CHECK (length(client) = 64 AND client NOT GLOB '*[^0-9a-f]*'),
  reserved INTEGER NOT NULL CHECK (typeof(reserved) = 'integer' AND reserved BETWEEN 1 AND 500),
  PRIMARY KEY (day, client)
) STRICT;
INSERT INTO ai_client_usage_500 (day, client, reserved)
  SELECT day, client, reserved FROM ai_client_usage;
DROP TABLE ai_client_usage;
ALTER TABLE ai_client_usage_500 RENAME TO ai_client_usage;
