-- AlterTable
ALTER TABLE "Partner" ADD COLUMN     "creditDays" INTEGER,
ADD COLUMN     "creditLimit" DECIMAL(18,2);

-- CreateTable
CREATE TABLE "AiCallLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "kind" TEXT NOT NULL,
    "docType" TEXT,
    "docId" TEXT,
    "model" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL DEFAULT 'primary',
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "ms" INTEGER NOT NULL DEFAULT 0,
    "inChars" INTEGER NOT NULL DEFAULT 0,
    "outChars" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCallLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiCallLog_createdAt_idx" ON "AiCallLog"("createdAt");

-- CreateIndex
CREATE INDEX "AiCallLog_kind_createdAt_idx" ON "AiCallLog"("kind", "createdAt");

