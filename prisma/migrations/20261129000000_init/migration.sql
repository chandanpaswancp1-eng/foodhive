-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "orders" (
    "feed" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "source" TEXT,
    "location" TEXT,
    "brand" TEXT,
    "cuisine" TEXT,
    "channel" TEXT,
    "payment" TEXT,
    "partner" TEXT,
    "status" TEXT,
    "via" TEXT,
    "received_at" BIGINT,
    "accepted_at" BIGINT,
    "started_at" BIGINT,
    "prepared_at" BIGINT,
    "std_at" BIGINT,
    "dispatched_at" BIGINT,
    "delivered_at" BIGINT,
    "net_sales" DOUBLE PRECISION,
    "receipt_total" DOUBLE PRECISION,
    "discount" DOUBLE PRECISION,
    "charges" DOUBLE PRECISION,
    "delivery_charges" DOUBLE PRECISION,
    "cancelled" BOOLEAN,
    "post_cancelled" BOOLEAN,
    "reason" TEXT,
    "rating" DOUBLE PRECISION,
    "est_prep" DOUBLE PRECISION,
    "extra" JSONB,
    "pos" INTEGER NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("feed","id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "row_id" BIGSERIAL NOT NULL,
    "feed" TEXT NOT NULL,
    "pos" INTEGER NOT NULL,
    "order_id" TEXT,
    "item" TEXT,
    "item_id" TEXT,
    "modifier" TEXT,
    "modifier_id" TEXT,
    "type" TEXT,
    "qty" DOUBLE PRECISION,
    "unit_price" DOUBLE PRECISION,
    "line_total" DOUBLE PRECISION,
    "discount" DOUBLE PRECISION,
    "brand" TEXT,
    "location" TEXT,
    "channel" TEXT,
    "at" BIGINT,
    "extra" JSONB,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("row_id")
);

-- CreateTable
CREATE TABLE "item_events" (
    "row_id" BIGSERIAL NOT NULL,
    "feed" TEXT NOT NULL,
    "pos" INTEGER NOT NULL,
    "item" TEXT,
    "brand" TEXT,
    "cuisine" TEXT,
    "location" TEXT,
    "type" TEXT,
    "source" TEXT,
    "at" BIGINT,
    "extra" JSONB,

    CONSTRAINT "item_events_pkey" PRIMARY KEY ("row_id")
);

-- CreateTable
CREATE TABLE "documents" (
    "key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "name" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "locks" (
    "name" TEXT NOT NULL,
    "acquired_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "locks_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "orders_feed_pos_idx" ON "orders"("feed", "pos");

-- CreateIndex
CREATE INDEX "orders_received_at_idx" ON "orders"("received_at");

-- CreateIndex
CREATE INDEX "order_items_feed_pos_idx" ON "order_items"("feed", "pos");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_at_idx" ON "order_items"("at");

-- CreateIndex
CREATE INDEX "item_events_feed_pos_idx" ON "item_events"("feed", "pos");

