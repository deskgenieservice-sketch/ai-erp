-- DropIndex
DROP INDEX "BusinessTrip_parentTripId_idx";

-- DropIndex
DROP INDEX "ExchangeRate_currency_effectiveDate_key";

-- DropIndex
DROP INDEX "OverseasTrip_parentTripId_idx";

-- AlterTable
ALTER TABLE "AccountBook" ADD COLUMN     "baseCurrency" TEXT,
ADD COLUMN     "entityType" TEXT NOT NULL DEFAULT 'legal',
ADD COLUMN     "fiscalStartMonth" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "gaap" TEXT NOT NULL DEFAULT 'CAS',
ADD COLUMN     "jurisdiction" TEXT,
ADD COLUMN     "localChart" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "basis" TEXT;

-- AlterTable
ALTER TABLE "ExchangeRate" ADD COLUMN     "quoteCurrency" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Org" ADD COLUMN     "country" TEXT;

-- AlterTable
ALTER TABLE "TaxCode" ADD COLUMN     "effectiveFrom" DATE,
ADD COLUMN     "effectiveTo" DATE;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'human';

-- CreateTable
CREATE TABLE "AccountMap" (
    "id" TEXT NOT NULL,
    "chart" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "localCode" TEXT NOT NULL,
    "localName" TEXT NOT NULL,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountMap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountMap_chart_localCode_idx" ON "AccountMap"("chart", "localCode");

-- CreateIndex
CREATE UNIQUE INDEX "AccountMap_chart_accountCode_key" ON "AccountMap"("chart", "accountCode");

-- CreateIndex
CREATE UNIQUE INDEX "ExchangeRate_currency_quoteCurrency_effectiveDate_key" ON "ExchangeRate"("currency", "quoteCurrency", "effectiveDate");

