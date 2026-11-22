-- 投标:是否需要投标保函(已有保证金金额的视为需要)
ALTER TABLE "Bid" ADD COLUMN "bidBond" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Bid" SET "bidBond" = true WHERE "bondAmount" > 0;
