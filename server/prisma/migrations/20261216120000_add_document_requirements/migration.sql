-- Additive migration: Document Requirements (program_categories, Program.category_id, document_requirements, enrollment_documents)
-- Strictly additive: no DROP, RENAME, RETYPE, or updates to existing rows.

-- 1. program_categories
CREATE TABLE IF NOT EXISTS "program_categories" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "enforce_block" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "program_categories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "program_categories_organization_id_name_key"
    ON "program_categories"("organization_id", "name");

CREATE INDEX IF NOT EXISTS "program_categories_organization_id_idx"
    ON "program_categories"("organization_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'program_categories_organization_id_fkey'
    ) THEN
        ALTER TABLE "program_categories"
            ADD CONSTRAINT "program_categories_organization_id_fkey"
            FOREIGN KEY ("organization_id") REFERENCES "Organization"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. Program.category_id (nullable FK to program_categories, ON DELETE SET NULL)
ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "category_id" TEXT;

CREATE INDEX IF NOT EXISTS "Program_category_id_idx" ON "Program"("category_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Program_category_id_fkey'
    ) THEN
        ALTER TABLE "Program"
            ADD CONSTRAINT "Program_category_id_fkey"
            FOREIGN KEY ("category_id") REFERENCES "program_categories"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 3. document_requirements
CREATE TABLE IF NOT EXISTS "document_requirements" (
    "id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "help_text" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'upload',
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "allowed_types" TEXT[] NOT NULL DEFAULT ARRAY['pdf', 'jpg', 'jpeg', 'png']::TEXT[],
    "max_size_mb" INTEGER NOT NULL DEFAULT 5,
    "form_fields" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_requirements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "document_requirements_category_id_sort_order_idx"
    ON "document_requirements"("category_id", "sort_order");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'document_requirements_category_id_fkey'
    ) THEN
        ALTER TABLE "document_requirements"
            ADD CONSTRAINT "document_requirements_category_id_fkey"
            FOREIGN KEY ("category_id") REFERENCES "program_categories"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 4. enrollment_documents
CREATE TABLE IF NOT EXISTS "enrollment_documents" (
    "id" TEXT NOT NULL,
    "enrollment_id" TEXT NOT NULL,
    "requirement_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "file_url" TEXT,
    "file_name" TEXT,
    "mime_type" TEXT,
    "size_bytes" INTEGER,
    "form_data" JSONB,
    "note" TEXT,
    "uploaded_by" TEXT,
    "uploaded_at" TIMESTAMP(3),
    "verified_by" TEXT,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enrollment_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "enrollment_documents_enrollment_id_requirement_id_key"
    ON "enrollment_documents"("enrollment_id", "requirement_id");

CREATE INDEX IF NOT EXISTS "enrollment_documents_enrollment_id_idx"
    ON "enrollment_documents"("enrollment_id");

CREATE INDEX IF NOT EXISTS "enrollment_documents_requirement_id_idx"
    ON "enrollment_documents"("requirement_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'enrollment_documents_enrollment_id_fkey'
    ) THEN
        ALTER TABLE "enrollment_documents"
            ADD CONSTRAINT "enrollment_documents_enrollment_id_fkey"
            FOREIGN KEY ("enrollment_id") REFERENCES "Enrollment"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'enrollment_documents_requirement_id_fkey'
    ) THEN
        ALTER TABLE "enrollment_documents"
            ADD CONSTRAINT "enrollment_documents_requirement_id_fkey"
            FOREIGN KEY ("requirement_id") REFERENCES "document_requirements"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

-- 5. Idempotent default category seed (UG, PG, 10th, 12th, Skill) for every organization with none
INSERT INTO "program_categories" (
    "id",
    "organization_id",
    "name",
    "code",
    "sort_order",
    "is_active",
    "enforce_block",
    "created_at",
    "updated_at"
)
SELECT
    gen_random_uuid()::text,
    o."id",
    v."name",
    v."code",
    v."sort_order",
    true,
    false,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Organization" o
CROSS JOIN (
    VALUES
        ('UG', 'UG', 1),
        ('PG', 'PG', 2),
        ('10th', '10TH', 3),
        ('12th', '12TH', 4),
        ('Skill', 'SKILL', 5)
) AS v("name", "code", "sort_order")
WHERE NOT EXISTS (
    SELECT 1 FROM "program_categories" pc WHERE pc."organization_id" = o."id"
)
ON CONFLICT ("organization_id", "name") DO NOTHING;
