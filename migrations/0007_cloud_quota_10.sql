-- Raises the per-account cloud quota from 3 projects / 50 MB to 10 projects / 100 MB.
-- Apply once, before deploying the Worker that checks the new numbers. Only the quota
-- trigger changes; no rows are touched. The Worker's INSERT carries the same bounds.

DROP TRIGGER IF EXISTS cloud_project_quota;
CREATE TRIGGER cloud_project_quota BEFORE INSERT ON cloud_projects
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM cloud_projects WHERE owner = NEW.owner) >= 10
    OR (SELECT COALESCE(SUM(bytes), 0) FROM cloud_projects WHERE owner = NEW.owner) + NEW.bytes > 100000000
    THEN RAISE(ABORT, 'cloud_quota') END;
END;
