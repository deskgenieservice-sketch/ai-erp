-- CreateTable
CREATE TABLE "ProjectMember" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseInquiry" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "contractId" TEXT,
    "deadline" DATE,
    "purpose" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseInquiry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseInquiryLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "supplierId" TEXT NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "leadDays" INTEGER,
    "awarded" BOOLEAN NOT NULL DEFAULT false,
    "remark" TEXT,

    CONSTRAINT "PurchaseInquiryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialIssue" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "usage" TEXT NOT NULL,
    "receiverId" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialIssueLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "MaterialIssueLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulePlan" (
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
    "planStart" DATE,
    "planEnd" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "actualPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchedulePlanLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "wbsCode" TEXT,
    "name" TEXT NOT NULL,
    "planStart" DATE NOT NULL,
    "planEnd" DATE NOT NULL,
    "weight" DECIMAL(5,2) NOT NULL,
    "actualPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "actualStart" DATE,
    "actualEnd" DATE,
    "remark" TEXT,

    CONSTRAINT "SchedulePlanLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgressReport" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "actualPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "summary" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProgressReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgressReportLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceLine" TEXT NOT NULL,
    "wbsCode" TEXT,
    "name" TEXT NOT NULL,
    "weight" DECIMAL(5,2) NOT NULL,
    "prevPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "pct" DECIMAL(5,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "ProgressReportLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectMember_userId_idx" ON "ProjectMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectMember_projectId_userId_key" ON "ProjectMember"("projectId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseInquiry_docNo_key" ON "PurchaseInquiry"("docNo");

-- CreateIndex
CREATE INDEX "PurchaseInquiry_deptId_docDate_idx" ON "PurchaseInquiry"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "PurchaseInquiry_projectId_idx" ON "PurchaseInquiry"("projectId");

-- CreateIndex
CREATE INDEX "PurchaseInquiryLine_docId_idx" ON "PurchaseInquiryLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialIssue_docNo_key" ON "MaterialIssue"("docNo");

-- CreateIndex
CREATE INDEX "MaterialIssue_deptId_docDate_idx" ON "MaterialIssue"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "MaterialIssue_projectId_idx" ON "MaterialIssue"("projectId");

-- CreateIndex
CREATE INDEX "MaterialIssueLine_docId_idx" ON "MaterialIssueLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulePlan_docNo_key" ON "SchedulePlan"("docNo");

-- CreateIndex
CREATE INDEX "SchedulePlan_projectId_idx" ON "SchedulePlan"("projectId");

-- CreateIndex
CREATE INDEX "SchedulePlanLine_docId_idx" ON "SchedulePlanLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "ProgressReport_docNo_key" ON "ProgressReport"("docNo");

-- CreateIndex
CREATE INDEX "ProgressReport_projectId_idx" ON "ProgressReport"("projectId");

-- CreateIndex
CREATE INDEX "ProgressReportLine_docId_idx" ON "ProgressReportLine"("docId");

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseInquiryLine" ADD CONSTRAINT "PurchaseInquiryLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "PurchaseInquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialIssueLine" ADD CONSTRAINT "MaterialIssueLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "MaterialIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulePlanLine" ADD CONSTRAINT "SchedulePlanLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "SchedulePlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgressReportLine" ADD CONSTRAINT "ProgressReportLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "ProgressReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

