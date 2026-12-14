-- GEO-xxx: unified audit log — enums and table

CREATE TYPE "AuditModule" AS ENUM (
  'ATTENDANCE',
  'TIMESHEET',
  'TICKETS',
  'USERS_AND_ROLES',
  'SETTINGS',
  'CLIENTS_AND_PROJECTS'
);

CREATE TYPE "AuditAction" AS ENUM (
  'CLOCK_IN',
  'CLOCK_OUT',
  'AUTO_CLOCK_OUT',
  'ATTENDANCE_CORRECTION',
  'SHIFT_CHANGED',
  'SCHEDULE_CHANGED',
  'HOLIDAY_CHANGED',
  'SCHEDULE_ASSIGNMENT_CHANGED',
  'ATTENDANCE_POLICY_CHANGED',
  'BIOMETRIC_SYNC',
  'ENTRY_CREATED',
  'ENTRY_UPDATED',
  'ENTRY_DELETED',
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'WEEK_LOCKED',
  'WEEK_UNLOCKED',
  'EXPORTED',
  'TICKET_CREATED',
  'TICKET_EDITED',
  'STATUS_CHANGED',
  'ASSIGNEES_CHANGED',
  'PRIORITY_CHANGED',
  'TICKET_ARCHIVED',
  'TICKET_DELETED',
  'INVITE_SENT',
  'INVITE_ACCEPTED',
  'INVITE_REVOKED',
  'ROLE_CHANGED',
  'USER_DEACTIVATED',
  'USER_REACTIVATED',
  'ORGANIZATION_UPDATED',
  'TICKET_STATUS_CHANGED',
  'TICKET_CATEGORY_CHANGED',
  'DEPARTMENT_CHANGED',
  'SLA_POLICY_CHANGED',
  'WEBHOOK_CHANGED',
  'INTEGRATION_KEY_CHANGED',
  'CLIENT_FIELD_CHANGED',
  'PROJECT_FIELD_CHANGED',
  'CLIENT_ARCHIVED',
  'CLIENT_RESTORED',
  'PROJECT_ARCHIVED',
  'PROJECT_RESTORED',
  'APPTIVO_SYNC'
);

CREATE TABLE "audit_logs" (
    "id"              TEXT           NOT NULL,
    "organization_id" TEXT           NOT NULL,
    "module"          "AuditModule"  NOT NULL,
    "action"          "AuditAction"  NOT NULL,
    "description"     TEXT           NOT NULL,
    "actor_member_id" TEXT,
    "employee_id"     TEXT,
    "entity_type"     TEXT,
    "entity_id"       TEXT,
    "changes"         JSONB,
    "created_at"      TIMESTAMP(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "audit_logs_organization_id_created_at_idx"
    ON "audit_logs"("organization_id", "created_at" DESC);

CREATE INDEX "audit_logs_organization_id_module_created_at_idx"
    ON "audit_logs"("organization_id", "module", "created_at" DESC);

CREATE INDEX "audit_logs_actor_member_id_idx"
    ON "audit_logs"("actor_member_id");

CREATE INDEX "audit_logs_employee_id_idx"
    ON "audit_logs"("employee_id");

CREATE INDEX "audit_logs_organization_id_entity_type_entity_id_created_at_idx"
    ON "audit_logs"("organization_id", "entity_type", "entity_id", "created_at" DESC);

ALTER TABLE "audit_logs"
    ADD CONSTRAINT "audit_logs_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "audit_logs"
    ADD CONSTRAINT "audit_logs_actor_member_id_fkey"
    FOREIGN KEY ("actor_member_id") REFERENCES "members"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "audit_logs"
    ADD CONSTRAINT "audit_logs_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
