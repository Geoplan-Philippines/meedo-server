-- 20261126070000_subscriber_module gave this index a 66-character name. Postgres cut it to 63
-- ("..._created_at_i"), which is not the name Prisma derives, so `migrate dev` kept proposing
-- this rename. IF EXISTS: if the index was already renamed by hand, the deploy does not fail
-- (the container retries `migrate deploy` forever on failure).
ALTER INDEX IF EXISTS "newsletter_subscribers_organization_id_is_archived_created_at_i"
  RENAME TO "newsletter_subscribers_organization_id_is_archived_created__idx";
