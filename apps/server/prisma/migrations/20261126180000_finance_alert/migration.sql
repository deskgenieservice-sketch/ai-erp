-- CreateTable
CREATE TABLE "FinanceAlert" (
    "id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "companyId" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT,
    "data" JSONB,
    "docType" TEXT,
    "docId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "handledBy" TEXT,
    "handledAt" TIMESTAMP(3),
    "note" TEXT,

    CONSTRAINT "FinanceAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceAlert_status_level_idx" ON "FinanceAlert"("status", "level");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceAlert_rule_key_key" ON "FinanceAlert"("rule", "key");

