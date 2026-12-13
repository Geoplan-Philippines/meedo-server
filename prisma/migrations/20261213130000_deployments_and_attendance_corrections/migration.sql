-- Deployments, attendance pairing (overnight shifts), punch corrections, and removal of the automatic clock-out.

-- CreateEnum
CREATE TYPE "AttendanceCorrectionKind" AS ENUM ('ADD_PUNCH', 'VOID_PUNCH', 'CHANGE_ACCOUNT');

-- CreateEnum
CREATE TYPE "AttendanceCorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "AttendanceOrigin" ADD VALUE 'CORRECTION';

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYMENT_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYMENT_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYMENT_ARCHIVED';
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYMENT_RESTORED';
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYED_EMPLOYEE_ADDED';
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYED_EMPLOYEE_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'DEPLOYED_EMPLOYEE_REMOVED';
ALTER TYPE "AuditAction" ADD VALUE 'CORRECTION_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE 'CORRECTION_REJECTED';

-- AlterEnum
ALTER TYPE "AuditModule" ADD VALUE 'DEPLOYMENTS';

-- AlterTable
ALTER TABLE "attendance_events" ADD COLUMN     "attendance_date" TIMESTAMP(3),
ADD COLUMN     "correction_id" TEXT,
ADD COLUMN     "deployment_id" TEXT,
ADD COLUMN     "void_reason" TEXT,
ADD COLUMN     "voided_at" TIMESTAMP(3),
ADD COLUMN     "voided_by_member_id" TEXT;

-- Backfill: existing punches keep today's calendar-day grouping (Asia/Manila, UTC+8).
-- The value is the UTC instant of Manila midnight, the same convention as attendances.date.
UPDATE "attendance_events"
SET "attendance_date" = date_trunc('day', "timestamp" + interval '8 hours') - interval '8 hours';

ALTER TABLE "attendance_events" ALTER COLUMN "attendance_date" SET NOT NULL;

-- The automatic clock-out is removed; its policy settings never controlled the job.
-- AlterTable
ALTER TABLE "attendance_policies" DROP COLUMN "auto_clock_out_enabled",
DROP COLUMN "auto_clock_out_time";

-- AlterTable
ALTER TABLE "attendances" ADD COLUMN     "deployment_id" TEXT,
ADD COLUMN     "session_opened_at" TIMESTAMP(3);

-- Days still open before this release keep their open session from the first clock-in.
UPDATE "attendances"
SET "session_opened_at" = "first_in"
WHERE "first_in" IS NOT NULL AND "last_out" IS NULL;

-- CreateTable
CREATE TABLE "attendance_corrections" (
    "id" TEXT NOT NULL,
    "kind" "AttendanceCorrectionKind" NOT NULL,
    "status" "AttendanceCorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "event_type" "AttendanceEventType",
    "timestamp" TIMESTAMP(3),
    "target_event_id" TEXT,
    "attendance_date" TIMESTAMP(3),
    "sets_working_for" BOOLEAN NOT NULL DEFAULT false,
    "deployment_id" TEXT,
    "reason" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "requested_by_member_id" TEXT,
    "decided_by_member_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployments" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "headcount" INTEGER,
    "notes" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "organization_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deployments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deployment_members" (
    "id" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "organization_id" TEXT NOT NULL,
    "deployment_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deployment_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_corrections_organization_id_status_created_at_idx" ON "attendance_corrections"("organization_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "attendance_corrections_employee_id_idx" ON "attendance_corrections"("employee_id");

-- CreateIndex
CREATE INDEX "deployments_organization_id_client_id_idx" ON "deployments"("organization_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "deployments_organization_id_name_key" ON "deployments"("organization_id", "name");

-- CreateIndex
CREATE INDEX "deployment_members_deployment_id_idx" ON "deployment_members"("deployment_id");

-- CreateIndex
CREATE INDEX "deployment_members_organization_id_user_id_start_date_end_d_idx" ON "deployment_members"("organization_id", "user_id", "start_date", "end_date");

-- CreateIndex
CREATE INDEX "attendance_events_employee_id_attendance_date_idx" ON "attendance_events"("employee_id", "attendance_date");

-- CreateIndex
CREATE INDEX "attendances_deployment_id_date_idx" ON "attendances"("deployment_id", "date");

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_deployment_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_voided_by_member_id_fkey" FOREIGN KEY ("voided_by_member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_correction_id_fkey" FOREIGN KEY ("correction_id") REFERENCES "attendance_corrections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_deployment_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_target_event_id_fkey" FOREIGN KEY ("target_event_id") REFERENCES "attendance_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_deployment_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_requested_by_member_id_fkey" FOREIGN KEY ("requested_by_member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_decided_by_member_id_fkey" FOREIGN KEY ("decided_by_member_id") REFERENCES "members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_members" ADD CONSTRAINT "deployment_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_members" ADD CONSTRAINT "deployment_members_deployment_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployment_members" ADD CONSTRAINT "deployment_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

