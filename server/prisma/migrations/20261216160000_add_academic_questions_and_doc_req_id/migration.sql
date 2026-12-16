-- Additive migration: AcademicQuestion table, Enrollment.academicAnswers column,
-- and batched backfill of requirementId on Enrollment.documents entries.
-- Strictly additive: creates table, adds nullable column, backfills in batches, sets default.

-- 1. Create academic_questions table
CREATE TABLE IF NOT EXISTS "academic_questions" (
    "id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "answer_type" TEXT NOT NULL DEFAULT 'text',
    "options" JSONB NOT NULL DEFAULT '[]',
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academic_questions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "academic_questions_category_id_is_active_sort_order_idx"
    ON "academic_questions"("category_id", "is_active", "sort_order");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'academic_questions_category_id_fkey'
    ) THEN
        ALTER TABLE "academic_questions"
            ADD CONSTRAINT "academic_questions_category_id_fkey"
            FOREIGN KEY ("category_id") REFERENCES "program_categories"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 2. Add nullable Enrollment.academicAnswers, backfill NULLs in batches, then set default
ALTER TABLE "Enrollment" ADD COLUMN IF NOT EXISTS "academicAnswers" JSONB;

DO $$
DECLARE
    v_updated INTEGER;
BEGIN
    LOOP
        WITH batch AS (
            SELECT id
            FROM "Enrollment"
            WHERE "academicAnswers" IS NULL
            LIMIT 500
        )
        UPDATE "Enrollment" e
        SET "academicAnswers" = '[]'::jsonb
        FROM batch b
        WHERE e.id = b.id;

        GET DIAGNOSTICS v_updated = ROW_COUNT;
        EXIT WHEN v_updated = 0;
    END LOOP;
END $$;

ALTER TABLE "Enrollment" ALTER COLUMN "academicAnswers" SET DEFAULT '[]'::jsonb;

-- 3. Backfill requirementId onto Enrollment.documents JSON entries in batches
-- Matches stored reqName (or name) against DocumentRequirement.name in that enrollment's
-- program category (case-insensitive). Unmatched entries get requirementId = null.
DO $$
DECLARE
    v_updated INTEGER;
BEGIN
    LOOP
        WITH batch AS (
            SELECT e.id, p."category_id" AS category_id
            FROM "Enrollment" e
            LEFT JOIN "Program" p ON p.id = e."programId"
            WHERE e.documents IS NOT NULL
              AND jsonb_typeof(e.documents) = 'array'
              AND jsonb_array_length(e.documents) > 0
              AND EXISTS (
                  SELECT 1
                  FROM jsonb_array_elements(e.documents) elem
                  WHERE jsonb_typeof(elem) = 'object'
                    AND NOT (elem ? 'requirementId')
              )
            LIMIT 200
        ),
        rebuilt AS (
            SELECT
                b.id,
                (
                    SELECT jsonb_agg(
                        CASE
                            WHEN jsonb_typeof(elem) <> 'object' THEN elem
                            WHEN elem ? 'requirementId' THEN elem
                            ELSE elem || jsonb_build_object(
                                'requirementId',
                                CASE
                                    WHEN b.category_id IS NULL THEN NULL
                                    ELSE (
                                        SELECT dr.id
                                        FROM "document_requirements" dr
                                        WHERE dr.category_id = b.category_id
                                          AND LOWER(TRIM(dr.name)) = LOWER(TRIM(COALESCE(NULLIF(elem->>'reqName', ''), elem->>'name', '')))
                                        ORDER BY dr.is_active DESC, dr.sort_order ASC
                                        LIMIT 1
                                    )
                                END
                            )
                        END
                        ORDER BY ord
                    )
                    FROM jsonb_array_elements(e.documents) WITH ORDINALITY AS t(elem, ord)
                ) AS new_docs
            FROM batch b
            JOIN "Enrollment" e ON e.id = b.id
        )
        UPDATE "Enrollment" e
        SET documents = r.new_docs
        FROM rebuilt r
        WHERE e.id = r.id;

        GET DIAGNOSTICS v_updated = ROW_COUNT;
        EXIT WHEN v_updated = 0;
    END LOOP;
END $$;
