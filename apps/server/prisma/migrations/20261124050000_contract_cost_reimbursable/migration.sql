-- 合同履约成本:材料费、折旧及机械使用费、人工费可在报销单直接选(须挂项目,凭证按所选科目记账);
-- 分包成本(5401.01)要求合同辅助核算,走分包结算,不开放报销
UPDATE "Account" SET "reimbursable" = true WHERE "code" IN ('5401.03', '5401.04', '5401.05') AND "isLeaf" AND NOT "reimbursable";
