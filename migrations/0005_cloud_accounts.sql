-- Adds the optional cloud account and project tables to the shared service D1
-- (netview-lab-usage). It only creates cloud_* tables, indexes and triggers and
-- leaves ai_daily_usage and ai_client_usage untouched. Apply the file once as one
-- transactional batch against the remote database before setting CLOUD_ENABLED.
-- IF NOT EXISTS makes a retry after an interrupted apply safe; check first that no
-- older cloud_* table exists, because an old shape would be kept as it is.

-- `owner` is a random internal UUID used for storage keys. The login identity is
-- (provider, provider_subject): GitHub's numeric user id or Google's OpenID `sub`.
-- Only the provider's display name is kept; email is never requested or stored.
CREATE TABLE IF NOT EXISTS cloud_accounts (
  owner TEXT PRIMARY KEY NOT NULL CHECK (length(owner) = 36),
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  provider_subject TEXT NOT NULL CHECK (length(provider_subject) BETWEEN 1 AND 255),
  display_name TEXT NOT NULL CHECK (length(display_name) <= 100),
  deleting INTEGER NOT NULL DEFAULT 0 CHECK (deleting IN (0, 1)),
  mutation TEXT,
  UNIQUE (provider, provider_subject)
) STRICT;

-- Minimal anti-abuse counter survives account recreation for the current UTC
-- day. `identity` is SHA-256 of the day, provider and provider subject; no raw
-- identity, display name, project metadata or foreign key is retained here.
CREATE TABLE IF NOT EXISTS cloud_daily_writes (
  identity TEXT PRIMARY KEY NOT NULL,
  day TEXT NOT NULL,
  writes INTEGER NOT NULL CHECK (writes BETWEEN 1 AND 30)
) STRICT;
CREATE INDEX IF NOT EXISTS cloud_daily_writes_day ON cloud_daily_writes(day);

CREATE TABLE IF NOT EXISTS cloud_sessions (
  token TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES cloud_accounts(owner) ON DELETE CASCADE,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS cloud_sessions_owner ON cloud_sessions(owner);
CREATE INDEX IF NOT EXISTS cloud_sessions_expiry ON cloud_sessions(expires);

-- One-use OAuth flows, bound to the provider whose callback may consume them.
CREATE TABLE IF NOT EXISTS cloud_oauth (
  state TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  verifier TEXT NOT NULL,
  expires INTEGER NOT NULL,
  -- Keyed hash of the client's address prefix ('' when the edge gave none).
  client TEXT NOT NULL DEFAULT ''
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

-- Count pending/ambiguous uploads as well as ready objects. Database-side checks
-- remain authoritative if callers race or a future caller omits a preflight.
CREATE TRIGGER IF NOT EXISTS cloud_project_quota BEFORE INSERT ON cloud_projects
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM cloud_projects WHERE owner = NEW.owner) >= 3
    OR (SELECT COALESCE(SUM(bytes), 0) FROM cloud_projects WHERE owner = NEW.owner) + NEW.bytes > 50000000
    THEN RAISE(ABORT, 'cloud_quota') END;
END;
CREATE TRIGGER IF NOT EXISTS cloud_project_immutable BEFORE UPDATE OF owner, id, bytes ON cloud_projects
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;
CREATE TRIGGER IF NOT EXISTS cloud_account_identity_immutable BEFORE UPDATE OF owner, provider, provider_subject ON cloud_accounts
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;
