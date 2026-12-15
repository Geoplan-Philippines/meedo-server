-- Ticket category title prefixes, the prefix applied to each ticket title, and
-- comment mentions. Every change is additive: existing categories keep a NULL
-- prefix, existing tickets keep their titles, and existing comments have no
-- mention rows.

-- AlterTable: optional "[PREFIX]" tag for new ticket titles. Stored uppercase,
-- without brackets, 2 to 10 letters or digits.
ALTER TABLE "ticket_categories" ADD COLUMN     "title_prefix" VARCHAR(10);

ALTER TABLE "ticket_categories" ADD CONSTRAINT "ticket_categories_title_prefix_format_check" CHECK ("title_prefix" IS NULL OR "title_prefix" ~ '^[A-Z0-9]{2,10}$');

-- AlterTable: the category prefix the server last put on the ticket title.
ALTER TABLE "tickets" ADD COLUMN     "applied_title_prefix" VARCHAR(10);

-- CreateTable
CREATE TABLE "ticket_comment_mentions" (
    "id" TEXT NOT NULL,
    "comment_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_comment_mentions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ticket_comment_mentions_user_id_idx" ON "ticket_comment_mentions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_comment_mentions_comment_id_user_id_key" ON "ticket_comment_mentions"("comment_id", "user_id");

-- CreateIndex: NULL prefixes never collide, so existing categories stay valid.
CREATE UNIQUE INDEX "ticket_categories_organization_id_title_prefix_key" ON "ticket_categories"("organization_id", "title_prefix");

-- AddForeignKey
ALTER TABLE "ticket_comment_mentions" ADD CONSTRAINT "ticket_comment_mentions_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "ticket_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_comment_mentions" ADD CONSTRAINT "ticket_comment_mentions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
