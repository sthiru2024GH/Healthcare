BEGIN;

CREATE TABLE vital_readings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    recorded_at timestamp without time zone NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX vital_readings_patient_recorded_at_idx
    ON vital_readings (patient_id, recorded_at DESC);

CREATE TABLE vital_reading_values (
    vital_reading_id uuid NOT NULL REFERENCES vital_readings(id) ON DELETE CASCADE,
    vital_id uuid NOT NULL REFERENCES vitals(id) ON DELETE RESTRICT,
    value numeric NOT NULL CHECK (value > 0),
    PRIMARY KEY (vital_reading_id, vital_id)
);

CREATE TABLE lab_results (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    facility_id uuid NOT NULL REFERENCES facilities(id) ON DELETE RESTRICT,
    test_id uuid NOT NULL REFERENCES tests(id) ON DELETE RESTRICT,
    recorded_at timestamp without time zone NOT NULL,
    requested_by_practitioner_id uuid REFERENCES practitioners(id) ON DELETE RESTRICT,
    prescription_id uuid REFERENCES prescriptions(id) ON DELETE RESTRICT,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CHECK (
        (requested_by_practitioner_id IS NULL AND prescription_id IS NULL)
        OR
        (requested_by_practitioner_id IS NOT NULL AND prescription_id IS NOT NULL)
    ),
    FOREIGN KEY (prescription_id, requested_by_practitioner_id, patient_id)
        REFERENCES prescriptions(id, practitioner_id, patient_id) ON DELETE RESTRICT,
    FOREIGN KEY (prescription_id, test_id)
        REFERENCES prescription_diagnoses(prescription_id, test_id) ON DELETE RESTRICT,
    UNIQUE (id, test_id)
);

CREATE INDEX lab_results_patient_recorded_at_idx
    ON lab_results (patient_id, recorded_at DESC);

CREATE TABLE lab_result_values (
    lab_result_id uuid NOT NULL,
    test_id uuid NOT NULL,
    parameter_id uuid NOT NULL,
    value numeric NOT NULL CHECK (value >= 0),
    PRIMARY KEY (lab_result_id, parameter_id),
    FOREIGN KEY (lab_result_id, test_id)
        REFERENCES lab_results(id, test_id) ON DELETE CASCADE,
    FOREIGN KEY (parameter_id, test_id)
        REFERENCES health_parameters(id, test_id) ON DELETE RESTRICT
);

INSERT INTO schema_migrations (version) VALUES ('003_vitals_and_labs');

COMMIT;
