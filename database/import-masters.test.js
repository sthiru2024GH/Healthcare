"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Client } = require("pg");
const { validate, importMasters, definitions } = require("./import-masters");

function fixture() {
  const collections = Object.fromEntries(definitions.map(item => [item.key, []]));
  collections.practiceTypes = [{ id: "PRAC-ALLO-01", name: "Allopathy", description: "Updated description", status: "Active" }];
  collections.specializations = [{ id: "SPEC-CARD-04", practiceId: "PRAC-ALLO-01", name: "Cardiology", clinicalScope: "Cardiovascular medicine and coronary care", standardCode: "SNOMED-394579002", status: "Active" }];
  collections.facilityTypes = [{ id: "FAC-LAB-04", name: "Diagnostic Test Lab", description: "Clinical laboratory services", capabilities: "Laboratory · Calibration", status: "Active" }];
  collections.facilities = [{ id: "F-1", facilityTypeId: "FAC-LAB-04", name: "Demo Lab", address: "Demo address", status: "Active" }];
  collections.prescriptionTypes = [{ id: "T-1", name: "Clinical", practiceIds: ["PRAC-ALLO-01"], status: "Active" }];
  collections.practitioners = [{ id: "P-1", practiceId: "PRAC-ALLO-01", specializationId: "SPEC-CARD-04", name: "Demo Practitioner", status: "Active" }];
  collections.vitalCategories = [{ id: "C-1", name: "Hemodynamics", status: "Active" }];
  collections.vitals = [{ id: "V-1", vitalCategoryId: "C-1", name: "Systolic Blood Pressure (SBP)", unit: "mmHg", status: "Active" }];
  collections.limitBands = [{ id: "B-1", parameterId: "V-1", name: "Normal", lower: 90, upper: 120, displayOrder: 0, status: "Active" }];
  return { format: "medipulse-master-export-v1", collections };
}

test("master import rejects missing collections and invalid bands", () => {
  assert.doesNotThrow(() => validate(fixture()));
  const data = fixture();
  delete data.collections.tests;
  assert.throws(() => validate(data), /Missing master collection/);
  data.collections.tests = [];
  data.collections.limitBands[0].upper = 1;
  assert.throws(() => validate(data), /Invalid band bounds/);
});

test("master import updates and inserts atomically, is repeatable, and rejects clinical databases", { skip: !process.env.MEDIPULSE_TEST_DATABASE_URL }, async t => {
  const client = new Client({ connectionString: process.env.MEDIPULSE_TEST_DATABASE_URL });
  await client.connect();
  t.after(() => client.end());
  const data = fixture();
  const preview = await importMasters(client, data, false);
  assert(preview.some(item => item.action === "update" && item.collection === "practiceTypes"));
  assert.equal((await client.query("SELECT count(*)::int AS n FROM facilities")).rows[0].n, 0);
  await importMasters(client, data, true);
  assert.equal((await client.query("SELECT description FROM practice_types WHERE prototype_id = 'PRAC-ALLO-01'")).rows[0].description, "Updated description");
  assert.equal((await client.query("SELECT count(*)::int AS n FROM prescription_type_practice_types")).rows[0].n, 1);
  assert.deepEqual(await importMasters(client, data, true), []);
  const bad = fixture();
  bad.collections.facilities[0].facilityTypeId = "unknown";
  await assert.rejects(importMasters(client, bad, true), /Missing facilityTypes/);
  await client.query("INSERT INTO patients (full_name) VALUES ('Synthetic')");
  await assert.rejects(importMasters(client, data, true), /contains patient or clinical records/);
});
