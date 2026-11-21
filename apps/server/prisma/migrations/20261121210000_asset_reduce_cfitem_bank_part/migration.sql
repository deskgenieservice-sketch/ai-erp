-- AlterTable
ALTER TABLE "AssetChange" ADD COLUMN     "impairmentReversal" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "reduceCostBase" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "DepositPayment" ADD COLUMN     "bankAccountId" TEXT;

-- AlterTable
ALTER TABLE "LoanBill" ADD COLUMN     "bankAccountId" TEXT;

-- AlterTable
ALTER TABLE "MaterialIssueLine" ADD COLUMN     "part" TEXT;

-- AlterTable
ALTER TABLE "MaterialPlanLine" ADD COLUMN     "part" TEXT;

-- AlterTable
ALTER TABLE "PaymentRequest" ADD COLUMN     "bankAccountId" TEXT;

-- AlterTable
ALTER TABLE "VoucherLine" ADD COLUMN     "cashFlowItem" TEXT;

