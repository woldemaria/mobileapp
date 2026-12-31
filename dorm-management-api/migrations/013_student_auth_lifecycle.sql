-- Migration 013: Student authentication lifecycle
--   * must_change_password on users (forced password change after admin-provisioned account)
--   * password_reset_otps (hashed, expiring, attempt-limited email OTP codes)
--   * password_reset_tokens extended with consumed_at + OTP binding (single-use reset token)
--   * index for refresh-token session invalidation lookups

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS password_reset_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  otp_hash VARCHAR(255) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  used_at TIMESTAMPTZ,
  invalidated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_otps_user_id
  ON password_reset_otps(user_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_otps_expires_at
  ON password_reset_otps(expires_at);

ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS otp_id UUID REFERENCES password_reset_otps(id) ON DELETE SET NULL;
ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_active
  ON password_reset_tokens(user_id, consumed_at, expires_at);