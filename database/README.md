# PostgreSQL schema migrations

These migrations establish the first database-backed slice of the prototype:
patients, clinical reference masters, prescriptions, vital readings, and lab
results. The browser app still uses `localStorage`; these tables are not yet
connected to the UI or an API.

## Apply to a new database

Use PostgreSQL 13 or later. From the repository root, apply the migrations in
order with `psql`:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/001_core.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/002_prescriptions.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/003_vitals_and_labs.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/004_limit_band_order.sql
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/005_calorie_chart_and_diet.sql
```

In PowerShell, set `DATABASE_URL` to the database's connection string before
running these commands. Do not put that connection string in source control or
send it to a browser. For Render, use the database's external connection URL
only from a trusted local shell; a deployed server should use Render's private
connection URL.

Each migration runs in a transaction and records its version in
`schema_migrations`. Run each migration once, in numeric order, against an
empty database. Do not edit or rerun an applied migration to change the schema;
make a new, later migration. Take a backup before applying future migrations
to a database containing data.

## Load the reference data

After applying all three migrations, run the following from the repository root.
The loader uses the two CSV files under `data` and must be run from this
directory, not from `database\seed`:

```powershell
Set-Location D:\Healthcare
psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database\seed\reference_data.sql
```

Use the PostgreSQL `psql` executable that you used for the migrations. If it is
not on your PATH, invoke it by its full path. The connection must use encrypted
TLS with certificate verification; configure the connection string and trusted
CA as appropriate for your Render database. Keep credentials private and do
not paste the connection string into chat or commit it to Git.

The loader inserts the built-in practice types, specializations, and facility
types, plus test categories and parameters and vital categories and vitals
from their CSVs. On an empty schema, it should report 4 practice types,
4 specializations, 4 facility types, 9 tests, 69 health parameters,
6 vital categories and 14 vitals. It reports total table counts, which can be
larger if the tables already contain other records.

The loader is safe to rerun: it keeps existing matching records and their
values rather than overwriting them. Built-in records match by their prototype
ID; CSV categories and entries match by trimmed, case-insensitive names within
their parent. CSV-generated rows have no `prototype_id`, because the browser
generates different IDs for each installation. The loader aborts if matching
records are ambiguous, marked Deleted, or conflict with built-in IDs. Review
and resolve the data before retrying; it does not merge or revive records.
Changes, including parent inserts, are rolled back if any check or import fails.
Do not run other catalogue writers concurrently with the seed.

No symptom data is loaded because the initial schema has no symptom tables.
Facilities, practitioners, prescription types, limit bands, patients, and
clinical events are not created by this loader. It does not import existing
browser data. Reference values are demo data, not verified clinical guidance.

## Export and import one patient's vitals

This is a manual, synthetic-data-only import. It does not connect the app to
PostgreSQL: after import the app still reads and writes browser storage. The
export contains the current patient profile, that patient's readings, and only
the vital definitions, categories and limit bands referenced by those readings.
It does not include other patient records or other workflows.

1. Make a separate backup of your browser data before proceeding. In the
   original browser, sign in as the synthetic Patient whose readings you want
   to import. Open `vitals-export.html` on the **same origin** used for those
   records (for example `http://localhost:8000/vitals-export.html` if you used
   port 8000, or `http://localhost:3000/vitals-export.html` if you used port
   3000). Different browsers, ports, protocols, and hosts have separate local
   storage; the page cannot read another origin. If using the presenter server,
   restart it to serve the new export script and sign in to presenter access
   again. Download the file and keep it private.
2. From the project root, install the Node.js dependencies with `npm ci`.
   Set `DATABASE_URL` in the same PowerShell window using the trusted Render
   external connection URL, with `sslmode=verify-full` in the URL query. If
   necessary, configure the server CA through `NODE_EXTRA_CA_CERTS`. Do not
   paste credentials into chat or put them in the repository.
3. Migration `004` is a new migration; **do not rerun migrations 001–003** on
   your existing database. Back up the database, then apply migration 004 once:

   ```powershell
   psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database\migrations\004_limit_band_order.sql
   ```

4. Preview the import using the actual path of the downloaded file:

   ```powershell
   npm run import:vitals -- --check "$env:USERPROFILE\Downloads\medipulse-vitals-export.json"
   ```

   The check makes the same database operations in a transaction and rolls
   them back. Review the counts and any error. If successful, run:

   ```powershell
   npm run import:vitals -- --apply "$env:USERPROFILE\Downloads\medipulse-vitals-export.json"
   ```

5. Keep the export and browser backup until the later API integration has been
   verified. The export can contain sensitive information: restrict access and
   don't commit it. The import does not delete or update browser records.

Each import is transactional and uses existing prototype IDs to detect repeat
imports. It maps vital categories and vitals by case-insensitive name and
category, and checks unit, reference text and status before reusing a matching
vital. It aborts on ambiguous matches, mismatched definitions, changed records,
conflicting limit bands, malformed values or missing references. It never
overwrites them automatically. New custom categories and vitals are inserted.
An identical repeat import does not duplicate data; editing a previously
imported reading or band in the browser requires manual review rather than
overwriting the database. Do not write to the same catalogue concurrently
with an import.

Migration 004 records the browser's original limit-band ordering. A future API
must use `display_order` when choosing the first matching imported band; the
current app's badge and trend behavior is unchanged by this import.

To check the resulting counts later:

```powershell
psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "SELECT 'practice_types' AS table_name, count(*) FROM practice_types UNION ALL SELECT 'specializations', count(*) FROM specializations UNION ALL SELECT 'facility_types', count(*) FROM facility_types UNION ALL SELECT 'tests', count(*) FROM tests UNION ALL SELECT 'health_parameters', count(*) FROM health_parameters UNION ALL SELECT 'vital_categories', count(*) FROM vital_categories UNION ALL SELECT 'vitals', count(*) FROM vitals ORDER BY table_name;"
```

## Import reviewed browser master data

The master export includes practice types, specializations, facility types,
facilities, tests, parameters, vital categories, vitals, prescription types and
their practice links, practitioners, and limit bands. It excludes patient
profiles, health events, symptom masters and all other collections. Symptoms,
intervention methods and user-profile masters are not covered by the initial
database schema and are not imported.

**Review the complete JSON file locally before running the import.** Names,
facility addresses and free-text master fields can themselves contain personal
or sensitive information. Remove or anonymize anything inappropriate for the
demo, including identifiers in master fields. Do not remove required IDs or
references, and do not upload patient data. Keep the export private.

1. In the original browser and at the original host and port, open
   `master-export.html` and download the export. For example, if the original
   data is on port 3000, restart `npm start` to load the updated server, sign
   into presenter access, and open `http://localhost:3000/master-export.html`.
   Data from another port, hostname, protocol or browser is not visible.
2. Set `DATABASE_URL` in the same PowerShell window using the Render external
   connection URL with `sslmode=verify-full`. Configure the trusted CA using
   `NODE_EXTRA_CA_CERTS` if necessary. Do not post or commit the URL.
3. Confirm whether migrations 004 and 005 have already been applied:

   ```powershell
   psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "SELECT version FROM schema_migrations ORDER BY version;"
   ```

   If `004_limit_band_order` is absent, back up the database and apply it once:

   ```powershell
   psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database\migrations\004_limit_band_order.sql
   ```

   If `005_calorie_chart_and_diet` is absent, apply it once after 004:

   ```powershell
   psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database\migrations\005_calorie_chart_and_diet.sql
   ```

4. Preview the changes, using the actual path to the reviewed export:

   ```powershell
   npm ci
   npm run import:masters -- --check "$env:USERPROFILE\Downloads\medipulse-master-export.json"
   ```

   The command outputs the source IDs and fields that would be inserted,
   updated or have prescription-type links changed, then rolls back. Review
   these against the export and database before proceeding.
5. After backing up the database and approving the preview, rerun with
   `--apply` instead of `--check`. Keep the reviewed file and backup private.

The importer updates matching existing master fields, without deleting master
records absent from the export. It matches by prototype ID or, for records
without a matching ID, by case-insensitive name and parent (and test subgroup).
Ambiguous or conflicting matches and broken links abort the whole transaction.
It refuses to run if patients, prescriptions, vital readings or lab results
exist in the database, to prevent changes to reference definitions used by
clinical data. Do not run other catalogue writers concurrently. A successful
rerun of an unchanged export makes no changes. The export and import do not
change the app's browser storage or connect the app to PostgreSQL.

## Calorie chart and day's diet

Migration 005 defines the calorie chart and one diet record per patient per day,
with linked food rows and positive serving quantities. To seed the chart in
PostgreSQL after migration 005, from the project root run:

```powershell
psql "$env:DATABASE_URL" -X -v ON_ERROR_STOP=1 -f database\seed\calorie_chart.sql
```

The seed is repeatable and stops on conflicting records; it never overwrites
existing records. The browser initializes its own chart from the same
`data\south_indian_calorie_chart.csv`. The database and browser remain separate
until an API is implemented. The chart and estimates are user-supplied,
unverified reference information, not clinical or dietary guidance.

## Prototype mapping

- Every table that corresponds to a current app record has a `prototype_id`
  column. Keep the existing prefixed browser IDs (and patient usernames) there
  during import; use the UUID primary keys for database relationships.
- Import parent records before their dependents and resolve each old ID to its
  UUID in the import transaction.
- `prescriptions.symptom_entries` retains the prescription's embedded symptom
  snapshot. Diagnosis, medication, vital, and lab values are relational child
  rows.
- Clinical event times use `timestamp without time zone` because the current
  app stores local date/time inputs without a timezone. Do not reinterpret
  those values as UTC. Audit timestamps use `timestamp with time zone`.
- `requested_by_practitioner_id` and `prescription_id` are both null for
  self-requested lab results; both are required for practitioner-requested
  results. The API must additionally verify that the practitioner, patient,
  prescription, facility, test, and parameter relationships agree.
- This initial slice does not yet include login credentials, interventions,
  symptoms, inpatient encounters, or inventory. Do not switch the full app to
  PostgreSQL until the remaining workflows and server-side access checks are
  implemented.

Use synthetic demo records only. A database schema alone does not provide
authentication, authorization, privacy, or compliance controls.
