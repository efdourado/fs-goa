-- Taking someone out of a group is a removal, the same as leaving: nothing is kept about it, and an invite can
-- bring them back. Past bans become ordinary removals.
ALTER TABLE "group_members" DROP COLUMN IF EXISTS "banned_by_user_id";
--> statement-breakpoint
ALTER TABLE "group_members" DROP COLUMN IF EXISTS "banned_at";
