-- Retired handles: a handle that was ever given up (renamed or account deleted) is never
-- handed to another account, so an old /<handle>/<slug> link cannot be re-pointed.
-- Apply once, after 0008, before deploying the Worker that reads it. Only cloud_* objects
-- change and no existing row is touched. owner is the account that gave the handle up, so
-- it can take it back; it becomes NULL when that account is deleted.

CREATE TABLE cloud_retired_handles (
  handle TEXT PRIMARY KEY NOT NULL CHECK (length(handle) BETWEEN 3 AND 30
    AND handle NOT GLOB '*[^a-z0-9-]*' AND handle NOT GLOB '-*' AND handle NOT GLOB '*-'),
  owner TEXT,
  retired INTEGER NOT NULL
) STRICT;
