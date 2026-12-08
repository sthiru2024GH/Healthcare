\set ON_ERROR_STOP on
\encoding UTF8
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('medipulse-calorie-seed'));
CREATE TEMP TABLE calorie_seed (
    row_no bigint GENERATED ALWAYS AS IDENTITY,
    category text, name text, serving text, calories_min numeric, calories_max numeric
) ON COMMIT DROP;
\copy calorie_seed (category, name, serving, calories_min, calories_max) FROM 'data\south_indian_calorie_chart.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM calorie_seed) OR EXISTS (
        SELECT 1 FROM calorie_seed WHERE NULLIF(btrim(category), '') IS NULL OR NULLIF(btrim(name), '') IS NULL
            OR NULLIF(btrim(serving), '') IS NULL OR calories_min IS NULL OR calories_max IS NULL
            OR calories_min < 0 OR calories_max < calories_min
    ) THEN
        RAISE EXCEPTION 'Invalid or empty calorie chart';
    END IF;
    IF EXISTS (
        SELECT 1 FROM calorie_seed s JOIN calorie_chart_items c
            ON c.prototype_id = 'CAL-SEED-' || lpad(s.row_no::text, 3, '0')
        WHERE (c.category, c.name, c.serving, c.calories_min, c.calories_max)
              IS DISTINCT FROM (s.category, s.name, s.serving, s.calories_min, s.calories_max)
    ) THEN
        RAISE EXCEPTION 'Existing calorie seed differs; review before loading';
    END IF;
    IF EXISTS (
        SELECT 1 FROM calorie_seed s JOIN calorie_chart_items c
          ON lower(btrim(c.category)) = lower(btrim(s.category)) AND lower(btrim(c.name)) = lower(btrim(s.name))
          AND lower(btrim(c.serving)) = lower(btrim(s.serving))
        WHERE c.prototype_id IS DISTINCT FROM 'CAL-SEED-' || lpad(s.row_no::text, 3, '0')
    ) THEN
        RAISE EXCEPTION 'Existing calorie item has a conflicting identity; review before loading';
    END IF;
END $$;
INSERT INTO calorie_chart_items (prototype_id, category, name, serving, calories_min, calories_max)
SELECT 'CAL-SEED-' || lpad(row_no::text, 3, '0'), category, name, serving, calories_min, calories_max
FROM calorie_seed
ON CONFLICT (prototype_id) DO NOTHING;
COMMIT;
