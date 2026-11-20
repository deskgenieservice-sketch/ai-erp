-- CreateTable
CREATE TABLE "ArApSettlement" (
    "id" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "dim" TEXT NOT NULL,
    "dimValue" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ArApSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArApSettlementLine" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "voucherLineId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "ArApSettlementLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ArApSettlement_accountCode_dimValue_idx" ON "ArApSettlement"("accountCode", "dimValue");

-- CreateIndex
CREATE INDEX "ArApSettlementLine_voucherLineId_idx" ON "ArApSettlementLine"("voucherLineId");

-- CreateIndex
CREATE INDEX "ArApSettlementLine_settlementId_idx" ON "ArApSettlementLine"("settlementId");

-- AddForeignKey
ALTER TABLE "ArApSettlementLine" ADD CONSTRAINT "ArApSettlementLine_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "ArApSettlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArApSettlementLine" ADD CONSTRAINT "ArApSettlementLine_voucherLineId_fkey" FOREIGN KEY ("voucherLineId") REFERENCES "VoucherLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

