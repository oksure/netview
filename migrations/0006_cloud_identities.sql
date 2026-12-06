-- Lets one NetView account sign in with both GitHub and Google. Apply once, as one
-- transactional batch, after 0005 and before deploying the Worker that reads
-- cloud_identities. It only touches cloud_* tables.
--
-- 0005 kept the login identity inside cloud_accounts. Here the identity moves to
-- cloud_identities: each (provider, provider_subject) belongs to exactly one account,
-- and an account holds at most one identity per provider. Email is still never stored.
--
-- SQLite cannot drop a UNIQUE column in place, so the account tables are rebuilt.
-- Children are copied and dropped before the parent, so no ON DELETE CASCADE ever
-- fires on existing rows. Every row is carried over.

CREATE TABLE cloud_accounts_v6 (
  owner TEXT PRIMARY KEY NOT NULL CHECK (length(owner) = 36),
  deleting INTEGER NOT NULL DEFAULT 0 CHECK (deleting IN (0, 1)),
  mutation TEXT
) STRICT;
INSERT INTO cloud_accounts_v6 (owner, deleting, mutation)
  SELECT owner, deleting, mutation FROM cloud_accounts;

CREATE TABLE cloud_identities (
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  provider_subject TEXT NOT NULL CHECK (length(provider_subject) BETWEEN 1 AND 255),
  owner TEXT NOT NULL REFERENCES cloud_accounts_v6(owner) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(display_name) <= 100),
  linked INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_subject),
  UNIQUE (owner, provider)
) STRICT;
INSERT INTO cloud_identities (provider, provider_subject, owner, display_name, linked)
  SELECT provider, provider_subject, owner, display_name, unixepoch() FROM cloud_accounts;

-- `provider` records which identity opened the session; it is display-only.
CREATE TABLE cloud_sessions_v6 (
  token TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES cloud_accounts_v6(owner) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  expires INTEGER NOT NULL
) STRICT;
INSERT INTO cloud_sessions_v6 (token, owner, provider, expires)
  SELECT s.token, s.owner, a.provider, s.expires FROM cloud_sessions s JOIN cloud_accounts a ON a.owner = s.owner;

CREATE TABLE cloud_projects_v6 (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES cloud_accounts_v6(owner) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 12582912),
  state TEXT NOT NULL CHECK (state IN ('pending', 'ready')),
  created INTEGER NOT NULL
) STRICT;
INSERT INTO cloud_projects_v6 (id, owner, name, bytes, state, created)
  SELECT id, owner, name, bytes, state, created FROM cloud_projects;

DROP TRIGGER IF EXISTS cloud_project_quota;
DROP TRIGGER IF EXISTS cloud_project_immutable;
DROP TRIGGER IF EXISTS cloud_account_identity_immutable;
DROP TABLE cloud_sessions;
DROP TABLE cloud_projects;
DROP TABLE cloud_accounts;

-- Renaming the parent also rewrites the REFERENCES clauses of its children.
ALTER TABLE cloud_accounts_v6 RENAME TO cloud_accounts;
ALTER TABLE cloud_sessions_v6 RENAME TO cloud_sessions;
ALTER TABLE cloud_projects_v6 RENAME TO cloud_projects;

CREATE INDEX cloud_identities_owner ON cloud_identities(owner);
CREATE INDEX cloud_sessions_owner ON cloud_sessions(owner);
CREATE INDEX cloud_sessions_expiry ON cloud_sessions(expires);
CREATE INDEX cloud_projects_owner ON cloud_projects(owner);

CREATE TRIGGER cloud_project_quota BEFORE INSERT ON cloud_projects
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM cloud_projects WHERE owner = NEW.owner) >= 3
    OR (SELECT COALESCE(SUM(bytes), 0) FROM cloud_projects WHERE owner = NEW.owner) + NEW.bytes > 50000000
    THEN RAISE(ABORT, 'cloud_quota') END;
END;
CREATE TRIGGER cloud_project_immutable BEFORE UPDATE OF owner, id, bytes ON cloud_projects
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;
CREATE TRIGGER cloud_identity_immutable BEFORE UPDATE OF provider, provider_subject, owner ON cloud_identities
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;

-- A link flow remembers the account it adds an identity to ('' for a sign-in).
ALTER TABLE cloud_oauth ADD COLUMN link_owner TEXT NOT NULL DEFAULT '';
