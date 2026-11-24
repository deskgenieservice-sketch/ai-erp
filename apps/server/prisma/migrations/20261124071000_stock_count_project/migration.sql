-- 盘点单所属项目(库存商品按项目辅助核算)
ALTER TABLE "StockCount" ADD COLUMN "projectId" TEXT;
