-- AlterTable
ALTER TABLE "FixedAsset" ADD COLUMN     "taxClass" TEXT,
ADD COLUMN     "taxOpeningWdv" DECIMAL(18,2),
ADD COLUMN     "taxOpeningYearsUsed" INTEGER,
ADD COLUMN     "taxVatPaid" TEXT NOT NULL DEFAULT 'unknown';

-- CreateTable
CREATE TABLE "CapitalAllowanceRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "periodFrom" TEXT NOT NULL,
    "periodTo" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "params" JSONB NOT NULL,
    "createdBy" TEXT,
    "finalizedBy" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapitalAllowanceRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxComputation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "adjustments" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "caBroughtForward" DECIMAL(18,2),
    "lossBroughtForward" DECIMAL(18,2),
    "createdBy" TEXT,
    "finalizedBy" TEXT,
    "finalizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxComputation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CapitalAllowanceRun_companyId_fiscalYear_key" ON "CapitalAllowanceRun"("companyId", "fiscalYear");

-- CreateIndex
CREATE UNIQUE INDEX "TaxComputation_companyId_fiscalYear_key" ON "TaxComputation"("companyId", "fiscalYear");
