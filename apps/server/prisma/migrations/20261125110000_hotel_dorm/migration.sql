-- DropIndex

-- DropIndex

-- CreateTable
CREATE TABLE "RoomType" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "roomCount" INTEGER NOT NULL,
    "itemId" TEXT,
    "rackRate" DECIMAL(18,4),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoomType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NightAudit" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "storeId" TEXT NOT NULL,
    "guests" INTEGER NOT NULL DEFAULT 0,
    "roomsAvailable" INTEGER NOT NULL DEFAULT 0,
    "roomsSold" INTEGER NOT NULL DEFAULT 0,
    "occupancy" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "adr" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "revpar" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "roomRevenue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NightAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NightAuditLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "roomTypeId" TEXT NOT NULL,
    "available" INTEGER NOT NULL,
    "outOfOrder" INTEGER NOT NULL DEFAULT 0,
    "sold" INTEGER NOT NULL DEFAULT 0,
    "complimentary" INTEGER NOT NULL DEFAULT 0,
    "houseUse" INTEGER NOT NULL DEFAULT 0,
    "roomRevenue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "NightAuditLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DormRoom" (
    "id" TEXT NOT NULL,
    "building" TEXT NOT NULL,
    "roomNo" TEXT NOT NULL,
    "beds" INTEGER NOT NULL,
    "gender" TEXT NOT NULL DEFAULT 'any',
    "monthlyRate" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "deptId" TEXT,
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DormRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DormCheckin" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "occupantId" TEXT,
    "occupantName" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "bedNo" TEXT NOT NULL,
    "checkinDate" DATE NOT NULL,
    "expectedOut" DATE,
    "monthlyRate" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "costDeptId" TEXT,
    "projectId" TEXT,
    "deposit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "keyNo" TEXT,
    "checkoutId" TEXT,
    "checkoutDate" DATE,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DormCheckin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DormCheckout" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "checkinId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "occupantName" TEXT NOT NULL,
    "checkoutDate" DATE NOT NULL,
    "inspection" TEXT,
    "damage" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "depositRefund" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DormCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RoomType_storeId_code_key" ON "RoomType"("storeId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "NightAudit_docNo_key" ON "NightAudit"("docNo");

-- CreateIndex
CREATE INDEX "NightAudit_storeId_docDate_idx" ON "NightAudit"("storeId", "docDate");

-- CreateIndex
CREATE INDEX "NightAuditLine_docId_idx" ON "NightAuditLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "DormRoom_building_roomNo_key" ON "DormRoom"("building", "roomNo");

-- CreateIndex
CREATE UNIQUE INDEX "DormCheckin_docNo_key" ON "DormCheckin"("docNo");

-- CreateIndex
CREATE INDEX "DormCheckin_roomId_checkinDate_idx" ON "DormCheckin"("roomId", "checkinDate");

-- CreateIndex
CREATE INDEX "DormCheckin_occupantId_idx" ON "DormCheckin"("occupantId");

-- CreateIndex
CREATE UNIQUE INDEX "DormCheckout_docNo_key" ON "DormCheckout"("docNo");

-- CreateIndex
CREATE INDEX "DormCheckout_checkinId_idx" ON "DormCheckout"("checkinId");

-- AddForeignKey
ALTER TABLE "NightAuditLine" ADD CONSTRAINT "NightAuditLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "NightAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

