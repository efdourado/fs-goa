-- Every template in the gallery looks the same now: none is featured.
ALTER TABLE "challenges" DROP COLUMN IF EXISTS "template_featured_at";
