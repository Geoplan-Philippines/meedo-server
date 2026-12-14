-- better-auth 1.7 organization/teams plugin columns

-- AlterTable
ALTER TABLE "teams" ADD COLUMN "member_count" INTEGER NOT NULL DEFAULT 0;

-- Backfill member_count from existing memberships
UPDATE "teams" t
SET "member_count" = (SELECT COUNT(*) FROM "team_members" tm WHERE tm."team_id" = t."id");

-- AlterTable (nullable: existing rows are looked up by team_id + user_id)
ALTER TABLE "team_members" ADD COLUMN "membership_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "team_members_membership_key_key" ON "team_members"("membership_key");
