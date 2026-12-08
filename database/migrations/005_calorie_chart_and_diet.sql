BEGIN;

CREATE TABLE calorie_chart_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    category text NOT NULL,
    name text NOT NULL,
    serving text NOT NULL,
    calories_min numeric NOT NULL CHECK (calories_min >= 0),
    calories_max numeric NOT NULL CHECK (calories_max >= calories_min),
    status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Draft', 'Staged', 'Deleted'))
);

CREATE TABLE diet_days (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prototype_id text UNIQUE,
    patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    diet_date date NOT NULL,
    notes text NOT NULL DEFAULT '',
    UNIQUE (patient_id, diet_date)
);

CREATE TABLE diet_day_items (
    diet_day_id uuid NOT NULL REFERENCES diet_days(id) ON DELETE CASCADE,
    position integer NOT NULL CHECK (position >= 0),
    calorie_chart_item_id uuid NOT NULL REFERENCES calorie_chart_items(id) ON DELETE RESTRICT,
    servings numeric NOT NULL CHECK (servings > 0),
    PRIMARY KEY (diet_day_id, position)
);

INSERT INTO schema_migrations (version) VALUES ('005_calorie_chart_and_diet');
COMMIT;
