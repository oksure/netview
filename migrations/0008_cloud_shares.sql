-- Share links: /<handle>/<slug> opens one saved project read-only for anyone with the link.
-- Apply once, after 0007, before deploying the Worker that reads cloud_shares. Only
-- cloud_* objects change and no existing row is touched.
--
-- A handle is the account's public name in share links: 3 to 30 of a-z, 0-9 and '-',
-- not starting or ending with '-'. It is unique; NULL means none chosen yet.

ALTER TABLE cloud_accounts ADD COLUMN handle TEXT CHECK (handle IS NULL OR (length(handle) BETWEEN 3 AND 30
  AND handle NOT GLOB '*[^a-z0-9-]*' AND handle NOT GLOB '-*' AND handle NOT GLOB '*-'));
CREATE UNIQUE INDEX cloud_accounts_handle ON cloud_accounts(handle);

-- One share per project. The slug is unique per owner, so /<handle>/<slug> names one project.
CREATE TABLE cloud_shares (
  project TEXT PRIMARY KEY NOT NULL REFERENCES cloud_projects(id) ON DELETE CASCADE,
  owner TEXT NOT NULL REFERENCES cloud_accounts(owner) ON DELETE CASCADE,
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 60 AND slug NOT GLOB '*[^a-z0-9-]*'),
  created INTEGER NOT NULL,
  UNIQUE (owner, slug)
) STRICT;

-- A share always belongs to the project's own owner.
CREATE TRIGGER cloud_share_owner BEFORE INSERT ON cloud_shares
BEGIN
  SELECT CASE WHEN (SELECT owner FROM cloud_projects WHERE id = NEW.project) IS NOT NEW.owner
    THEN RAISE(ABORT, 'cloud_share_owner') END;
END;
CREATE TRIGGER cloud_share_immutable BEFORE UPDATE OF project, owner ON cloud_shares
BEGIN
  SELECT RAISE(ABORT, 'cloud_immutable');
END;
