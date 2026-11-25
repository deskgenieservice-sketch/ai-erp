-- DropIndex

-- DropIndex

-- CreateTable
CREATE TABLE "Vehicle" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "plateNo" TEXT NOT NULL,
    "nameZh" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "vehicleType" TEXT NOT NULL DEFAULT 'truck',
    "capacity" DECIMAL(18,3),
    "ownership" TEXT NOT NULL DEFAULT 'own',
    "ownerPartnerId" TEXT,
    "driverId" TEXT,
    "deptId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "odometer" DECIMAL(18,1) NOT NULL DEFAULT 0,
    "nextServiceKm" DECIMAL(18,1),
    "nextServiceDate" DATE,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vehicle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleLicense" (
    "id" TEXT NOT NULL,
    "vehicleId" TEXT,
    "driverId" TEXT,
    "kind" TEXT NOT NULL,
    "number" TEXT,
    "issueDate" DATE,
    "expiryDate" DATE NOT NULL,
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VehicleLicense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreightRate" (
    "id" TEXT NOT NULL,
    "customerId" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "vehicleType" TEXT,
    "chargeUnit" TEXT NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "currency" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "remark" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FreightRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Waybill" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "customerId" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "chargeUnit" TEXT NOT NULL DEFAULT 'ton',
    "vehicleType" TEXT,
    "pickupDate" DATE,
    "deliverBy" DATE,
    "consignee" TEXT,
    "consigneePhone" TEXT,
    "taxInclusive" BOOLEAN NOT NULL DEFAULT true,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Waybill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaybillLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "cargo" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "ratePrice" DECIMAL(18,4),
    "dispatchedQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "deliveredQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "WaybillLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trip" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "waybillId" TEXT,
    "customerId" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "vehicleId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "departDate" DATE NOT NULL,
    "planReturnDate" DATE,
    "odometerStart" DECIMAL(18,1),
    "hireFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "hirePartnerId" TEXT,
    "projectId" TEXT NOT NULL,
    "podId" TEXT,
    "returnDate" DATE,
    "odometerEnd" DECIMAL(18,1),
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceLine" TEXT,
    "cargo" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "signedQty" DECIMAL(18,3),
    "remark" TEXT,

    CONSTRAINT "TripLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripPod" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "tripId" TEXT NOT NULL,
    "waybillId" TEXT,
    "customerId" TEXT,
    "vehicleId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "returnDate" DATE NOT NULL,
    "odometerEnd" DECIMAL(18,1),
    "signedBy" TEXT,
    "hireFee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "hirePartnerId" TEXT,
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

    CONSTRAINT "TripPod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripPodLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceLine" TEXT,
    "cargo" TEXT NOT NULL,
    "loadedQty" DECIMAL(18,3),
    "qty" DECIMAL(18,3) NOT NULL,
    "lossQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "taxCode" TEXT,
    "taxRate" DECIMAL(6,3) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,

    CONSTRAINT "TripPodLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripExpense" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "vehicleId" TEXT NOT NULL,
    "tripId" TEXT,
    "driverId" TEXT,
    "payMode" TEXT NOT NULL DEFAULT 'advance',
    "projectId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripExpenseLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "hasInvoice" BOOLEAN NOT NULL DEFAULT true,
    "remark" TEXT,

    CONSTRAINT "TripExpenseLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleService" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "deptId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "wfInstanceId" TEXT,
    "vehicleId" TEXT NOT NULL,
    "serviceKind" TEXT NOT NULL DEFAULT 'maintenance',
    "vendorId" TEXT,
    "payMode" TEXT NOT NULL DEFAULT 'payable',
    "odometer" DECIMAL(18,1),
    "nextServiceKm" DECIMAL(18,1),
    "nextServiceDate" DATE,
    "projectId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VehicleService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VehicleServiceLine" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "price" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "remark" TEXT,

    CONSTRAINT "VehicleServiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_code_key" ON "Vehicle"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Vehicle_plateNo_key" ON "Vehicle"("plateNo");

-- CreateIndex
CREATE INDEX "VehicleLicense_expiryDate_idx" ON "VehicleLicense"("expiryDate");

-- CreateIndex
CREATE INDEX "FreightRate_origin_destination_idx" ON "FreightRate"("origin", "destination");

-- CreateIndex
CREATE UNIQUE INDEX "Waybill_docNo_key" ON "Waybill"("docNo");

-- CreateIndex
CREATE INDEX "Waybill_customerId_docDate_idx" ON "Waybill"("customerId", "docDate");

-- CreateIndex
CREATE INDEX "WaybillLine_docId_idx" ON "WaybillLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "Trip_docNo_key" ON "Trip"("docNo");

-- CreateIndex
CREATE INDEX "Trip_vehicleId_departDate_idx" ON "Trip"("vehicleId", "departDate");

-- CreateIndex
CREATE INDEX "Trip_waybillId_idx" ON "Trip"("waybillId");

-- CreateIndex
CREATE INDEX "TripLine_docId_idx" ON "TripLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "TripPod_docNo_key" ON "TripPod"("docNo");

-- CreateIndex
CREATE INDEX "TripPod_tripId_idx" ON "TripPod"("tripId");

-- CreateIndex
CREATE INDEX "TripPodLine_docId_idx" ON "TripPodLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "TripExpense_docNo_key" ON "TripExpense"("docNo");

-- CreateIndex
CREATE INDEX "TripExpense_vehicleId_docDate_idx" ON "TripExpense"("vehicleId", "docDate");

-- CreateIndex
CREATE INDEX "TripExpense_tripId_idx" ON "TripExpense"("tripId");

-- CreateIndex
CREATE INDEX "TripExpenseLine_docId_idx" ON "TripExpenseLine"("docId");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleService_docNo_key" ON "VehicleService"("docNo");

-- CreateIndex
CREATE INDEX "VehicleService_vehicleId_docDate_idx" ON "VehicleService"("vehicleId", "docDate");

-- CreateIndex
CREATE INDEX "VehicleServiceLine_docId_idx" ON "VehicleServiceLine"("docId");

-- AddForeignKey
ALTER TABLE "WaybillLine" ADD CONSTRAINT "WaybillLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "Waybill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripLine" ADD CONSTRAINT "TripLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "Trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripPodLine" ADD CONSTRAINT "TripPodLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "TripPod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripExpenseLine" ADD CONSTRAINT "TripExpenseLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "TripExpense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VehicleServiceLine" ADD CONSTRAINT "VehicleServiceLine_docId_fkey" FOREIGN KEY ("docId") REFERENCES "VehicleService"("id") ON DELETE CASCADE ON UPDATE CASCADE;

