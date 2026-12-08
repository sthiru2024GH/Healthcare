BEGIN;

CREATE TABLE schema_migrations (
    version text PRIMARY KEY,
    applied_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE patients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    full_name text NOT NULL,
    gender text,
    date_of_birth date,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE practice_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    name text NOT NULL,
    description text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE specializations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    practice_type_id uuid NOT NULL REFERENCES practice_types(id) ON DELETE RESTRICT,
    name text NOT NULL,
    clinical_scope text,
    standard_code text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted')),
    UNIQUE (id, practice_type_id)
);

CREATE TABLE facility_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    name text NOT NULL,
    description text,
    capabilities text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE facilities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    facility_type_id uuid NOT NULL REFERENCES facility_types(id) ON DELETE RESTRICT,
    name text NOT NULL,
    address text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE tests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    name text NOT NULL,
    test_subgroup text NOT NULL DEFAULT 'Clinical'
        CHECK (test_subgroup IN ('Clinical', 'Interventional')),
    description text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE health_parameters (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    test_id uuid NOT NULL REFERENCES tests(id) ON DELETE RESTRICT,
    name text NOT NULL,
    unit text,
    male_limits text,
    female_limits text,
    significance text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted')),
    UNIQUE (id, test_id)
);

CREATE UNIQUE INDEX health_parameters_test_name_uq
    ON health_parameters (test_id, lower(name));

CREATE TABLE vital_categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    name text NOT NULL,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE vitals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    vital_category_id uuid NOT NULL REFERENCES vital_categories(id) ON DELETE RESTRICT,
    name text NOT NULL,
    unit text,
    male_limits text,
    female_limits text,
    thresholds text,
    significance text,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE UNIQUE INDEX vitals_category_name_uq
    ON vitals (vital_category_id, lower(name));

CREATE TABLE prescription_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    name text NOT NULL,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE prescription_type_practice_types (
    prescription_type_id uuid NOT NULL
        REFERENCES prescription_types(id) ON DELETE CASCADE,
    practice_type_id uuid NOT NULL
        REFERENCES practice_types(id) ON DELETE RESTRICT,
    PRIMARY KEY (prescription_type_id, practice_type_id)
);

CREATE TABLE practitioners (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    practice_type_id uuid NOT NULL,
    specialization_id uuid NOT NULL,
    name text NOT NULL,
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted')),
    FOREIGN KEY (specialization_id, practice_type_id)
        REFERENCES specializations(id, practice_type_id) ON DELETE RESTRICT
);

CREATE TABLE limit_bands (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    health_parameter_id uuid REFERENCES health_parameters(id) ON DELETE RESTRICT,
    vital_id uuid REFERENCES vitals(id) ON DELETE RESTRICT,
    name text NOT NULL,
    sex text NOT NULL DEFAULT 'All' CHECK (sex IN ('All', 'Male', 'Female')),
    age_from integer CHECK (age_from IS NULL OR age_from >= 0),
    age_to integer CHECK (age_to IS NULL OR age_to >= 0),
    lower_bound numeric,
    upper_bound numeric,
    severity text NOT NULL DEFAULT 'Normal'
        CHECK (severity IN ('Normal', 'Borderline', 'Abnormal', 'Critical')),
    status text NOT NULL DEFAULT 'Active'
        CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted')),
    CHECK ((health_parameter_id IS NOT NULL) <> (vital_id IS NOT NULL)),
    CHECK (age_from IS NULL OR age_to IS NULL OR age_from <= age_to),
    CHECK (lower_bound IS NULL OR upper_bound IS NULL OR lower_bound < upper_bound),
    CHECK (lower_bound IS NOT NULL OR upper_bound IS NOT NULL)
);

INSERT INTO schema_migrations (version) VALUES ('001_core');

COMMIT;
