"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { validate, definitions } = require("../database/import-masters");

test("calorie chart retains the supplied servings and ranges", () => {
  const lines = readFileSync(join(__dirname, "..", "data", "south_indian_calorie_chart.csv"), "utf8").trim().split(/\r?\n/);
  assert.equal(lines.shift(), "Category,Food,Serving,Minimum kcal,Maximum kcal");
  assert.equal(lines.length, 66);
  assert(lines.includes("Breakfast,Idli,1 medium,55,65"));
  assert(lines.includes("Dinner,Idli,2 medium,110,130"));
  assert(lines.includes("Beverages,Green tea without sugar,1 cup,0,3"));
  for (const line of lines) {
    const [category, name, serving, min, max] = line.split(",");
    assert(category && name && serving && min !== "" && max !== "");
    assert(Number(min) >= 0 && Number(max) >= Number(min));
  }
});

test("master import validates calorie ranges", () => {
  const collections = Object.fromEntries(definitions.map(item => [item.key, []]));
  collections.calorieChart = [{ id: "CAL-1", category: "Food", name: "Example", serving: "1 cup", caloriesMin: 0, caloriesMax: 10, status: "Active" }];
  const data = { format: "medipulse-master-export-v1", collections };
  assert.doesNotThrow(() => validate(data));
  collections.calorieChart[0].caloriesMax = -1;
  assert.throws(() => validate(data), /Invalid calorie chart item/);
});
