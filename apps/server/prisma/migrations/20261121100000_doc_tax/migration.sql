-- AlterTable
ALTER TABLE "DeliveryNote" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "DeliveryNoteLine" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxCode" TEXT,
ADD COLUMN     "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "GoodsReceipt" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "GoodsReceiptLine" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxCode" TEXT,
ADD COLUMN     "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "purchaseTaxCode" TEXT,
ADD COLUMN     "salesTaxCode" TEXT;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PurchaseOrderLine" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxCode" TEXT,
ADD COLUMN     "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "QuotationLine" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxCode" TEXT,
ADD COLUMN     "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SalesContract" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxInclusive" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SalesContractLine" ADD COLUMN     "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxCode" TEXT,
ADD COLUMN     "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0;


-- 历史数据回填:旧单据无税,不含税金额 = 金额
UPDATE "Quotation" SET "netAmount" = "totalAmount";
UPDATE "QuotationLine" SET "netAmount" = "amount";
UPDATE "SalesContract" SET "netAmount" = "totalAmount";
UPDATE "SalesContractLine" SET "netAmount" = "amount";
UPDATE "PurchaseOrder" SET "netAmount" = "totalAmount";
UPDATE "PurchaseOrderLine" SET "netAmount" = "amount";
UPDATE "GoodsReceipt" SET "netAmount" = "totalAmount";
UPDATE "GoodsReceiptLine" SET "netAmount" = "amount";
UPDATE "DeliveryNote" SET "netAmount" = "totalAmount";
UPDATE "DeliveryNoteLine" SET "netAmount" = "amount";
