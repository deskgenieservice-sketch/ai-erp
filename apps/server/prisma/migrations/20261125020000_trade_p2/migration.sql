-- AlterTable
ALTER TABLE "DeliveryNote" ADD COLUMN     "ata" DATE,
ADD COLUMN     "atd" DATE,
ADD COLUMN     "eta" DATE;

-- AlterTable
ALTER TABLE "Item" ADD COLUMN     "refundRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "ata" DATE,
ADD COLUMN     "atd" DATE,
ADD COLUMN     "blNo" TEXT,
ADD COLUMN     "destPort" TEXT,
ADD COLUMN     "eta" DATE,
ADD COLUMN     "etd" DATE,
ADD COLUMN     "vessel" TEXT;

-- AlterTable
ALTER TABLE "SalesContract" ADD COLUMN     "agentId" TEXT,
ADD COLUMN     "commissionBasis" TEXT NOT NULL DEFAULT 'received',
ADD COLUMN     "commissionRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "commissionSettled" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ShipmentEvent" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "node" TEXT NOT NULL,
    "at" DATE NOT NULL,
    "location" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionSettlement" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "agentId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "settledAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommissionSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommissionSettlementLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "salesContractId" TEXT NOT NULL,
    "contractNo" TEXT NOT NULL DEFAULT '',
    "basisAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "commissionRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "commissionDue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "settledBefore" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "CommissionSettlementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportRefund" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "period" TEXT NOT NULL,
    "refundTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "transferOutTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "receivedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportRefundLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "deliveryNo" TEXT NOT NULL DEFAULT '',
    "customsDeclNo" TEXT NOT NULL DEFAULT '',
    "itemId" TEXT NOT NULL,
    "shipQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "costBase" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "vatRate" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "refundRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "refundAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "transferOut" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "ExportRefundLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShipmentEvent_docType_docId_idx" ON "ShipmentEvent"("docType", "docId");

-- CreateIndex
CREATE UNIQUE INDEX "CommissionSettlement_docNo_key" ON "CommissionSettlement"("docNo");

-- CreateIndex
CREATE INDEX "CommissionSettlement_deptId_docDate_idx" ON "CommissionSettlement"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "CommissionSettlement_agentId_period_idx" ON "CommissionSettlement"("agentId", "period");

-- CreateIndex
CREATE INDEX "CommissionSettlementLine_docId_idx" ON "CommissionSettlementLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "ExportRefund_docNo_key" ON "ExportRefund"("docNo");

-- CreateIndex
CREATE INDEX "ExportRefund_deptId_docDate_idx" ON "ExportRefund"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "ExportRefund_period_idx" ON "ExportRefund"("period");

-- CreateIndex
CREATE INDEX "ExportRefundLine_docId_idx" ON "ExportRefundLine"("docId");

-- CreateIndex
CREATE INDEX "ExportRefundLine_deliveryId_idx" ON "ExportRefundLine"("deliveryId");

-- AddForeignKey
ALTER TABLE "CommissionSettlementLine" ADD CONSTRAINT "CommissionSettlementLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "CommissionSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportRefundLine" ADD CONSTRAINT "ExportRefundLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "ExportRefund"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 出口退税凭证用科目;现有库补三条,已有则跳过(种子科目表同步新增)
INSERT INTO "Account" ("id", "code", "nameZh", "nameEn", "category", "direction", "isLeaf", "parentCode", "sort", "updatedAt")
VALUES
  (gen_random_uuid()::text, '1221.04', '其他应收款-应收出口退税', 'Export VAT refund receivable', 'asset', 'debit', true, '1221', 0, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, '2221.05', '应交税费-应交增值税(出口退税)', 'VAT - export refund', 'liability', 'credit', true, '2221', 0, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, '2221.03', '应交税费-应交增值税(进项税额转出)', 'VAT - input tax transferred out', 'liability', 'credit', true, '2221', 0, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
