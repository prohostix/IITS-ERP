# Live Database Migration Decision Guide

Run these **read-only** checks first to inspect the live database before choosing a deployment path. None of the commands in Step 1 or Step 2 modify any data or schema.

## Step 1: Read-Only Migration State Check
```bash
cd /var/www/pype-erp/server
set -a && source .env && set +a
bash scripts/check-migration-state.sh
```

## Step 2: Read-Only Schema Diff (No Changes Applied)
Inspect any real SQL difference between the live database and `prisma/schema.prisma` without applying anything:
```bash
cd /var/www/pype-erp/server
# Prisma v7 (installed in this repo — uses DATABASE_URL via prisma.config.ts):
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script

# Equivalent syntax for Prisma < 7:
# npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema prisma/schema.prisma --script
```
Review the printed SQL carefully. **Stop immediately** if it contains any unexpected `DROP`, `TRUNCATE`, or destructive `ALTER`.

## Step 3: Decision Table

| `_prisma_migrations` State | Action |
| --- | --- |
| **Lists the 5 archived migrations** (`20260331111301_add_university_admin_role`, `20260331151256_add_university_review_fields`, `20260504191837_add_sales_led_enrollment`, `20260919_add_onetime_fees`, `20260922_commission_history`) | Run **only** `npx prisma migrate deploy` (verify with `npx prisma migrate status` first; if Prisma also lists `00000000000000_baseline` as unapplied on an already-populated DB, mark it applied with `npx prisma migrate resolve --applied 00000000000000_baseline` before `migrate deploy`). |
| **Empty or table missing** (populated DB previously synced with `db push`) | Run `npx prisma migrate resolve --applied 00000000000000_baseline` first, confirm with `npx prisma migrate status`, then run `npx prisma migrate deploy`. |
| **Lists migration names not found in the repo** (`server/prisma/migrations/` or `server/prisma/migrations_archive/`) | **STOP and do not deploy.** Reconcile the unknown migration(s) on a staging copy first. |

> Always take a verified `pg_dump` backup before running any migration command (see [DEPLOY_STEPS.md](./DEPLOY_STEPS.md)).
