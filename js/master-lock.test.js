"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");

function app() {
  const source = readFileSync(join(__dirname, "app.js"), "utf8").replace(
    '  document.addEventListener("DOMContentLoaded", init, { once: true });',
    "  globalThis.testApi = { seed, editableMasterFields, masterUsage, restrictMasterChanges, importCatalog, importVitals, setState(value) { state = value; } };"
  );
  const context = { document: { querySelector: () => null }, window: {}, structuredClone, console };
  runInNewContext(source, context);
  const api = context.testApi;
  assert.ok(api);
  const state = structuredClone(api.seed);
  api.setState(state);
  return { api, state };
}

test("referenced masters only accept their descriptive fields", () => {
  const { api, state } = app();
  state.tests.push({ id: "T", name: "Test", description: "", status: "Active" });
  state.parameters.push({ id: "P", testId: "T", name: "Parameter", status: "Active" });
  assert.equal(api.masterUsage("tests", "T").count, 1);
  assert.equal(api.restrictMasterChanges("tests", state.tests[0], { description: "Updated" }).description, "Updated");
  assert.equal(api.restrictMasterChanges("tests", state.tests[0], { description: "Updated", name: "Changed" }), null);
  assert.equal(api.editableMasterFields("calorieChart").length, 0);
});

test("CSV updates preserve units and ranges of referenced parameters and vitals", () => {
  const { api, state } = app();
  state.tests.push({ id: "T", name: "Panel", status: "Active" });
  state.parameters.push({ id: "P", testId: "T", name: "Parameter", unit: "old", maleLimits: "1-2", femaleLimits: "1-2", significance: "", status: "Active" });
  state.vitalCategories.push({ id: "C", name: "Category", status: "Active" });
  state.vitals.push({ id: "V", vitalCategoryId: "C", name: "Vital", unit: "old", maleLimits: "1-2", femaleLimits: "1-2", thresholds: "old", significance: "", status: "Active" });
  state.limitBands.push({ id: "B1", parameterId: "P", status: "Active" }, { id: "B2", parameterId: "V", status: "Active" });
  const catalog = "Category,Parameter Name,Standard Unit,Male Reference Limits,Female Reference Limits,Clinical Significance\nPanel,Parameter,new,3-4,3-4,updated";
  const vitals = "Category,Parameter Name,Standard Unit,Adult Male Limits,Adult Female Limits,Target / Clinical Thresholds,Clinical Significance\nCategory,Vital,new,3-4,3-4,new,updated";
  assert.equal(api.importCatalog(catalog).protected, 3);
  assert.equal(api.importVitals(vitals).protected, 4);
  assert.equal(state.parameters[0].unit, "old");
  assert.equal(state.parameters[0].significance, "updated");
  assert.equal(state.vitals[0].thresholds, "old");
  assert.equal(state.vitals[0].significance, "updated");
});
