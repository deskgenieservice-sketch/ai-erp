-- 限时启用:账号有效期至(空 = 长期有效)
ALTER TABLE "User" ADD COLUMN "activeUntil" TIMESTAMP(3);
