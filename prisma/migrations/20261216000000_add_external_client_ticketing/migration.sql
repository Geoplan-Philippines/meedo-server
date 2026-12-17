-- External client ticketing: per-client support links, client requesters and public
-- tracking on tickets, and public/internal comments. Every change is additive:
-- existing tickets stay INTERNAL with no tracking token, and existing comments stay
-- INTERNAL, so nothing written before this migration becomes visible to a client.

-- CreateEnum
CREATE TYPE "TicketSource" AS ENUM ('INTERNAL', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "TicketCommentVisibility" AS ENUM ('INTERNAL', 'PUBLIC');

-- AlterEnum
ALTER TYPE "TicketActivityType" ADD VALUE 'CLIENT_REPLIED';
ALTER TYPE "TicketActivityType" ADD VALUE 'CLIENT_REOPENED';

-- AlterTable
ALTER TABLE "ticket_comments" ADD COLUMN     "attachments" JSONB,
ADD COLUMN     "external_author_email" VARCHAR(255),
ADD COLUMN     "external_author_name" VARCHAR(150),
ADD COLUMN     "visibility" "TicketCommentVisibility" NOT NULL DEFAULT 'INTERNAL';

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "client_id" TEXT,
ADD COLUMN     "requester_email" VARCHAR(255),
ADD COLUMN     "requester_name" VARCHAR(150),
ADD COLUMN     "source" "TicketSource" NOT NULL DEFAULT 'INTERNAL',
ADD COLUMN     "tracking_revoked_at" TIMESTAMP(3),
ADD COLUMN     "tracking_token" TEXT;

-- CreateTable
CREATE TABLE "client_intake_links" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "project_id" TEXT,
    "default_team_id" TEXT,
    "default_status_id" TEXT,
    "token" TEXT NOT NULL,
    "label" VARCHAR(150) NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowed_email_domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_member_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_intake_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_intake_links_token_key" ON "client_intake_links"("token");

-- CreateIndex
CREATE INDEX "client_intake_links_organization_id_idx" ON "client_intake_links"("organization_id");

-- CreateIndex
CREATE INDEX "client_intake_links_client_id_idx" ON "client_intake_links"("client_id");

-- CreateIndex
CREATE INDEX "client_intake_links_project_id_idx" ON "client_intake_links"("project_id");

-- CreateIndex
CREATE INDEX "ticket_comments_ticket_id_visibility_idx" ON "ticket_comments"("ticket_id", "visibility");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_tracking_token_key" ON "tickets"("tracking_token");

-- CreateIndex
CREATE INDEX "tickets_organization_id_source_idx" ON "tickets"("organization_id", "source");

-- CreateIndex
CREATE INDEX "tickets_client_id_idx" ON "tickets"("client_id");

-- Backfill: tickets on a project belong to that project's client.
UPDATE "tickets" AS t
SET "client_id" = p."client_id"
FROM "projects" AS p
WHERE t."project_id" = p."id" AND p."client_id" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_intake_links" ADD CONSTRAINT "client_intake_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_intake_links" ADD CONSTRAINT "client_intake_links_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_intake_links" ADD CONSTRAINT "client_intake_links_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_intake_links" ADD CONSTRAINT "client_intake_links_default_team_id_fkey" FOREIGN KEY ("default_team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_intake_links" ADD CONSTRAINT "client_intake_links_default_status_id_fkey" FOREIGN KEY ("default_status_id") REFERENCES "ticket_status"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_intake_links" ADD CONSTRAINT "client_intake_links_created_by_member_id_fkey" FOREIGN KEY ("created_by_member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;
