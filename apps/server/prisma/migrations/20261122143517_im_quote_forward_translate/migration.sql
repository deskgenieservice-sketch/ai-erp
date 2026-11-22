-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "forwarded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "quoteId" TEXT,
ADD COLUMN     "translations" JSONB;

