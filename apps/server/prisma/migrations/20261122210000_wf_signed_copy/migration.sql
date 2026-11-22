-- 流程定义:签字版附件方式
ALTER TABLE "WfDefinition" ADD COLUMN "signedCopy" TEXT NOT NULL DEFAULT 'none';
