-- 数据空间:部门经理、公司领导两个内置角色默认带上查数、数据中心、数据分析(岗位权限推荐据此推荐给部门负责人 / 公司领导;管理员可改)
-- 数据范围沿用角色设置:部门经理 = 本部门及下级,公司领导 = 全部(列表按当前公司)
UPDATE "Role" SET "permissions" = array_cat("permissions", ARRAY(
  SELECT p FROM unnest(ARRAY['ask:use', 'data:center', 'analytics:view']) AS p WHERE NOT (p = ANY("Role"."permissions"))
))
WHERE "code" IN ('dept_manager', 'executive');
