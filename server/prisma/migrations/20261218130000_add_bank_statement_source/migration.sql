-- Additive migration: add source column to BankStatement and allow nullable file fields for manual entries
ALTER TABLE "BankStatement"
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'statement',
  ALTER COLUMN "fileName" DROP NOT NULL,
  ALTER COLUMN "originalName" DROP NOT NULL,
  ALTER COLUMN "filePath" DROP NOT NULL;
