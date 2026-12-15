CREATE TABLE IF NOT EXISTS "BankTransactionAllocation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bankTransactionId" TEXT NOT NULL,
    "erpType" TEXT NOT NULL,
    "erpId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    CONSTRAINT "BankTransactionAllocation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "BankTransaction" ADD COLUMN IF NOT EXISTS "writeOffAmount" DOUBLE PRECISION;
ALTER TABLE "BankTransaction" ADD COLUMN IF NOT EXISTS "writeOffReason" TEXT;
ALTER TABLE "BankTransaction" ADD COLUMN IF NOT EXISTS "writeOffAt" TIMESTAMP(3);
ALTER TABLE "BankTransaction" ADD COLUMN IF NOT EXISTS "writeOffBy" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "BankTransactionAllocation_organizationId_erpType_erpId_key"
  ON "BankTransactionAllocation"("organizationId","erpType","erpId");
CREATE INDEX IF NOT EXISTS "BankTransactionAllocation_bankTransactionId_idx"
  ON "BankTransactionAllocation"("bankTransactionId");
CREATE INDEX IF NOT EXISTS "BankTransactionAllocation_organizationId_idx"
  ON "BankTransactionAllocation"("organizationId");

DO $$ BEGIN
  ALTER TABLE "BankTransactionAllocation"
    ADD CONSTRAINT "BankTransactionAllocation_bankTransactionId_fkey"
    FOREIGN KEY ("bankTransactionId") REFERENCES "BankTransaction"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
