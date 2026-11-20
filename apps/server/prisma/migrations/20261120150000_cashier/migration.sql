-- AlterTable
ALTER TABLE "FundBill" ADD COLUMN     "bankAccountId" TEXT;

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'bank',
    "bankName" TEXT,
    "accountNo" TEXT,
    "currency" TEXT NOT NULL,
    "glAccountCode" TEXT NOT NULL,
    "recStartDate" DATE,
    "stmtOpening" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankStatementLine" (
    "id" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "txnDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "summary" TEXT,
    "counterparty" TEXT,
    "refNo" TEXT,
    "balance" DECIMAL(18,2),
    "fingerprint" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "matchId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankRecMatch" (
    "id" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankRecMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankRecJournal" (
    "voucherLineId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,

    CONSTRAINT "BankRecJournal_pkey" PRIMARY KEY ("voucherLineId")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankAccount_code_key" ON "BankAccount"("code");

-- CreateIndex
CREATE UNIQUE INDEX "BankAccount_glAccountCode_currency_key" ON "BankAccount"("glAccountCode", "currency");

-- CreateIndex
CREATE INDEX "BankStatementLine_bankAccountId_txnDate_idx" ON "BankStatementLine"("bankAccountId", "txnDate");

-- CreateIndex
CREATE UNIQUE INDEX "BankStatementLine_bankAccountId_fingerprint_key" ON "BankStatementLine"("bankAccountId", "fingerprint");

-- CreateIndex
CREATE INDEX "BankRecMatch_bankAccountId_idx" ON "BankRecMatch"("bankAccountId");

-- CreateIndex
CREATE INDEX "BankRecJournal_matchId_idx" ON "BankRecJournal"("matchId");

-- AddForeignKey
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "BankRecMatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankRecMatch" ADD CONSTRAINT "BankRecMatch_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankRecJournal" ADD CONSTRAINT "BankRecJournal_voucherLineId_fkey" FOREIGN KEY ("voucherLineId") REFERENCES "VoucherLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankRecJournal" ADD CONSTRAINT "BankRecJournal_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "BankRecMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

