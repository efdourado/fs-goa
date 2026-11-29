-- Copying a personal challenge lands in the same personal space it came from, so a copy may share its source's group.
-- (Copying a group challenge into the same group is still refused by the service.)
ALTER TABLE "challenge_duplications" DROP CONSTRAINT IF EXISTS "challenge_duplications_group_distinct_check";
