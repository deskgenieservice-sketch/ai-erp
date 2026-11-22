-- AlterTable
ALTER TABLE "GoodsReceipt" ADD COLUMN     "materialPlanId" TEXT,
ADD COLUMN     "projectId" TEXT;

-- CreateTable
CREATE TABLE "StockBatchAlloc" (
    "id" TEXT NOT NULL,
    "receiptLineId" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "receiptNo" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "outDocType" TEXT NOT NULL,
    "outDocId" TEXT NOT NULL,
    "outDocNo" TEXT NOT NULL,
    "outLineId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "returnedQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "planned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockBatchAlloc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessPlan" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "version" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "planOutput" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "planRevenue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "planReceipt" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "planPayment" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessPlanLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "output" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "revenue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "receipt" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payment" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "BusinessPlanLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockBatchAlloc_receiptLineId_idx" ON "StockBatchAlloc"("receiptLineId");

-- CreateIndex
CREATE INDEX "StockBatchAlloc_outLineId_idx" ON "StockBatchAlloc"("outLineId");

-- CreateIndex
CREATE INDEX "StockBatchAlloc_outDocType_outDocId_idx" ON "StockBatchAlloc"("outDocType", "outDocId");

-- CreateIndex
CREATE INDEX "StockBatchAlloc_warehouseId_itemId_idx" ON "StockBatchAlloc"("warehouseId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessPlan_docNo_key" ON "BusinessPlan"("docNo");

-- CreateIndex
CREATE INDEX "BusinessPlan_deptId_docDate_idx" ON "BusinessPlan"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "BusinessPlan_projectId_idx" ON "BusinessPlan"("projectId");

-- CreateIndex
CREATE INDEX "BusinessPlanLine_docId_idx" ON "BusinessPlanLine"("docId");

-- AddForeignKey
ALTER TABLE "BusinessPlanLine" ADD CONSTRAINT "BusinessPlanLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "BusinessPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

