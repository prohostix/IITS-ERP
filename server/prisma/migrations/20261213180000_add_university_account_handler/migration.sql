-- Strictly additive: optional university account handler relation and tracking-only team label.
ALTER TABLE "University" ADD COLUMN IF NOT EXISTS "accountHandlerId" TEXT;
ALTER TABLE "University" ADD COLUMN IF NOT EXISTS "accountHandlerTeamLabel" TEXT;

CREATE INDEX IF NOT EXISTS "University_accountHandlerId_idx" ON "University"("accountHandlerId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'University_accountHandlerId_fkey'
  ) THEN
    ALTER TABLE "University"
      ADD CONSTRAINT "University_accountHandlerId_fkey"
      FOREIGN KEY ("accountHandlerId") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
