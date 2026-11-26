-- CreateTable
CREATE TABLE "ContractPaymentPlan" (
    "id" TEXT NOT NULL,
    "contractType" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "term" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "percent" DECIMAL(7,4),
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractPaymentPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeptBudget" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "fiscalYear" INTEGER NOT NULL,
    "version" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeptBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeptBudgetLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "accountCode" TEXT NOT NULL,
    "control" TEXT NOT NULL DEFAULT 'year',
    "m1" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m2" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m3" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m4" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m5" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m6" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m7" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m8" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m9" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m10" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m11" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "m12" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "DeptBudgetLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractPaymentPlan_contractType_contractId_idx" ON "ContractPaymentPlan"("contractType", "contractId");

-- CreateIndex
CREATE INDEX "ContractPaymentPlan_dueDate_idx" ON "ContractPaymentPlan"("dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "DeptBudget_docNo_key" ON "DeptBudget"("docNo");

-- CreateIndex
CREATE INDEX "DeptBudget_deptId_fiscalYear_idx" ON "DeptBudget"("deptId", "fiscalYear");

-- CreateIndex
CREATE INDEX "DeptBudgetLine_docId_idx" ON "DeptBudgetLine"("docId");

-- AddForeignKey
ALTER TABLE "DeptBudgetLine" ADD CONSTRAINT "DeptBudgetLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "DeptBudget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

