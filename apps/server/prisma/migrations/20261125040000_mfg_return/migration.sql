-- 制造:生产退料单、领料单超领原因与已退料


-- AlterTable
ALTER TABLE "ProductionIssue" ADD COLUMN     "overReason" TEXT;

-- AlterTable
ALTER TABLE "ProductionIssueLine" ADD COLUMN     "returnedQty" DECIMAL(18,3) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ProductionReturn" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "issueId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionReturnLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceLine" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "ProductionReturnLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductionReturn_docNo_key" ON "ProductionReturn"("docNo");

-- CreateIndex
CREATE INDEX "ProductionReturn_deptId_docDate_idx" ON "ProductionReturn"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "ProductionReturn_orderId_idx" ON "ProductionReturn"("orderId");

-- CreateIndex
CREATE INDEX "ProductionReturnLine_docId_idx" ON "ProductionReturnLine"("docId");

-- AddForeignKey
ALTER TABLE "ProductionReturnLine" ADD CONSTRAINT "ProductionReturnLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "ProductionReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

