-- Add approval/decision tracking fields and availability index to RoomBooking (additive only)
ALTER TABLE "RoomBooking"
  ADD COLUMN IF NOT EXISTS "decidedById" TEXT,
  ADD COLUMN IF NOT EXISTS "decidedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "decisionNote" TEXT;

CREATE INDEX IF NOT EXISTS "RoomBooking_roomId_date_status_idx"
  ON "RoomBooking"("roomId", "date", "status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'RoomBooking_decidedById_fkey'
  ) THEN
    ALTER TABLE "RoomBooking"
      ADD CONSTRAINT "RoomBooking_decidedById_fkey"
      FOREIGN KEY ("decidedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
