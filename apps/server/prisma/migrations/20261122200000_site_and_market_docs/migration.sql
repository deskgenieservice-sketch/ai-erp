-- CreateTable
CREATE TABLE "ConstructionLog" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "weather" TEXT NOT NULL,
    "temperature" TEXT,
    "workArea" TEXT,
    "headcount" INTEGER NOT NULL DEFAULT 0,
    "equipment" TEXT,
    "materials" TEXT,
    "qualitySafety" TEXT,
    "problems" TEXT,
    "nextPlan" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConstructionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConstructionLogLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "team" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL,
    "workContent" TEXT NOT NULL,
    "remark" TEXT,

    CONSTRAINT "ConstructionLogLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityInspection" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "inspectType" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "inspectors" TEXT,
    "issueCount" INTEGER NOT NULL DEFAULT 0,
    "maxLevel" TEXT,
    "summary" TEXT,
    "rectifiedDate" DATE,
    "rectifyNote" TEXT,
    "recheckDate" DATE,
    "recheckNote" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QualityInspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityInspectionLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "item" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "responsible" TEXT,
    "deadline" DATE,
    "remark" TEXT,

    CONSTRAINT "QualityInspectionLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetyInspection" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "inspectType" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "inspectors" TEXT,
    "issueCount" INTEGER NOT NULL DEFAULT 0,
    "maxLevel" TEXT,
    "summary" TEXT,
    "rectifiedDate" DATE,
    "rectifyNote" TEXT,
    "recheckDate" DATE,
    "recheckNote" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SafetyInspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetyInspectionLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "item" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "responsible" TEXT,
    "deadline" DATE,
    "remark" TEXT,

    CONSTRAINT "SafetyInspectionLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Opportunity" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "oppName" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "oppStage" TEXT NOT NULL,
    "winRate" INTEGER,
    "expectedClose" DATE,
    "contact" TEXT,
    "competitors" TEXT,
    "requirement" TEXT NOT NULL,
    "nextAction" TEXT,
    "result" TEXT,
    "closeDate" DATE,
    "closeReason" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Opportunity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingActivity" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "activityName" TEXT NOT NULL,
    "activityType" TEXT NOT NULL,
    "industry" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "location" TEXT,
    "leadsTarget" INTEGER,
    "goal" TEXT NOT NULL,
    "actualCost" DECIMAL(18,2),
    "leadsCount" INTEGER,
    "summaryNote" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingActivityLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "MarketingActivityLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceTicket" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "customerId" TEXT NOT NULL,
    "contact" TEXT,
    "phone" TEXT,
    "channel" TEXT NOT NULL,
    "ticketType" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "projectId" TEXT,
    "relatedDocNo" TEXT,
    "dueDate" DATE,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "resolvedDate" DATE,
    "solution" TEXT,
    "satisfaction" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConstructionLog_docNo_key" ON "ConstructionLog"("docNo");

-- CreateIndex
CREATE INDEX "ConstructionLog_deptId_docDate_idx" ON "ConstructionLog"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "ConstructionLog_projectId_docDate_idx" ON "ConstructionLog"("projectId", "docDate");

-- CreateIndex
CREATE INDEX "ConstructionLogLine_docId_idx" ON "ConstructionLogLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "QualityInspection_docNo_key" ON "QualityInspection"("docNo");

-- CreateIndex
CREATE INDEX "QualityInspection_deptId_docDate_idx" ON "QualityInspection"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "QualityInspection_projectId_idx" ON "QualityInspection"("projectId");

-- CreateIndex
CREATE INDEX "QualityInspectionLine_docId_idx" ON "QualityInspectionLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "SafetyInspection_docNo_key" ON "SafetyInspection"("docNo");

-- CreateIndex
CREATE INDEX "SafetyInspection_deptId_docDate_idx" ON "SafetyInspection"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "SafetyInspection_projectId_idx" ON "SafetyInspection"("projectId");

-- CreateIndex
CREATE INDEX "SafetyInspectionLine_docId_idx" ON "SafetyInspectionLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "Opportunity_docNo_key" ON "Opportunity"("docNo");

-- CreateIndex
CREATE INDEX "Opportunity_deptId_docDate_idx" ON "Opportunity"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "Opportunity_customerId_idx" ON "Opportunity"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingActivity_docNo_key" ON "MarketingActivity"("docNo");

-- CreateIndex
CREATE INDEX "MarketingActivity_deptId_docDate_idx" ON "MarketingActivity"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "MarketingActivityLine_docId_idx" ON "MarketingActivityLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceTicket_docNo_key" ON "ServiceTicket"("docNo");

-- CreateIndex
CREATE INDEX "ServiceTicket_deptId_docDate_idx" ON "ServiceTicket"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "ServiceTicket_customerId_idx" ON "ServiceTicket"("customerId");

-- AddForeignKey
ALTER TABLE "ConstructionLogLine" ADD CONSTRAINT "ConstructionLogLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "ConstructionLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityInspectionLine" ADD CONSTRAINT "QualityInspectionLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "QualityInspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyInspectionLine" ADD CONSTRAINT "SafetyInspectionLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "SafetyInspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingActivityLine" ADD CONSTRAINT "MarketingActivityLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "MarketingActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

