-- CreateTable
CREATE TABLE "LaborTeam" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "leaderName" TEXT,
    "phone" TEXT,
    "projectId" TEXT,
    "partnerId" TEXT,
    "payMode" TEXT NOT NULL DEFAULT 'daily',
    "dailyRate" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "headcount" INTEGER NOT NULL DEFAULT 0,
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LaborTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "model" TEXT,
    "ownership" TEXT NOT NULL DEFAULT 'own',
    "fixedAssetId" TEXT,
    "ownerPartnerId" TEXT,
    "rateUnit" TEXT NOT NULL DEFAULT 'shift',
    "rate" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "projectId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LaborTimesheet" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "partnerId" TEXT,
    "settledAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LaborTimesheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LaborTimesheetLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "workDate" DATE NOT NULL,
    "headcount" INTEGER NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "workContent" TEXT,

    CONSTRAINT "LaborTimesheetLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentUsage" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "partnerId" TEXT,
    "rentAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "settledAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EquipmentUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentUsageLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "useDate" DATE NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "workContent" TEXT,
    "ownership" TEXT NOT NULL DEFAULT 'own',
    "lessorId" TEXT,

    CONSTRAINT "EquipmentUsageLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LaborTeam_code_key" ON "LaborTeam"("code");

-- CreateIndex
CREATE INDEX "LaborTeam_projectId_idx" ON "LaborTeam"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_code_key" ON "Equipment"("code");

-- CreateIndex
CREATE INDEX "Equipment_projectId_idx" ON "Equipment"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "LaborTimesheet_docNo_key" ON "LaborTimesheet"("docNo");

-- CreateIndex
CREATE INDEX "LaborTimesheet_deptId_docDate_idx" ON "LaborTimesheet"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "LaborTimesheet_projectId_teamId_period_idx" ON "LaborTimesheet"("projectId", "teamId", "period");

-- CreateIndex
CREATE INDEX "LaborTimesheetLine_docId_idx" ON "LaborTimesheetLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "EquipmentUsage_docNo_key" ON "EquipmentUsage"("docNo");

-- CreateIndex
CREATE INDEX "EquipmentUsage_deptId_docDate_idx" ON "EquipmentUsage"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "EquipmentUsage_projectId_period_idx" ON "EquipmentUsage"("projectId", "period");

-- CreateIndex
CREATE INDEX "EquipmentUsageLine_docId_idx" ON "EquipmentUsageLine"("docId");

-- CreateIndex
CREATE INDEX "EquipmentUsageLine_equipmentId_useDate_idx" ON "EquipmentUsageLine"("equipmentId", "useDate");

-- AddForeignKey
ALTER TABLE "LaborTimesheetLine" ADD CONSTRAINT "LaborTimesheetLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "LaborTimesheet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentUsageLine" ADD CONSTRAINT "EquipmentUsageLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "EquipmentUsage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

