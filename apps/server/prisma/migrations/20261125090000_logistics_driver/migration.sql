-- 派车单草稿允许不填司机(提交时校验)
ALTER TABLE "Trip" ALTER COLUMN "driverId" DROP NOT NULL;
