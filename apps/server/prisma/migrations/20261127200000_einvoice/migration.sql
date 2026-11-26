-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "einvB2c" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "einvIrn" TEXT,
ADD COLUMN     "einvMessage" TEXT,
ADD COLUMN     "einvPayload" JSONB,
ADD COLUMN     "einvQr" TEXT,
ADD COLUMN     "einvStatus" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN     "einvSubmittedAt" TIMESTAMP(3),
ADD COLUMN     "einvValidatedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "CompanyTaxProfile" ADD COLUMN     "rcNumber" TEXT,
ADD COLUMN     "registeredAddress" TEXT,
ADD COLUMN     "tin" TEXT,
ADD COLUMN     "vatNo" TEXT;

-- CreateIndex
CREATE INDEX "Invoice_einvStatus_idx" ON "Invoice"("einvStatus");
