-- AlterTable
ALTER TABLE "SchedulePlanLine" ADD COLUMN     "milestone" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "predecessors" TEXT;

