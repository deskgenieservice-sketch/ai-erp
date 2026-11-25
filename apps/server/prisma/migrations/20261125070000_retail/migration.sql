-- 零售:价格表、调价单、促销单、门店商品上下限、门店要货单;日结行记标价;调拨单关联要货单


-- AlterTable
ALTER TABLE "DailySettlementLine" ADD COLUMN     "listPrice" DECIMAL(18,4),
ADD COLUMN     "promo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "StockTransfer" ADD COLUMN     "requisitionId" TEXT;

-- AlterTable
ALTER TABLE "StockTransferLine" ADD COLUMN     "sourceLine" TEXT;

-- CreateTable
CREATE TABLE "ItemPrice" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "storeId" TEXT,
    "kind" TEXT NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "memberPrice" DECIMAL(18,4),
    "currency" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItemPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceChange" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "storeId" TEXT,
    "effectiveDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceChangeLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "oldPrice" DECIMAL(18,4),
    "newPrice" DECIMAL(18,4) NOT NULL,
    "memberPrice" DECIMAL(18,4),
    "changePct" DECIMAL(9,2),
    "remark" TEXT,

    CONSTRAINT "PriceChangeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Promotion" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "storeId" TEXT,
    "promoName" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "listPrice" DECIMAL(18,4),
    "discountPct" DECIMAL(5,2),
    "promoPrice" DECIMAL(18,4) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "PromotionLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreStockLevel" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "minQty" DECIMAL(18,3) NOT NULL,
    "maxQty" DECIMAL(18,3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreStockLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreRequisition" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "storeId" TEXT NOT NULL,
    "fromWarehouseId" TEXT NOT NULL,
    "toWarehouseId" TEXT NOT NULL,
    "needDate" DATE,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreRequisition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreRequisitionLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "stockQty" DECIMAL(18,3),
    "suggestQty" DECIMAL(18,3),
    "qty" DECIMAL(18,3) NOT NULL,
    "transferredQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "StoreRequisitionLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ItemPrice_itemId_startDate_idx" ON "ItemPrice"("itemId", "startDate");

-- CreateIndex
CREATE UNIQUE INDEX "PriceChange_docNo_key" ON "PriceChange"("docNo");

-- CreateIndex
CREATE INDEX "PriceChange_deptId_docDate_idx" ON "PriceChange"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "PriceChangeLine_docId_idx" ON "PriceChangeLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "Promotion_docNo_key" ON "Promotion"("docNo");

-- CreateIndex
CREATE INDEX "Promotion_deptId_docDate_idx" ON "Promotion"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "PromotionLine_docId_idx" ON "PromotionLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreStockLevel_storeId_itemId_key" ON "StoreStockLevel"("storeId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreRequisition_docNo_key" ON "StoreRequisition"("docNo");

-- CreateIndex
CREATE INDEX "StoreRequisition_storeId_docDate_idx" ON "StoreRequisition"("storeId", "docDate");

-- CreateIndex
CREATE INDEX "StoreRequisitionLine_docId_idx" ON "StoreRequisitionLine"("docId");

-- AddForeignKey
ALTER TABLE "PriceChangeLine" ADD CONSTRAINT "PriceChangeLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "PriceChange"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionLine" ADD CONSTRAINT "PromotionLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "Promotion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreRequisitionLine" ADD CONSTRAINT "StoreRequisitionLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "StoreRequisition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

