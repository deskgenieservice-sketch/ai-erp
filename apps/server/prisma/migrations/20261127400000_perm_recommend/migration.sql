-- 岗位权限推荐:部门职能、岗位职责 / 层级(见 src/modules/iam/perm-recommend.ts)
ALTER TABLE "Org" ADD COLUMN "function" TEXT;
ALTER TABLE "Position" ADD COLUMN "duty" TEXT;
ALTER TABLE "Position" ADD COLUMN "level" TEXT;

-- 新系统角色:采购员(与 seed.ts 一致;普通员工权限 + 采购类单据,下单与验收分离)
INSERT INTO "Role" ("id", "code", "nameZh", "nameEn", "description", "permissions", "dataScope", "dataScopes", "customDeptIds", "fieldPerms", "isSystem", "sort")
SELECT 'role_purchaser', 'purchaser', '采购员', 'Buyer', '采购申请、询价、采购订单、采购退货、到岸费用;查看入库与库存(下单与验收分离)',
  ARRAY(SELECT DISTINCT unnest(e."permissions" || ARRAY[
    'trade:pq:view', 'trade:pq:create', 'trade:rq:view', 'trade:rq:create', 'trade:po:view', 'trade:po:create',
    'trade:pt:view', 'trade:pt:create', 'trade:lc:view', 'trade:lc:create', 'trade:gr:view', 'trade:stock:view', 'masterdata:view'])),
  'self', '{}', ARRAY[]::TEXT[], '{}', true, 22
FROM "Role" e WHERE e."code" = 'employee'
ON CONFLICT ("code") DO NOTHING;
