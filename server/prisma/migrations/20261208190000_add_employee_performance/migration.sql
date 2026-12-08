-- CreateTable: usage_sessions
CREATE TABLE IF NOT EXISTS "usage_sessions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "session_key" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active_seconds" INTEGER NOT NULL DEFAULT 0,
    "pings" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "usage_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "usage_sessions_user_id_session_key_page_key"
    ON "usage_sessions"("user_id", "session_key", "page");

CREATE INDEX IF NOT EXISTS "usage_sessions_org_id_last_seen_at_idx"
    ON "usage_sessions"("org_id", "last_seen_at");

CREATE INDEX IF NOT EXISTS "usage_sessions_user_id_last_seen_at_idx"
    ON "usage_sessions"("user_id", "last_seen_at");

-- CreateTable: activity_logs
CREATE TABLE IF NOT EXISTS "activity_logs" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "status_code" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "activity_logs_org_id_created_at_idx"
    ON "activity_logs"("org_id", "created_at");

CREATE INDEX IF NOT EXISTS "activity_logs_user_id_created_at_idx"
    ON "activity_logs"("user_id", "created_at");
