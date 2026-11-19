-- AlterTable
ALTER TABLE "ExpenseClaimLine" ADD COLUMN     "invoiceNo" TEXT;

-- CreateIndex
CREATE INDEX "ExpenseClaimLine_invoiceNo_idx" ON "ExpenseClaimLine"("invoiceNo");

