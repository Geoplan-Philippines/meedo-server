-- AlterTable
ALTER TABLE "teams"
  ADD COLUMN "description" TEXT,
  ADD COLUMN "welcome_message" TEXT,
  ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "parent_team_id" TEXT;

-- AlterTable
ALTER TABLE "team_members"
  ADD COLUMN "is_lead" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "members"
  ADD COLUMN "job_title" VARCHAR(120),
  ADD COLUMN "bio" TEXT,
  ADD COLUMN "onboarding_required" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "onboarding_completed_at" TIMESTAMP(3),
  ADD COLUMN "onboarding_dismissed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "invitations"
  ADD COLUMN "job_title" VARCHAR(120);

-- CreateTable
CREATE TABLE "organization_onboardings" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT true,
  "welcome_headline" VARCHAR(200) NOT NULL DEFAULT 'Welcome to the team',
  "welcome_subheadline" VARCHAR(400),
  "ceo_message" TEXT NOT NULL,
  "ceo_name" VARCHAR(120),
  "ceo_title" VARCHAR(120),
  "company_story" TEXT,
  "mission" TEXT,
  "vision" TEXT,
  "core_values" JSONB NOT NULL DEFAULT '[]',
  "rules" JSONB NOT NULL DEFAULT '[]',
  "benefits" JSONB NOT NULL DEFAULT '[]',
  "walkthrough_steps" JSONB NOT NULL DEFAULT '[]',
  "acknowledgment_text" VARCHAR(400) NOT NULL DEFAULT 'I have read and understood the company rules, policies, and employee benefits.',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "organization_onboardings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "teams_parent_team_id_idx" ON "teams"("parent_team_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_onboardings_organization_id_key" ON "organization_onboardings"("organization_id");

-- AddForeignKey
ALTER TABLE "teams"
  ADD CONSTRAINT "teams_parent_team_id_fkey"
  FOREIGN KEY ("parent_team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_onboardings"
  ADD CONSTRAINT "organization_onboardings_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
