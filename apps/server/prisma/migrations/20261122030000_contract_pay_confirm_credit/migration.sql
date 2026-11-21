-- AlterTable
ALTER TABLE "ContractApproval" ADD COLUMN     "disputeMethod" TEXT,
ADD COLUMN     "disputePlace" TEXT,
ADD COLUMN     "dueDiligenceNA" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "dueDiligenceReason" TEXT,
ADD COLUMN     "endDate" DATE,
ADD COLUMN     "guaranteeAmount" DECIMAL(18,2),
ADD COLUMN     "guaranteeRatio" DECIMAL(9,4),
ADD COLUMN     "guaranteeReturn" TEXT,
ADD COLUMN     "guaranteeType" TEXT,
ADD COLUMN     "hasDeposit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "incomeExpense" TEXT NOT NULL DEFAULT 'expense',
ADD COLUMN     "isSupplement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "language" TEXT NOT NULL DEFAULT 'zh',
ADD COLUMN     "manageDeptId" TEXT,
ADD COLUMN     "originalId" TEXT,
ADD COLUMN     "ourCompanyId" TEXT,
ADD COLUMN     "performancePlace" TEXT,
ADD COLUMN     "signedDate" DATE,
ADD COLUMN     "summary" TEXT,
ADD COLUMN     "templateName" TEXT,
ADD COLUMN     "templateUsage" TEXT NOT NULL DEFAULT 'standard';

-- AlterTable
ALTER TABLE "DepositPayment" ADD COLUMN     "bankRef" TEXT,
ADD COLUMN     "paidDate" DATE;

-- AlterTable
ALTER TABLE "FundBill" ADD COLUMN     "bankRef" TEXT,
ADD COLUMN     "paidDate" DATE;

-- AlterTable
ALTER TABLE "LoanBill" ADD COLUMN     "bankRef" TEXT,
ADD COLUMN     "paidDate" DATE;

-- AlterTable
ALTER TABLE "MainContract" ADD COLUMN     "signedDate" DATE;

-- AlterTable
ALTER TABLE "OwnerMeasurement" ADD COLUMN     "confirmedAmount" DECIMAL(18,2),
ADD COLUMN     "confirmedDate" DATE;

-- AlterTable
ALTER TABLE "Partner" ADD COLUMN     "creditNote" TEXT,
ADD COLUMN     "qualificationExpiry" DATE,
ADD COLUMN     "regNo" TEXT,
ADD COLUMN     "riskLevel" TEXT NOT NULL DEFAULT 'normal';

-- AlterTable
ALTER TABLE "PaymentRequest" ADD COLUMN     "bankRef" TEXT,
ADD COLUMN     "paidDate" DATE;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "signedDate" DATE;

-- AlterTable
ALTER TABLE "SalesContract" ADD COLUMN     "endDate" DATE,
ADD COLUMN     "signedDate" DATE;

-- AlterTable
ALTER TABLE "SubContract" ADD COLUMN     "endDate" DATE,
ADD COLUMN     "signedDate" DATE;

-- CreateTable
CREATE TABLE "ContractApprovalLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "partyType" TEXT NOT NULL,
    "partnerId" TEXT,
    "partyName" TEXT,
    "legalStatus" TEXT,
    "creditNote" TEXT,
    "remark" TEXT,

    CONSTRAINT "ContractApprovalLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContractApprovalLine_docId_idx" ON "ContractApprovalLine"("docId");

-- AddForeignKey
ALTER TABLE "ContractApprovalLine" ADD CONSTRAINT "ContractApprovalLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "ContractApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;

