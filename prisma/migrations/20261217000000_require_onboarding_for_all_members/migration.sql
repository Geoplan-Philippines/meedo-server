-- Everyone sees onboarding once, including people who joined before it existed
-- and people added without an invitation. Finished members are left alone.
ALTER TABLE "members" ALTER COLUMN "onboarding_required" SET DEFAULT true;

UPDATE "members"
SET "onboarding_required" = true
WHERE "onboarding_completed_at" IS NULL;
