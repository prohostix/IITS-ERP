#!/bin/bash

# Exit immediately on any error, undefined variable, or failed pipeline
set -euo pipefail

# Configuration (server IP must come from environment)
EC2_USER="${DEPLOY_SSH_USER:-ubuntu}"
EC2_IP="${DEPLOY_SERVER_IP:?DEPLOY_SERVER_IP environment variable is required}"
SSH_KEY_PATH="${DEPLOY_SSH_KEY_PATH:-$HOME/Downloads/perp.pem}"
DEPLOY_ARCHIVE="deploy.tar.gz"
REMOTE_APP_DIR="${DEPLOY_REMOTE_DIR:-/var/www/pype-erp}"

echo "==========================================="
echo "🚀 Starting Deployment to Server: $EC2_IP"
echo "==========================================="

# Ensure the SSH key exists and has the correct permissions
if [ ! -f "$SSH_KEY_PATH" ]; then
    echo "❌ Error: SSH key not found at $SSH_KEY_PATH"
    exit 1
fi
chmod 400 "$SSH_KEY_PATH"

# Local preflight: verify newly added migrations (post-2026-10) contain no DROP or TRUNCATE
echo "🛡️  Checking recent Prisma migrations for destructive SQL (DROP / TRUNCATE)..."
for MIG_SQL in server/prisma/migrations/202612*/migration.sql server/prisma/migrations/202[7-9]*/migration.sql; do
    if [ -f "$MIG_SQL" ] && grep -nwiE '\b(DROP|TRUNCATE)\b' "$MIG_SQL"; then
        echo "❌ ABORT: Destructive SQL (DROP or TRUNCATE) detected in $MIG_SQL!"
        exit 1
    fi
done

# 1. Build Client
echo "🔨 Building Client..."
(cd client && npm ci && npm run build)

# 2. Build Server
echo "🔨 Building Server..."
(cd server && npm ci && npm run build)

# 3. Create Deployment Package
echo "📦 Packaging deployment files..."
rm -f "$DEPLOY_ARCHIVE"
if [ -f server/prisma.config.ts ]; then
    tar -czf "$DEPLOY_ARCHIVE" client/dist server/dist server/package.json server/package-lock.json server/prisma server/prisma.config.ts server/scripts
else
    tar -czf "$DEPLOY_ARCHIVE" client/dist server/dist server/package.json server/package-lock.json server/prisma server/scripts
fi

# 4. Upload to Server
echo "☁️ Uploading to Server..."
scp -i "$SSH_KEY_PATH" -o StrictHostKeyChecking=accept-new "$DEPLOY_ARCHIVE" "$EC2_USER@$EC2_IP:~/"

# 5. Execute commands on Server
echo "🔄 Running deployment tasks on Server..."
ssh -i "$SSH_KEY_PATH" -o StrictHostKeyChecking=accept-new "$EC2_USER@$EC2_IP" << 'EOF'
set -euo pipefail

DEPLOY_ARCHIVE="deploy.tar.gz"
REMOTE_APP_DIR="${DEPLOY_REMOTE_DIR:-/var/www/pype-erp}"
BACKUP_DIR="$REMOTE_APP_DIR/backups"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

# Prepare temp directory
rm -rf ~/deploy_tmp
mkdir -p ~/deploy_tmp
tar -xzf ~/"$DEPLOY_ARCHIVE" -C ~/deploy_tmp/

# Sync files to target web directory
echo "📦 Syncing files to $REMOTE_APP_DIR..."
sudo mkdir -p "$REMOTE_APP_DIR" "$BACKUP_DIR"
sudo chown -R "$(whoami)":"$(whoami)" "$REMOTE_APP_DIR"
rsync -a --delete ~/deploy_tmp/client/ "$REMOTE_APP_DIR/client/"
rsync -a ~/deploy_tmp/server/ "$REMOTE_APP_DIR/server/"

cd "$REMOTE_APP_DIR/server"

# Load DATABASE_URL from server .env without echoing secrets
if [ ! -f .env ]; then
    echo "❌ ABORT: $REMOTE_APP_DIR/server/.env not found"
    exit 1
fi
set -a
source .env
set +a

if [ -z "${DATABASE_URL:-}" ]; then
    echo "❌ ABORT: DATABASE_URL is not set in .env"
    exit 1
fi

# Mandatory pre-migration pg_dump backup — abort deploy if backup fails or is empty
BACKUP_FILE="$BACKUP_DIR/pre_deploy_${TIMESTAMP}.sql.gz"
echo "💾 Taking pre-migration database backup to $BACKUP_FILE..."
pg_dump "$DATABASE_URL" --no-owner --no-acl | gzip -c > "$BACKUP_FILE"
if [ ! -s "$BACKUP_FILE" ]; then
    echo "❌ ABORT: Database backup failed or produced an empty file: $BACKUP_FILE"
    exit 1
fi
echo "✅ Backup verified ($(du -h "$BACKUP_FILE" | cut -f1))"

# Verify pending migrations contain no DROP or TRUNCATE before running migrate deploy
echo "🛡️  Checking pending migrations for DROP / TRUNCATE..."
PENDING_OUTPUT="$(npx prisma migrate status 2>&1 || true)"
PENDING_MIGRATIONS="$(echo "$PENDING_OUTPUT" | awk '/Following migration/{flag=1;next}/^$/{flag=0}flag' | sed 's/^[[:space:]]*//' | grep -v '^$' || true)"
if [ -n "$PENDING_MIGRATIONS" ]; then
    for MIG in $PENDING_MIGRATIONS; do
        SQL_FILE="prisma/migrations/$MIG/migration.sql"
        if [ -f "$SQL_FILE" ] && grep -nwiE '\b(DROP|TRUNCATE)\b' "$SQL_FILE"; then
            echo "❌ ABORT: Pending migration $MIG contains DROP or TRUNCATE!"
            exit 1
        fi
    done
fi

# Install production dependencies
echo "📦 Installing server dependencies..."
npm ci --omit=dev

# Generate Prisma client and apply additive migrations safely
echo "🔄 Running Prisma Migrate Deploy..."
npx prisma generate
npx prisma migrate deploy

# Restart Backend with PM2
echo "🔄 Restarting Backend with PM2..."
if pm2 describe erp-backend >/dev/null 2>&1; then
    pm2 reload erp-backend --update-env
else
    pm2 start dist/server.js --name "erp-backend"
fi
pm2 save

echo "✅ Deployment tasks completed successfully!"
EOF

# Clean up local archive
rm -f "$DEPLOY_ARCHIVE"

echo "==========================================="
echo "🎉 Deployment successfully completed!"
echo "==========================================="
