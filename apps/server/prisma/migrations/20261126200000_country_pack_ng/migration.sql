-- CreateTable
CREATE TABLE "CountryParam" (
    "id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "source" TEXT,
    "note" TEXT,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CountryParam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyTaxProfile" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "vatRegistered" TEXT NOT NULL DEFAULT 'auto',
    "smallCompany" TEXT NOT NULL DEFAULT 'auto',
    "professionalServices" BOOLEAN NOT NULL DEFAULT false,
    "einvoiceTier" TEXT NOT NULL DEFAULT 'auto',
    "minEtr" TEXT NOT NULL DEFAULT 'auto',
    "turnoverOverride" DECIMAL(18,2),
    "fixedAssetsOverride" DECIMAL(18,2),
    "note" TEXT,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyTaxProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxFiling" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "filedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "filedBy" TEXT,
    "reference" TEXT,
    "note" TEXT,

    CONSTRAINT "TaxFiling_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CountryParam_country_key_key" ON "CountryParam"("country", "key");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyTaxProfile_companyId_key" ON "CompanyTaxProfile"("companyId");

-- CreateIndex
CREATE INDEX "TaxFiling_companyId_idx" ON "TaxFiling"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "TaxFiling_companyId_item_period_key" ON "TaxFiling"("companyId", "item", "period");


-- 尼日利亚预提税(WHT)税码按 2024 年预提税条例校正(2025-01-01 起):
--   货物 / 其他服务 / 主要建造 2%,咨询 / 专业 / 管理 5%,股息 / 利息 / 租金 / 特许权 10%;非居民另有 5%(其他服务 / 主要建造)与 10%(咨询 / 专业)
-- 已有税码不删除:5% / 10% 补生效日并改名,旧的 2.5% 码设失效日(历史单据与凭证仍引用);全部幂等,重复执行无副作用
UPDATE "TaxCode" SET "effectiveFrom" = DATE '2025-01-01', "nameZh" = 'WHT 代扣 5%(咨询 / 专业 / 管理服务)', "nameEn" = 'WHT deducted 5% (consultancy / professional / management)', "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'NG-WHT5-PAY' AND "effectiveFrom" IS NULL;
UPDATE "TaxCode" SET "effectiveFrom" = DATE '2025-01-01', "nameZh" = 'WHT 代扣 10%(股息 / 利息 / 租金 / 特许权)', "nameEn" = 'WHT deducted 10% (dividends / interest / rent / royalties)', "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'NG-WHT10-PAY' AND "effectiveFrom" IS NULL;
UPDATE "TaxCode" SET "effectiveFrom" = DATE '2025-01-01', "nameZh" = 'WHT 被扣缴 5%(咨询 / 专业 / 管理服务)', "nameEn" = 'WHT credit 5% (consultancy / professional / management)', "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'NG-WHT5-REC' AND "effectiveFrom" IS NULL;
UPDATE "TaxCode" SET "effectiveFrom" = DATE '2025-01-01', "nameZh" = 'WHT 被扣缴 10%(股息 / 利息 / 租金 / 特许权)', "nameEn" = 'WHT credit 10% (dividends / interest / rent / royalties)', "updatedAt" = CURRENT_TIMESTAMP WHERE "code" = 'NG-WHT10-REC' AND "effectiveFrom" IS NULL;
UPDATE "TaxCode" SET "effectiveTo" = DATE '2024-12-31', "updatedAt" = CURRENT_TIMESTAMP WHERE "code" IN ('NG-WHT2.5-PAY', 'NG-WHT2.5-REC') AND "effectiveTo" IS NULL;

INSERT INTO "TaxCode" ("id", "code", "nameZh", "nameEn", "jurisdiction", "kind", "rate", "glAccountCode", "effectiveFrom", "isActive", "sort", "remark", "updatedAt") VALUES
  (gen_random_uuid()::text, 'NG-WHT2-PAY', 'WHT 代扣 2%(货物 / 其他服务 / 主要建造)', 'WHT deducted 2% (goods / other services / major construction)', 'NG', 'wht_payable', 2, '2221.13', DATE '2025-01-01', true, 20, '2024 年预提税条例', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'NG-WHT5NR-PAY', 'WHT 代扣 5%(非居民:其他服务 / 主要建造)', 'WHT deducted 5% (non-resident: other services / major construction)', 'NG', 'wht_payable', 5, '2221.13', DATE '2025-01-01', true, 21, '2024 年预提税条例,非居民', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'NG-WHT10NR-PAY', 'WHT 代扣 10%(非居民:咨询 / 专业)', 'WHT deducted 10% (non-resident: consultancy / professional)', 'NG', 'wht_payable', 10, '2221.13', DATE '2025-01-01', true, 22, '2024 年预提税条例,非居民', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'NG-WHT2-REC', 'WHT 被扣缴 2%(货物 / 其他服务 / 主要建造)', 'WHT credit 2% (goods / other services / major construction)', 'NG', 'wht_receivable', 2, '1221.03', DATE '2025-01-01', true, 23, '2024 年预提税条例', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
