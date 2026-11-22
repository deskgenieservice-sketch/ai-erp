-- AlterTable
ALTER TABLE "MainContract" ADD COLUMN     "advanceBond" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "advanceBondAmount" DECIMAL(18,2),
ADD COLUMN     "performanceBond" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "performanceBondAmount" DECIMAL(18,2),
ADD COLUMN     "retentionBond" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "retentionBondAmount" DECIMAL(18,2);

