-- AlterTable
ALTER TABLE "PayrollLine" ADD COLUMN     "absenceDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "otHoliday" DECIMAL(6,2) NOT NULL DEFAULT 0,
ADD COLUMN     "otRestday" DECIMAL(6,2) NOT NULL DEFAULT 0,
ADD COLUMN     "otWeekday" DECIMAL(6,2) NOT NULL DEFAULT 0,
ADD COLUMN     "overtimePay" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "shouldDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
ADD COLUMN     "unpaidDays" DECIMAL(5,1) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AttendanceGroup" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "workStart" TEXT NOT NULL DEFAULT '09:00',
    "workEnd" TEXT NOT NULL DEFAULT '18:00',
    "breakMinutes" INTEGER NOT NULL DEFAULT 60,
    "lateGrace" INTEGER NOT NULL DEFAULT 5,
    "earlyGrace" INTEGER NOT NULL DEFAULT 0,
    "absentAfter" INTEGER NOT NULL DEFAULT 120,
    "workDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "deptIds" TEXT[],
    "userIds" TEXT[],
    "allowWeb" BOOLEAN NOT NULL DEFAULT true,
    "requireLocation" BOOLEAN NOT NULL DEFAULT false,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "radiusM" INTEGER NOT NULL DEFAULT 300,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceHoliday" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "orgId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceHoliday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendancePunch" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "punchAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "deviceSn" TEXT,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "correctionId" TEXT,
    "importBatch" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendancePunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendancePeriod" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT NOT NULL,

    CONSTRAINT "AttendancePeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceMonth" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "groupId" TEXT,
    "shouldDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "actualDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "absentDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "paidLeaveDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "unpaidLeaveDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "tripDays" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "lateCount" INTEGER NOT NULL DEFAULT 0,
    "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    "earlyCount" INTEGER NOT NULL DEFAULT 0,
    "earlyMinutes" INTEGER NOT NULL DEFAULT 0,
    "missingCount" INTEGER NOT NULL DEFAULT 0,
    "otWeekday" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "otRestday" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "otHoliday" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceMonth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceCorrection" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "custom" JSONB,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "punchDate" DATE NOT NULL,
    "punchTime" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OvertimeRequest" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "custom" JSONB,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "otDate" DATE NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "hours" DECIMAL(5,1) NOT NULL,
    "otType" TEXT NOT NULL DEFAULT 'weekday',
    "compensation" TEXT NOT NULL DEFAULT 'pay',
    "reason" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,10) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OvertimeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceGroup_code_key" ON "AttendanceGroup"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceHoliday_orgId_date_key" ON "AttendanceHoliday"("orgId", "date");

-- CreateIndex
CREATE INDEX "AttendancePunch_punchAt_idx" ON "AttendancePunch"("punchAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendancePunch_userId_punchAt_key" ON "AttendancePunch"("userId", "punchAt");

-- CreateIndex
CREATE UNIQUE INDEX "AttendancePeriod_orgId_period_key" ON "AttendancePeriod"("orgId", "period");

-- CreateIndex
CREATE INDEX "AttendanceMonth_orgId_period_idx" ON "AttendanceMonth"("orgId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceMonth_period_userId_key" ON "AttendanceMonth"("period", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceCorrection_docNo_key" ON "AttendanceCorrection"("docNo");

-- CreateIndex
CREATE INDEX "AttendanceCorrection_deptId_docDate_idx" ON "AttendanceCorrection"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "AttendanceCorrection_ownerId_punchDate_idx" ON "AttendanceCorrection"("ownerId", "punchDate");

-- CreateIndex
CREATE UNIQUE INDEX "OvertimeRequest_docNo_key" ON "OvertimeRequest"("docNo");

-- CreateIndex
CREATE INDEX "OvertimeRequest_deptId_docDate_idx" ON "OvertimeRequest"("deptId", "docDate");

-- CreateIndex
CREATE INDEX "OvertimeRequest_ownerId_otDate_idx" ON "OvertimeRequest"("ownerId", "otDate");

-- 考勤(ARCHITECTURE §25):核心通用模块 attendance
-- 1) 存量公司开通 attendance 模块
UPDATE "Org" SET "modules" = array_append("modules", 'attendance')
WHERE "type" = 'company' AND NOT ('attendance' = ANY("modules"));

-- 2) 补权限:能提请假的角色(员工通用申请)加打卡、补卡、加班申请
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY(
  SELECT p FROM unnest(ARRAY['attendance:punch', 'attendance:bk:view', 'attendance:bk:create', 'attendance:jb:view', 'attendance:jb:create']) AS p WHERE NOT (p = ANY("Role"."permissions"))
))
WHERE 'hr:leave:create' = ANY("permissions");

-- 人事类角色(能看全部请假、又有员工管理权限,如内置人事专员)加考勤报表与办理;补卡 / 加班单的数据范围同请假单
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY(
  SELECT p FROM unnest(ARRAY['attendance:report:view', 'attendance:manage']) AS p WHERE NOT (p = ANY("Role"."permissions"))
))
WHERE 'hr:leave:view' = ANY("permissions") AND 'hr:employee:manage' = ANY("permissions")
  AND ("dataScope" <> 'self' OR coalesce("dataScopes"->>'leave_request', 'self') <> 'self');

UPDATE "Role" SET "dataScopes" = "dataScopes" || jsonb_build_object('attendance_correction', "dataScopes"->>'leave_request', 'overtime_request', "dataScopes"->>'leave_request')
WHERE "dataScopes" ? 'leave_request' AND 'attendance:report:view' = ANY("permissions");

UPDATE "Role" SET "permissions" = array_append("permissions", 'attendance:master:manage')
WHERE "code" = 'hr_settings' AND NOT ('attendance:master:manage' = ANY("permissions"));

-- 3) 默认审批流程(没有流程定义的单据不能提交):部门负责人审批;上线后可在「审批流程配置」调整
INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled", "signedCopy")
VALUES ('wfdef_attendance_correction', 'attendance_correction', '补卡审批', 'Punch Correction Approval', '[
  {"key":"leader","nameZh":"部门负责人审批","nameEn":"Department Head","kind":"approve","assignee":{"type":"deptLeader"}}
]'::jsonb, true, 'none')
ON CONFLICT ("docType") DO NOTHING;

INSERT INTO "WfDefinition" ("id", "docType", "nameZh", "nameEn", "steps", "enabled", "signedCopy")
VALUES ('wfdef_overtime_request', 'overtime_request', '加班审批', 'Overtime Approval', '[
  {"key":"leader","nameZh":"部门负责人审批","nameEn":"Department Head","kind":"approve","assignee":{"type":"deptLeader"}}
]'::jsonb, true, 'none')
ON CONFLICT ("docType") DO NOTHING;
