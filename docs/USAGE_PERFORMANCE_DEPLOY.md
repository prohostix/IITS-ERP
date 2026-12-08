# Deploying Employee Performance & Usage Tracking

This feature adds **5 new additive tables** (`usage_sessions`, `activity_logs`, `performance_kras`, `performance_kpis`, `performance_snapshots`) in migration `20261208190000_add_employee_performance`.

> **Important:** The usual `rsync` + `pm2 reload` deploy does **NOT** run Prisma migrations. Follow the exact deploy order below.

## Deploy Order

1. **Back up the app folder and take a database backup** (e.g. `pg_dump` before any migration).
2. **Merge and build** both `server` (`npm run build`) and `client` (`npm run build`).
3. **Run Prisma generate & migrate deploy on the server**:
   ```bash
   cd /var/www/pype-erp/server
   npx prisma generate
   npx prisma migrate deploy
   ```
   This applies **only** `20261208190000_add_employee_performance` (strictly `CREATE TABLE IF NOT EXISTS` and `CREATE [UNIQUE] INDEX IF NOT EXISTS`; no `DROP`, `TRUNCATE`, `ALTER`, or foreign keys).
4. **Sync build outputs and Prisma directory** to the server:
   - `server/dist`
   - `client/dist`
   - `server/prisma`
5. **Reload the backend**:
   ```bash
   pm2 reload erp-backend
   ```
6. **Health check**:
   Verify `GET https://pypeerp.com/api/v1/health` returns HTTP `200` and `pm2` shows `erp-backend` online with no restart loop.

## Rollback / Kill Switch

To immediately disable all usage pings, activity logging, and retention maintenance without touching the database:

1. Set `USAGE_TRACKING_DISABLED=1` in the server `.env`.
2. Run `pm2 reload erp-backend --update-env`.
3. The 5 new tables can safely stay in the database untouched.
