-- Sign in with Google / Apple. An account may have no password (it was born from a provider), and an e-mail a
-- provider vouched for is marked verified: only then may another provider join the account on the e-mail alone.
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamptz;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_identities" (
  "id" text PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "subject" text NOT NULL,
  "email" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "last_used_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "user_identities_provider_check" CHECK ("provider" IN ('google', 'apple')),
  CONSTRAINT "user_identities_subject_check" CHECK (char_length("subject") BETWEEN 1 AND 255)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_identities_provider_subject_uidx" ON "user_identities" ("provider", "subject");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "user_identities_user_provider_uidx" ON "user_identities" ("user_id", "provider");
--> statement-breakpoint
-- A provider sign-in that still needs a step from the person: choose a username (new account) or prove they own
-- the existing account that holds the same e-mail. Keyed by the hash of a token held in an HttpOnly cookie.
CREATE TABLE IF NOT EXISTS "oauth_pending" (
  "token_hash" text PRIMARY KEY,
  "provider" text NOT NULL,
  "subject" text NOT NULL,
  "email" text,
  "email_verified" boolean DEFAULT false NOT NULL,
  "name" text,
  "link_user_id" text REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "expires_at" timestamptz NOT NULL,
  CONSTRAINT "oauth_pending_provider_check" CHECK ("provider" IN ('google', 'apple'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_pending_expires_at_idx" ON "oauth_pending" ("expires_at");
