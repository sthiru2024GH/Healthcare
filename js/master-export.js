"use strict";

const masterFields = {
  calorieChart: ["id", "category", "name", "serving", "caloriesMin", "caloriesMax", "status"],
  practiceTypes: ["id", "name", "description", "status"],
  specializations: ["id", "practiceId", "name", "clinicalScope", "standardCode", "status"],
  facilityTypes: ["id", "name", "description", "capabilities", "status"],
  facilities: ["id", "facilityTypeId", "name", "address", "status"],
  tests: ["id", "name", "testSubgroup", "description", "status"],
  parameters: ["id", "testId", "name", "unit", "maleLimits", "femaleLimits", "significance", "status"],
  vitalCategories: ["id", "name", "status"],
  vitals: ["id", "vitalCategoryId", "name", "unit", "maleLimits", "femaleLimits", "thresholds", "significance", "status"],
  prescriptionTypes: ["id", "name", "practiceIds", "status"],
  practitioners: ["id", "practiceId", "specializationId", "name", "status"],
  limitBands: ["id", "parameterId", "name", "sex", "ageFrom", "ageTo", "lower", "upper", "severity", "status"]
};

document.querySelector("#export-masters").addEventListener("click", () => {
  const message = document.querySelector("#export-message");
  try {
    const raw = localStorage.getItem("medipulse-demo-v1");
    if (!raw) throw new Error("No master data was found at this browser address.");
    const state = JSON.parse(raw);
    const collections = {};
    for (const [key, fields] of Object.entries(masterFields)) {
      if (!Array.isArray(state[key])) throw new Error(`Missing master collection: ${key}. Open Groups master first to initialize the calorie chart.`);
      collections[key] = state[key].map((record, index) => {
        const result = {};
        for (const field of fields) if (Object.hasOwn(record, field)) result[field] = record[field];
        if (key === "limitBands") result.displayOrder = index;
        return result;
      });
    }
    const blob = new Blob([JSON.stringify({ format: "medipulse-master-export-v1", collections }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "medipulse-master-export.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.textContent = "Export created. Review every field for personal or sensitive data before importing.";
  } catch (error) {
    console.error("Master export failed:", error);
    message.textContent = `Export failed: ${error.message}`;
  }
});
