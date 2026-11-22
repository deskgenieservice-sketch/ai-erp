-- AlterTable
ALTER TABLE "AccountBook" ADD COLUMN     "companyId" TEXT;

-- AlterTable
ALTER TABLE "Org" ADD COLUMN     "industries" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "UserPosition" ADD COLUMN     "endDate" DATE;

-- CreateTable
CREATE TABLE "PermRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "appCode" TEXT,
    "appName" TEXT,
    "positionId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3),
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PermRequest_docNo_key" ON "PermRequest"("docNo");

-- CreateIndex
CREATE INDEX "PermRequest_deptId_docDate_idx" ON "PermRequest"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "PermRequest_ownerId_idx" ON "PermRequest"("ownerId");

-- CreateIndex
CREATE INDEX "AccountBook_companyId_idx" ON "AccountBook"("companyId");

-- AddForeignKey
ALTER TABLE "AccountBook" ADD CONSTRAINT "AccountBook_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Org"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------- 数据初始化 ----------------
-- 已有公司:默认开通工程 + 贸易(现有业务)
UPDATE "Org" SET "industries" = ARRAY['engineering','trade'] WHERE "type" = 'company' AND cardinality("industries") = 0;

-- 已有帐套归属到第一家公司(项目帐套随上级)
UPDATE "AccountBook" SET "companyId" = (SELECT "id" FROM "Org" WHERE "type" = 'company' ORDER BY "sort", "code" LIMIT 1) WHERE "companyId" IS NULL;

-- 能填本人单据的角色都可以提交权限申请
UPDATE "Role" SET "permissions" = "permissions" || ARRAY['iam:permreq:view','iam:permreq:create']
WHERE 'expense:claim:create' = ANY("permissions") AND NOT ('iam:permreq:create' = ANY("permissions"));

-- 权限申请审批流:部门负责人 → 安全管理员
INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled")
VALUES ('wf_perm_request', 'perm_request', '权限申请审批', 'Access Request Approval',
  '[{"key":"leader","nameZh":"部门负责人审批","nameEn":"Department Head","assignee":{"type":"deptLeader"}},{"key":"secadmin","nameZh":"安全管理员审批","nameEn":"Security Administrator","assignee":{"type":"role","value":"secadmin","mode":"any"}}]'::jsonb,
  true)
ON CONFLICT ("docType") DO NOTHING;
