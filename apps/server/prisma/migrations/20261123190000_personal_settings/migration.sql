-- AlterTable
ALTER TABLE "ExpenseClaim" ADD COLUMN     "payeeCardId" TEXT;

-- AlterTable
ALTER TABLE "LoanBill" ADD COLUMN     "payeeAccount" TEXT,
ADD COLUMN     "payeeBank" TEXT,
ADD COLUMN     "payeeCardId" TEXT,
ADD COLUMN     "payeeName" TEXT;

-- AlterTable
ALTER TABLE "TravelClaim" ADD COLUMN     "payeeAccount" TEXT,
ADD COLUMN     "payeeBank" TEXT,
ADD COLUMN     "payeeCardId" TEXT,
ADD COLUMN     "payeeName" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emergencyName" TEXT,
ADD COLUMN     "emergencyPhone" TEXT,
ADD COLUMN     "emergencyRelation" TEXT,
ADD COLUMN     "notifyPrefs" JSONB,
ADD COLUMN     "workStatus" TEXT NOT NULL DEFAULT 'online',
ADD COLUMN     "workStatusAt" TIMESTAMP(3),
ADD COLUMN     "workStatusNote" TEXT;

-- CreateTable
CREATE TABLE "UserBankCard" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "accountNo" TEXT NOT NULL,
    "bankCode" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserBankCard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserBankCard_userId_isActive_idx" ON "UserBankCard"("userId", "isActive");

-- AddForeignKey
ALTER TABLE "UserBankCard" ADD CONSTRAINT "UserBankCard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 数据迁移:原来每人一张的收款卡(User.bankName/bankAccount)转成一张默认卡。
-- 旧数据没有币种,按 CNY 记(与报销单默认币种一致),本人或管理员可在个人设置里改。
INSERT INTO "UserBankCard" ("id", "userId", "currency", "bankName", "accountName", "accountNo", "isDefault", "isActive", "remark", "updatedAt")
SELECT 'ubc_' || md5(u."id" || clock_timestamp()::text), u."id", 'CNY', COALESCE(NULLIF(u."bankName", ''), '未填写'), u."nameZh", u."bankAccount", true, true, '由旧收款账户迁移', CURRENT_TIMESTAMP
FROM "User" u
WHERE u."bankAccount" IS NOT NULL AND u."bankAccount" <> '';
