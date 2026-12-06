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

-- Optional cloud accounts and projects: the result of migrations 0005 and 0006.
-- Unused unless CLOUD_ENABLED="true". `owner` is a random internal UUID. Each login
-- identity (provider, provider_subject) belongs to one account, and an account holds at
-- most one identity per provider. Email is never requested or stored.
CREATE TABLE IF NOT EXISTS cloud_accounts (
  owner TEXT PRIMARY KEY NOT NULL CHECK (length(owner) = 36),
  deleting INTEGER NOT NULL DEFAULT 0 CHECK (deleting IN (0, 1)),
  mutation TEXT,
  -- Public name in share links (migration 0008); NULL until the owner picks one.
  handle TEXT CHECK (handle IS NULL OR (length(handle) BETWEEN 3 AND 30
    AND handle NOT GLOB '*[^a-z0-9-]*' AND handle NOT GLOB '-*' AND handle NOT GLOB '*-'))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS cloud_accounts_handle ON cloud_accounts(handle);

CREATE TABLE IF NOT EXISTS cloud_identities (
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  provider_subject TEXT NOT NULL CHECK (length(provider_subject) BETWEEN 1 AND 255),
  owner TEXT NOT NULL REFERENCES cloud_accounts(owner) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(display_name) <= 100),
  linked INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_subject),
  UNIQUE (owner, provider)
) STRICT;
CREATE INDEX IF NOT EXISTS cloud_identities_owner ON cloud_identities(owner);

-- Minimal anti-abuse counter, one row per identity and UTC day; it survives account
-- deletion and unlinking. `identity` is SHA-256 of the day, provider and subject.
CREATE TABLE IF NOT EXISTS cloud_daily_writes (
  identity TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL,
  writes INTEGER NOT NULL CHECK (writes BETWEEN 1 AND 30)
) STRICT;
CREATE INDEX IF NOT EXISTS cloud_daily_writes_day ON cloud_daily_writes(day);

CREATE TABLE IF NOT EXISTS cloud_sessions (
  token TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES cloud_accounts(owner) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS cloud_sessions_owner ON cloud_sessions(owner);
CREATE INDEX IF NOT EXISTS cloud_sessions_expiry ON cloud_sessions(expires);

CREATE TABLE IF NOT EXISTS cloud_oauth (
  state TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  verifier TEXT NOT NULL,
  expires INTEGER NOT NULL,
  -- Keyed hash of the client's address prefix ('' when the edge gave none).
  client TEXT NOT NULL DEFAULT '',
  link_owner TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE IF NOT EXISTS cloud_projects (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES cloud_accounts(owner) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 12582912),
  state TEXT NOT NULL CHECK (state IN ('pending', 'ready')),
  created INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS cloud_projects_owner ON cloud_projects(owner);

CREATE TRIGGER IF NOT EXISTS cloud_project_quota BEFORE INSERT ON cloud_projects
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM cloud_projects WHERE owner = NEW.owner) >= 10
    OR (SELECT COALESCE(SUM(bytes), 0) FROM cloud_projects WHERE owner = NEW.owner) + NEW.bytes > 100000000
    THEN RAISE(ABORT, 'cloud_quota') END;
END;
CREATE TRIGGER IF NOT EXISTS cloud_project_immutable BEFORE UPDATE OF owner, id, bytes ON cloud_projects
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;
CREATE TRIGGER IF NOT EXISTS cloud_identity_immutable BEFORE UPDATE OF provider, provider_subject, owner ON cloud_identities
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;

-- One share link per project; the slug is unique per owner (migration 0008).
CREATE TABLE IF NOT EXISTS cloud_shares (
  project TEXT PRIMARY KEY NOT NULL REFERENCES cloud_projects(id) ON DELETE CASCADE,
  owner TEXT NOT NULL REFERENCES cloud_accounts(owner) ON DELETE CASCADE,
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 60 AND slug NOT GLOB '*[^a-z0-9-]*'),
  created INTEGER NOT NULL,
  UNIQUE (owner, slug)
) STRICT;
CREATE TRIGGER IF NOT EXISTS cloud_share_owner BEFORE INSERT ON cloud_shares
BEGIN
  SELECT CASE WHEN (SELECT owner FROM cloud_projects WHERE id = NEW.project) IS NOT NEW.owner
    THEN RAISE(ABORT, 'cloud_share_owner') END;
END;
CREATE TRIGGER IF NOT EXISTS cloud_share_immutable BEFORE UPDATE OF project, owner ON cloud_shares
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;

-- Handles given up by a rename or account deletion; never handed to another account (migration 0009).
CREATE TABLE IF NOT EXISTS cloud_retired_handles (
  handle TEXT PRIMARY KEY NOT NULL CHECK (length(handle) BETWEEN 3 AND 30
    AND handle NOT GLOB '*[^a-z0-9-]*' AND handle NOT GLOB '-*' AND handle NOT GLOB '*-'),
  owner TEXT,
  retired INTEGER NOT NULL
) STRICT;
