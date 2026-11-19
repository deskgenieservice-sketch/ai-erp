-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "managerId" TEXT,
ADD COLUMN     "targetCost" DECIMAL(18,2);

-- CreateTable
CREATE TABLE "ProjectSetup" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectCode" TEXT NOT NULL,
    "projectNameZh" TEXT NOT NULL,
    "projectNameEn" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "country" TEXT,
    "location" TEXT,
    "contractMode" TEXT,
    "managerId" TEXT,
    "startDate" DATE,
    "endDate" DATE,
    "targetCost" DECIMAL(18,2),
    "projectId" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bid" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "bidName" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT,
    "deadline" DATE,
    "bondAmount" DECIMAL(18,2),
    "bidResult" TEXT DEFAULT 'pending',
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bid_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MainContract" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "contractNo" TEXT,
    "startDate" DATE,
    "endDate" DATE,
    "retentionRate" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "advanceRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MainContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MainContractLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "boqCode" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "measuredQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "MainContractLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerMeasurement" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "contractId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "retentionAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "receivedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OwnerMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OwnerMeasurementLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceLine" TEXT,
    "boqCode" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "prevQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "OwnerMeasurementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubContract" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "subcontractorId" TEXT NOT NULL,
    "contractNo" TEXT,
    "scope" TEXT,
    "retentionRate" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubContract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubContractLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "boqCode" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "settledQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "SubContractLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubSettlement" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "contractId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "subcontractorId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "retentionAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubSettlementLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceLine" TEXT,
    "boqCode" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "prevQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "SubSettlementLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectSetup_docNo_key" ON "ProjectSetup"("docNo");

-- CreateIndex
CREATE UNIQUE INDEX "Bid_docNo_key" ON "Bid"("docNo");

-- CreateIndex
CREATE UNIQUE INDEX "MainContract_docNo_key" ON "MainContract"("docNo");

-- CreateIndex
CREATE INDEX "MainContractLine_docId_idx" ON "MainContractLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerMeasurement_docNo_key" ON "OwnerMeasurement"("docNo");

-- CreateIndex
CREATE INDEX "OwnerMeasurementLine_docId_idx" ON "OwnerMeasurementLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "SubContract_docNo_key" ON "SubContract"("docNo");

-- CreateIndex
CREATE INDEX "SubContractLine_docId_idx" ON "SubContractLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "SubSettlement_docNo_key" ON "SubSettlement"("docNo");

-- CreateIndex
CREATE INDEX "SubSettlementLine_docId_idx" ON "SubSettlementLine"("docId");

-- AddForeignKey
ALTER TABLE "ProjectSetup" ADD CONSTRAINT "ProjectSetup_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectSetup" ADD CONSTRAINT "ProjectSetup_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bid" ADD CONSTRAINT "Bid_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainContract" ADD CONSTRAINT "MainContract_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainContract" ADD CONSTRAINT "MainContract_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainContract" ADD CONSTRAINT "MainContract_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainContractLine" ADD CONSTRAINT "MainContractLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "MainContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerMeasurement" ADD CONSTRAINT "OwnerMeasurement_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerMeasurement" ADD CONSTRAINT "OwnerMeasurement_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerMeasurementLine" ADD CONSTRAINT "OwnerMeasurementLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "OwnerMeasurement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubContract" ADD CONSTRAINT "SubContract_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubContract" ADD CONSTRAINT "SubContract_subcontractorId_fkey" FOREIGN KEY ("subcontractorId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubContract" ADD CONSTRAINT "SubContract_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubContractLine" ADD CONSTRAINT "SubContractLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "SubContract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubSettlement" ADD CONSTRAINT "SubSettlement_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubSettlement" ADD CONSTRAINT "SubSettlement_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubSettlementLine" ADD CONSTRAINT "SubSettlementLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "SubSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
