"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");

test("export includes only signed-in patient's readings and referenced catalogue", async () => {
  const state = {
    vitalReadings: [
      { id: "R1", patientId: "patient", readings: [{ vitalId: "V1", value: 3 }] },
      { id: "R2", patientId: "other", readings: [{ vitalId: "V2", value: 4 }] }
    ],
    vitals: [{ id: "V1", vitalCategoryId: "C1" }, { id: "V2", vitalCategoryId: "C2" }],
    vitalCategories: [{ id: "C1" }, { id: "C2" }],
    limitBands: [{ id: "B0", parameterId: "V2" }, { id: "B1", parameterId: "V1" }]
  };
  const user = { role: "Patient", username: "patient", fullName: "Sample" };
  const storage = { "medipulse-demo-user-v1": JSON.stringify(user), "medipulse-demo-v1": JSON.stringify(state) };
  const message = {};
  let handler, captured;
  const button = { addEventListener: (_, fn) => { handler = fn; } };
  const document = {
    querySelector: selector => selector === "#export" ? button : message,
    createElement: () => ({ click() {} })
  };
  const URL = { createObjectURL(blob) { captured = blob; return "blob:test"; }, revokeObjectURL() {} };
  runInNewContext(readFileSync(join(__dirname, "vitals-export.js"), "utf8"), {
    document, localStorage: { getItem: key => storage[key] }, URL, Blob, setTimeout: () => {}, console
  });
  handler();
  const data = JSON.parse(await captured.text());
  assert.equal(data.patient.username, "patient");
  assert.deepEqual(data.readings.map(item => item.id), ["R1"]);
  assert.deepEqual(data.vitals.map(item => item.id), ["V1"]);
  assert.equal(data.bands[0].displayOrder, 1);
  assert.match(message.textContent, /Exported 1 readings/);
});
