-- 制造:委外加工(工单生产方式 / 加工商 / 加工单价)、报工单、成本分摊单


-- AlterTable
ALTER TABLE "ProductionOrder" ADD COLUMN     "labourCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'make',
ADD COLUMN     "overheadCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "processPrice" DECIMAL(18,4) NOT NULL DEFAULT 0,
ADD COLUMN     "supplierId" TEXT,
ADD COLUMN     "transferredLabour" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "transferredOverhead" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ProductionReceipt" ADD COLUMN     "processFee" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "WorkReport" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "orderId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "hours" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkReportLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "operation" TEXT NOT NULL,
    "workerId" TEXT,
    "hours" DECIMAL(18,2) NOT NULL,
    "doneQty" DECIMAL(18,3),
    "remark" TEXT,

    CONSTRAINT "WorkReportLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostAllocation" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "period" TEXT NOT NULL,
    "workshopId" TEXT NOT NULL,
    "overheadAmount" DECIMAL(18,2),
    "labourTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "overheadTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "hours" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostAllocationLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "hours" DECIMAL(18,2) NOT NULL,
    "labourAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "overheadAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "CostAllocationLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkReport_docNo_key" ON "WorkReport"("docNo");

-- CreateIndex
CREATE INDEX "WorkReport_orderId_docDate_idx" ON "WorkReport"("orderId", "docDate");

-- CreateIndex
CREATE INDEX "WorkReport_deptId_docDate_idx" ON "WorkReport"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "WorkReportLine_docId_idx" ON "WorkReportLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "CostAllocation_docNo_key" ON "CostAllocation"("docNo");

-- CreateIndex
CREATE INDEX "CostAllocation_period_workshopId_idx" ON "CostAllocation"("period", "workshopId");

-- CreateIndex
CREATE INDEX "CostAllocation_deptId_docDate_idx" ON "CostAllocation"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "CostAllocationLine_docId_idx" ON "CostAllocationLine"("docId");

-- AddForeignKey
ALTER TABLE "WorkReportLine" ADD CONSTRAINT "WorkReportLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "WorkReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostAllocationLine" ADD CONSTRAINT "CostAllocationLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "CostAllocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

