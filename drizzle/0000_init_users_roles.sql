-- Initial schema: ref_roles + users (with audit columns)
-- Apply via: npm run db:push  OR paste into Supabase SQL Editor

CREATE TABLE IF NOT EXISTS "ref_roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(50) NOT NULL,
  "name" varchar(100) NOT NULL,
  "description" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  "created_by" uuid,
  "updated_by" uuid,
  "deleted_by" uuid,
  CONSTRAINT "ref_roles_code_unique" UNIQUE("code")
);

CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(255) NOT NULL,
  "password_hash" text NOT NULL,
  "full_name" varchar(255),
  "role_id" uuid NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  "created_by" uuid,
  "updated_by" uuid,
  "deleted_by" uuid,
  CONSTRAINT "users_email_unique" UNIQUE("email")
);

DO $$ BEGIN
  ALTER TABLE "users"
    ADD CONSTRAINT "users_role_id_ref_roles_id_fk"
    FOREIGN KEY ("role_id") REFERENCES "ref_roles"("id");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "users"
    ADD CONSTRAINT "users_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "users"
    ADD CONSTRAINT "users_updated_by_users_id_fk"
    FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "users"
    ADD CONSTRAINT "users_deleted_by_users_id_fk"
    FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ref_roles"
    ADD CONSTRAINT "ref_roles_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ref_roles"
    ADD CONSTRAINT "ref_roles_updated_by_users_id_fk"
    FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ref_roles"
    ADD CONSTRAINT "ref_roles_deleted_by_users_id_fk"
    FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Seed roles (idempotent)
INSERT INTO "ref_roles" ("code", "name", "description")
VALUES
  ('admin', 'Admin', 'Full system access'),
  ('user', 'User', 'Standard application access')
ON CONFLICT ("code") DO NOTHING;
