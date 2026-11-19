-- DropIndex
DROP INDEX "Voucher_sourceType_sourceId_bookId_key";

-- AlterTable
ALTER TABLE "VariationOrder" ADD COLUMN     "contractKind" TEXT NOT NULL DEFAULT 'main';

-- AlterTable
ALTER TABLE "Voucher" ADD COLUMN     "reversalOfId" TEXT;

-- CreateTable
CREATE TABLE "Quotation" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "customerId" TEXT NOT NULL,
    "projectId" TEXT,
    "inquiryRef" TEXT,
    "validUntil" DATE,
    "incoterm" TEXT,
    "paymentTerm" TEXT,
    "destPort" TEXT,
    "leadTime" TEXT,
    "costAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "marginRate" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "quoteResult" TEXT NOT NULL DEFAULT 'pending',
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuotationLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "costPrice" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "QuotationLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_docNo_key" ON "Quotation"("docNo");

-- CreateIndex
CREATE INDEX "Quotation_deptId_docDate_idx" ON "Quotation"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "QuotationLine_docId_idx" ON "QuotationLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_reversalOfId_key" ON "Voucher"("reversalOfId");

-- CreateIndex
CREATE INDEX "Voucher_sourceType_sourceId_bookId_idx" ON "Voucher"("sourceType", "sourceId", "bookId");

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationLine" ADD CONSTRAINT "QuotationLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "Voucher"("id") ON DELETE SET NULL ON UPDATE CASCADE;

