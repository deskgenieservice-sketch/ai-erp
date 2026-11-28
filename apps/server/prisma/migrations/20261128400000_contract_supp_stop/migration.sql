-- CreateTable
CREATE TABLE "ContractSupplement" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "originalId" TEXT NOT NULL,
    "origName" TEXT,
    "origHasAmount" BOOLEAN NOT NULL DEFAULT true,
    "origAmount" DECIMAL(18,2),
    "origSettled" DECIMAL(18,2),
    "origEndDate" DATE,
    "changeType" TEXT NOT NULL DEFAULT 'none',
    "newAmount" DECIMAL(18,2),
    "newEndDate" DATE,
    "reason" TEXT NOT NULL,
    "termChanges" TEXT,
    "signedDate" DATE,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractSupplement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractTermination" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "originalId" TEXT NOT NULL,
    "origName" TEXT,
    "origHasAmount" BOOLEAN NOT NULL DEFAULT true,
    "origAmount" DECIMAL(18,2),
    "origSettled" DECIMAL(18,2),
    "reason" TEXT NOT NULL,
    "stopDate" DATE NOT NULL,
    "diffAmount" DECIMAL(18,2),
    "diffNote" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractTermination_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContractSupplement_docNo_key" ON "ContractSupplement"("docNo");

-- CreateIndex
CREATE INDEX "ContractSupplement_originalId_idx" ON "ContractSupplement"("originalId");

-- CreateIndex
CREATE INDEX "ContractSupplement_deptId_docDate_idx" ON "ContractSupplement"("deptId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "ContractTermination_docNo_key" ON "ContractTermination"("docNo");

-- CreateIndex
CREATE INDEX "ContractTermination_originalId_idx" ON "ContractTermination"("originalId");

-- CreateIndex
CREATE INDEX "ContractTermination_deptId_docDate_idx" ON "ContractTermination"("deptId", "docDate");


-- 审批流程:补充合同同合同审批(含用印、签订、备案);停止合同 = 部门负责人 → 法务审核(综合办公室负责人)→ 财务审核
INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled", "signedCopy")
SELECT 'wf_contract_supplement', 'contract_supplement', '补充合同', 'Supplementary Contract', "steps", true, "signedCopy"
FROM "WfDefinition" WHERE "docType" = 'contract_approval'
ON CONFLICT ("docType") DO NOTHING;
INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled", "signedCopy") VALUES
('wf_contract_termination', 'contract_termination', '停止合同', 'Contract Termination',
 '[{"key":"leader","nameZh":"部门负责人审批","nameEn":"Department Head","assignee":{"type":"deptLeader"}},{"key":"legal","nameZh":"法务审核","nameEn":"Legal Review","assignee":{"type":"deptLeaderOf","value":"OFF"}},{"key":"finance","nameZh":"财务审核","nameEn":"Finance Review","assignee":{"type":"role","value":"finance","mode":"any"}}]'::jsonb,
 true, 'none')
ON CONFLICT ("docType") DO NOTHING;

-- 权限:能发起合同的角色同时能发起补充合同 / 停止合同;能看合同的能看这两类单据
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY['legal:supp:view', 'legal:supp:create', 'legal:stop:view', 'legal:stop:create'])
WHERE 'legal:contract:create' = ANY("permissions") AND NOT ('legal:supp:create' = ANY("permissions"));
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY['legal:supp:view', 'legal:stop:view'])
WHERE 'legal:contract:view' = ANY("permissions") AND NOT ('legal:supp:view' = ANY("permissions"));
