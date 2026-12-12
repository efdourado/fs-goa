-- /admin pages through the newest accounts first (30 a page, at most the 600 newest), so it reads an index range
-- instead of sorting every account.
CREATE INDEX IF NOT EXISTS "users_created_idx" ON "users" ("created_at" DESC, "id");
