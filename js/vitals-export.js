"use strict";

document.querySelector("#export").addEventListener("click", () => {
  const message = document.querySelector("#message");
  try {
    const user = JSON.parse(localStorage.getItem("medipulse-demo-user-v1") || "null");
    const state = JSON.parse(localStorage.getItem("medipulse-demo-v1") || "null");
    if (!user || user.role !== "Patient" || !user.username) throw new Error("Sign in to the original demo as the patient first.");
    if (!state || !Array.isArray(state.vitalReadings) || !Array.isArray(state.vitals) ||
        !Array.isArray(state.vitalCategories) || !Array.isArray(state.limitBands)) {
      throw new Error("This browser does not contain a complete vitals catalogue and reading list.");
    }
    const readings = state.vitalReadings.filter(reading => reading.patientId === user.username);
    if (!readings.length) throw new Error("No vitals were found for this patient on this browser origin.");
    const vitalIds = new Set(readings.flatMap(reading => reading.readings.map(value => value.vitalId)));
    const vitals = state.vitals.filter(vital => vitalIds.has(vital.id));
    if (vitals.length !== vitalIds.size) throw new Error("A recorded vital is missing from the browser catalogue.");
    const categoryIds = new Set(vitals.map(vital => vital.vitalCategoryId));
    const categories = state.vitalCategories.filter(category => categoryIds.has(category.id));
    if (categories.length !== categoryIds.size) throw new Error("A referenced vital category is missing from the browser catalogue.");
    const bands = state.limitBands.map((band, displayOrder) => ({ ...band, displayOrder }))
      .filter(band => vitalIds.has(band.parameterId));
    const data = {
      format: "medipulse-vitals-export-v1",
      patient: { username: user.username, fullName: user.fullName || user.username, gender: user.gender || "", dob: user.dob || "" },
      categories, vitals, bands, readings
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "medipulse-vitals-export.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.textContent = `Exported ${readings.length} readings, ${vitals.length} vital definitions and ${bands.length} limit bands.`;
  } catch (error) {
    console.error("Vitals export failed:", error);
    message.textContent = `Export failed: ${error.message}`;
  }
});
