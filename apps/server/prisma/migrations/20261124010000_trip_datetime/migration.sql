-- 因公出国(境)审批与请假同一套时间逻辑:起止精确到时间,在外天数按半天计(可为 0.5)。
-- 原来的整天数据换算成:出发 = 当天 09:00、返回 = 当天 18:00(业务时区 Africa/Lagos),存 UTC 时间戳;天数不变。
ALTER TABLE "OverseasTrip"
  ALTER COLUMN "startDate" TYPE TIMESTAMP(3) USING (("startDate"::timestamp + interval '9 hours') AT TIME ZONE 'Africa/Lagos' AT TIME ZONE 'UTC'),
  ALTER COLUMN "endDate" TYPE TIMESTAMP(3) USING (("endDate"::timestamp + interval '18 hours') AT TIME ZONE 'Africa/Lagos' AT TIME ZONE 'UTC'),
  ALTER COLUMN "tripDays" TYPE DECIMAL(5,1) USING "tripDays"::DECIMAL(5,1);
