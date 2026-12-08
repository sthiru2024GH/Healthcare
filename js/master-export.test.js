"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");
const { definitions } = require("../database/import-masters");

test("master export excludes patient and event data and unlisted fields", async () => {
  const state = Object.fromEntries(definitions.map(item => [item.key, []]));
  state.practiceTypes = [{ id: "P1", name: "Practice", status: "Active", patientId: "sensitive" }];
  state.patients = [{ id: "sensitive" }];
  state.vitalReadings = [{ id: "sensitive" }];
  const message = {};
  let handler, captured;
  runInNewContext(readFileSync(join(__dirname, "master-export.js"), "utf8"), {
    document: {
      querySelector: selector => selector === "#export-masters" ? { addEventListener: (_, fn) => { handler = fn; } } : message,
      createElement: () => ({ click() {} })
    },
    localStorage: { getItem: () => JSON.stringify(state) },
    URL: { createObjectURL(blob) { captured = blob; return "blob:test"; }, revokeObjectURL() {} },
    Blob, setTimeout: () => {}, console
  });
  handler();
  const output = JSON.parse(await captured.text());
  assert.equal(output.collections.practiceTypes[0].patientId, undefined);
  assert.equal(output.collections.patients, undefined);
  assert.equal(output.collections.vitalReadings, undefined);
  assert.match(message.textContent, /Review every field/);
});
