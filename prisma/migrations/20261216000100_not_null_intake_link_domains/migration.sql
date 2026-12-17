-- Ensure allowed_email_domains matches the non-nullable Prisma String[] field.
UPDATE "client_intake_links"
SET "allowed_email_domains" = ARRAY[]::TEXT[]
WHERE "allowed_email_domains" IS NULL;

ALTER TABLE "client_intake_links"
ALTER COLUMN "allowed_email_domains" SET NOT NULL;
