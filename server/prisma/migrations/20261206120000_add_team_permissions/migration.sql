-- CreateTable
CREATE TABLE IF NOT EXISTS "team_permissions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "admin_user_id" TEXT NOT NULL,
    "sub_admin_user_id" TEXT NOT NULL,
    "allowed_branch_ids" JSONB,
    "allowed_sections" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "team_permissions_org_id_sub_admin_user_id_key"
    ON "team_permissions"("org_id", "sub_admin_user_id");

CREATE INDEX IF NOT EXISTS "team_permissions_org_id_idx"
    ON "team_permissions"("org_id");

CREATE INDEX IF NOT EXISTS "team_permissions_admin_user_id_idx"
    ON "team_permissions"("admin_user_id");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'team_permissions_org_id_fkey'
  ) THEN
    ALTER TABLE "team_permissions"
      ADD CONSTRAINT "team_permissions_org_id_fkey"
      FOREIGN KEY ("org_id") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'team_permissions_admin_user_id_fkey'
  ) THEN
    ALTER TABLE "team_permissions"
      ADD CONSTRAINT "team_permissions_admin_user_id_fkey"
      FOREIGN KEY ("admin_user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'team_permissions_sub_admin_user_id_fkey'
  ) THEN
    ALTER TABLE "team_permissions"
      ADD CONSTRAINT "team_permissions_sub_admin_user_id_fkey"
      FOREIGN KEY ("sub_admin_user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
