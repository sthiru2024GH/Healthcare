BEGIN;

CREATE TABLE prescriptions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    practitioner_id uuid NOT NULL REFERENCES practitioners(id) ON DELETE RESTRICT,
    prescription_type_id uuid REFERENCES prescription_types(id) ON DELETE RESTRICT,
    type_name text NOT NULL DEFAULT 'Clinical',
    issued_at timestamp without time zone NOT NULL,
    notes text,
    is_closed boolean NOT NULL DEFAULT false,
    symptom_entries jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(symptom_entries) = 'array'),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    UNIQUE (id, practitioner_id, patient_id)
);

CREATE INDEX prescriptions_patient_issued_at_idx
    ON prescriptions (patient_id, issued_at DESC);

CREATE TABLE prescription_diagnoses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    prescription_id uuid NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    test_id uuid NOT NULL REFERENCES tests(id) ON DELETE RESTRICT,
    UNIQUE (prescription_id, test_id)
);

CREATE TABLE prescription_medications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    prescription_id uuid NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    drug_name text NOT NULL,
    quantity numeric NOT NULL CHECK (quantity > 0),
    unit text NOT NULL,
    timings text[] NOT NULL CHECK (cardinality(timings) > 0),
    meal_qualifier text NOT NULL
);

CREATE INDEX prescription_medications_prescription_idx
    ON prescription_medications (prescription_id);

INSERT INTO schema_migrations (version) VALUES ('002_prescriptions');

COMMIT;
