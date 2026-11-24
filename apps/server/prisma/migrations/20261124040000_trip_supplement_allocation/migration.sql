-- 出差 / 出国补充申请(关联原申请,同一件事预算合计);差旅报销费用摊销(按项目 / 科目)
-- AlterTable
ALTER TABLE "BusinessTrip" ADD COLUMN     "isSupplement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parentTripId" TEXT;

-- AlterTable
ALTER TABLE "OverseasTrip" ADD COLUMN     "isSupplement" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parentTripId" TEXT;

-- AlterTable
ALTER TABLE "TravelClaim" ADD COLUMN     "allocations" JSONB NOT NULL DEFAULT '[]';


-- 按原申请查补充申请
CREATE INDEX IF NOT EXISTS "BusinessTrip_parentTripId_idx" ON "BusinessTrip"("parentTripId");
CREATE INDEX IF NOT EXISTS "OverseasTrip_parentTripId_idx" ON "OverseasTrip"("parentTripId");

-- 已有差旅报销:按表头的项目 / 科目回填一行摊销(金额 = 报销合计),与原来的记账口径一致
UPDATE "TravelClaim"
SET "allocations" = jsonb_build_array(jsonb_build_object('projectId', "projectId", 'accountCode', "accountCode", 'amount', "totalAmount"::float8, 'remark', NULL))
WHERE "allocations" = '[]'::jsonb;
