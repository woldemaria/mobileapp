# Student Authentication, Admin-Allocated Credentials & Email OTP Password Reset

## 1. Admin-allocated student credentials

- `POST /students` (ADMIN only) now **atomically** creates:
  - the student profile (`students` row), and
  - the student **login account** (`users` row, role `STUDENT`) linked via `students.user_id`.
- Credentials assigned by the admin:
  - **Email** — the student's registered university email (required on creation).
  - **Initial password** — the **Student ID**, hashed with **bcrypt** (cost 10). Only the hash is stored.
- `users.must_change_password = TRUE` for every provisioned account.
- Duplicate **Student ID** and duplicate **email** are rejected with `409 Conflict`
  (checked in-transaction plus UNIQUE constraints).
- A student created through the API cannot be re-created with the same email until the record is deleted.
- Deleting a student (when no allocation history exists) also removes the linked login account.
- Response includes `accountCreated: true` and `login: { email, mustChangePassword: true, initialPasswordType: 'STUDENT_ID' }`.

## 2. Student first login (mandatory password change)

- `POST /auth/login` returns `mustChangePassword` (top-level and under `user`).
- When `mustChangePassword` is true:
  - **Flutter** shows the mandatory `MustChangePasswordView` instead of the dashboard
    (`RootGate` in `lib/main.dart` gates on `AuthController.mustChangePassword`).
  - **Backend** enforces the same rule with the global `MustChangePasswordGuard`:
    every route except `/auth/change-password`, `/auth/me`, `/auth/logout`,
    `/auth/refresh` and the public auth endpoints returns `403` while the flag is set.
- `POST /auth/change-password` (authenticated, STUDENT only) requires
  `currentPassword`, `newPassword`, `confirmPassword`; validates strength and match;
  rejects the current password; updates the hash, sets `must_change_password = FALSE`,
  clears the stored refresh token and issues a fresh token pair.
- **Session invalidation:** access tokens embed a short password-hash fingerprint
  (`pv`); changing or resetting the password invalidates all previously issued
  access tokens (JWT strategy) and refresh tokens (the `refresh` endpoint re-checks).

## 3. Forgot password — email OTP (Brevo)

- `POST /auth/forgot-password` accepts `{ email }` and always returns the same generic
  message (no account enumeration). Only active **student** accounts are eligible.
- Generates a cryptographically secure 6-digit OTP (`crypto.randomInt`), expires in
  **5 minutes**, stores only a **bcrypt hash** in `password_reset_otps`, and invalidates
  any previously outstanding OTP.
- Sends a branded **Woldia University** HTML email through the **Brevo v3 API**
  (`POST https://api.brevo.com/v3/smtp/email`, header `api-key`), configured via:
  - `BREVO_API_KEY`
  - `BREVO_SENDER_EMAIL`
  - `BREVO_SENDER_NAME`
- API keys and OTPs are never logged or returned in error messages.

## 4. OTP verification

- `POST /auth/verify-reset-otp` accepts `{ email, otp }` (exactly 6 digits).
- Attempt tracking: max **5** attempts per code; the code is locked on the 5th failure
  (`429`). Expired, reused, or invalidated codes are rejected.
- On success the OTP is marked used and a **short-lived (10 min), single-use reset
  token** (32 random bytes, stored bcrypt-hashed in `password_reset_tokens`) is returned
  as `resetToken`.
- `POST /auth/resend-reset-otp` issues a new OTP with a **60-second cooldown**
  (`429` with `retryAfter` while still in cooldown).
- Rate limiting: `AuthRateLimitGuard` (fixed-window, per IP + route + email) is applied
  to `login`, `forgot-password`, `resend-reset-otp`, `verify-reset-otp`,
  `reset-password` and `change-password`.

## 5. Reset password

- `POST /auth/reset-password` accepts `{ token, password, confirmPassword }`.
- Enforces password strength (≥8 chars, uppercase, lowercase, digit) and confirmation match.
- In a transaction: consumes the single-use token (second use rejected), invalidates all
  other tokens/OTPs for the user, updates the password hash, clears
  `must_change_password` and the refresh token (all sessions invalidated).
- The student can then log in with the new password only.

## 6. Database migration

- `migrations/014_password_reset_tokens.sql` (originally created as `009_password_reset_tokens.sql`,
  renumbered to avoid colliding with `009_attendance_lifecycle.sql`; idempotent):
  `password_reset_tokens` table (`token_hash`, `expires_at`, `used_at`).
- `migrations/013_student_auth_lifecycle.sql` (idempotent):
  - `users.must_change_password BOOLEAN NOT NULL DEFAULT FALSE`
  - `password_reset_otps` table (`otp_hash`, `expires_at`, `attempts`, `max_attempts`,
    `used_at`, `invalidated_at`)
  - `password_reset_tokens.otp_id`, `password_reset_tokens.consumed_at` + active index

## 6.1 Continuation pass (this session)

- Started the local user-owned PostgreSQL cluster (`:5432`) and applied the pending
  migrations (`014_password_reset_tokens.sql`, `012_device_tokens.sql`, `013_student_auth_lifecycle.sql`).
  Previously the DB was missing `must_change_password`/`device_tokens`/`password_reset_otps`,
  which caused every `/auth/login` call to fail with `500` and all e2e suites to fail.
- Renamed `009_password_reset_tokens.sql` → `014_password_reset_tokens.sql` so the
  `for f in migrations/*.sql` loop applies files in a unambiguous order (there were two `009_*` files).
- Fixed the Flutter `RootGate` GetX bug: the `Obx` in `main.dart` depended on a plain
  `bool _authenticated` State field, which threw "improper use of GetX" when unauthenticated
  and broke the `DormApp displays login screen` widget test. Auth state is now `AuthController.authenticated`
  (`Rx`), toggled by `RootGate` and cleared by `AuthController.logout()`.
- Verified: backend `npm run build` clean; `npm test` 19/19; `npm run test:e2e` 10 files, 87/87;
  Flutter `flutter test` 26/26; `flutter analyze` no errors/warnings (21 pre-existing info lints);
  Swagger `/api/docs-json` lists all auth routes (`change-password`, `forgot-password`,
  `resend-reset-otp`, `verify-reset-otp`, `reset-password`).

## 7. Flutter (Material 3 + GetX)

- `lib/modules/auth/controllers/password_reset_controller.dart` — forgot/resend/verify/reset,
  60s resend cooldown timer, attempts-remaining tracking, token storage.
- `lib/modules/auth/controllers/auth_controller.dart` — `mustChangePassword`,
  `markPasswordChanged`, restore-session check via `/auth/me`.
- `lib/modules/auth/views/forgot_password_view.dart` — email entry → sends OTP.
- `lib/modules/auth/views/otp_verification_view.dart` — 6-digit OTP entry, resend
  cooldown, attempt counter.
- `lib/modules/auth/views/reset_password_view.dart` — new + confirm password with
  strength validation and visibility toggles.
- `lib/modules/auth/views/password_reset_success_view.dart` — success screen → sign in.
- `lib/modules/auth/views/must_change_password_view.dart` — mandatory first-login change.
- `lib/modules/auth/password_validators.dart` — shared client-side password rules.
- `lib/main.dart` — gates the dashboard on `mustChangePassword`; `/login` route.

## 8. Tests

- `test/student-auth-lifecycle.e2e-spec.ts` (real PostgreSQL, real NestJS HTTP):
  - full workflow: admin creates student → first login with Student ID → forced change
    → OTP request (Brevo payload captured) → resend cooldown → wrong OTP → verify →
    reused OTP rejected → reset → reset token single-use → session invalidation → login
    with new password; old password rejected;
  - OTP locked after 5 failed attempts; expired / invalidated OTP rejected;
  - invalid credentials rejected; non-student (admin) self-service reset ignored;
  - server-side `mustChangePassword` gate returns 403 until changed;
  - duplicate student ID / duplicate email rejected; non-ADMIN cannot create students.
- `test/mail.service.spec.ts` — Brevo template, missing-config error, request shape and
  api-key header, and no secret leakage on failure.
- Results: backend `npm test` 19 passed; `npm run test:e2e` 87 passed; `npm run build`
  succeeded; `flutter analyze` — no errors/warnings in changed files (21 pre-existing
  info-level lints elsewhere).
