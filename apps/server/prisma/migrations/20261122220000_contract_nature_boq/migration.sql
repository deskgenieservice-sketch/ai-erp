-- AlterTable
ALTER TABLE "MainContract" ADD COLUMN     "contractNature" TEXT NOT NULL DEFAULT 'business',
ADD COLUMN     "extraColumns" JSONB,
ADD COLUMN     "pricingMode" TEXT NOT NULL DEFAULT 'unit';

-- AlterTable
ALTER TABLE "MainContractLine" ADD COLUMN     "extra" JSONB,
ADD COLUMN     "section" TEXT,
ADD COLUMN     "spec" TEXT;

-- AlterTable
ALTER TABLE "SalesContract" ADD COLUMN     "contractNature" TEXT NOT NULL DEFAULT 'business';

-- AlterTable
ALTER TABLE "SubContract" ADD COLUMN     "contractNature" TEXT NOT NULL DEFAULT 'business',
ADD COLUMN     "extraColumns" JSONB,
ADD COLUMN     "pricingMode" TEXT NOT NULL DEFAULT 'unit';

-- AlterTable
ALTER TABLE "SubContractLine" ADD COLUMN     "extra" JSONB,
ADD COLUMN     "section" TEXT,
ADD COLUMN     "spec" TEXT;

