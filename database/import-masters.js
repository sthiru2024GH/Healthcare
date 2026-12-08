"use strict";

const fs = require("node:fs/promises");
const { Client } = require("pg");

const definitions = [
  { key: "calorieChart", table: "calorie_chart_items", fields: { category: "category", name: "name", serving: "serving", caloriesMin: "calories_min", caloriesMax: "calories_max", status: "status" }, naturalExtra: ["category", "serving"] },
  { key: "practiceTypes", table: "practice_types", fields: { name: "name", description: "description", status: "status" } },
  { key: "specializations", table: "specializations", parent: ["practiceId", "practiceTypes", "practice_type_id"], fields: { name: "name", clinicalScope: "clinical_scope", standardCode: "standard_code", status: "status" } },
  { key: "facilityTypes", table: "facility_types", fields: { name: "name", description: "description", capabilities: "capabilities", status: "status" } },
  { key: "facilities", table: "facilities", parent: ["facilityTypeId", "facilityTypes", "facility_type_id"], fields: { name: "name", address: "address", status: "status" } },
  { key: "tests", table: "tests", fields: { name: "name", testSubgroup: "test_subgroup", description: "description", status: "status" }, discriminator: "test_subgroup" },
  { key: "parameters", table: "health_parameters", parent: ["testId", "tests", "test_id"], fields: { name: "name", unit: "unit", maleLimits: "male_limits", femaleLimits: "female_limits", significance: "significance", status: "status" } },
  { key: "vitalCategories", table: "vital_categories", fields: { name: "name", status: "status" } },
  { key: "vitals", table: "vitals", parent: ["vitalCategoryId", "vitalCategories", "vital_category_id"], fields: { name: "name", unit: "unit", maleLimits: "male_limits", femaleLimits: "female_limits", thresholds: "thresholds", significance: "significance", status: "status" } },
  { key: "prescriptionTypes", table: "prescription_types", fields: { name: "name", status: "status" } },
  { key: "practitioners", table: "practitioners", parent: ["specializationId", "specializations", "specialization_id"], fields: { name: "name", status: "status" } },
  { key: "limitBands", table: "limit_bands", fields: { name: "name", sex: "sex", ageFrom: "age_from", ageTo: "age_to", lower: "lower_bound", upper: "upper_bound", severity: "severity", status: "status", displayOrder: "display_order" }, idOnly: true }
];

const numericFields = new Set(["ageFrom", "ageTo", "lower", "upper", "displayOrder", "caloriesMin", "caloriesMax"]);
const defaults = { status: "Active", testSubgroup: "Clinical", sex: "All", severity: "Normal" };

function validate(data) {
  if (!data || data.format !== "medipulse-master-export-v1" || !data.collections) throw new Error("Unrecognized master export.");
  const known = new Set(definitions.map(d => d.key));
  for (const key of Object.keys(data.collections)) if (!known.has(key)) throw new Error(`Unexpected collection: ${key}`);
  for (const def of definitions) {
    const records = data.collections[def.key];
    if (!Array.isArray(records)) throw new Error(`Missing master collection: ${def.key}.`);
    const ids = new Set();
    for (const record of records) {
      if (!record || typeof record.id !== "string" || !record.id.trim() || record.id !== record.id.trim() || record.id.length > 500) throw new Error(`Invalid ${def.key} ID.`);
      if (ids.has(record.id)) throw new Error(`Duplicate ${def.key} ID: ${record.id}`);
      ids.add(record.id);
      if (typeof record.name !== "string" || !record.name.trim() || record.name !== record.name.trim() || record.name.length > 500) throw new Error(`Invalid name in ${def.key}: ${record.id}`);
      if (!["Active", "Draft", "Staged", "Deleted"].includes(record.status || "Active")) throw new Error(`Invalid status: ${record.id}`);
      for (const field of Object.keys(def.fields)) {
        const value = record[field];
        if (value == null) continue;
        if (numericFields.has(field)) {
          if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Invalid ${field}: ${record.id}`);
        } else if (typeof value !== "string" || value.length > 10000) throw new Error(`Invalid ${field}: ${record.id}`);
      }
      if (def.key === "tests" && !["Clinical", "Interventional"].includes(record.testSubgroup || "Clinical")) throw new Error(`Invalid test subgroup: ${record.id}`);
      if (def.key === "calorieChart" && (typeof record.category !== "string" || !record.category.trim() || typeof record.serving !== "string" || !record.serving.trim() || typeof record.caloriesMin !== "number" || typeof record.caloriesMax !== "number" || record.caloriesMin < 0 || record.caloriesMax < record.caloriesMin)) throw new Error(`Invalid calorie chart item: ${record.id}`);
      if (def.key === "prescriptionTypes" && (!Array.isArray(record.practiceIds) || !record.practiceIds.length || new Set(record.practiceIds).size !== record.practiceIds.length)) throw new Error(`Invalid practice links: ${record.id}`);
      if (def.key === "limitBands") {
        if (!["All", "Male", "Female"].includes(record.sex || "All") || !["Normal", "Borderline", "Abnormal", "Critical"].includes(record.severity || "Normal")) throw new Error(`Invalid band: ${record.id}`);
        if (!Number.isSafeInteger(record.displayOrder) || record.displayOrder < 0) throw new Error(`Invalid band order: ${record.id}`);
        if (record.lower == null && record.upper == null) throw new Error(`Missing band bounds: ${record.id}`);
        if (record.lower != null && record.upper != null && record.lower >= record.upper) throw new Error(`Invalid band bounds: ${record.id}`);
        for (const field of ["ageFrom", "ageTo"]) if (record[field] != null && (!Number.isInteger(record[field]) || record[field] < 0)) throw new Error(`Invalid band age: ${record.id}`);
        if (record.ageFrom != null && record.ageTo != null && record.ageFrom > record.ageTo) throw new Error(`Invalid band ages: ${record.id}`);
      }
    }
  }
  return data;
}

function normalize(value) {
  return value == null ? "" : String(value).trim();
}

async function importMasters(client, data, apply) {
  validate(data);
  await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('medipulse-master-import'))");
    const migration = await client.query("SELECT version FROM schema_migrations WHERE version IN ('004_limit_band_order', '005_calorie_chart_and_diet')");
    if (migration.rowCount !== 2) throw new Error("Apply migrations 004 and 005 before importing masters.");
    await client.query("LOCK TABLE patients, prescriptions, vital_readings, lab_results IN SHARE ROW EXCLUSIVE MODE");
    const clinical = await client.query("SELECT EXISTS (SELECT 1 FROM patients) OR EXISTS (SELECT 1 FROM prescriptions) OR EXISTS (SELECT 1 FROM vital_readings) OR EXISTS (SELECT 1 FROM lab_results) AS present");
    if (clinical.rows[0].present) throw new Error("Database contains patient or clinical records. Stop and review referenced-master update rules before importing.");
    const maps = new Map(), changes = [], claimed = new Set();
    for (const def of definitions) {
      const map = new Map();
      maps.set(def.key, map);
      for (const record of data.collections[def.key]) {
        const values = {};
        for (const [source, column] of Object.entries(def.fields)) {
          values[column] = record[source] == null ? (defaults[source] || (numericFields.has(source) ? null : "")) : record[source];
        }
        if (def.parent) {
          const [source, parentKey, column] = def.parent;
          const parent = maps.get(parentKey).get(record[source]);
          if (!parent) throw new Error(`Missing ${parentKey} reference on ${record.id}.`);
          values[column] = parent;
        }
        if (def.key === "practitioners") {
          values.practice_type_id = maps.get("practiceTypes").get(record.practiceId);
          if (!values.practice_type_id) throw new Error(`Missing practice reference on ${record.id}.`);
        }
        if (def.key === "limitBands") {
          const parameter = maps.get("parameters").get(record.parameterId);
          const vital = maps.get("vitals").get(record.parameterId);
          if (Boolean(parameter) === Boolean(vital)) throw new Error(`Ambiguous or missing band target on ${record.id}.`);
          values.health_parameter_id = parameter || null;
          values.vital_id = vital || null;
        }
        let query = `SELECT * FROM ${def.table} WHERE prototype_id = $1`;
        const args = [record.id];
        if (!def.idOnly) {
          args.push(record.name);
          let natural = "lower(btrim(name)) = lower(btrim($2))";
          if (def.parent) {
            args.push(values[def.parent[2]]);
            natural += ` AND ${def.parent[2]} = $${args.length}`;
          }
          if (def.discriminator) {
            args.push(values[def.discriminator]);
            natural += ` AND ${def.discriminator} = $${args.length}`;
          }
          for (const column of def.naturalExtra || []) {
            args.push(values[column]);
            natural += ` AND lower(btrim(${column})) = lower(btrim($${args.length}))`;
          }
          query += ` OR (${natural})`;
        }
        const found = await client.query(query, args);
        if (found.rowCount > 1) throw new Error(`Ambiguous database match for ${def.key} ${record.id}.`);
        let id;
        if (found.rowCount) {
          const row = found.rows[0];
          if (row.prototype_id && row.prototype_id !== record.id) throw new Error(`Conflicting prototype ID for ${def.key} ${record.id}.`);
          if (claimed.has(`${def.table}:${row.id}`)) throw new Error(`Multiple source records match one database ${def.key} record.`);
          const changed = Object.keys(values).filter(column => normalize(row[column]) !== normalize(values[column]));
          if (changed.length) {
            const params = changed.map(column => values[column]);
            params.push(row.id);
            await client.query(`UPDATE ${def.table} SET ${changed.map((column, i) => `${column} = $${i + 1}`).join(", ")} WHERE id = $${params.length}`, params);
            changes.push({ action: "update", collection: def.key, sourceId: record.id, fields: changed });
          }
          id = row.id;
        } else {
          const columns = ["prototype_id", ...Object.keys(values)];
          const params = [record.id, ...Object.values(values)];
          const inserted = await client.query(`INSERT INTO ${def.table} (${columns.join(", ")}) VALUES (${params.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, params);
          id = inserted.rows[0].id;
          changes.push({ action: "insert", collection: def.key, sourceId: record.id });
        }
        claimed.add(`${def.table}:${id}`);
        map.set(record.id, id);
      }
    }
    for (const item of data.collections.prescriptionTypes) {
      const typeId = maps.get("prescriptionTypes").get(item.id);
      const desired = item.practiceIds.map(id => {
        const mapped = maps.get("practiceTypes").get(id);
        if (!mapped) throw new Error(`Missing practice link on ${item.id}.`);
        return mapped;
      });
      if (new Set(desired).size !== desired.length) throw new Error(`Duplicate mapped practice links on ${item.id}.`);
      const existing = await client.query("SELECT practice_type_id FROM prescription_type_practice_types WHERE prescription_type_id = $1", [typeId]);
      const previous = existing.rows.map(row => row.practice_type_id);
      const added = desired.filter(id => !previous.includes(id)), removed = previous.filter(id => !desired.includes(id));
      for (const id of removed) await client.query("DELETE FROM prescription_type_practice_types WHERE prescription_type_id = $1 AND practice_type_id = $2", [typeId, id]);
      for (const id of added) await client.query("INSERT INTO prescription_type_practice_types (prescription_type_id, practice_type_id) VALUES ($1,$2)", [typeId, id]);
      if (added.length || removed.length) changes.push({ action: "links", collection: "prescriptionTypes", sourceId: item.id, added: added.length, removed: removed.length });
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return changes;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || !["--check", "--apply"].includes(args[0])) throw new Error("Usage: npm run import:masters -- --check|--apply <export.json>");
  const url = new URL(process.env.DATABASE_URL || "");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.searchParams.get("sslmode") !== "verify-full") throw new Error("DATABASE_URL must be a PostgreSQL URL with sslmode=verify-full.");
  for (const key of url.searchParams.keys()) if (key !== "sslmode") throw new Error(`Unsupported DATABASE_URL option: ${key}`);
  url.searchParams.delete("sslmode");
  const text = await fs.readFile(args[1], "utf8");
  if (Buffer.byteLength(text) > 10 * 1024 * 1024) throw new Error("Export exceeds the 10 MB limit.");
  const data = validate(JSON.parse(text));
  const client = new Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: true } });
  await client.connect();
  try {
    const changes = await importMasters(client, data, args[0] === "--apply");
    console.log(JSON.stringify({ result: args[0] === "--apply" ? "committed" : "rolled back", changes }, null, 2));
  } finally {
    await client.end();
  }
}

if (require.main === module) main().catch(error => {
  console.error(`Master import failed: ${error.message}`);
  process.exitCode = 1;
});

module.exports = { validate, importMasters, definitions };
