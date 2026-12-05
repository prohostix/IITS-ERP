# Safe Production Deployment Steps (Hardening Stages 1–3)

> **Never run `prisma db push --accept-data-loss`, `prisma migrate reset`, or any `DROP`/`TRUNCATE` against staging or production.**
> Always run these steps on **staging first** before live.

## 1. Pre-Deployment Database Backup (Mandatory)
SSH into the server, load `DATABASE_URL` from `/var/www/pype-erp/server/.env`, and verify a non-empty `pg_dump`:
```bash
cd /var/www/pype-erp/server
set -a && source .env && set +a
mkdir -p /var/www/pype-erp/backups
BACKUP_FILE="/var/www/pype-erp/backups/pre_deploy_$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
pg_dump "$DATABASE_URL" --no-owner --no-acl | gzip -c > "$BACKUP_FILE"
ls -lh "$BACKUP_FILE"   # Abort if missing or 0 bytes
```

## 2. Baseline Existing Database & Apply Additive Migrations
Pull/sync the new release files, then mark the baseline applied (one-time on existing DBs) and apply only additive migrations:
```bash
cd /var/www/pype-erp/server
npx prisma migrate resolve --applied 00000000000000_baseline
npx prisma migrate status
# Confirm ONLY additive migrations (e.g. 20261205000000_add_filter_join_indexes) are pending
npx prisma migrate deploy
```

## 3. Build & Restart
```bash
cd /var/www/pype-erp/client && npm ci && npm run build
cd /var/www/pype-erp/server && npm ci --omit=dev && npx prisma generate && npm run build
pm2 reload erp-backend --update-env
pm2 save
```

## 4. Verify Live Health & Smoke Check
- Confirm `GET https://pypeerp.com/health` returns `200` with `database: "connected"`.
- Confirm `GET /api/v1/debug/fee-structures-check` returns `404` (`NODE_ENV=production`).
- Confirm unauthenticated `POST /api/v1/auth/register` returns `401`.
- Confirm login, user pagination/search, leave request, wallet top-up, and private `/uploads` access work.

## 5. Rotate `JWT_SECRET` (After New Code Is Verified Live)
1. Generate a new 32+ byte random secret (`openssl rand -hex 32`) and update `JWT_SECRET` (and `JWT_REFRESH_SECRET`) in `/var/www/pype-erp/server/.env`.
2. Reload PM2: `pm2 reload erp-backend --update-env`.
3. Existing sessions will be invalidated and users will log in cleanly with new tokens.

## 6. Remove Temporary Nginx `/register` Block (Only After New Code Is Live)
Only **after** verifying that the live Express server enforces `protect` + `authorize('superadmin', 'org_admin')` on `POST /api/v1/auth/register`:
```bash
sudo nano /etc/nginx/sites-available/pypeerp.com   # Remove the temporary deny block for /api/v1/auth/register
sudo nginx -t && sudo systemctl reload nginx
```

## 7. Rollback Steps
1. **App rollback**: Checkout/sync the previous release commit, rebuild `client` and `server`, and run `pm2 reload erp-backend --update-env`.
2. **DB rollback**: Because `20261205000000_add_filter_join_indexes` is purely additive (`CREATE INDEX IF NOT EXISTS`), rolling back app code requires **no** database restore. Only if a full DB restore is ever needed:
   ```bash
   gunzip -c "$BACKUP_FILE" | psql "$DATABASE_URL"
   ```

## 8. Nginx `/health` Proxy & PM2 Log Rotation
Route `/health` and `/health/ready` to Express instead of the SPA fallback in `/etc/nginx/sites-available/pypeerp.com`:
```nginx
location = /health {
    proxy_pass http://127.0.0.1:5000/api/v1/health;
    proxy_set_header Host $host;
}
location = /health/ready {
    proxy_pass http://127.0.0.1:5000/api/v1/health/ready;
    proxy_set_header Host $host;
}
```
Enable PM2 log rotation so structured JSON logs never fill disk:
```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 20M
pm2 set pm2-logrotate:retain 14
pm2 set pm2-logrotate:compress true
pm2 set pm2-logrotate:rotateInterval '0 0 * * *'
```
