-- Migration 015: Student admission, account activation and email delivery tracking
--
-- Adds the data needed by the student bulk-import + automatic-allocation +
-- automatic-account-provisioning workflow:
--   * users.activation_required / activated_at  - pending vs active accounts
--   * users.activation_otp_expires_at           - convenience (source of truth is
--                                                 password_reset_otps, tagged
--                                                 by purpose)
--   * password_reset_otps.purpose               - 'PASSWORD_RESET' | 'ACCOUNT_ACTIVATION'
--   * password_reset_tokens.purpose             - same vocabulary
--   * students.faculty                          - required import field
--   * students.email / email_status / email_delivery_error / last_email_sent_at
--                                              - delivery tracking independent of
--                                                 registration/allocation
--   * students.import_batch_id                  - ties a student to the import batch
--   * student_import_batches                    - immutable import audit/report store
--
-- Idempotent: safe to re-run.
BEGIN;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS activation_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ;
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS activation_otp_expires_at TIMESTAMPTZ;

ALTER TABLE password_reset_otps
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(40) NOT NULL DEFAULT 'PASSWORD_RESET';
CREATE INDEX IF NOT EXISTS idx_password_reset_otps_purpose
  ON password_reset_otps(user_id, purpose);

ALTER TABLE password_reset_tokens
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(40) NOT NULL DEFAULT 'PASSWORD_RESET';

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS faculty VARCHAR(160);
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS email VARCHAR(160);
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS email_status VARCHAR(20) NOT NULL DEFAULT 'PENDING';
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS email_delivery_error TEXT;
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS last_email_sent_at TIMESTAMPTZ;
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS import_batch_id UUID;
CREATE INDEX IF NOT EXISTS idx_students_email_status ON students(email_status);
CREATE INDEX IF NOT EXISTS idx_students_import_batch ON students(import_batch_id);

CREATE TABLE IF NOT EXISTS student_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL UNIQUE,
  format VARCHAR(10) NOT NULL,
  source_file_name VARCHAR(255),
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PREVIEW',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_student_import_batches_status
  ON student_import_batches(status);

-- Existing student records get their email mirrored from the linked user.
UPDATE students s
SET email = u.email
FROM users u
WHERE s.user_id = u.id
  AND s.email IS NULL;

COMMIT;