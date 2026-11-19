-- DropIndex
DROP INDEX "Voucher_sourceType_sourceId_key";

-- DropIndex
DROP INDEX "Voucher_status_period_idx";

-- AlterTable
ALTER TABLE "ProjectSetup" ADD COLUMN     "independentBook" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Voucher" ADD COLUMN     "bookId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "AccountBook" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "projectId" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "parentId" TEXT,
    "externalCode" TEXT,
    "startPeriod" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountBook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountBook_code_key" ON "AccountBook"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AccountBook_projectId_key" ON "AccountBook"("projectId");

-- CreateIndex
CREATE INDEX "Voucher_bookId_status_period_idx" ON "Voucher"("bookId", "status", "period");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_sourceType_sourceId_bookId_key" ON "Voucher"("sourceType", "sourceId", "bookId");

-- AddForeignKey
ALTER TABLE "AccountBook" ADD CONSTRAINT "AccountBook_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "AccountBook"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "AccountBook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

