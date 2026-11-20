-- AlterTable
ALTER TABLE "FundBill" ADD COLUMN     "whtAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "whtCode" TEXT;

-- AlterTable
ALTER TABLE "VoucherLine" ADD COLUMN     "taxBase" DECIMAL(18,2),
ADD COLUMN     "taxCode" TEXT;

-- CreateTable
CREATE TABLE "TaxCode" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rate" DECIMAL(6,3) NOT NULL,
    "glAccountCode" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaxCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaxCode_code_key" ON "TaxCode"("code");

