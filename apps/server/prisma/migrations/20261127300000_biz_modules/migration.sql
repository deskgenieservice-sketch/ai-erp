-- 业务模块:Org.modules(行业只作推荐,开关以模块为准,见 src/core/biz-modules.ts)
ALTER TABLE "Org" ADD COLUMN "modules" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- 存量公司:按旧的行业开关口径换算成模块,保证迁移前后可见范围完全一致
--   旧口径:供应链 / 市场 / 工资 / 员工公寓不分行业都可见;门店底座对 零售 / 餐饮 / 酒店 / 运输 开放;
--   零售板块对 零售 / 餐饮 开放;餐饮板块与 BOM 对 餐饮 / 酒店 开放;销售侧(含佣金、出口退税)对 贸易 / 制造 开放
--   行业为空 = 全部开通
UPDATE "Org" o SET "modules" = ARRAY(
  SELECT DISTINCT m FROM unnest(
    ARRAY['scm', 'market', 'payroll', 'dorm']
    || CASE WHEN 'engineering' = ANY(o."industries") THEN ARRAY['eng_project', 'eng_site', 'eng_closeout', 'eng_resources'] ELSE ARRAY[]::TEXT[] END
    || CASE WHEN 'trade' = ANY(o."industries") THEN ARRAY['sales', 'trade_intl'] ELSE ARRAY[]::TEXT[] END
    || CASE WHEN 'manufacturing' = ANY(o."industries") THEN ARRAY['sales', 'trade_intl', 'bom', 'mfg', 'mfg_cost'] ELSE ARRAY[]::TEXT[] END
    || CASE WHEN 'retail' = ANY(o."industries") THEN ARRAY['store', 'retail'] ELSE ARRAY[]::TEXT[] END
    || CASE WHEN 'catering' = ANY(o."industries") THEN ARRAY['store', 'retail', 'catering', 'bom'] ELSE ARRAY[]::TEXT[] END
    || CASE WHEN 'hospitality' = ANY(o."industries") THEN ARRAY['store', 'catering', 'hotel', 'bom'] ELSE ARRAY[]::TEXT[] END
    || CASE WHEN 'logistics' = ANY(o."industries") THEN ARRAY['store', 'logistics'] ELSE ARRAY[]::TEXT[] END
  ) AS m
)
WHERE o."type" = 'company' AND cardinality(o."industries") > 0;

UPDATE "Org" SET "modules" = ARRAY['scm', 'market', 'payroll', 'dorm', 'eng_project', 'eng_site', 'eng_closeout', 'eng_resources',
  'sales', 'trade_intl', 'bom', 'mfg', 'mfg_cost', 'store', 'retail', 'catering', 'hotel', 'logistics']
WHERE "type" = 'company' AND cardinality("industries") = 0;
