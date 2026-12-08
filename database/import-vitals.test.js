"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Client } = require("pg");
const { validate, importVitals } = require("./import-vitals");

function fixture() {
  return {
    format: "medipulse-vitals-export-v1",
    patient: { username: "synthetic-patient", fullName: "Synthetic Patient", gender: "Male", dob: "1980-01-01" },
    categories: [{ id: "CAT-1", name: "Test category", status: "Active" }],
    vitals: [{ id: "VITAL-1", vitalCategoryId: "CAT-1", name: "Test vital", unit: "unit", status: "Active" }],
    bands: [{ id: "BAND-1", parameterId: "VITAL-1", name: "Normal", sex: "All", lower: 1, upper: 10, severity: "Normal", status: "Active", displayOrder: 0 }],
    readings: [{ id: "READ-1", patientId: "synthetic-patient", recordedAt: "2025-02-01T10:15", readings: [{ vitalId: "VITAL-1", value: 5 }] }]
  };
}

test("validates patient ownership, dates, duplicate values and bounds", () => {
  assert.doesNotThrow(() => validate(fixture()));
  const invalid = fixture();
  invalid.readings[0].patientId = "different-patient";
  assert.throws(() => validate(invalid), /another patient/);
  invalid.readings[0].patientId = "synthetic-patient";
  invalid.readings[0].recordedAt = "2025-02-30T10:15";
  assert.throws(() => validate(invalid), /timestamp/);
  invalid.readings[0].recordedAt = "2025-02-01T10:15";
  invalid.readings[0].readings.push({ vitalId: "VITAL-1", value: 2 });
  assert.throws(() => validate(invalid), /duplicate vital/);
  invalid.readings[0].readings.pop();
  invalid.bands[0].upper = 0;
  assert.throws(() => validate(invalid), /invalid bounds/);
});

test("PostgreSQL import is transactional and idempotent", { skip: !process.env.MEDIPULSE_TEST_DATABASE_URL }, async t => {
  const client = new Client({ connectionString: process.env.MEDIPULSE_TEST_DATABASE_URL });
  await client.connect();
  t.after(() => client.end());
  const data = fixture();
  const preview = await importVitals(client, data, false);
  assert.equal(preview.readings, 1);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM patients")).rows[0].n, 0);
  const result = await importVitals(client, data, true);
  assert.equal(result.readings, 1);
  assert.equal(result.bands, 1);
  const repeat = await importVitals(client, data, true);
  assert.equal(repeat.readings, 0);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM vital_readings")).rows[0].n, 1);
  const conflict = fixture();
  conflict.readings[0].readings[0].value = 7;
  conflict.readings.push({ id: "READ-2", patientId: "synthetic-patient", recordedAt: "2025-02-02T10:15", readings: [{ vitalId: "VITAL-1", value: 8 }] });
  await assert.rejects(importVitals(client, conflict, true), /different values/);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM vital_readings")).rows[0].n, 1);
  const localTime = await client.query("SELECT to_char(recorded_at, 'YYYY-MM-DD\"T\"HH24:MI') AS time FROM vital_readings");
  assert.equal(localTime.rows[0].time, "2025-02-01T10:15");
  const seeded = await client.query(`SELECT c.name AS category, v.name, v.unit, v.male_limits, v.female_limits, v.thresholds, v.significance
    FROM vitals v JOIN vital_categories c ON c.id = v.vital_category_id WHERE v.name = 'Systolic Blood Pressure (SBP)'`);
  assert.equal(seeded.rowCount, 1);
  const s = seeded.rows[0];
  const matched = fixture();
  matched.patient = { username: "synthetic-second", fullName: "Synthetic Second", gender: "", dob: "" };
  matched.categories = [{ id: "BROWSER-CAT", name: s.category, status: "Active" }];
  matched.vitals = [{ id: "BROWSER-VITAL", vitalCategoryId: "BROWSER-CAT", name: s.name, unit: s.unit,
    maleLimits: s.male_limits, femaleLimits: s.female_limits, thresholds: s.thresholds, significance: s.significance, status: "Active" }];
  matched.bands = [];
  matched.readings = [{ id: "BROWSER-READ", patientId: "synthetic-second", recordedAt: "2025-01-02T10:00", readings: [{ vitalId: "BROWSER-VITAL", value: 120 }] }];
  const mapped = await importVitals(client, matched, false);
  assert.equal(mapped.categories, 0);
  assert.equal(mapped.vitals, 0);
  matched.vitals[0].unit = "different";
  await assert.rejects(importVitals(client, matched, true), /differs from the database definition/);
  assert.equal((await client.query("SELECT count(*)::int AS n FROM patients WHERE prototype_id = 'synthetic-second'")).rows[0].n, 0);
});
