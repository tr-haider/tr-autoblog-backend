-- Persisted blog generator progress and generated blogs
CREATE TABLE IF NOT EXISTS "blog_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title" varchar(500) DEFAULT '' NOT NULL,
  "status" varchar(20) DEFAULT 'draft' NOT NULL,
  "current_step" integer DEFAULT 0 NOT NULL,
  "state" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "blog" jsonb,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "deleted_by" uuid REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "blog_drafts_user_updated_idx"
  ON "blog_drafts" ("user_id", "updated_at" DESC)
  WHERE "deleted_at" IS NULL;
