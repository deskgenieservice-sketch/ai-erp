-- CreateTable
CREATE TABLE "AssetChange" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "assetId" TEXT NOT NULL,
    "effectivePeriod" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "addCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "addCostBase" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "fundingSource" TEXT NOT NULL DEFAULT 'bank',
    "partnerId" TEXT,
    "newUsefulLifeMonths" INTEGER,
    "newSalvageRate" DECIMAL(6,2),
    "impairment" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "toDeptId" TEXT,
    "toProjectId" TEXT,
    "clearProject" BOOLEAN NOT NULL DEFAULT false,
    "toOwnerId" TEXT,
    "toLocation" TEXT,
    "fromDeptId" TEXT,
    "fromProjectId" TEXT,
    "fromOwnerId" TEXT,
    "fromLocation" TEXT,
    "projectChanged" BOOLEAN NOT NULL DEFAULT false,
    "costBefore" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "accumBefore" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "impairBefore" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netBefore" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "monthsDoneBefore" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssetChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AssetChange_docNo_key" ON "AssetChange"("docNo");

-- CreateIndex
CREATE INDEX "AssetChange_assetId_status_idx" ON "AssetChange"("assetId", "status");

