-- Apply only to the dedicated CLOUD_DB, never the inference usage database.
CREATE TABLE IF NOT EXISTS cloud_accounts (
  owner TEXT PRIMARY KEY NOT NULL,
  login TEXT NOT NULL,
  deleting INTEGER NOT NULL DEFAULT 0 CHECK (deleting IN (0, 1)),
  mutation TEXT
) STRICT;

-- Minimal anti-abuse counter survives account recreation for the current UTC
-- day. No raw owner, login, project metadata or foreign key is retained here.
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

CREATE TABLE IF NOT EXISTS cloud_oauth (
  state TEXT PRIMARY KEY NOT NULL,
  verifier TEXT NOT NULL,
  expires INTEGER NOT NULL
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
