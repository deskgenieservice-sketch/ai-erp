-- AlterTable
ALTER TABLE "MainContract" ADD COLUMN     "finalAmount" DECIMAL(18,2),
ADD COLUMN     "finalSettledAt" TIMESTAMP(3),
ADD COLUMN     "retentionReleased" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "warrantyEndDate" DATE;

-- AlterTable
ALTER TABLE "SubContract" ADD COLUMN     "finalAmount" DECIMAL(18,2),
ADD COLUMN     "finalSettledAt" TIMESTAMP(3),
ADD COLUMN     "retentionReleased" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "warrantyEndDate" DATE;

-- CreateTable
CREATE TABLE "FinalSettlement" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "contractKind" TEXT NOT NULL DEFAULT 'main',
    "contractId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "contractAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "measuredAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "finalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "adjustAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "retentionRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "retentionTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "retentionHeld" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "retentionAdjust" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "warrantyEndDate" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinalSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetentionRelease" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "contractKind" TEXT NOT NULL DEFAULT 'main',
    "contractId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "retentionBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "warrantyEndDate" DATE,
    "reason" TEXT NOT NULL,
    "settledAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RetentionRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostBudget" (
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
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CostBudgetLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "costItem" TEXT NOT NULL,
    "budgetAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "CostBudgetLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FinalSettlement_docNo_key" ON "FinalSettlement"("docNo");

-- CreateIndex
CREATE INDEX "FinalSettlement_contractId_idx" ON "FinalSettlement"("contractId");

-- CreateIndex
CREATE INDEX "FinalSettlement_projectId_idx" ON "FinalSettlement"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "RetentionRelease_docNo_key" ON "RetentionRelease"("docNo");

-- CreateIndex
CREATE INDEX "RetentionRelease_contractId_idx" ON "RetentionRelease"("contractId");

-- CreateIndex
CREATE INDEX "RetentionRelease_projectId_idx" ON "RetentionRelease"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "CostBudget_docNo_key" ON "CostBudget"("docNo");

-- CreateIndex
CREATE INDEX "CostBudget_projectId_idx" ON "CostBudget"("projectId");

-- CreateIndex
CREATE INDEX "CostBudgetLine_docId_idx" ON "CostBudgetLine"("docId");

-- AddForeignKey
ALTER TABLE "CostBudgetLine" ADD CONSTRAINT "CostBudgetLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "CostBudget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

