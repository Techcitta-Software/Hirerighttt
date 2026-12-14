-- Persist first-login forced password change flag for admin-provisioned organization accounts.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
