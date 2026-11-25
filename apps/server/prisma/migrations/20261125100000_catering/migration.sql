-- DropIndex

-- DropIndex

-- CreateTable
CREATE TABLE "MealRate" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "storeId" TEXT,
    "mealType" TEXT NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "currency" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MealRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenProduction" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "warehouseId" TEXT NOT NULL,
    "costAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KitchenProduction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenProductionLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "bomNo" TEXT,
    "unitCost" DECIMAL(18,6),
    "costAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "KitchenProductionLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenIssue" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "storeId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "projectId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'group_meal',
    "costAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KitchenIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KitchenIssueLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "costAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "KitchenIssueLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupMeal" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "storeId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "periodFrom" DATE NOT NULL,
    "periodTo" DATE NOT NULL,
    "taxInclusive" BOOLEAN NOT NULL DEFAULT true,
    "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GroupMeal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupMealLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "mealDate" DATE NOT NULL,
    "mealType" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "ratePrice" DECIMAL(18,4),
    "taxCode" TEXT,
    "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "GroupMealLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MealRate_customerId_mealType_idx" ON "MealRate"("customerId", "mealType");

-- CreateIndex
CREATE UNIQUE INDEX "KitchenProduction_docNo_key" ON "KitchenProduction"("docNo");

-- CreateIndex
CREATE INDEX "KitchenProduction_warehouseId_docDate_idx" ON "KitchenProduction"("warehouseId", "docDate");

-- CreateIndex
CREATE INDEX "KitchenProductionLine_docId_idx" ON "KitchenProductionLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "KitchenIssue_docNo_key" ON "KitchenIssue"("docNo");

-- CreateIndex
CREATE INDEX "KitchenIssue_storeId_docDate_idx" ON "KitchenIssue"("storeId", "docDate");

-- CreateIndex
CREATE INDEX "KitchenIssueLine_docId_idx" ON "KitchenIssueLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "GroupMeal_docNo_key" ON "GroupMeal"("docNo");

-- CreateIndex
CREATE INDEX "GroupMeal_customerId_periodFrom_idx" ON "GroupMeal"("customerId", "periodFrom");

-- CreateIndex
CREATE INDEX "GroupMeal_storeId_periodFrom_idx" ON "GroupMeal"("storeId", "periodFrom");

-- CreateIndex
CREATE INDEX "GroupMealLine_docId_idx" ON "GroupMealLine"("docId");

-- AddForeignKey
ALTER TABLE "KitchenProductionLine" ADD CONSTRAINT "KitchenProductionLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "KitchenProduction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitchenIssueLine" ADD CONSTRAINT "KitchenIssueLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "KitchenIssue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupMealLine" ADD CONSTRAINT "GroupMealLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "GroupMeal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

