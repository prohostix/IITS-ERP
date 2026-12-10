-- Add nullable ops sub-admin queue assignment columns to team_permissions (strictly additive)
ALTER TABLE "team_permissions" ADD COLUMN IF NOT EXISTS "allowed_university_ids" JSONB;
ALTER TABLE "team_permissions" ADD COLUMN IF NOT EXISTS "allowed_sales_user_ids" JSONB;
