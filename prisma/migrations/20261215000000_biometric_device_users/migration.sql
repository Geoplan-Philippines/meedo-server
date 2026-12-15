-- Cached directory of enrolled Hikvision device users pushed by the on-premise sync agent.
-- Additive only: introduces a standalone table with no changes to existing data.

-- CreateTable
CREATE TABLE "biometric_device_users" (
    "employee_no" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "user_type" TEXT NOT NULL DEFAULT 'normal',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "biometric_device_users_pkey" PRIMARY KEY ("employee_no")
);
