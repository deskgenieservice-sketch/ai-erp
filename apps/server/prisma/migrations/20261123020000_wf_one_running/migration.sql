-- 同一张单据同时只能有一个进行中的审批流程(防止重复提交生成两条审批链、过账两次)
CREATE UNIQUE INDEX IF NOT EXISTS "WfInstance_one_running_per_doc" ON "WfInstance" ("docType", "docId") WHERE status = 'running';
