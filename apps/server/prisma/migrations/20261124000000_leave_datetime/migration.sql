-- 请假起止精确到时间(半天假)。原来的整天数据换算成:开始 = 当天 09:00、结束 = 当天 18:00(业务时区 Africa/Lagos),
-- 存成 UTC 时间戳(与其他 DateTime 列一致);请假天数不变。
ALTER TABLE "LeaveRequest"
  ALTER COLUMN "startDate" TYPE TIMESTAMP(3) USING (("startDate"::timestamp + interval '9 hours') AT TIME ZONE 'Africa/Lagos' AT TIME ZONE 'UTC'),
  ALTER COLUMN "endDate" TYPE TIMESTAMP(3) USING (("endDate"::timestamp + interval '18 hours') AT TIME ZONE 'Africa/Lagos' AT TIME ZONE 'UTC');
