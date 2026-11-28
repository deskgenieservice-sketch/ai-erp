-- 权限分层第 3 步(ARCHITECTURE §21):各模块的设置权限从日常业务角色里拿出来,单独成「设置包」角色;
-- 岗位权限推荐只推荐给该模块部门的负责人 / 主管层级。
-- 迁移不让任何人丢能力:原持有业务角色的人(经岗位或手工)自动获得对应设置包;
-- 要收窄到只有负责人 / 主管,由管理员在「设置 → 岗位权限推荐」确认。

-- 1) 六个设置包
INSERT INTO "Role" ("id", "code", "nameZh", "nameEn", "description", "permissions", "dataScope", "isSystem", "sort") VALUES
('role_finance_settings', 'finance_settings', '财务设置', 'Finance Settings', '设置包:会计科目、资金账户、币种汇率、税码、国家参数、帐套与对接;往来单位 / 物料 / 项目档案维护(推荐给财务部门负责人 / 主管)', ARRAY['finance:settings', 'masterdata:view', 'masterdata:manage'], 'self', true, 30),
('role_hr_settings', 'hr_settings', '人事行政设置', 'HR & Admin Settings', '设置包:工资参数与工资档案、宿舍房间、合同类型与范本、知识库维护(推荐给人事行政部门负责人 / 主管)', ARRAY['payroll:settings', 'dorm:master:manage', 'legal:template:manage', 'kb:manage', 'masterdata:view'], 'self', true, 31),
('role_scm_settings', 'scm_settings', '供应链设置', 'Supply Chain Settings', '设置包:仓库、期初库存导入;往来单位 / 物料 / 项目档案维护(推荐给采购 / 仓储部门负责人 / 主管)', ARRAY['scm:settings', 'masterdata:view', 'masterdata:manage', 'trade:stock:view'], 'self', true, 32),
('role_eng_settings', 'eng_settings', '工程设置', 'Engineering Settings', '设置包:劳务班组、机械设备(推荐给工程项目部门负责人 / 主管)', ARRAY['eng:settings', 'masterdata:view'], 'self', true, 33),
('role_store_settings', 'store_settings', '门店设置', 'Store Settings', '设置包:门店、收款渠道、门店商品上下限、团餐餐标、客房房型(推荐给门店 / 餐饮 / 酒店负责人 / 主管)', ARRAY['store:settings', 'retail:settings', 'catering:master:manage', 'hotel:master:manage', 'masterdata:view'], 'self', true, 34),
('role_fleet_settings', 'fleet_settings', '运输设置', 'Transport Settings', '设置包:车辆、车辆与司机证照、运价(推荐给车队负责人 / 主管)', ARRAY['logistics:master:manage', 'masterdata:view'], 'self', true, 35)
ON CONFLICT ("code") DO NOTHING;

-- 2) 原持有业务角色的人带上对应设置包(先于从业务角色里移除,保证不丢能力)
CREATE TEMP TABLE _pkg (staff text, pkg text);
INSERT INTO _pkg VALUES ('finance', 'finance_settings'), ('hr', 'hr_settings'), ('store_staff', 'store_settings'), ('fleet_staff', 'fleet_settings');

--   岗位带出:岗位默认角色加上设置包,并给在任人员写入
UPDATE "Position" p SET "roleCodes" = array_append(p."roleCodes", k.pkg)
FROM _pkg k WHERE k.staff = ANY(p."roleCodes") AND NOT (k.pkg = ANY(p."roleCodes"));
INSERT INTO "UserRole" ("userId", "roleId", "source")
SELECT DISTINCT up."userId", r."id", 'position'
FROM "UserPosition" up
JOIN "Position" p ON p."id" = up."positionId" AND p."isActive"
JOIN _pkg k ON k.pkg = ANY(p."roleCodes")
JOIN "Role" r ON r."code" = k.pkg
WHERE up."startDate" <= CURRENT_DATE AND (up."endDate" IS NULL OR up."endDate" >= CURRENT_DATE)
ON CONFLICT DO NOTHING;
--   手工分配:同样带上
INSERT INTO "UserRole" ("userId", "roleId", "source")
SELECT DISTINCT ur."userId", r."id", 'manual'
FROM "UserRole" ur
JOIN "Role" s ON s."id" = ur."roleId"
JOIN _pkg k ON k.staff = s."code"
JOIN "Role" r ON r."code" = k.pkg
WHERE ur."source" = 'manual'
ON CONFLICT DO NOTHING;

-- 3) 业务角色里移除设置类权限
UPDATE "Role" SET "permissions" = ARRAY(SELECT p FROM unnest("permissions") p WHERE p NOT IN
  ('finance:settings', 'masterdata:manage', 'scm:settings', 'eng:settings', 'store:settings', 'retail:settings', 'kb:manage', 'payroll:settings'))
WHERE "code" = 'finance';
UPDATE "Role" SET "permissions" = ARRAY(SELECT p FROM unnest("permissions") p WHERE p NOT IN ('payroll:settings', 'dorm:master:manage'))
WHERE "code" = 'hr';
UPDATE "Role" SET "permissions" = ARRAY(SELECT p FROM unnest("permissions") p WHERE p NOT IN ('catering:master:manage', 'hotel:master:manage'))
WHERE "code" = 'store_staff';
UPDATE "Role" SET "permissions" = ARRAY(SELECT p FROM unnest("permissions") p WHERE p NOT IN ('logistics:master:manage'))
WHERE "code" = 'fleet_staff';

DROP TABLE _pkg;
