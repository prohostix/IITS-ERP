-- AddColumn (strictly additive; no existing columns, tables, or data modified)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isMainOffice" BOOLEAN NOT NULL DEFAULT false;
