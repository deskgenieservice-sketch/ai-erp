-- 报销 / 业务支付的费用科目改为直接引用会计科目,取消独立的「费用科目」主数据
-- 1. 会计科目加「可报销」标志;原费用科目映射到的会计科目默认可报销
ALTER TABLE "Account" ADD COLUMN "reimbursable" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Account" a SET "reimbursable" = true
  WHERE EXISTS (SELECT 1 FROM "ExpenseSubject" s WHERE s."accountCode" = a."code" AND s."isActive");

-- 2. 报销明细:按原映射回填会计科目
ALTER TABLE "ExpenseClaimLine" ADD COLUMN "accountCode" TEXT;
UPDATE "ExpenseClaimLine" l SET "accountCode" = s."accountCode"
  FROM "ExpenseSubject" s WHERE s."id" = l."subjectId";
-- 未映射的历史数据归到办公费,避免丢行
UPDATE "ExpenseClaimLine" SET "accountCode" = '6602.03' WHERE "accountCode" IS NULL;
ALTER TABLE "ExpenseClaimLine" ALTER COLUMN "accountCode" SET NOT NULL;
ALTER TABLE "ExpenseClaimLine" DROP CONSTRAINT "ExpenseClaimLine_subjectId_fkey";
ALTER TABLE "ExpenseClaimLine" DROP COLUMN "subjectId";

-- 3. 业务支付申请
ALTER TABLE "PaymentRequest" ADD COLUMN "accountCode" TEXT;
UPDATE "PaymentRequest" p SET "accountCode" = s."accountCode"
  FROM "ExpenseSubject" s WHERE s."id" = p."subjectId";
ALTER TABLE "PaymentRequest" DROP COLUMN "subjectId";

-- 4. 删除费用科目主数据
DROP TABLE "ExpenseSubject";
