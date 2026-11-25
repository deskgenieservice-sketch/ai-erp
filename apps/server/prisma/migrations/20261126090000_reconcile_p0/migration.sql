-- AlterTable
ALTER TABLE "Warehouse" ADD COLUMN     "companyId" TEXT;

-- CreateTable
CREATE TABLE "VoucherFailure" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "docNo" TEXT,
    "companyId" TEXT,
    "message" TEXT NOT NULL,
    "params" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoucherFailure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VoucherFailure_companyId_idx" ON "VoucherFailure"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "VoucherFailure_docType_docId_key" ON "VoucherFailure"("docType", "docId");

