BEGIN;

ALTER TABLE limit_bands ADD COLUMN display_order integer;
CREATE INDEX limit_bands_vital_order_idx ON limit_bands (vital_id, display_order);

INSERT INTO schema_migrations (version) VALUES ('004_limit_band_order');

COMMIT;
