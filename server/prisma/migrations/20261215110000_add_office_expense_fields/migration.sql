-- Add office expense purchase metadata and composite index on ExpenseClaim (additive only)
ALTER TABLE "ExpenseClaim"
  ADD COLUMN IF NOT EXISTS "vendor" TEXT,
  ADD COLUMN IF NOT EXISTS "billDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billNumber" TEXT;

CREATE INDEX IF NOT EXISTS "ExpenseClaim_organizationId_claimType_status_idx"
  ON "ExpenseClaim"("organizationId", "claimType", "status");
