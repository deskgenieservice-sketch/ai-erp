-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "category" TEXT,
ADD COLUMN     "taskId" TEXT;

-- AlterTable
ALTER TABLE "WfInstance" ADD COLUMN     "approvedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "DocEvent" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "docNo" TEXT,
    "event" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amount" DECIMAL(18,2),
    "baseAmount" DECIMAL(18,2),
    "currency" TEXT,
    "deptId" TEXT,
    "userId" TEXT,
    "data" JSONB,

    CONSTRAINT "DocEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocDraft" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT,
    "data" JSONB NOT NULL,
    "missing" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "remindedAt" TIMESTAMP(3),
    "remindCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderLog" (
    "key" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReminderLog_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "DocEvent_docType_event_at_idx" ON "DocEvent"("docType", "event", "at");

-- CreateIndex
CREATE INDEX "DocEvent_docType_docId_idx" ON "DocEvent"("docType", "docId");

-- CreateIndex
CREATE INDEX "DocEvent_event_at_idx" ON "DocEvent"("event", "at");

-- CreateIndex
CREATE INDEX "DocDraft_userId_docType_idx" ON "DocDraft"("userId", "docType");


-- 回填:审批已通过的流程实例记录审批通过时间
UPDATE "WfInstance" SET "approvedAt" = "finishedAt" WHERE status = 'approved' AND "approvedAt" IS NULL;

-- 回填里程碑:历史流程的提交与结束(金额为本位币)
INSERT INTO "DocEvent" (id, "docType", "docId", "docNo", event, at, "baseAmount", "deptId", "userId")
SELECT 'bf_s_' || id, "docType", "docId", "docNo", 'submitted', "createdAt", amount, steps->>'deptId', "initiatorId" FROM "WfInstance";
INSERT INTO "DocEvent" (id, "docType", "docId", "docNo", event, at, "baseAmount", "deptId", "userId")
SELECT 'bf_f_' || id, "docType", "docId", "docNo", status, "finishedAt", amount, steps->>'deptId', "initiatorId"
FROM "WfInstance" WHERE status IN ('approved', 'rejected', 'withdrawn') AND "finishedAt" IS NOT NULL;
