-- AlterTable
ALTER TABLE "FundBill" ADD COLUMN     "overReason" TEXT;

-- AlterTable
ALTER TABLE "ContractApproval" ADD COLUMN     "businessDocType" TEXT,
ADD COLUMN     "currentAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "financeMode" TEXT,
ADD COLUMN     "financePushedAt" TIMESTAMP(3),
ADD COLUMN     "settledAmount" DECIMAL(18,2) NOT NULL DEFAULT 0;


-- 存量:已审批且涉及金额的合同按类型补推送财务(现行合同额 = 合同额;已收付从 0 起算)
UPDATE "ContractApproval" a SET
  "financeMode" = CASE WHEN t."businessDocType" IS NULL THEN 'direct' ELSE 'business' END,
  "businessDocType" = t."businessDocType",
  "financePushedAt" = a."updatedAt",
  "currentAmount" = a."totalAmount"
FROM "ContractType" t
WHERE t."code" = a."contractTypeCode" AND a."status" = 'approved' AND a."hasAmount" = true AND a."financeMode" IS NULL;
