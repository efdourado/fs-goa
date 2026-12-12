-- Feedback keeps only what the form asks and the admin reads: the never-filled context columns and the
-- contact / workaround questions go, and an item can be marked resolved.
ALTER TABLE "feedback" DROP CONSTRAINT IF EXISTS "feedback_contact_email_check";
--> statement-breakpoint
ALTER TABLE "feedback" DROP CONSTRAINT IF EXISTS "feedback_workaround_check";
--> statement-breakpoint
ALTER TABLE "feedback" DROP COLUMN IF EXISTS "template_kind";
--> statement-breakpoint
ALTER TABLE "feedback" DROP COLUMN IF EXISTS "user_role";
--> statement-breakpoint
ALTER TABLE "feedback" DROP COLUMN IF EXISTS "category";
--> statement-breakpoint
ALTER TABLE "feedback" DROP COLUMN IF EXISTS "contact_email";
--> statement-breakpoint
ALTER TABLE "feedback" DROP COLUMN IF EXISTS "contact_ok";
--> statement-breakpoint
ALTER TABLE "feedback" DROP COLUMN IF EXISTS "workaround";
--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "resolved_at" timestamp with time zone;
--> statement-breakpoint
-- Rate-limit keys now hold a hash of the address, never the address itself; the old counters are only minutes old.
DELETE FROM "rate_limits";
--> statement-breakpoint
-- What a platform admin did to someone's account: who, to whom, what, when. No content.
CREATE TABLE IF NOT EXISTS "admin_actions" (
  "id" text PRIMARY KEY NOT NULL,
  "actor_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "target_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "action" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "admin_actions_action_check" CHECK (char_length(btrim("action")) between 1 and 60)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_actions_created_idx" ON "admin_actions" ("created_at");
