-- CreateTable
CREATE TABLE IF NOT EXISTS "BankStatement" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bankAccountLabel" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "periodFrom" TIMESTAMP(3),
    "periodTo" TIMESTAMP(3),
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "importedRows" INTEGER NOT NULL DEFAULT 0,
    "duplicateRows" INTEGER NOT NULL DEFAULT 0,
    "skippedRows" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BankTransaction" (
    "id" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "txnDate" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "debit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "balanceAfter" DOUBLE PRECISION,
    "rowHash" TEXT NOT NULL,
    "matchStatus" TEXT NOT NULL DEFAULT 'unmatched',
    "erpType" TEXT,
    "erpId" TEXT,
    "erpAmount" DOUBLE PRECISION,
    "matchedAt" TIMESTAMP(3),
    "matchedBy" TEXT,
    "remarks" TEXT,
    "rawRow" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankStatement_organizationId_createdAt_idx" ON "BankStatement"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "BankTransaction_organizationId_rowHash_key" ON "BankTransaction"("organizationId", "rowHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_organizationId_txnDate_idx" ON "BankTransaction"("organizationId", "txnDate");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_statementId_idx" ON "BankTransaction"("statementId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankTransaction_organizationId_matchStatus_idx" ON "BankTransaction"("organizationId", "matchStatus");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankStatement_organizationId_fkey'
  ) THEN
    ALTER TABLE "BankStatement"
      ADD CONSTRAINT "BankStatement_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankStatement_uploadedBy_fkey'
  ) THEN
    ALTER TABLE "BankStatement"
      ADD CONSTRAINT "BankStatement_uploadedBy_fkey"
      FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankTransaction_statementId_fkey'
  ) THEN
    ALTER TABLE "BankTransaction"
      ADD CONSTRAINT "BankTransaction_statementId_fkey"
      FOREIGN KEY ("statementId") REFERENCES "BankStatement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankTransaction_organizationId_fkey'
  ) THEN
    ALTER TABLE "BankTransaction"
      ADD CONSTRAINT "BankTransaction_organizationId_fkey"
      FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'BankTransaction_matchedBy_fkey'
  ) THEN
    ALTER TABLE "BankTransaction"
      ADD CONSTRAINT "BankTransaction_matchedBy_fkey"
      FOREIGN KEY ("matchedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
