-- CreateTable
CREATE TABLE "DocCompare" (
    "id" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "aAttachmentId" TEXT NOT NULL,
    "bAttachmentId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "similarity" DECIMAL(6,2),
    "stats" JSONB,
    "diffs" JSONB,
    "reportAttachmentId" TEXT,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocCompare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocCompare_docType_docId_idx" ON "DocCompare"("docType", "docId");

