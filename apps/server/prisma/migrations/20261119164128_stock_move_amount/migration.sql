-- AlterTable
ALTER TABLE "StockMove" ADD COLUMN     "amount" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- 回填历史数据:入库金额 = 数量 × 单价;出库按移动加权平均依次回放(按记账先后)
UPDATE "StockMove" SET "amount" = round("qty" * "unitCost", 2) WHERE "qty" > 0;

DO $$
DECLARE
  m RECORD;
  on_qty NUMERIC;
  on_amt NUMERIC;
  cost NUMERIC;
BEGIN
  FOR m IN SELECT "id", "itemId", "warehouseId", "qty", "createdAt" FROM "StockMove" WHERE "qty" < 0 ORDER BY "createdAt", "id" LOOP
    SELECT COALESCE(SUM("qty"), 0), COALESCE(SUM("amount"), 0) INTO on_qty, on_amt
      FROM "StockMove"
     WHERE "itemId" = m."itemId" AND "warehouseId" = m."warehouseId"
       AND ("createdAt" < m."createdAt" OR ("createdAt" = m."createdAt" AND "id" < m."id"));
    IF on_qty <= 0 THEN
      cost := 0;
    ELSIF -m."qty" >= on_qty THEN
      cost := on_amt;
    ELSE
      cost := round(on_amt * (-m."qty") / on_qty, 2);
    END IF;
    UPDATE "StockMove" SET "amount" = -cost, "unitCost" = round(cost / (-m."qty"), 4) WHERE "id" = m."id";
  END LOOP;
END $$;
