"use strict";

const fs = require("node:fs/promises");
const { Client } = require("pg");

function requiredText(value, label) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 500) {
    throw new Error(`${label} must be a non-empty, trimmed string of at most 500 characters.`);
  }
  return value;
}

function optionalText(value, label) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 10000) throw new Error(`${label} must be text.`);
  return value.trim();
}

function unique(items, label) {
  const ids = new Set();
  for (const item of items) {
    const id = requiredText(item.id, `${label} ID`);
    if (ids.has(id)) throw new Error(`Duplicate ${label} ID: ${id}`);
    ids.add(id);
  }
  return ids;
}

function dateValid(value, withTime) {
  const pattern = withTime
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
    : /^(\d{4})-(\d{2})-(\d{2})$/;
  const m = pattern.exec(value);
  if (!m) return false;
  const year = +m[1], month = +m[2], day = +m[3];
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 100 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day && (!withTime || (+m[4] < 24 && +m[5] < 60 && +(m[6] || 0) < 60));
}

function validate(data) {
  if (!data || data.format !== "medipulse-vitals-export-v1" || !data.patient) throw new Error("Unrecognized vitals export format.");
  for (const key of ["categories", "vitals", "bands", "readings"]) {
    if (!Array.isArray(data[key])) throw new Error(`${key} must be an array.`);
  }
  if (!data.readings.length) throw new Error("The export contains no readings.");
  requiredText(data.patient.username, "Patient username");
  requiredText(data.patient.fullName, "Patient name");
  optionalText(data.patient.gender, "Patient gender");
  if (data.patient.dob && !dateValid(data.patient.dob, false)) throw new Error("Patient date of birth is invalid.");
  const categories = unique(data.categories, "category");
  const vitals = unique(data.vitals, "vital");
  unique(data.bands, "band");
  unique(data.readings, "reading");
  const statuses = ["Active", "Draft", "Staged", "Deleted"];
  for (const item of data.categories) {
    requiredText(item.name, "Category name");
    if (!statuses.includes(item.status)) throw new Error("Invalid category status.");
  }
  for (const item of data.vitals) {
    requiredText(item.name, "Vital name");
    if (!categories.has(item.vitalCategoryId)) throw new Error(`Vital ${item.id} has an unknown category.`);
    if (!statuses.includes(item.status)) throw new Error("Invalid vital status.");
    for (const field of ["unit", "maleLimits", "femaleLimits", "thresholds", "significance"]) optionalText(item[field], field);
  }
  const positions = new Set();
  for (const band of data.bands) {
    requiredText(band.name, "Band name");
    if (!vitals.has(band.parameterId)) throw new Error(`Band ${band.id} has an unknown vital.`);
    if (!statuses.includes(band.status) || !["All", "Male", "Female"].includes(band.sex || "All") ||
        !["Normal", "Borderline", "Abnormal", "Critical"].includes(band.severity || "Normal")) throw new Error(`Invalid band ${band.id}.`);
    if (!Number.isSafeInteger(band.displayOrder) || band.displayOrder < 0 || positions.has(band.displayOrder)) throw new Error("Band ordering is invalid.");
    positions.add(band.displayOrder);
    for (const field of ["ageFrom", "ageTo", "lower", "upper"]) {
      if (band[field] !== undefined && band[field] !== null &&
          (typeof band[field] !== "number" || !Number.isFinite(band[field]))) throw new Error(`Invalid ${field} in band ${band.id}.`);
    }
    for (const field of ["ageFrom", "ageTo"]) {
      if (band[field] != null && (!Number.isInteger(band[field]) || band[field] < 0)) throw new Error(`Invalid ${field} in band ${band.id}.`);
    }
    if (band.lower == null && band.upper == null) throw new Error(`Band ${band.id} has no bounds.`);
    if (band.lower != null && band.upper != null && band.lower >= band.upper) throw new Error(`Band ${band.id} has invalid bounds.`);
    if (band.ageFrom != null && band.ageTo != null && band.ageFrom > band.ageTo) throw new Error(`Band ${band.id} has invalid ages.`);
  }
  for (const reading of data.readings) {
    if (reading.patientId !== data.patient.username) throw new Error(`Reading ${reading.id} belongs to another patient.`);
    if (typeof reading.recordedAt !== "string" || !dateValid(reading.recordedAt, true)) throw new Error(`Reading ${reading.id} has an invalid local timestamp.`);
    if (!Array.isArray(reading.readings) || !reading.readings.length) throw new Error(`Reading ${reading.id} has no values.`);
    const seen = new Set();
    for (const value of reading.readings) {
      if (!vitals.has(value.vitalId) || seen.has(value.vitalId)) throw new Error(`Reading ${reading.id} has an unknown or duplicate vital.`);
      if (typeof value.value !== "number" || !Number.isFinite(value.value) || value.value <= 0) throw new Error(`Reading ${reading.id} contains an invalid value.`);
      seen.add(value.vitalId);
    }
  }
  return data;
}

function assertMatch(condition, message) {
  if (!condition) throw new Error(message);
}

async function importVitals(client, data, apply) {
  validate(data);
  await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('medipulse-vitals-import'))");
    const migration = await client.query("SELECT version FROM schema_migrations WHERE version = '004_limit_band_order'");
    assertMatch(migration.rowCount === 1, "Apply migration 004_limit_band_order before importing.");
    const totals = { patients: 0, categories: 0, vitals: 0, bands: 0, readings: 0, existing: 0 };
    const patient = data.patient;
    let rows = await client.query("SELECT *, date_of_birth::text AS dob FROM patients WHERE prototype_id = $1", [patient.username]);
    if (rows.rowCount) {
      const p = rows.rows[0];
      assertMatch(p.full_name === patient.fullName && (p.gender || "") === (patient.gender || "") &&
        (p.dob || "") === (patient.dob || ""), "Patient already exists with different profile details; review before importing.");
      totals.existing++;
    } else {
      rows = await client.query("INSERT INTO patients (prototype_id, full_name, gender, date_of_birth) VALUES ($1,$2,$3,$4) RETURNING id",
        [patient.username, patient.fullName, patient.gender || null, patient.dob || null]);
      totals.patients++;
    }
    const patientId = rows.rows[0].id;
    const categories = new Map(), vitals = new Map();
    for (const category of data.categories) {
      rows = await client.query("SELECT * FROM vital_categories WHERE prototype_id = $1 OR lower(btrim(name)) = lower(btrim($2))", [category.id, category.name]);
      assertMatch(rows.rowCount <= 1, `Category ${category.id} is ambiguous.`);
      if (rows.rowCount) {
        const c = rows.rows[0];
        assertMatch(c.status === category.status && c.status !== "Deleted" &&
          c.name.trim().toLowerCase() === category.name.toLowerCase() &&
          (!c.prototype_id || c.prototype_id === category.id), `Category ${category.id} conflicts with the database.`);
        totals.existing++;
      } else {
        rows = await client.query("INSERT INTO vital_categories (prototype_id,name,status) VALUES ($1,$2,$3) RETURNING id", [category.id, category.name, category.status]);
        totals.categories++;
      }
      categories.set(category.id, rows.rows[0].id);
    }
    for (const vital of data.vitals) {
      const categoryId = categories.get(vital.vitalCategoryId);
      rows = await client.query("SELECT * FROM vitals WHERE prototype_id = $1 OR (vital_category_id = $2 AND lower(btrim(name)) = lower(btrim($3)))", [vital.id, categoryId, vital.name]);
      assertMatch(rows.rowCount <= 1, `Vital ${vital.id} is ambiguous.`);
      if (rows.rowCount) {
        const v = rows.rows[0];
        assertMatch(v.vital_category_id === categoryId && v.name.trim().toLowerCase() === vital.name.toLowerCase() &&
          (!v.prototype_id || v.prototype_id === vital.id) && v.status === vital.status && v.status !== "Deleted" &&
          ["unit", "male_limits", "female_limits", "thresholds", "significance"].every((key, i) =>
            (v[key] || "").trim() === optionalText(vital[["unit", "maleLimits", "femaleLimits", "thresholds", "significance"][i]], key)),
        `Vital ${vital.id} differs from the database definition; review before importing.`);
        totals.existing++;
      } else {
        rows = await client.query("INSERT INTO vitals (prototype_id,vital_category_id,name,unit,male_limits,female_limits,thresholds,significance,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
          [vital.id, categoryId, vital.name, ...["unit", "maleLimits", "femaleLimits", "thresholds", "significance"].map(key => optionalText(vital[key], key)), vital.status]);
        totals.vitals++;
      }
      vitals.set(vital.id, rows.rows[0].id);
    }
    assertMatch(new Set(vitals.values()).size === vitals.size, "Multiple browser vitals map to the same database vital.");
    if (vitals.size) {
      const existingBands = await client.query("SELECT prototype_id FROM limit_bands WHERE vital_id = ANY($1::uuid[])", [[...vitals.values()]]);
      const importedIds = new Set(data.bands.map(band => band.id));
      assertMatch(existingBands.rows.every(band => band.prototype_id && importedIds.has(band.prototype_id)),
        "A referenced vital already has other database limit bands; review before importing to avoid changing band precedence.");
    }
    for (const band of data.bands) {
      const values = [band.id, vitals.get(band.parameterId), band.name, band.sex || "All", band.ageFrom ?? null, band.ageTo ?? null,
        band.lower ?? null, band.upper ?? null, band.severity || "Normal", band.status, band.displayOrder];
      rows = await client.query(`SELECT id, vital_id = $2 AND name = $3 AND sex = $4
        AND age_from IS NOT DISTINCT FROM $5::integer AND age_to IS NOT DISTINCT FROM $6::integer
        AND lower_bound IS NOT DISTINCT FROM $7::numeric AND upper_bound IS NOT DISTINCT FROM $8::numeric
        AND severity = $9 AND status = $10 AND display_order = $11 AS matches
        FROM limit_bands WHERE prototype_id = $1`, values);
      if (rows.rowCount) {
        assertMatch(rows.rows[0].matches, `Band ${band.id} differs from the database; review before importing.`);
        totals.existing++;
      } else {
        await client.query(`INSERT INTO limit_bands (prototype_id,vital_id,name,sex,age_from,age_to,lower_bound,upper_bound,severity,status,display_order)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, values);
        totals.bands++;
      }
    }
    for (const reading of data.readings) {
      rows = await client.query("SELECT id, patient_id = $2 AND recorded_at = $3::timestamp AS matches FROM vital_readings WHERE prototype_id = $1", [reading.id, patientId, reading.recordedAt]);
      let readingId;
      if (rows.rowCount) {
        assertMatch(rows.rows[0].matches, `Reading ${reading.id} differs from the database.`);
        readingId = rows.rows[0].id;
        const stored = await client.query("SELECT vital_id, value::text FROM vital_reading_values WHERE vital_reading_id = $1", [readingId]);
        assertMatch(stored.rowCount === reading.readings.length && reading.readings.every(value =>
          stored.rows.some(row => row.vital_id === vitals.get(value.vitalId) && Number(row.value) === value.value)),
        `Reading ${reading.id} contains different values in the database.`);
        totals.existing++;
      } else {
        rows = await client.query("INSERT INTO vital_readings (prototype_id, patient_id, recorded_at) VALUES ($1,$2,$3::timestamp) RETURNING id", [reading.id, patientId, reading.recordedAt]);
        readingId = rows.rows[0].id;
        for (const value of reading.readings) {
          await client.query("INSERT INTO vital_reading_values (vital_reading_id, vital_id, value) VALUES ($1,$2,$3)", [readingId, vitals.get(value.vitalId), value.value]);
        }
        totals.readings++;
      }
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return totals;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || !["--check", "--apply"].includes(args[0])) throw new Error("Usage: npm run import:vitals -- --check|--apply <export.json>");
  const url = new URL(process.env.DATABASE_URL || "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("DATABASE_URL must be a PostgreSQL URL with sslmode=verify-full.");
  }
  for (const key of url.searchParams.keys()) {
    if (key !== "sslmode") throw new Error(`Unsupported DATABASE_URL option: ${key}`);
  }
  url.searchParams.delete("sslmode");
  const raw = await fs.readFile(args[1], "utf8");
  if (Buffer.byteLength(raw) > 10 * 1024 * 1024) throw new Error("Export exceeds the 10 MB limit.");
  const data = validate(JSON.parse(raw));
  const client = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: true } });
  await client.connect();
  try {
    const totals = await importVitals(client, data, args[0] === "--apply");
    console.log(`${args[0] === "--apply" ? "Committed" : "Checked and rolled back"}: ${JSON.stringify(totals)}`);
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Vitals import failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { validate, importVitals };
