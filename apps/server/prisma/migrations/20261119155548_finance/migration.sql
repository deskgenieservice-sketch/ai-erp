-- AlterTable
ALTER TABLE "ExpenseSubject" ADD COLUMN     "accountCode" TEXT;

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "parentCode" TEXT,
    "category" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "isLeaf" BOOLEAN NOT NULL DEFAULT true,
    "auxDept" BOOLEAN NOT NULL DEFAULT false,
    "auxProject" BOOLEAN NOT NULL DEFAULT false,
    "auxPartner" BOOLEAN NOT NULL DEFAULT false,
    "auxEmployee" BOOLEAN NOT NULL DEFAULT false,
    "externalCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Voucher" (
    "id" TEXT NOT NULL,
    "voucherNo" TEXT NOT NULL,
    "voucherDate" DATE NOT NULL,
    "period" TEXT NOT NULL,
    "word" TEXT NOT NULL DEFAULT '记',
    "summary" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceNo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "totalDebit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalCredit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "attachments" INTEGER NOT NULL DEFAULT 0,
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "pushedAt" TIMESTAMP(3),
    "externalId" TEXT,
    "pushError" TEXT,
    "pushCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Voucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoucherLine" (
    "id" TEXT NOT NULL,
    "voucherId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "rate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "origAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "deptId" TEXT,
    "projectId" TEXT,
    "partnerId" TEXT,
    "employeeId" TEXT,

    CONSTRAINT "VoucherLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanBill" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "purpose" TEXT NOT NULL,
    "projectId" TEXT,
    "repayDate" DATE,
    "offsetAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoanBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TravelClaim" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "tripReason" TEXT NOT NULL,
    "projectId" TEXT,
    "tripType" TEXT,
    "loanId" TEXT,
    "loanOffset" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "attachments" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TravelClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TravelClaimLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "travelerId" TEXT NOT NULL,
    "departDate" DATE NOT NULL,
    "arriveDate" DATE NOT NULL,
    "fromPlace" TEXT NOT NULL,
    "toPlace" TEXT NOT NULL,
    "vehicle" TEXT,
    "transportFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "hotelFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "allowanceDays" DECIMAL(8,1) NOT NULL DEFAULT 0,
    "allowanceRate" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "allowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "qty" DECIMAL(18,3) NOT NULL DEFAULT 1,
    "price" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "TravelClaimLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_code_key" ON "Account"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_voucherNo_key" ON "Voucher"("voucherNo");

-- CreateIndex
CREATE INDEX "Voucher_status_period_idx" ON "Voucher"("status", "period");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_sourceType_sourceId_key" ON "Voucher"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "VoucherLine_voucherId_idx" ON "VoucherLine"("voucherId");

-- CreateIndex
CREATE UNIQUE INDEX "LoanBill_docNo_key" ON "LoanBill"("docNo");

-- CreateIndex
CREATE UNIQUE INDEX "TravelClaim_docNo_key" ON "TravelClaim"("docNo");

-- CreateIndex
CREATE INDEX "TravelClaimLine_docId_idx" ON "TravelClaimLine"("docId");

-- AddForeignKey
ALTER TABLE "VoucherLine" ADD CONSTRAINT "VoucherLine_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanBill" ADD CONSTRAINT "LoanBill_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TravelClaim" ADD CONSTRAINT "TravelClaim_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TravelClaimLine" ADD CONSTRAINT "TravelClaimLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "TravelClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE;
