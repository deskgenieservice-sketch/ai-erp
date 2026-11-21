-- CreateTable
CREATE TABLE "UserPartTimeDept" (
    "userId" TEXT NOT NULL,
    "deptId" TEXT NOT NULL,

    CONSTRAINT "UserPartTimeDept_pkey" PRIMARY KEY ("userId","deptId")
);

-- CreateIndex
CREATE INDEX "UserPartTimeDept_deptId_idx" ON "UserPartTimeDept"("deptId");

-- AddForeignKey
ALTER TABLE "UserPartTimeDept" ADD CONSTRAINT "UserPartTimeDept_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPartTimeDept" ADD CONSTRAINT "UserPartTimeDept_deptId_fkey" FOREIGN KEY ("deptId") REFERENCES "Org"("id") ON DELETE CASCADE ON UPDATE CASCADE;

