-- AlterTable
ALTER TABLE "ContractApproval" ADD COLUMN     "contractTypeCode" TEXT,
ADD COLUMN     "hasAmount" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "templateId" TEXT;

-- CreateTable
CREATE TABLE "ContractType" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "module" TEXT,
    "hasAmount" BOOLEAN NOT NULL DEFAULT true,
    "profile" TEXT NOT NULL DEFAULT 'general',
    "businessDocType" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractTemplate" (
    "id" TEXT NOT NULL,
    "contractTypeCode" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT,
    "language" TEXT NOT NULL DEFAULT 'zh',
    "version" TEXT NOT NULL DEFAULT 'v1.0',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "effectiveDate" DATE,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContractType_code_key" ON "ContractType"("code");

-- CreateIndex
CREATE INDEX "ContractTemplate_contractTypeCode_status_idx" ON "ContractTemplate"("contractTypeCode", "status");


-- 预置合同类型(宁全勿缺;以后在「合同类型」基础资料里增删)。module 为空 = 通用类型
INSERT INTO "ContractType" ("id", "code", "nameZh", "nameEn", "category", "module", "hasAmount", "profile", "businessDocType", "sort", "updatedAt") VALUES
  ('ct_construction_main', 'construction_main', '施工总承包合同(工程主合同)', 'Main Construction Contract', 'income', 'eng_project', true, 'construction', 'main_contract', 10, CURRENT_TIMESTAMP),
  ('ct_sales', 'sales', '销售合同', 'Sales Contract', 'income', 'sales', true, 'sales', 'sales_contract', 20, CURRENT_TIMESTAMP),
  ('ct_export_sales', 'export_sales', '出口合同', 'Export Contract', 'income', 'trade_intl', true, 'sales', 'sales_contract', 30, CURRENT_TIMESTAMP),
  ('ct_service_out', 'service_out', '服务合同(收入)', 'Service Contract (Income)', 'income', NULL, true, 'service', NULL, 40, CURRENT_TIMESTAMP),
  ('ct_lease_out', 'lease_out', '租赁合同(出租)', 'Lease (as Lessor)', 'income', NULL, true, 'lease', NULL, 50, CURRENT_TIMESTAMP),
  ('ct_subcontract', 'subcontract', '施工分包合同', 'Construction Subcontract', 'expense', 'eng_project', true, 'construction', 'sub_contract', 110, CURRENT_TIMESTAMP),
  ('ct_labor_subcontract', 'labor_subcontract', '劳务分包合同', 'Labour Subcontract', 'expense', 'eng_project', true, 'labor', NULL, 120, CURRENT_TIMESTAMP),
  ('ct_purchase', 'purchase', '采购合同', 'Purchase Contract', 'expense', 'scm', true, 'purchase', 'purchase_order', 130, CURRENT_TIMESTAMP),
  ('ct_equipment_lease', 'equipment_lease', '设备租赁合同(承租)', 'Equipment Lease (as Lessee)', 'expense', NULL, true, 'lease', NULL, 140, CURRENT_TIMESTAMP),
  ('ct_property_lease', 'property_lease', '房屋租赁合同(承租)', 'Property Lease (as Lessee)', 'expense', NULL, true, 'lease', NULL, 150, CURRENT_TIMESTAMP),
  ('ct_service_in', 'service_in', '技术服务 / 咨询合同', 'Service / Consulting Contract', 'expense', NULL, true, 'service', NULL, 160, CURRENT_TIMESTAMP),
  ('ct_logistics', 'logistics', '运输物流合同', 'Transport & Logistics Contract', 'expense', NULL, true, 'service', NULL, 170, CURRENT_TIMESTAMP),
  ('ct_employment', 'employment', '劳动 / 劳务用工合同', 'Employment / Labour Contract', 'expense', NULL, true, 'labor', NULL, 180, CURRENT_TIMESTAMP),
  ('ct_framework', 'framework', '框架协议', 'Framework Agreement', 'none', NULL, false, 'general', NULL, 210, CURRENT_TIMESTAMP),
  ('ct_cooperation', 'cooperation', '合作协议', 'Cooperation Agreement', 'none', NULL, false, 'general', NULL, 220, CURRENT_TIMESTAMP),
  ('ct_nda', 'nda', '保密协议', 'Non-disclosure Agreement', 'none', NULL, false, 'general', NULL, 230, CURRENT_TIMESTAMP),
  ('ct_mou', 'mou', '备忘录 / 意向书', 'MOU / Letter of Intent', 'none', NULL, false, 'general', NULL, 240, CURRENT_TIMESTAMP),
  ('ct_other', 'other', '其他合同', 'Other Contract', 'expense', NULL, true, 'general', NULL, 300, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- 存量合同审批单:旧类型值 → 新类型编码;无金额的收支类型 → 不涉及金额
UPDATE "ContractApproval" SET
  "contractTypeCode" = CASE "contractType"
    WHEN 'lease' THEN CASE WHEN "incomeExpense" = 'income' THEN 'lease_out' ELSE 'property_lease' END
    WHEN 'service' THEN CASE WHEN "incomeExpense" = 'income' THEN 'service_out' ELSE 'service_in' END
    WHEN 'consulting' THEN 'service_in'
    WHEN 'framework' THEN 'framework'
    WHEN 'purchase' THEN 'purchase'
    WHEN 'cooperation' THEN 'cooperation'
    WHEN 'employment' THEN 'employment'
    ELSE 'other' END,
  "hasAmount" = ("incomeExpense" <> 'none')
WHERE "contractTypeCode" IS NULL;
