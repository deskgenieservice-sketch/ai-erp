-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "auxContract" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MainContract" ADD COLUMN     "contractCode" TEXT;

-- AlterTable
ALTER TABLE "ProjectSetup" ADD COLUMN     "projectKind" TEXT NOT NULL DEFAULT 'engineering',
ALTER COLUMN "projectCode" DROP NOT NULL;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "contractCode" TEXT;

-- AlterTable
ALTER TABLE "SalesContract" ADD COLUMN     "contractCode" TEXT;

-- AlterTable
ALTER TABLE "SubContract" ADD COLUMN     "contractCode" TEXT;

-- AlterTable
ALTER TABLE "VoucherLine" ADD COLUMN     "contractId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "MainContract_contractCode_key" ON "MainContract"("contractCode");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_contractCode_key" ON "PurchaseOrder"("contractCode");

-- CreateIndex
CREATE UNIQUE INDEX "SalesContract_contractCode_key" ON "SalesContract"("contractCode");

-- CreateIndex
CREATE UNIQUE INDEX "SubContract_contractCode_key" ON "SubContract"("contractCode");

