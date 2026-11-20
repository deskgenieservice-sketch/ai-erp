-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "assetName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "spec" TEXT,
    "location" TEXT,
    "projectId" TEXT,
    "fundingSource" TEXT NOT NULL DEFAULT 'bank',
    "partnerId" TEXT,
    "salvageRate" DECIMAL(6,2) NOT NULL DEFAULT 5,
    "usefulLifeMonths" INTEGER NOT NULL,
    "depStartPeriod" TEXT,
    "openingAccumDep" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "openingMonths" INTEGER NOT NULL DEFAULT 0,
    "expenseAccount" TEXT,
    "disposalDate" DATE,
    "disposalReason" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FixedAsset_docNo_key" ON "FixedAsset"("docNo");

-- CreateIndex
CREATE INDEX "FixedAsset_status_idx" ON "FixedAsset"("status");

-- AddForeignKey
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

