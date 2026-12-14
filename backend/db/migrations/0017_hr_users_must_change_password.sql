-- Mirror 0016 on the hr schema for dual-schema deployments.
ALTER TABLE IF EXISTS hr.users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
