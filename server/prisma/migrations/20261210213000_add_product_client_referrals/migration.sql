-- Sister-brand product referrals (strictly additive).
-- Generated with prisma migrate diff from the previous schema to this one:
-- two new tables, their indexes and foreign keys. No existing table, column
-- or index is altered or dropped.

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_referrals" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "referredByUserId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientEmail" TEXT,
    "clientPhone" TEXT,
    "clientEmailNorm" TEXT,
    "clientPhoneNorm" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "notes" TEXT NOT NULL DEFAULT '',
    "branchId" TEXT,
    "statusUpdatedBy" TEXT,
    "statusUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "products_organizationId_isActive_idx" ON "products"("organizationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "products_organizationId_name_key" ON "products"("organizationId", "name");

-- CreateIndex
CREATE INDEX "client_referrals_organizationId_referredByUserId_idx" ON "client_referrals"("organizationId", "referredByUserId");

-- CreateIndex
CREATE INDEX "client_referrals_organizationId_productId_status_idx" ON "client_referrals"("organizationId", "productId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "client_referrals_organizationId_productId_clientEmailNorm_key" ON "client_referrals"("organizationId", "productId", "clientEmailNorm");

-- CreateIndex
CREATE UNIQUE INDEX "client_referrals_organizationId_productId_clientPhoneNorm_key" ON "client_referrals"("organizationId", "productId", "clientPhoneNorm");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_referrals" ADD CONSTRAINT "client_referrals_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_referrals" ADD CONSTRAINT "client_referrals_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_referrals" ADD CONSTRAINT "client_referrals_referredByUserId_fkey" FOREIGN KEY ("referredByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
