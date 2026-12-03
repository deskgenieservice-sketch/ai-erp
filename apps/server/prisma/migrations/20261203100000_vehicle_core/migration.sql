-- AlterTable
ALTER TABLE "Equipment" ADD COLUMN     "vehicleId" TEXT;

-- AlterTable
ALTER TABLE "Vehicle" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'transport',
ADD COLUMN     "fixedAssetId" TEXT,
ALTER COLUMN "projectId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "VehicleRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "custom" JSONB,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "category" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "needDriver" BOOLEAN NOT NULL DEFAULT true,
    "passengers" INTEGER,
    "cargo" TEXT,
    "cargoWeight" DECIMAL(18,3),
    "projectId" TEXT,
    "purpose" TEXT NOT NULL,
    "vehicleId" TEXT,
    "driverId" TEXT,
    "dispatchNote" TEXT,
    "startOdometer" DECIMAL(18,1),
    "endOdometer" DECIMAL(18,1),
    "mileage" DECIMAL(18,1),
    "fuelCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "tollCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "returnedAt" TIMESTAMP(3),
    "returnNote" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VehicleRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VehicleRequest_docNo_key" ON "VehicleRequest"("docNo");

-- CreateIndex
CREATE INDEX "VehicleRequest_deptId_docDate_idx" ON "VehicleRequest"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "VehicleRequest_vehicleId_startAt_idx" ON "VehicleRequest"("vehicleId", "startAt");

-- 车辆管理与用车申请(ARCHITECTURE §24):车辆档案 / 证照挪进核心通用模块 vehicle(表不变,只加列)
-- 1) 存量公司开通 vehicle 模块
UPDATE "Org" SET "modules" = array_append("modules", 'vehicle')
WHERE "type" = 'company' AND NOT ('vehicle' = ANY("modules"));

-- 2) 不让任何人丢权限 / 多权限:
--    原有 logistics:master:manage 的角色(运输设置包、车队调度、自定义角色)加车辆设置与看板;
--    员工通用申请(有「员工发起的申请」那组权限的角色)加用车申请;人事行政设置包加车辆设置
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY(
  SELECT p FROM unnest(ARRAY['vehicle:master:manage', 'vehicle:report:view']) AS p WHERE NOT (p = ANY("Role"."permissions"))
))
WHERE 'logistics:master:manage' = ANY("permissions");

UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY(
  SELECT p FROM unnest(ARRAY['vehicle:yc:view', 'vehicle:yc:create']) AS p WHERE NOT (p = ANY("Role"."permissions"))
))
WHERE 'oa:seal:create' = ANY("permissions") AND 'hr:leave:create' = ANY("permissions");

UPDATE "Role" SET "permissions" = array_append("permissions", 'vehicle:master:manage')
WHERE "code" = 'hr_settings' AND NOT ('vehicle:master:manage' = ANY("permissions"));

-- 3) 内置角色:车辆管理员(派车节点的默认处理岗位)
INSERT INTO "Role" ("id", "code", "nameZh", "nameEn", "description", "permissions", "dataScope", "isSystem", "sort") VALUES
('role_vehicle_admin', 'vehicle_admin', '车辆管理员', 'Vehicle Administrator', '派车与还车跟进、车辆档案与证照维护、派车看板与用车统计', ARRAY['vehicle:master:manage', 'vehicle:report:view', 'vehicle:yc:view', 'masterdata:view'], 'self', true, 36)
ON CONFLICT ("code") DO NOTHING;

-- 4) 默认审批流程(没有流程定义的单据不能提交):部门负责人 → 派车(车辆管理员)→ 还车登记(申请人);上线后可在「审批流程配置」调整
INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled", "signedCopy")
VALUES ('wfdef_vehicle_request', 'vehicle_request', '用车申请审批', 'Vehicle Request Approval', '[
  {"key":"leader","nameZh":"部门负责人审批","nameEn":"Department Head","kind":"approve","assignee":{"type":"deptLeader"}},
  {"key":"dispatch","nameZh":"派车","nameEn":"Dispatch","kind":"handle","stage":"dispatch","actionZh":"确认派车","actionEn":"Dispatched","assignee":{"type":"role","value":"vehicle_admin","values":["vehicle_admin"],"mode":"any"}},
  {"key":"return","nameZh":"还车登记","nameEn":"Vehicle Return","kind":"handle","stage":"return","actionZh":"确认还车","actionEn":"Returned","assignee":{"type":"initiator"}}
]'::jsonb, true, 'none')
ON CONFLICT ("docType") DO NOTHING;
