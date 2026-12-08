\set ON_ERROR_STOP on
\encoding UTF8

BEGIN;

SELECT pg_advisory_xact_lock(hashtext('medipulse-reference-seed'));

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '001_core')
       OR NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '002_prescriptions')
       OR NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version = '003_vitals_and_labs') THEN
        RAISE EXCEPTION 'Apply all three initial migrations before loading reference data';
    END IF;
END $$;

CREATE TEMP TABLE seed_practice_types (
    prototype_id text PRIMARY KEY, name text NOT NULL, description text, status text NOT NULL
) ON COMMIT DROP;
INSERT INTO seed_practice_types VALUES
    ('PRAC-ALLO-01', 'Allopathy', 'Modern evidence-based medicine', 'Active'),
    ('PRAC-AYUR-02', 'Ayurveda', 'Traditional Indian system of medicine', 'Active'),
    ('PRAC-HOME-03', 'Homeopathy', 'Individualized complementary practice', 'Draft'),
    ('PRAC-NATU-04', 'Naturopathy & Yoga', 'Lifestyle-led integrative practice', 'Active');

CREATE TEMP TABLE seed_specializations (
    prototype_id text PRIMARY KEY, practice_prototype_id text NOT NULL, name text NOT NULL,
    clinical_scope text, standard_code text, status text NOT NULL
) ON COMMIT DROP;
INSERT INTO seed_specializations VALUES
    ('SPEC-CARD-04', 'PRAC-ALLO-01', 'Cardiology', 'Cardiovascular medicine and coronary care', 'SNOMED-394579002', 'Active'),
    ('SPEC-NEPH-05', 'PRAC-ALLO-01', 'Nephrology', 'Kidney health and renal medicine', 'SNOMED-394589003', 'Active'),
    ('SPEC-PEDI-06', 'PRAC-ALLO-01', 'Pediatrics', 'Health and care for children', 'SNOMED-394537008', 'Active'),
    ('SPEC-ORTH-07', 'PRAC-ALLO-01', 'Orthopedics', 'Musculoskeletal health', 'SNOMED-394801008', 'Draft');

CREATE TEMP TABLE seed_facility_types (
    prototype_id text PRIMARY KEY, name text NOT NULL, description text, capabilities text, status text NOT NULL
) ON COMMIT DROP;
INSERT INTO seed_facility_types VALUES
    ('FAC-HOSP-01', 'Super-Speciality Hospital', 'Multidisciplinary inpatient and outpatient care', 'Inpatient · Diagnostics', 'Active'),
    ('FAC-CLIN-02', 'Outpatient Clinic', 'Ambulatory and follow-up visits', 'Consultations · Vitals', 'Active'),
    ('FAC-LAB-04', 'Diagnostic Test Lab', 'Clinical laboratory services', 'Laboratory · Calibration', 'Active'),
    ('FAC-IMG-05', 'Imaging & Scan Centre', 'Diagnostic imaging services', 'Imaging · Reporting', 'Draft');

CREATE TEMP TABLE seed_lab_csv (
    row_no bigint GENERATED ALWAYS AS IDENTITY,
    category text, parameter_name text, unit text, male_limits text,
    female_limits text, significance text
) ON COMMIT DROP;
\copy seed_lab_csv (category, parameter_name, unit, male_limits, female_limits, significance) FROM 'data\master_health_parameters_reference_limits.csv' WITH (FORMAT csv, ENCODING 'UTF8')

CREATE TEMP TABLE seed_vitals_csv (
    row_no bigint GENERATED ALWAYS AS IDENTITY,
    category text, parameter_name text, unit text, male_limits text,
    female_limits text, thresholds text, significance text
) ON COMMIT DROP;
\copy seed_vitals_csv (category, parameter_name, unit, male_limits, female_limits, thresholds, significance) FROM 'data\daily_vitals_reference_limits.csv' WITH (FORMAT csv, ENCODING 'UTF8')

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM seed_lab_csv WHERE row_no = 1
        AND (category, parameter_name, unit, male_limits, female_limits, significance) =
            ('Category', 'Parameter Name', 'Standard Unit', 'Male Reference Limits',
             'Female Reference Limits', 'Clinical Significance')
    ) OR NOT EXISTS (SELECT 1 FROM seed_lab_csv WHERE row_no > 1) THEN
        RAISE EXCEPTION 'Lab CSV has an unexpected header or no data rows';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM seed_vitals_csv WHERE row_no = 1
        AND (category, parameter_name, unit, male_limits, female_limits, thresholds, significance) =
            ('Category', 'Parameter Name', 'Standard Unit', 'Adult Male Limits',
             'Adult Female Limits', 'Target / Clinical Thresholds', 'Clinical Significance')
    ) OR NOT EXISTS (SELECT 1 FROM seed_vitals_csv WHERE row_no > 1) THEN
        RAISE EXCEPTION 'Vitals CSV has an unexpected header or no data rows';
    END IF;
    IF EXISTS (SELECT 1 FROM seed_lab_csv WHERE row_no > 1 AND
               (NULLIF(btrim(category), '') IS NULL OR NULLIF(btrim(parameter_name), '') IS NULL))
       OR EXISTS (SELECT 1 FROM seed_vitals_csv WHERE row_no > 1 AND
                  (NULLIF(btrim(category), '') IS NULL OR NULLIF(btrim(parameter_name), '') IS NULL)) THEN
        RAISE EXCEPTION 'Reference CSV contains a row without a category or parameter name';
    END IF;
    IF EXISTS (SELECT 1 FROM seed_lab_csv WHERE row_no > 1
               GROUP BY lower(btrim(category)), lower(btrim(parameter_name)) HAVING count(*) > 1)
       OR EXISTS (SELECT 1 FROM seed_vitals_csv WHERE row_no > 1
                  GROUP BY lower(btrim(category)), lower(btrim(parameter_name)) HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Reference CSV contains duplicate category and parameter names';
    END IF;
    IF EXISTS (SELECT 1 FROM seed_practice_types s JOIN practice_types p
               ON lower(btrim(p.name)) = lower(btrim(s.name))
               WHERE p.prototype_id IS DISTINCT FROM s.prototype_id)
       OR EXISTS (SELECT 1 FROM seed_facility_types s JOIN facility_types f
                  ON lower(btrim(f.name)) = lower(btrim(s.name))
                  WHERE f.prototype_id IS DISTINCT FROM s.prototype_id) THEN
        RAISE EXCEPTION 'Existing practice or facility type conflicts with a seed name; review before loading';
    END IF;
    IF EXISTS (SELECT 1 FROM seed_practice_types s JOIN practice_types p USING (prototype_id) WHERE p.status = 'Deleted')
       OR EXISTS (SELECT 1 FROM seed_facility_types s JOIN facility_types f USING (prototype_id) WHERE f.status = 'Deleted')
       OR EXISTS (SELECT 1 FROM seed_specializations s JOIN specializations p USING (prototype_id) WHERE p.status = 'Deleted') THEN
        RAISE EXCEPTION 'A built-in seed record is marked Deleted; review before loading';
    END IF;
END $$;

INSERT INTO practice_types (prototype_id, name, description, status)
SELECT prototype_id, name, description, status FROM seed_practice_types
ON CONFLICT (prototype_id) DO NOTHING;

INSERT INTO facility_types (prototype_id, name, description, capabilities, status)
SELECT prototype_id, name, description, capabilities, status FROM seed_facility_types
ON CONFLICT (prototype_id) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM seed_specializations s
        JOIN practice_types p ON p.prototype_id = s.practice_prototype_id
        JOIN specializations e ON e.practice_type_id = p.id AND lower(btrim(e.name)) = lower(btrim(s.name))
        WHERE e.prototype_id IS DISTINCT FROM s.prototype_id
    ) OR EXISTS (
        SELECT 1 FROM seed_specializations s
        JOIN specializations e USING (prototype_id)
        JOIN practice_types p ON p.prototype_id = s.practice_prototype_id
        WHERE e.practice_type_id <> p.id
    ) THEN
        RAISE EXCEPTION 'Existing specialization conflicts with a seed record; review before loading';
    END IF;
END $$;

INSERT INTO specializations (prototype_id, practice_type_id, name, clinical_scope, standard_code, status)
SELECT s.prototype_id, p.id, s.name, s.clinical_scope, s.standard_code, s.status
FROM seed_specializations s JOIN practice_types p ON p.prototype_id = s.practice_prototype_id
ON CONFLICT (prototype_id) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM (SELECT DISTINCT lower(btrim(category)) AS name FROM seed_lab_csv WHERE row_no > 1) s
        JOIN tests t ON lower(btrim(t.name)) = s.name AND t.test_subgroup = 'Clinical'
        GROUP BY s.name HAVING count(*) > 1 OR bool_or(t.status = 'Deleted')
    ) OR EXISTS (
        SELECT 1 FROM (SELECT DISTINCT lower(btrim(category)) AS name FROM seed_vitals_csv WHERE row_no > 1) s
        JOIN vital_categories c ON lower(btrim(c.name)) = s.name
        GROUP BY s.name HAVING count(*) > 1 OR bool_or(c.status = 'Deleted')
    ) THEN
        RAISE EXCEPTION 'Reference category is ambiguous or deleted; review before loading';
    END IF;
END $$;

INSERT INTO tests (name, test_subgroup, description, status)
SELECT DISTINCT ON (lower(btrim(s.category))) btrim(s.category), 'Clinical', '', 'Active'
FROM seed_lab_csv s
WHERE s.row_no > 1 AND NOT EXISTS (
    SELECT 1 FROM tests t WHERE t.test_subgroup = 'Clinical'
    AND lower(btrim(t.name)) = lower(btrim(s.category))
)
ORDER BY lower(btrim(s.category)), s.row_no;

INSERT INTO vital_categories (name, status)
SELECT DISTINCT ON (lower(btrim(s.category))) btrim(s.category), 'Active'
FROM seed_vitals_csv s
WHERE s.row_no > 1 AND NOT EXISTS (
    SELECT 1 FROM vital_categories c WHERE lower(btrim(c.name)) = lower(btrim(s.category))
)
ORDER BY lower(btrim(s.category)), s.row_no;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM seed_lab_csv s
        JOIN tests t ON t.test_subgroup = 'Clinical' AND lower(btrim(t.name)) = lower(btrim(s.category))
        JOIN health_parameters p ON p.test_id = t.id AND lower(btrim(p.name)) = lower(btrim(s.parameter_name))
        WHERE s.row_no > 1 GROUP BY s.row_no HAVING count(*) > 1 OR bool_or(p.status = 'Deleted')
    ) OR EXISTS (
        SELECT 1 FROM seed_vitals_csv s
        JOIN vital_categories c ON lower(btrim(c.name)) = lower(btrim(s.category))
        JOIN vitals v ON v.vital_category_id = c.id AND lower(btrim(v.name)) = lower(btrim(s.parameter_name))
        WHERE s.row_no > 1 GROUP BY s.row_no HAVING count(*) > 1 OR bool_or(v.status = 'Deleted')
    ) THEN
        RAISE EXCEPTION 'Reference parameter or vital is ambiguous or deleted; review before loading';
    END IF;
END $$;

INSERT INTO health_parameters (test_id, name, unit, male_limits, female_limits, significance, status)
SELECT t.id, btrim(s.parameter_name), btrim(s.unit), btrim(s.male_limits),
       btrim(s.female_limits), btrim(s.significance), 'Active'
FROM seed_lab_csv s
JOIN tests t ON t.test_subgroup = 'Clinical' AND lower(btrim(t.name)) = lower(btrim(s.category))
WHERE s.row_no > 1 AND NOT EXISTS (
    SELECT 1 FROM health_parameters p
    WHERE p.test_id = t.id AND lower(btrim(p.name)) = lower(btrim(s.parameter_name))
);

INSERT INTO vitals (vital_category_id, name, unit, male_limits, female_limits, thresholds, significance, status)
SELECT c.id, btrim(s.parameter_name), btrim(s.unit), btrim(s.male_limits),
       btrim(s.female_limits), btrim(s.thresholds), btrim(s.significance), 'Active'
FROM seed_vitals_csv s
JOIN vital_categories c ON lower(btrim(c.name)) = lower(btrim(s.category))
WHERE s.row_no > 1 AND NOT EXISTS (
    SELECT 1 FROM vitals v
    WHERE v.vital_category_id = c.id AND lower(btrim(v.name)) = lower(btrim(s.parameter_name))
);

SELECT 'practice_types' AS table_name, count(*) AS total_rows FROM practice_types
UNION ALL SELECT 'specializations', count(*) FROM specializations
UNION ALL SELECT 'facility_types', count(*) FROM facility_types
UNION ALL SELECT 'tests', count(*) FROM tests
UNION ALL SELECT 'health_parameters', count(*) FROM health_parameters
UNION ALL SELECT 'vital_categories', count(*) FROM vital_categories
UNION ALL SELECT 'vitals', count(*) FROM vitals
ORDER BY table_name;

COMMIT;
