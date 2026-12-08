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

-- CreateTable: performance_kras
CREATE TABLE IF NOT EXISTS "performance_kras" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "group_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "weight" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "performance_kras_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "performance_kras_org_id_group_key_idx"
    ON "performance_kras"("org_id", "group_key");

-- CreateTable: performance_kpis
CREATE TABLE IF NOT EXISTS "performance_kpis" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "kra_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "metric_key" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'higher',
    "unit" TEXT NOT NULL DEFAULT '',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "performance_kpis_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "performance_kpis_kra_id_idx"
    ON "performance_kpis"("kra_id");

CREATE INDEX IF NOT EXISTS "performance_kpis_org_id_idx"
    ON "performance_kpis"("org_id");

-- CreateTable: performance_snapshots
CREATE TABLE IF NOT EXISTS "performance_snapshots" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "overall_score" DOUBLE PRECISION NOT NULL,
    "band" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "saved_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "performance_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "performance_snapshots_user_id_period_key"
    ON "performance_snapshots"("user_id", "period");

CREATE INDEX IF NOT EXISTS "performance_snapshots_org_id_period_idx"
    ON "performance_snapshots"("org_id", "period");
