-- CreateTable
CREATE TABLE "EmployeeProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "empNo" TEXT NOT NULL,
    "joinDate" DATE,
    "leaveDate" DATE,
    "taxScheme" TEXT NOT NULL DEFAULT 'NG_PAYE',
    "payCurrency" TEXT NOT NULL DEFAULT 'NGN',
    "basic" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "housing" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "transport" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "annualRent" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cnSocialEE" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cnSpecialDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pensionEnabled" BOOLEAN NOT NULL DEFAULT true,
    "nhfEnabled" BOOLEAN NOT NULL DEFAULT true,
    "tin" TEXT,
    "pensionPin" TEXT,
    "pfaName" TEXT,
    "costProjectId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payroll" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "period" TEXT NOT NULL,
    "netTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payeTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pensionTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "employerCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidAt" DATE,
    "paidBankAccountId" TEXT,

    CONSTRAINT "Payroll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "userId" TEXT NOT NULL,
    "empNo" TEXT NOT NULL,
    "deptId" TEXT,
    "projectId" TEXT,
    "taxScheme" TEXT NOT NULL,
    "basic" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "housing" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "transport" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherAllowance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "bonus" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "otherDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "grossPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pensionEE" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "nhf" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paye" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "pensionER" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "nsitf" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cnSocialEE" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxableMonthly" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cnDeductions" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "PayrollLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_userId_key" ON "EmployeeProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_empNo_key" ON "EmployeeProfile"("empNo");

-- CreateIndex
CREATE UNIQUE INDEX "Payroll_docNo_key" ON "Payroll"("docNo");

-- CreateIndex
CREATE INDEX "Payroll_period_idx" ON "Payroll"("period");

-- CreateIndex
CREATE INDEX "PayrollLine_docId_idx" ON "PayrollLine"("docId");

-- CreateIndex
CREATE INDEX "PayrollLine_userId_idx" ON "PayrollLine"("userId");

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "Payroll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

