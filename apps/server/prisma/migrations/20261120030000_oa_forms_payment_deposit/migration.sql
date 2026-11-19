-- CreateTable
CREATE TABLE "SealRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "sealType" TEXT NOT NULL,
    "docName" TEXT NOT NULL,
    "copies" INTEGER NOT NULL DEFAULT 1,
    "purpose" TEXT NOT NULL,
    "useDate" DATE,
    "takeOut" BOOLEAN NOT NULL DEFAULT false,
    "returnDate" DATE,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SealRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuppliesRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "purpose" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuppliesRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuppliesRequestLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "spec" TEXT,
    "unit" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "SuppliesRequestLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "actionType" TEXT NOT NULL,
    "assetName" TEXT NOT NULL,
    "assetCode" TEXT,
    "spec" TEXT,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "estimate" DECIMAL(18,2),
    "toDeptId" TEXT,
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssetRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "leaveType" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "leaveDays" DECIMAL(5,1) NOT NULL,
    "handoverId" TEXT,
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OverseasTrip" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "countries" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "tripDays" INTEGER NOT NULL DEFAULT 0,
    "purpose" TEXT NOT NULL,
    "companions" TEXT,
    "inviter" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OverseasTrip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HiringRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "position" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL DEFAULT 1,
    "employmentType" TEXT NOT NULL,
    "nationality" TEXT NOT NULL,
    "salaryRange" TEXT,
    "startDate" DATE,
    "projectId" TEXT,
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HiringRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractApproval" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "contractName" TEXT NOT NULL,
    "contractType" TEXT NOT NULL,
    "counterpartyId" TEXT NOT NULL,
    "projectId" TEXT,
    "signDate" DATE,
    "termMonths" INTEGER,
    "keyTerms" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PoaRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "agentId" TEXT NOT NULL,
    "matter" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PoaRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseRequisition" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "projectId" TEXT NOT NULL,
    "needDate" DATE,
    "reason" TEXT NOT NULL,
    "sourceId" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseRequisition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseRequisitionLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "PurchaseRequisitionLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "payType" TEXT NOT NULL,
    "payeeId" TEXT NOT NULL,
    "projectId" TEXT,
    "subjectId" TEXT,
    "purpose" TEXT NOT NULL,
    "bankAccount" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DepositPayment" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "depositType" TEXT NOT NULL,
    "payeeId" TEXT NOT NULL,
    "projectId" TEXT,
    "bidId" TEXT,
    "refundDue" DATE,
    "refundedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "purpose" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DepositPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SealRequest_docNo_key" ON "SealRequest"("docNo");

-- CreateIndex
CREATE INDEX "SealRequest_deptId_docDate_idx" ON "SealRequest"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "SuppliesRequest_docNo_key" ON "SuppliesRequest"("docNo");

-- CreateIndex
CREATE INDEX "SuppliesRequest_deptId_docDate_idx" ON "SuppliesRequest"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "SuppliesRequestLine_docId_idx" ON "SuppliesRequestLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "AssetRequest_docNo_key" ON "AssetRequest"("docNo");

-- CreateIndex
CREATE INDEX "AssetRequest_deptId_docDate_idx" ON "AssetRequest"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveRequest_docNo_key" ON "LeaveRequest"("docNo");

-- CreateIndex
CREATE INDEX "LeaveRequest_deptId_docDate_idx" ON "LeaveRequest"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "OverseasTrip_docNo_key" ON "OverseasTrip"("docNo");

-- CreateIndex
CREATE INDEX "OverseasTrip_deptId_docDate_idx" ON "OverseasTrip"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "HiringRequest_docNo_key" ON "HiringRequest"("docNo");

-- CreateIndex
CREATE INDEX "HiringRequest_deptId_docDate_idx" ON "HiringRequest"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "ContractApproval_docNo_key" ON "ContractApproval"("docNo");

-- CreateIndex
CREATE INDEX "ContractApproval_deptId_docDate_idx" ON "ContractApproval"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "PoaRequest_docNo_key" ON "PoaRequest"("docNo");

-- CreateIndex
CREATE INDEX "PoaRequest_deptId_docDate_idx" ON "PoaRequest"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseRequisition_docNo_key" ON "PurchaseRequisition"("docNo");

-- CreateIndex
CREATE INDEX "PurchaseRequisition_deptId_docDate_idx" ON "PurchaseRequisition"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "PurchaseRequisitionLine_docId_idx" ON "PurchaseRequisitionLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRequest_docNo_key" ON "PaymentRequest"("docNo");

-- CreateIndex
CREATE INDEX "PaymentRequest_deptId_docDate_idx" ON "PaymentRequest"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "DepositPayment_docNo_key" ON "DepositPayment"("docNo");

-- CreateIndex
CREATE INDEX "DepositPayment_deptId_docDate_idx" ON "DepositPayment"("deptId", "docDate");

-- AddForeignKey
ALTER TABLE "SuppliesRequestLine" ADD CONSTRAINT "SuppliesRequestLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "SuppliesRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseRequisitionLine" ADD CONSTRAINT "PurchaseRequisitionLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "PurchaseRequisition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

