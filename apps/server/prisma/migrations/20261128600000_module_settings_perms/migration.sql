-- 每个模块一个设置权限(ARCHITECTURE §21 第 2 步):
--   仓库 → 供应链设置 scm:settings;劳务班组 / 机械设备 → 工程设置 eng:settings;门店 / 收款渠道 → 门店设置 store:settings;
--   门店商品上下限 → 零售设置 retail:settings;币种与汇率并入财务设置;工资档案 / 工资参数 → 薪酬设置 payroll:settings。
-- 迁移不让任何人丢权限:原有「基础数据维护」的角色自动获得上述四个模块设置权限,原有「工资管理」的角色自动获得薪酬设置。
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY(
  SELECT p FROM unnest(ARRAY['scm:settings', 'eng:settings', 'store:settings', 'retail:settings']) AS p WHERE NOT (p = ANY("Role"."permissions"))
))
WHERE 'masterdata:manage' = ANY("permissions");

UPDATE "Role" SET "permissions" = array_append("permissions", 'payroll:settings')
WHERE 'payroll:manage' = ANY("permissions") AND NOT ('payroll:settings' = ANY("permissions"));
