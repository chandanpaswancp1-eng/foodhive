-- DropIndex
DROP INDEX "orders_feed_pos_idx";

-- DropIndex
DROP INDEX "order_items_feed_pos_idx";

-- DropIndex
DROP INDEX "item_events_feed_pos_idx";

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "day" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "day" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "item_events" ADD COLUMN     "day" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "hash" TEXT;

-- CreateTable
CREATE TABLE "feed_days" (
    "kind" TEXT NOT NULL,
    "feed" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "rows" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feed_days_pkey" PRIMARY KEY ("kind","feed","day")
);

-- CreateTable
CREATE TABLE "feed_versions" (
    "kind" TEXT NOT NULL,
    "feed" TEXT NOT NULL,
    "version" BIGINT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feed_versions_pkey" PRIMARY KEY ("kind","feed")
);

-- CreateIndex
CREATE INDEX "orders_feed_day_pos_idx" ON "orders"("feed", "day", "pos");

-- CreateIndex
CREATE INDEX "order_items_feed_day_pos_idx" ON "order_items"("feed", "day", "pos");

-- CreateIndex
CREATE INDEX "item_events_feed_day_pos_idx" ON "item_events"("feed", "day", "pos");

