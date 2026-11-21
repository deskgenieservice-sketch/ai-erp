-- AlterTable
ALTER TABLE "UserRole" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'manual';

-- AlterTable
ALTER TABLE "WfTask" ADD COLUMN     "delegatedFromId" TEXT;

-- CreateTable
CREATE TABLE "Position" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "deptId" TEXT NOT NULL,
    "reportsToId" TEXT,
    "headcount" INTEGER,
    "roleCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Position_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserPosition" (
    "userId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "startDate" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserPosition_pkey" PRIMARY KEY ("userId","positionId")
);

-- CreateTable
CREATE TABLE "Delegation" (
    "id" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "docTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reason" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Delegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Seal" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "companyId" TEXT,
    "keeperPositionId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Seal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeDocument" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "country" TEXT,
    "issuedAt" DATE,
    "expiresAt" DATE,
    "remark" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrOnboard" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "gender" TEXT,
    "nationality" TEXT NOT NULL,
    "employmentType" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "targetDeptId" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "hireDate" DATE NOT NULL,
    "probationMonths" INTEGER,
    "hiringRequestId" TEXT,
    "createdUserId" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrOnboard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrTransfer" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "employeeId" TEXT NOT NULL,
    "fromDeptId" TEXT,
    "fromPositionId" TEXT,
    "toDeptId" TEXT NOT NULL,
    "toPositionId" TEXT NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "handoverId" TEXT,
    "reason" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrResign" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "employeeId" TEXT NOT NULL,
    "resignType" TEXT NOT NULL,
    "lastDay" DATE NOT NULL,
    "handoverId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "outstandingLoan" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "appliedAt" TIMESTAMP(3),
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrResign_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Position_code_key" ON "Position"("code");

-- CreateIndex
CREATE INDEX "Position_deptId_idx" ON "Position"("deptId");

-- CreateIndex
CREATE INDEX "UserPosition_positionId_idx" ON "UserPosition"("positionId");

-- CreateIndex
CREATE INDEX "Delegation_fromUserId_isActive_idx" ON "Delegation"("fromUserId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Seal_code_key" ON "Seal"("code");

-- CreateIndex
CREATE INDEX "Seal_kind_idx" ON "Seal"("kind");

-- CreateIndex
CREATE INDEX "EmployeeDocument_userId_idx" ON "EmployeeDocument"("userId");

-- CreateIndex
CREATE INDEX "EmployeeDocument_expiresAt_idx" ON "EmployeeDocument"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "HrOnboard_docNo_key" ON "HrOnboard"("docNo");

-- CreateIndex
CREATE INDEX "HrOnboard_deptId_docDate_idx" ON "HrOnboard"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "HrTransfer_docNo_key" ON "HrTransfer"("docNo");

-- CreateIndex
CREATE INDEX "HrTransfer_deptId_docDate_idx" ON "HrTransfer"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "HrResign_docNo_key" ON "HrResign"("docNo");

-- CreateIndex
CREATE INDEX "HrResign_deptId_docDate_idx" ON "HrResign"("deptId", "docDate");

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_reportsToId_fkey" FOREIGN KEY ("reportsToId") REFERENCES "Position"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPosition" ADD CONSTRAINT "UserPosition_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPosition" ADD CONSTRAINT "UserPosition_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "Position"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeDocument" ADD CONSTRAINT "EmployeeDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

