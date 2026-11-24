-- 出差申请单(境内 / 当地出差);差旅费报销关联出差依据(境内 → 出差申请,境外 → 因公出国(境)审批)
-- AlterTable
ALTER TABLE "TravelClaim" ADD COLUMN     "businessTripId" TEXT,
ADD COLUMN     "overseasTripId" TEXT;

-- CreateTable
CREATE TABLE "BusinessTrip" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "fromPlace" TEXT NOT NULL,
    "toPlace" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "tripDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "vehicle" TEXT,
    "projectId" TEXT,
    "companions" TEXT,
    "handoverId" TEXT,
    "purpose" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessTrip_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BusinessTrip_docNo_key" ON "BusinessTrip"("docNo");

-- CreateIndex
CREATE INDEX "BusinessTrip_deptId_docDate_idx" ON "BusinessTrip"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "BusinessTrip_ownerId_idx" ON "BusinessTrip"("ownerId");


-- 默认审批流程(没有流程定义的单据不能提交):部门负责人 →(出差超过 5 天)总经理 → 返回后申请人销差;上线后可在「审批流程配置」调整
INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled", "signedCopy")
VALUES ('wfdef_business_trip', 'business_trip', '出差申请审批', 'Business Trip Approval', '[
  {"key":"leader","nameZh":"部门负责人审批","nameEn":"Department Head","kind":"approve","assignee":{"type":"deptLeader"}},
  {"key":"ceo","nameZh":"总经理审批","nameEn":"General Manager","kind":"approve","assignee":{"type":"role","value":"executive","values":["executive"],"mode":"any"},"condition":{"field":"tripDays","op":">","value":5}},
  {"key":"trip_back","nameZh":"返回销差","nameEn":"Trip Closure","kind":"handle","stage":"trip_back","actionZh":"确认返回","actionEn":"Returned","assignee":{"type":"initiator"}}
]'::jsonb, true, 'none')
ON CONFLICT ("docType") DO NOTHING;

-- 权限:能办因公出国(境)的角色同时能办出差申请;人事专员对出差申请的数据范围与出国一致
UPDATE "Role" SET "permissions" = array_append("permissions", 'hr:btrip:view') WHERE 'hr:trip:view' = ANY("permissions") AND NOT 'hr:btrip:view' = ANY("permissions");
UPDATE "Role" SET "permissions" = array_append("permissions", 'hr:btrip:create') WHERE 'hr:trip:create' = ANY("permissions") AND NOT 'hr:btrip:create' = ANY("permissions");
UPDATE "Role" SET "dataScopes" = jsonb_set("dataScopes"::jsonb, '{business_trip}', "dataScopes"::jsonb -> 'overseas_trip') WHERE "dataScopes" IS NOT NULL AND ("dataScopes"::jsonb) ? 'overseas_trip';
