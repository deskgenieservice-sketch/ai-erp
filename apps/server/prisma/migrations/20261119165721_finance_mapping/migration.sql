-- AlterTable
ALTER TABLE "AccountBook" ADD COLUMN     "closedPeriod" TEXT;

-- CreateTable
CREATE TABLE "ExternalMapping" (
    "id" TEXT NOT NULL,
    "system" TEXT NOT NULL DEFAULT 'finance',
    "kind" TEXT NOT NULL,
    "localId" TEXT NOT NULL,
    "externalCode" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExternalMapping_system_kind_localId_key" ON "ExternalMapping"("system", "kind", "localId");

