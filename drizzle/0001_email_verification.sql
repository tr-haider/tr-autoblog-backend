-- Email verification columns on users
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamptz;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "verification_code" varchar(6);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "verification_expires_at" timestamptz;

-- Existing accounts created before verification are treated as verified
UPDATE "users"
SET "email_verified_at" = COALESCE("email_verified_at", now())
WHERE "email_verified_at" IS NULL
  AND "verification_code" IS NULL;
