-- The admin inbox pages newest first, all of it or one impact at a time: each page reads an index range.
CREATE INDEX IF NOT EXISTS "feedback_impact_created_idx" ON "feedback" ("impact", "created_at" DESC, "id" DESC);
