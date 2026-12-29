// Runs after `npm run build` (npm "postbuild"), by hand with `npm run db:update`, and when the server
// starts (instrumentation.ts runs this file before the app answers requests). The start-up run is for
// hosts with no terminal, e.g. GoDaddy Node.js Hosting, where an unbuilt preview never reaches "postbuild".
// A database that is already up to date costs only a few quick checks.
//
// Adds database structure that a newer version of the app needs, WITHOUT touching existing data.
// (One exception, the last step: the hospital's test price list, which only inserts missing rows once.)
// Every step first checks whether it is already there, so running it again changes nothing.
//
// Why this exists: on GoDaddy the database can only be loaded through "Import SQL", which replaces
// everything, so new tables/columns cannot be added that way once real patients are stored. The
// same steps are in prisma/migrations (used on a developer PC with `npx prisma migrate deploy`).
//
// It only runs on the hosting server (Linux), or anywhere when AUTO_DB_UPDATES=true. On a Windows or
// Mac developer machine it does nothing, so it never fights with `prisma migrate`.
// It never blocks start-up: if it cannot connect or a step fails it prints why and carries on.
const mariadb = require("mariadb");

// Row in daily_sequences that records the one-time test price list below as done.
const LAB_PRICE_LIST_MARKER = "IMPORT:lab-price-list-2026-12";

const clean = (value, fallback = "") => String(value ?? fallback).trim().replace(/^["']|["']$/g, "");

const enabled = process.env.AUTO_DB_UPDATES === "true" || (process.env.AUTO_DB_UPDATES !== "false" && process.platform === "linux");
if (!enabled) process.exit(0);
if (!process.env.DB_NAME && !process.env.DATABASE_URL) process.exit(0);

const columnExists = async (conn, table, column) =>
  (await conn.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?", [table, column])).length > 0;
const tableExists = async (conn, table) =>
  (await conn.query("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?", [table])).length > 0;
const constraintExists = async (conn, table, name) =>
  (await conn.query("SELECT 1 FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = ? AND constraint_name = ?", [table, name])).length > 0;
const indexExists = async (conn, table, name) =>
  (await conn.query("SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?", [table, name])).length > 0;

const hasStoreAdminRole = async (conn) =>
  (await conn.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'role' AND column_type LIKE '%STORE_ADMIN%'")).length > 0;

// Foreign keys are added one by one; a database engine without foreign keys simply skips them.
async function addLinks(conn, links) {
  for (const [table, name, definition] of links) {
    if (await constraintExists(conn, table, name)) continue;
    try {
      await conn.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` ${definition}`);
    } catch (error) {
      console.log(`[db-updates] link ${name} not added (${error.code ?? error.message}); the app works without it`);
    }
  }
}

// [table, column, definition] for every column the admissions module adds to existing tables.
const admissionColumns = [
  ["doctors", "admission_daily_fee", "DECIMAL(12, 2) NOT NULL DEFAULT 0"],
  ["doctors", "admission_split_type", "VARCHAR(20) NOT NULL DEFAULT 'PERCENTAGE'"],
  ["doctors", "admission_split_value", "DECIMAL(12, 2) NOT NULL DEFAULT 0"],
  ["payments", "admission_id", "INTEGER NULL"],
  ["room_beds", "category", "VARCHAR(20) NOT NULL DEFAULT 'WARD'"],
  ["room_beds", "unit_type", "VARCHAR(10) NOT NULL DEFAULT 'BED'"],
  ["ot_cases", "admission_id", "INTEGER NULL"],
  ["medicine_sales", "admission_id", "INTEGER NULL"],
  ["medicine_sales", "credit_status", "VARCHAR(12) NULL"],
  ["medicine_sales", "purpose", "VARCHAR(10) NULL"],
  ["medicine_sales", "settled_at", "DATETIME(3) NULL"],
  ["medicine_sales", "ot_case_id", "INTEGER NULL"],
  ["diagnostic_receipts", "admission_id", "INTEGER NULL"],
  ["medicine_sale_returns", "refund_mode", "VARCHAR(10) NOT NULL DEFAULT 'CASH'"],
];
const admissionTables = ["admissions", "admission_days", "admission_charges", "admission_category_fees"];
// Lab tests ordered for an admitted patient have no OPD visit, so opd_visit_id must allow NULL.
const opdVisitOptional = async (conn) =>
  (await conn.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'diagnostic_receipts' AND column_name = 'opd_visit_id' AND is_nullable = 'YES'")).length > 0;

const opdReturnColumns = [
  ["discount_amount", "DECIMAL(12, 2) NOT NULL DEFAULT 0"],
  ["discount_reason", "VARCHAR(255) NULL"],
  ["status", "VARCHAR(12) NOT NULL DEFAULT 'ACTIVE'"],
  ["returned_at", "DATETIME(3) NULL"],
  ["return_reason", "VARCHAR(500) NULL"],
  ["returned_by_id", "INTEGER NULL"],
];

// Same statements as prisma/migrations/20261003120000_lab_result_templates/migration.sql.
const updates = [
  {
    name: "lab result templates",
    needed: async (conn) => !(await tableExists(conn, "diagnostic_test_parameters")) || !(await tableExists(conn, "diagnostic_result_values")) || !(await columnExists(conn, "diagnostic_catalog_items", "default_remarks")) || !(await columnExists(conn, "diagnostic_receipt_items", "remarks")),
    run: async (conn) => {
      if (!(await columnExists(conn, "diagnostic_catalog_items", "default_remarks"))) await conn.query("ALTER TABLE `diagnostic_catalog_items` ADD COLUMN `default_remarks` VARCHAR(500) NULL");
      if (!(await columnExists(conn, "diagnostic_receipt_items", "remarks"))) await conn.query("ALTER TABLE `diagnostic_receipt_items` ADD COLUMN `remarks` VARCHAR(500) NULL");
      if (!(await tableExists(conn, "diagnostic_test_parameters"))) {
        await conn.query(`CREATE TABLE \`diagnostic_test_parameters\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`catalog_item_id\` INTEGER NOT NULL,
          \`sort_order\` INTEGER NOT NULL DEFAULT 0,
          \`kind\` VARCHAR(15) NOT NULL,
          \`name\` VARCHAR(200) NOT NULL,
          \`unit\` VARCHAR(30) NULL,
          \`alt_unit\` VARCHAR(30) NULL,
          \`alt_factor\` DECIMAL(14, 6) NULL,
          \`ref_low\` DECIMAL(14, 4) NULL,
          \`ref_high\` DECIMAL(14, 4) NULL,
          \`ref_text\` VARCHAR(200) NULL,
          INDEX \`diagnostic_test_parameters_catalog_item_id_sort_order_idx\`(\`catalog_item_id\`, \`sort_order\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "diagnostic_result_values"))) {
        await conn.query(`CREATE TABLE \`diagnostic_result_values\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`receipt_item_id\` INTEGER NOT NULL,
          \`parameter_id\` INTEGER NULL,
          \`sort_order\` INTEGER NOT NULL DEFAULT 0,
          \`kind\` VARCHAR(15) NOT NULL,
          \`name\` VARCHAR(200) NOT NULL,
          \`unit\` VARCHAR(30) NULL,
          \`alt_unit\` VARCHAR(30) NULL,
          \`alt_value\` VARCHAR(40) NULL,
          \`reference_text\` VARCHAR(200) NULL,
          \`value\` VARCHAR(300) NOT NULL,
          \`flag\` VARCHAR(10) NULL,
          INDEX \`diagnostic_result_values_receipt_item_id_sort_order_idx\`(\`receipt_item_id\`, \`sort_order\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      await addLinks(conn, [
        ["diagnostic_test_parameters", "diagnostic_test_parameters_catalog_item_id_fkey", "FOREIGN KEY (`catalog_item_id`) REFERENCES `diagnostic_catalog_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["diagnostic_result_values", "diagnostic_result_values_receipt_item_id_fkey", "FOREIGN KEY (`receipt_item_id`) REFERENCES `diagnostic_receipt_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["diagnostic_result_values", "diagnostic_result_values_parameter_id_fkey", "FOREIGN KEY (`parameter_id`) REFERENCES `diagnostic_test_parameters`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statements as prisma/migrations/20261015120000_admissions/migration.sql.
  {
    name: "in-patient admissions",
    needed: async (conn) => {
      for (const table of admissionTables) if (!(await tableExists(conn, table))) return true;
      for (const [table, column] of admissionColumns) if (!(await columnExists(conn, table, column))) return true;
      return !(await opdVisitOptional(conn));
    },
    run: async (conn) => {
      for (const [table, column, definition] of admissionColumns) {
        if (!(await columnExists(conn, table, column))) await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
      }
      // Only allows NULL; the existing link to opd_visits and every existing value stay as they are.
      if (!(await opdVisitOptional(conn))) await conn.query("ALTER TABLE `diagnostic_receipts` MODIFY `opd_visit_id` INTEGER NULL");
      if (!(await tableExists(conn, "admissions"))) {
        await conn.query(`CREATE TABLE \`admissions\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`admission_number\` VARCHAR(40) NOT NULL,
          \`patient_id\` INTEGER NOT NULL,
          \`doctor_id\` INTEGER NOT NULL,
          \`category\` VARCHAR(20) NOT NULL,
          \`room_bed_id\` INTEGER NULL,
          \`room_label\` VARCHAR(150) NOT NULL,
          \`daily_room_rate\` DECIMAL(12, 2) NOT NULL,
          \`daily_doctor_fee\` DECIMAL(12, 2) NOT NULL,
          \`daily_technician_fee\` DECIMAL(12, 2) NOT NULL,
          \`status\` VARCHAR(20) NOT NULL DEFAULT 'ADMITTED',
          \`admitted_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`invoiced_at\` DATETIME(3) NULL,
          \`discharged_at\` DATETIME(3) NULL,
          \`diagnosis\` VARCHAR(500) NULL,
          \`notes\` VARCHAR(1000) NULL,
          \`attendant_name\` VARCHAR(150) NULL,
          \`attendant_mobile\` VARCHAR(30) NULL,
          \`created_by_id\` INTEGER NOT NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`updated_at\` DATETIME(3) NOT NULL,
          UNIQUE INDEX \`admissions_admission_number_key\`(\`admission_number\`),
          INDEX \`admissions_status_idx\`(\`status\`),
          INDEX \`admissions_patient_id_idx\`(\`patient_id\`),
          INDEX \`admissions_room_bed_id_status_idx\`(\`room_bed_id\`, \`status\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "admission_days"))) {
        await conn.query(`CREATE TABLE \`admission_days\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`admission_id\` INTEGER NOT NULL,
          \`charge_date\` DATE NOT NULL,
          \`room_label\` VARCHAR(150) NOT NULL,
          \`room_rate\` DECIMAL(12, 2) NOT NULL,
          \`doctor_id\` INTEGER NOT NULL,
          \`doctor_fee\` DECIMAL(12, 2) NOT NULL,
          \`doctor_visited\` BOOLEAN NOT NULL DEFAULT true,
          \`technician_fee\` DECIMAL(12, 2) NOT NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          UNIQUE INDEX \`admission_days_admission_id_charge_date_key\`(\`admission_id\`, \`charge_date\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "admission_charges"))) {
        await conn.query(`CREATE TABLE \`admission_charges\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`admission_id\` INTEGER NOT NULL,
          \`description\` VARCHAR(200) NOT NULL,
          \`amount\` DECIMAL(12, 2) NOT NULL,
          \`created_by_id\` INTEGER NOT NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          INDEX \`admission_charges_admission_id_idx\`(\`admission_id\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "admission_category_fees"))) {
        await conn.query(`CREATE TABLE \`admission_category_fees\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`category\` VARCHAR(20) NOT NULL,
          \`technician_fee\` DECIMAL(12, 2) NOT NULL DEFAULT 0,
          \`updated_at\` DATETIME(3) NOT NULL,
          UNIQUE INDEX \`admission_category_fees_category_key\`(\`category\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      for (const [table, name, column] of [["payments", "payments_admission_id_idx", "admission_id"], ["ot_cases", "ot_cases_admission_id_idx", "admission_id"], ["medicine_sales", "medicine_sales_admission_id_idx", "admission_id"], ["medicine_sales", "medicine_sales_ot_case_id_idx", "ot_case_id"], ["diagnostic_receipts", "diagnostic_receipts_admission_id_idx", "admission_id"]]) {
        if (!(await indexExists(conn, table, name))) await conn.query(`CREATE INDEX \`${name}\` ON \`${table}\`(\`${column}\`)`);
      }
      await addLinks(conn, [
        ["payments", "payments_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["ot_cases", "ot_cases_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["admissions", "admissions_patient_id_fkey", "FOREIGN KEY (`patient_id`) REFERENCES `patients`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["admissions", "admissions_doctor_id_fkey", "FOREIGN KEY (`doctor_id`) REFERENCES `doctors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["admissions", "admissions_room_bed_id_fkey", "FOREIGN KEY (`room_bed_id`) REFERENCES `room_beds`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["admissions", "admissions_created_by_id_fkey", "FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["admission_days", "admission_days_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["admission_days", "admission_days_doctor_id_fkey", "FOREIGN KEY (`doctor_id`) REFERENCES `doctors`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["admission_charges", "admission_charges_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["admission_charges", "admission_charges_created_by_id_fkey", "FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["medicine_sales", "medicine_sales_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["medicine_sales", "medicine_sales_ot_case_id_fkey", "FOREIGN KEY (`ot_case_id`) REFERENCES `ot_cases`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["diagnostic_receipts", "diagnostic_receipts_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statements as prisma/migrations/20261104120000_opd_serial/migration.sql.
  // Existing visits keep opd_serial NULL; the app starts each doctor's count from their visit total.
  {
    name: "OPD running number",
    needed: async (conn) => !(await columnExists(conn, "opd_visits", "opd_serial")) || !(await indexExists(conn, "opd_visits", "opd_visits_doctor_id_opd_serial_key")),
    run: async (conn) => {
      if (!(await columnExists(conn, "opd_visits", "opd_serial"))) await conn.query("ALTER TABLE `opd_visits` ADD COLUMN `opd_serial` INTEGER NULL");
      if (!(await indexExists(conn, "opd_visits", "opd_visits_doctor_id_opd_serial_key"))) await conn.query("CREATE UNIQUE INDEX `opd_visits_doctor_id_opd_serial_key` ON `opd_visits`(`doctor_id`, `opd_serial`)");
    },
  },
  // Same statement as prisma/migrations/20261105120000_patient_city/migration.sql. Old patients keep city NULL.
  {
    name: "patient city",
    needed: async (conn) => !(await columnExists(conn, "patients", "city")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `patients` ADD COLUMN `city` VARCHAR(100) NULL");
    },
  },
  // Same statement as prisma/migrations/20261119120000_doctor_remarks/migration.sql. Old doctors keep remarks NULL.
  {
    name: "doctor remarks",
    needed: async (conn) => !(await columnExists(conn, "doctors", "remarks")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `doctors` ADD COLUMN `remarks` VARCHAR(500) NULL");
    },
  },
  // Same statement as prisma/migrations/20261119140000_walkin_test_receipts/migration.sql.
  // A walk-in's test receipt has no referring doctor. Existing receipts keep their doctor.
  {
    name: "walk-in test receipts (doctor optional)",
    needed: async (conn) =>
      (await conn.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'diagnostic_receipts' AND column_name = 'doctor_id' AND is_nullable = 'NO'")).length > 0,
    run: async (conn) => {
      await conn.query("ALTER TABLE `diagnostic_receipts` MODIFY `doctor_id` INTEGER NULL");
    },
  },
  // Same statement as prisma/migrations/20261119160000_doctor_day_schedule/migration.sql.
  // Existing doctors get "[]" and keep using their old days + one time range until edited.
  {
    name: "doctor per-day schedule",
    needed: async (conn) => !(await columnExists(conn, "doctors", "availability_schedule")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `doctors` ADD COLUMN `availability_schedule` VARCHAR(500) NOT NULL DEFAULT '[]'");
    },
  },
  // Same statement as prisma/migrations/20261119180000_hospital_whatsapp/migration.sql. Starts empty.
  {
    name: "hospital WhatsApp number",
    needed: async (conn) => !(await columnExists(conn, "hospital_settings", "whatsapp")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `hospital_settings` ADD COLUMN `whatsapp` VARCHAR(100) NULL");
    },
  },
  // Same statements as prisma/migrations/20261122120000_walkin_name_only/migration.sql.
  // A walk-in at the tests counter is entered by name only, with no patient record. Existing receipts keep their patient.
  {
    name: "walk-in test receipts by name only",
    needed: async (conn) =>
      !(await columnExists(conn, "diagnostic_receipts", "walk_in_name")) ||
      (await conn.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'diagnostic_receipts' AND column_name = 'patient_id' AND is_nullable = 'NO'")).length > 0,
    run: async (conn) => {
      await conn.query("ALTER TABLE `diagnostic_receipts` MODIFY `patient_id` INTEGER NULL");
      if (!(await columnExists(conn, "diagnostic_receipts", "walk_in_name"))) {
        await conn.query("ALTER TABLE `diagnostic_receipts` ADD COLUMN `walk_in_name` VARCHAR(150) NULL");
      }
    },
  },
  // Same statements as prisma/migrations/20261207120000_opd_discount_return/migration.sql.
  // OPD slips can carry a discount and can be returned (refunded). Existing visits stay ACTIVE with no discount.
  {
    name: "OPD discount and return",
    needed: async (conn) => {
      for (const [column] of opdReturnColumns) if (!(await columnExists(conn, "opd_visits", column))) return true;
      return false;
    },
    run: async (conn) => {
      const columns = opdReturnColumns;
      for (const [column, definition] of columns) {
        if (!(await columnExists(conn, "opd_visits", column))) await conn.query(`ALTER TABLE \`opd_visits\` ADD COLUMN \`${column}\` ${definition}`);
      }
      await addLinks(conn, [
        ["opd_visits", "opd_visits_returned_by_id_fkey", "FOREIGN KEY (`returned_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statement as prisma/migrations/20261207150000_day_closing_supplier_payments/migration.sql.
  // The store's day closing takes cash paid to suppliers out of the drawer. Existing closings get 0.
  {
    name: "day closing supplier payments",
    needed: async (conn) => !(await columnExists(conn, "medicine_day_closings", "supplier_cash_paid")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `medicine_day_closings` ADD COLUMN `supplier_cash_paid` DECIMAL(12, 2) NOT NULL DEFAULT 0");
    },
  },
  // Same statements as prisma/migrations/20261209120000_operator_day_closing/migration.sql.
  // The front desk's end-of-duty closing and its handover to management. A new table only.
  {
    name: "operator day closing",
    needed: async (conn) => !(await tableExists(conn, "operator_day_closings")),
    run: async (conn) => {
      await conn.query(`CREATE TABLE \`operator_day_closings\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`operator_id\` INTEGER NOT NULL,
        \`period_start\` DATETIME(3) NOT NULL,
        \`closed_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`cash_collected\` DECIMAL(12, 2) NOT NULL,
        \`cash_refunds\` DECIMAL(12, 2) NOT NULL,
        \`doctor_payouts\` DECIMAL(12, 2) NOT NULL,
        \`non_cash_collected\` DECIMAL(12, 2) NOT NULL DEFAULT 0,
        \`expected_cash\` DECIMAL(12, 2) NOT NULL,
        \`counted_cash\` DECIMAL(12, 2) NOT NULL,
        \`difference\` DECIMAL(12, 2) NOT NULL,
        \`note\` VARCHAR(500) NULL,
        \`status\` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        \`received_by_id\` INTEGER NULL,
        \`received_at\` DATETIME(3) NULL,
        \`received_amount\` DECIMAL(12, 2) NULL,
        \`received_note\` VARCHAR(500) NULL,
        INDEX \`operator_day_closings_operator_id_closed_at_idx\`(\`operator_id\`, \`closed_at\`),
        INDEX \`operator_day_closings_status_idx\`(\`status\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await addLinks(conn, [
        ["operator_day_closings", "operator_day_closings_operator_id_fkey", "FOREIGN KEY (`operator_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["operator_day_closings", "operator_day_closings_received_by_id_fkey", "FOREIGN KEY (`received_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statement as prisma/migrations/20261210120000_expense_categories/migration.sql.
  // Categories added from the Expenses page. A new table only.
  {
    name: "expense categories",
    needed: async (conn) => !(await tableExists(conn, "expense_categories")),
    run: async (conn) => {
      await conn.query(`CREATE TABLE \`expense_categories\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`name\` VARCHAR(40) NOT NULL,
        \`created_by_id\` INTEGER NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE INDEX \`expense_categories_name_key\`(\`name\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    },
  },
  // Same statement as prisma/migrations/20261210150000_medicine_options/migration.sql.
  // Medicine categories and base units added from the Medicine Catalog. A new table only.
  {
    name: "medicine options",
    needed: async (conn) => !(await tableExists(conn, "medicine_options")),
    run: async (conn) => {
      await conn.query(`CREATE TABLE \`medicine_options\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`kind\` VARCHAR(10) NOT NULL,
        \`name\` VARCHAR(30) NOT NULL,
        \`created_by_id\` INTEGER NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE INDEX \`medicine_options_kind_name_key\`(\`kind\`, \`name\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    },
  },
  // Same statement as prisma/migrations/20261211120000_operator_kept_cash/migration.sql.
  // Cash an operator keeps in the drawer at closing for the next shift. Existing closings get 0 (all handed over).
  {
    name: "operator kept cash",
    needed: async (conn) => !(await columnExists(conn, "operator_day_closings", "kept_cash")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `operator_day_closings` ADD COLUMN `kept_cash` DECIMAL(12, 2) NOT NULL DEFAULT 0");
    },
  },
  // Same statements as prisma/migrations/20261212120000_fixed_assets/migration.sql.
  // The fixed-asset register and its shareholders. New tables only.
  {
    name: "fixed assets",
    needed: async (conn) => !(await tableExists(conn, "shareholders")) || !(await tableExists(conn, "fixed_assets")) || !(await tableExists(conn, "fixed_asset_shares")),
    run: async (conn) => {
      if (!(await tableExists(conn, "shareholders"))) {
        await conn.query(`CREATE TABLE \`shareholders\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(120) NOT NULL,
          \`created_by_id\` INTEGER NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          UNIQUE INDEX \`shareholders_name_key\`(\`name\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "fixed_assets"))) {
        await conn.query(`CREATE TABLE \`fixed_assets\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(150) NOT NULL,
          \`total_value\` DECIMAL(14, 2) NOT NULL,
          \`note\` VARCHAR(255) NULL,
          \`created_by_id\` INTEGER NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "fixed_asset_shares"))) {
        await conn.query(`CREATE TABLE \`fixed_asset_shares\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`asset_id\` INTEGER NOT NULL,
          \`shareholder_id\` INTEGER NOT NULL,
          \`amount\` DECIMAL(14, 2) NOT NULL,
          INDEX \`fixed_asset_shares_shareholder_id_idx\`(\`shareholder_id\`),
          UNIQUE INDEX \`fixed_asset_shares_asset_id_shareholder_id_key\`(\`asset_id\`, \`shareholder_id\`),
          PRIMARY KEY (\`id\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      await addLinks(conn, [
        ["fixed_asset_shares", "fixed_asset_shares_asset_id_fkey", "FOREIGN KEY (`asset_id`) REFERENCES `fixed_assets`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["fixed_asset_shares", "fixed_asset_shares_shareholder_id_fkey", "FOREIGN KEY (`shareholder_id`) REFERENCES `shareholders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statement as prisma/migrations/20261212180000_owner_payouts/migration.sql.
  // Cash management pays out to the owners, taken from the admin wallet. A new table only.
  {
    name: "owner payouts",
    needed: async (conn) => !(await tableExists(conn, "owner_payouts")),
    run: async (conn) => {
      await conn.query(`CREATE TABLE \`owner_payouts\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`amount\` DECIMAL(14, 2) NOT NULL,
        \`note\` VARCHAR(255) NULL,
        \`split_json\` TEXT NOT NULL,
        \`created_by_id\` INTEGER NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX \`owner_payouts_created_at_idx\`(\`created_at\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    },
  },
  // Same statements as prisma/migrations/20261212200000_inventory_actions/migration.sql.
  // Inventory: faulty stock, the money on each inventory movement, and expenses paid from the admin wallet.
  // Columns only; every existing row gets 0 / false.
  {
    name: "inventory actions",
    needed: async (conn) =>
      !(await columnExists(conn, "inventory_items", "faulty_quantity")) ||
      !(await columnExists(conn, "inventory_transactions", "amount")) ||
      !(await columnExists(conn, "expenses", "from_admin_wallet")),
    run: async (conn) => {
      if (!(await columnExists(conn, "inventory_items", "faulty_quantity"))) await conn.query("ALTER TABLE `inventory_items` ADD COLUMN `faulty_quantity` DECIMAL(12, 2) NOT NULL DEFAULT 0");
      if (!(await columnExists(conn, "inventory_transactions", "amount"))) await conn.query("ALTER TABLE `inventory_transactions` ADD COLUMN `amount` DECIMAL(12, 2) NOT NULL DEFAULT 0");
      if (!(await columnExists(conn, "expenses", "from_admin_wallet"))) await conn.query("ALTER TABLE `expenses` ADD COLUMN `from_admin_wallet` BOOLEAN NOT NULL DEFAULT false");
    },
  },
  // Same statements as prisma/migrations/20261212220000_emergency_walkin/migration.sql.
  // A walk-in at Minor Emergency is entered by name only, with no patient record. Existing visits keep their patient.
  {
    name: "emergency walk-in by name only",
    needed: async (conn) =>
      !(await columnExists(conn, "emergency_visits", "walk_in_name")) ||
      (await conn.query("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'emergency_visits' AND column_name = 'patient_id' AND is_nullable = 'NO'")).length > 0,
    run: async (conn) => {
      await conn.query("ALTER TABLE `emergency_visits` MODIFY `patient_id` INTEGER NULL");
      if (!(await columnExists(conn, "emergency_visits", "walk_in_name"))) {
        await conn.query("ALTER TABLE `emergency_visits` ADD COLUMN `walk_in_name` VARCHAR(150) NULL");
      }
    },
  },
  // "Edit sale" on the medical store's Sell page: the new sale points at the sale it replaced.
  // Same statements as prisma/migrations/20261213120000_medicine_sale_edit/migration.sql.
  {
    name: "medicine sale edit",
    needed: async (conn) => !(await columnExists(conn, "medicine_sales", "edited_from_sale_id")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `medicine_sales` ADD COLUMN `edited_from_sale_id` INTEGER NULL");
      if (!(await indexExists(conn, "medicine_sales", "medicine_sales_edited_from_sale_id_idx"))) {
        await conn.query("CREATE INDEX `medicine_sales_edited_from_sale_id_idx` ON `medicine_sales`(`edited_from_sale_id`)");
      }
      await addLinks(conn, [
        ["medicine_sales", "medicine_sales_edited_from_sale_id_fkey", "FOREIGN KEY (`edited_from_sale_id`) REFERENCES `medicine_sales`(`id`) ON DELETE NO ACTION ON UPDATE NO ACTION"],
      ]);
    },
  },
  // Inventory items are CONSUMABLE or NON_CONSUMABLE. Same statements as prisma/migrations/20261213150000_inventory_kind/migration.sql.
  {
    name: "inventory kind",
    needed: async (conn) => (await tableExists(conn, "inventory_items")) && !(await columnExists(conn, "inventory_items", "kind")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `inventory_items` ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'NON_CONSUMABLE'");
      await conn.query("UPDATE `inventory_items` SET `kind` = 'CONSUMABLE' WHERE `category` IN ('DISPOSABLE', 'CONSUMABLE')");
    },
  },
  // The hospital's test price list (scripts/data/lab-price-list.json, built by scripts/attach-lab-templates.ts).
  // The one step here that adds DATA instead of structure, because GoDaddy's "Import SQL" replaces the whole
  // database and so cannot add rows to a live one. It only INSERTS tests that are missing (matched by module +
  // name), each with its result template, and never changes an existing test, except the guarded CBC price
  // fix. A marker row in daily_sequences makes it run once, so a test the Lab later renames, edits or
  // deactivates is not added back at the next start-up. All or nothing: it runs in one transaction.
  {
    name: "lab test price list",
    needed: async (conn) =>
      (await tableExists(conn, "diagnostic_catalog_items")) &&
      (await tableExists(conn, "diagnostic_test_parameters")) &&
      (await tableExists(conn, "daily_sequences")) &&
      (await conn.query("SELECT 1 FROM `daily_sequences` WHERE `sequence_key` = ?", [LAB_PRICE_LIST_MARKER])).length === 0,
    run: async (conn) => {
      const list = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "data", "lab-price-list.json"), "utf8"));
      let added = 0;
      await conn.beginTransaction();
      try {
        for (const test of list.tests) {
          const found = await conn.query("SELECT 1 FROM `diagnostic_catalog_items` WHERE `module` = ? AND `name` = ?", [test.module, test.name]);
          if (found.length) continue;
          const result = await conn.query(
            "INSERT INTO `diagnostic_catalog_items` (`module`, `name`, `price`, `active`, `default_remarks`, `updated_at`) VALUES (?, ?, ?, 1, ?, CURRENT_TIMESTAMP(3))",
            [test.module, test.name, test.price, test.remarks],
          );
          const itemId = Number(result.insertId);
          for (const [index, row] of test.rows.entries()) {
            await conn.query(
              "INSERT INTO `diagnostic_test_parameters` (`catalog_item_id`, `sort_order`, `kind`, `name`, `unit`, `alt_unit`, `alt_factor`, `ref_low`, `ref_high`, `ref_text`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
              [itemId, index, row.kind, row.name, row.unit, row.altUnit, row.altFactor, row.refLow, row.refHigh, row.refText],
            );
          }
          added += 1;
        }
        for (const fix of list.priceFixes) {
          await conn.query("UPDATE `diagnostic_catalog_items` SET `price` = ? WHERE `module` = ? AND `name` = ? AND `price` = ?", [fix.to, fix.module, fix.name, fix.from]);
        }
        await conn.query("INSERT INTO `daily_sequences` (`sequence_key`, `next_value`, `updated_at`) VALUES (?, 1, CURRENT_TIMESTAMP(3))", [LAB_PRICE_LIST_MARKER]);
        await conn.commit();
      } catch (error) {
        await conn.rollback().catch(() => undefined);
        throw error;
      }
      console.log(`[db-updates] lab test price list: ${added} test(s) added, ${list.tests.length - added} already existed`);
    },
  },
  // Same statement as prisma/migrations/20261216120000_store_handover/migration.sql.
  // The medical store hands its cash to management like the front desk, in the same closings table; this is the
  // cash a store closing paid to suppliers. Existing (front-desk) closings get 0.
  {
    name: "store cash handover",
    needed: async (conn) => (await tableExists(conn, "operator_day_closings")) && !(await columnExists(conn, "operator_day_closings", "supplier_cash_paid")),
    run: async (conn) => {
      await conn.query("ALTER TABLE `operator_day_closings` ADD COLUMN `supplier_cash_paid` DECIMAL(12, 2) NOT NULL DEFAULT 0");
    },
  },
  // Same statement as prisma/migrations/20261217120000_user_login_lock/migration.sql.
  // The per-user wrong-password lock (lib/login-lock.ts). Existing users start with no wrong tries and no block.
  {
    name: "user login lock",
    needed: async (conn) => !(await columnExists(conn, "users", "login_blocked_at")),
    run: async (conn) => {
      if (!(await columnExists(conn, "users", "failed_login_count"))) await conn.query("ALTER TABLE `users` ADD COLUMN `failed_login_count` INTEGER NOT NULL DEFAULT 0");
      if (!(await columnExists(conn, "users", "login_locked_until"))) await conn.query("ALTER TABLE `users` ADD COLUMN `login_locked_until` DATETIME(3) NULL");
      await conn.query("ALTER TABLE `users` ADD COLUMN `login_blocked_at` DATETIME(3) NULL");
    },
  },
  // Same statements as prisma/migrations/20261220120000_approval_requests/migration.sql.
  // Changes that wait for management's approval (the Approvals page; first: store record corrections). A new table only.
  // ENGINE=InnoDB is named because some MySQL installs default to MyISAM, which ignores transactions and foreign keys,
  // and approving a change must be all-or-nothing.
  {
    name: "approval requests",
    needed: async (conn) => !(await tableExists(conn, "approval_requests")),
    run: async (conn) => {
      await conn.query(`CREATE TABLE \`approval_requests\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`section\` VARCHAR(20) NOT NULL,
        \`kind\` VARCHAR(40) NOT NULL,
        \`entity_type\` VARCHAR(40) NOT NULL,
        \`entity_id\` INTEGER NOT NULL,
        \`entity_label\` VARCHAR(80) NOT NULL,
        \`status\` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
        \`reason\` VARCHAR(500) NOT NULL,
        \`before_json\` TEXT NOT NULL,
        \`changes_json\` TEXT NOT NULL,
        \`requested_by_id\` INTEGER NOT NULL,
        \`requested_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`reviewed_by_id\` INTEGER NULL,
        \`reviewed_at\` DATETIME(3) NULL,
        \`review_note\` VARCHAR(500) NULL,
        INDEX \`approval_requests_section_status_idx\`(\`section\`, \`status\`),
        INDEX \`approval_requests_entity_type_entity_id_idx\`(\`entity_type\`, \`entity_id\`),
        INDEX \`approval_requests_requested_by_id_idx\`(\`requested_by_id\`),
        INDEX \`approval_requests_reviewed_by_id_idx\`(\`reviewed_by_id\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await addLinks(conn, [
        ["approval_requests", "approval_requests_requested_by_id_fkey", "FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["approval_requests", "approval_requests_reviewed_by_id_fkey", "FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statements as prisma/migrations/20261221120000_bill_discounts/migration.sql.
  // Per-line discounts on admission and OT invoices. A new table only.
  {
    name: "bill discounts",
    needed: async (conn) => !(await tableExists(conn, "bill_discounts")),
    run: async (conn) => {
      await conn.query(`CREATE TABLE \`bill_discounts\` (
        \`id\` INTEGER NOT NULL AUTO_INCREMENT,
        \`admission_id\` INTEGER NULL,
        \`ot_case_id\` INTEGER NULL,
        \`line_key\` VARCHAR(40) NOT NULL,
        \`label\` VARCHAR(200) NOT NULL,
        \`amount\` DECIMAL(12, 2) NOT NULL,
        \`created_by_id\` INTEGER NOT NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX \`bill_discounts_admission_id_idx\`(\`admission_id\`),
        INDEX \`bill_discounts_ot_case_id_idx\`(\`ot_case_id\`),
        INDEX \`bill_discounts_created_by_id_idx\`(\`created_by_id\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await addLinks(conn, [
        ["bill_discounts", "bill_discounts_admission_id_fkey", "FOREIGN KEY (`admission_id`) REFERENCES `admissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["bill_discounts", "bill_discounts_ot_case_id_fkey", "FOREIGN KEY (`ot_case_id`) REFERENCES `ot_cases`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["bill_discounts", "bill_discounts_created_by_id_fkey", "FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statements as prisma/migrations/20261227120000_lab_inventory_patient_family/migration.sql (first half).
  // Whose name is on the patient's record (father, husband or guardian) and the family a shared mobile number links
  // patients into. Existing patients become FATHER, the label their slips always had, with no family.
  {
    name: "patient guardian and family",
    needed: async (conn) =>
      !(await columnExists(conn, "patients", "guardian_relation")) || !(await columnExists(conn, "patients", "family_id")) || !(await indexExists(conn, "patients", "patients_family_id_idx")),
    run: async (conn) => {
      if (!(await columnExists(conn, "patients", "guardian_relation"))) await conn.query("ALTER TABLE `patients` ADD COLUMN `guardian_relation` VARCHAR(10) NOT NULL DEFAULT 'FATHER'");
      if (!(await columnExists(conn, "patients", "family_id"))) await conn.query("ALTER TABLE `patients` ADD COLUMN `family_id` INTEGER NULL");
      if (!(await indexExists(conn, "patients", "patients_family_id_idx"))) await conn.query("CREATE INDEX `patients_family_id_idx` ON `patients`(`family_id`)");
    },
  },
  // Same statements as prisma/migrations/20261227120000_lab_inventory_patient_family/migration.sql (second half).
  // The laboratory's own stock: its items, what management sends, every movement, and what each test uses. New tables only.
  {
    name: "lab inventory",
    needed: async (conn) => {
      for (const table of ["lab_inventory_items", "lab_inventory_supplies", "lab_inventory_movements", "lab_test_inventory"]) {
        if (!(await tableExists(conn, table))) return true;
      }
      return false;
    },
    run: async (conn) => {
      if (!(await tableExists(conn, "lab_inventory_items"))) {
        await conn.query(`CREATE TABLE \`lab_inventory_items\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(150) NOT NULL,
          \`type\` VARCHAR(30) NOT NULL,
          \`unit\` VARCHAR(30) NOT NULL,
          \`usage_note\` VARCHAR(255) NULL,
          \`quantity\` DECIMAL(12, 2) NOT NULL DEFAULT 0,
          \`low_stock_at\` DECIMAL(12, 2) NOT NULL DEFAULT 0,
          \`active\` BOOLEAN NOT NULL DEFAULT true,
          \`created_by_id\` INTEGER NOT NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`updated_at\` DATETIME(3) NOT NULL,
          UNIQUE INDEX \`lab_inventory_items_name_key\`(\`name\`),
          INDEX \`lab_inventory_items_created_by_id_idx\`(\`created_by_id\`),
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "lab_inventory_supplies"))) {
        await conn.query(`CREATE TABLE \`lab_inventory_supplies\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`item_id\` INTEGER NOT NULL,
          \`quantity\` DECIMAL(12, 2) NOT NULL,
          \`cost\` DECIMAL(12, 2) NOT NULL DEFAULT 0,
          \`note\` VARCHAR(255) NULL,
          \`status\` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
          \`received_quantity\` DECIMAL(12, 2) NULL,
          \`close_note\` VARCHAR(255) NULL,
          \`sent_by_id\` INTEGER NOT NULL,
          \`sent_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`closed_by_id\` INTEGER NULL,
          \`closed_at\` DATETIME(3) NULL,
          INDEX \`lab_inventory_supplies_item_id_idx\`(\`item_id\`),
          INDEX \`lab_inventory_supplies_status_idx\`(\`status\`),
          INDEX \`lab_inventory_supplies_sent_by_id_idx\`(\`sent_by_id\`),
          INDEX \`lab_inventory_supplies_closed_by_id_idx\`(\`closed_by_id\`),
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "lab_inventory_movements"))) {
        await conn.query(`CREATE TABLE \`lab_inventory_movements\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`item_id\` INTEGER NOT NULL,
          \`type\` VARCHAR(12) NOT NULL,
          \`quantity\` DECIMAL(12, 2) NOT NULL,
          \`receipt_item_id\` INTEGER NULL,
          \`note\` VARCHAR(255) NULL,
          \`user_id\` INTEGER NOT NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          INDEX \`lab_inventory_movements_item_id_created_at_idx\`(\`item_id\`, \`created_at\`),
          INDEX \`lab_inventory_movements_receipt_item_id_idx\`(\`receipt_item_id\`),
          INDEX \`lab_inventory_movements_user_id_idx\`(\`user_id\`),
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "lab_test_inventory"))) {
        await conn.query(`CREATE TABLE \`lab_test_inventory\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`catalog_item_id\` INTEGER NOT NULL,
          \`item_id\` INTEGER NOT NULL,
          \`quantity\` DECIMAL(12, 2) NOT NULL,
          INDEX \`lab_test_inventory_item_id_idx\`(\`item_id\`),
          UNIQUE INDEX \`lab_test_inventory_catalog_item_id_item_id_key\`(\`catalog_item_id\`, \`item_id\`),
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      await addLinks(conn, [
        ["lab_inventory_items", "lab_inventory_items_created_by_id_fkey", "FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_inventory_supplies", "lab_inventory_supplies_item_id_fkey", "FOREIGN KEY (`item_id`) REFERENCES `lab_inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_inventory_supplies", "lab_inventory_supplies_sent_by_id_fkey", "FOREIGN KEY (`sent_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_inventory_supplies", "lab_inventory_supplies_closed_by_id_fkey", "FOREIGN KEY (`closed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["lab_inventory_movements", "lab_inventory_movements_item_id_fkey", "FOREIGN KEY (`item_id`) REFERENCES `lab_inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_inventory_movements", "lab_inventory_movements_receipt_item_id_fkey", "FOREIGN KEY (`receipt_item_id`) REFERENCES `diagnostic_receipt_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["lab_inventory_movements", "lab_inventory_movements_user_id_fkey", "FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_test_inventory", "lab_test_inventory_catalog_item_id_fkey", "FOREIGN KEY (`catalog_item_id`) REFERENCES `diagnostic_catalog_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE"],
        ["lab_test_inventory", "lab_test_inventory_item_id_fkey", "FOREIGN KEY (`item_id`) REFERENCES `lab_inventory_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
      ]);
    },
  },
  {
    // The CBC machine's connector and the results it sends (lib/cbc-machine.ts).
    name: "lab machine results",
    needed: async (conn) => !(await tableExists(conn, "lab_machines")) || !(await tableExists(conn, "lab_machine_results")),
    run: async (conn) => {
      if (!(await tableExists(conn, "lab_machines"))) {
        await conn.query(`CREATE TABLE \`lab_machines\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(100) NOT NULL,
          \`key_hash\` VARCHAR(64) NOT NULL,
          \`last_seen_at\` DATETIME(3) NULL,
          \`status_text\` VARCHAR(255) NULL,
          \`created_by_id\` INTEGER NOT NULL,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          UNIQUE INDEX \`lab_machines_key_hash_key\`(\`key_hash\`),
          INDEX \`lab_machines_created_by_id_idx\`(\`created_by_id\`),
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      if (!(await tableExists(conn, "lab_machine_results"))) {
        await conn.query(`CREATE TABLE \`lab_machine_results\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`machine_id\` INTEGER NOT NULL,
          \`message_hash\` VARCHAR(64) NOT NULL,
          \`kind\` VARCHAR(10) NOT NULL,
          \`status\` VARCHAR(10) NOT NULL DEFAULT 'NEW',
          \`sample_id\` VARCHAR(60) NULL,
          \`patient_name\` VARCHAR(150) NULL,
          \`measured_at\` DATETIME(3) NULL,
          \`values_json\` TEXT NOT NULL,
          \`raw\` LONGTEXT NOT NULL,
          \`received_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`receipt_item_id\` INTEGER NULL,
          \`used_by_id\` INTEGER NULL,
          \`used_at\` DATETIME(3) NULL,
          UNIQUE INDEX \`lab_machine_results_message_hash_key\`(\`message_hash\`),
          INDEX \`lab_machine_results_machine_id_idx\`(\`machine_id\`),
          INDEX \`lab_machine_results_status_received_at_idx\`(\`status\`, \`received_at\`),
          INDEX \`lab_machine_results_receipt_item_id_idx\`(\`receipt_item_id\`),
          INDEX \`lab_machine_results_used_by_id_idx\`(\`used_by_id\`),
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      await addLinks(conn, [
        ["lab_machines", "lab_machines_created_by_id_fkey", "FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_machine_results", "lab_machine_results_machine_id_fkey", "FOREIGN KEY (`machine_id`) REFERENCES `lab_machines`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["lab_machine_results", "lab_machine_results_receipt_item_id_fkey", "FOREIGN KEY (`receipt_item_id`) REFERENCES `diagnostic_receipt_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
        ["lab_machine_results", "lab_machine_results_used_by_id_fkey", "FOREIGN KEY (`used_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
  // Same statements as prisma/migrations/20261229120000_store_admin/migration.sql.
  // The Store Admin role and the money added to the store wallet (lib/store-wallet.ts). Existing users keep their role.
  {
    name: "store admin role and wallet",
    needed: async (conn) => !(await hasStoreAdminRole(conn)) || !(await tableExists(conn, "store_wallet_funds")),
    run: async (conn) => {
      if (!(await hasStoreAdminRole(conn))) await conn.query("ALTER TABLE `users` MODIFY `role` ENUM('OPERATOR', 'MANAGEMENT', 'LAB', 'MEDICAL_STORE', 'STORE_ADMIN') NOT NULL");
      if (!(await tableExists(conn, "store_wallet_funds"))) {
        await conn.query(`CREATE TABLE \`store_wallet_funds\` (
          \`id\` INTEGER NOT NULL AUTO_INCREMENT,
          \`source\` VARCHAR(10) NOT NULL,
          \`amount\` DECIMAL(12, 2) NOT NULL,
          \`note\` VARCHAR(255) NULL,
          \`status\` VARCHAR(12) NOT NULL DEFAULT 'PENDING',
          \`requested_by_id\` INTEGER NOT NULL,
          \`requested_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`approved_at\` DATETIME(3) NULL,
          \`reviewed_by_id\` INTEGER NULL,
          \`reviewed_at\` DATETIME(3) NULL,
          \`review_note\` VARCHAR(255) NULL,
          INDEX \`store_wallet_funds_status_idx\`(\`status\`),
          INDEX \`store_wallet_funds_requested_by_id_idx\`(\`requested_by_id\`),
          INDEX \`store_wallet_funds_reviewed_by_id_idx\`(\`reviewed_by_id\`),
          PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      }
      await addLinks(conn, [
        ["store_wallet_funds", "store_wallet_funds_requested_by_id_fkey", "FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE"],
        ["store_wallet_funds", "store_wallet_funds_reviewed_by_id_fkey", "FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE"],
      ]);
    },
  },
];

async function connect(ssl) {
  return mariadb.createConnection({
    host: clean(process.env.DB_HOST, "localhost"),
    port: Number(clean(process.env.DB_PORT, "3306")),
    user: clean(process.env.DB_USER, "root"),
    password: clean(process.env.DB_PASSWORD),
    database: clean(process.env.DB_NAME, "clinicdb"),
    connectTimeout: 10000,
    ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

(async () => {
  let conn;
  try {
    // Hosted databases usually insist on an encrypted connection; fall back to plain for a local one.
    const wantSsl = process.env.DB_SSL !== "off";
    try {
      conn = await connect(wantSsl);
    } catch (first) {
      if (!wantSsl) throw first;
      conn = await connect(false);
    }
    let applied = 0;
    for (const update of updates) {
      if (!(await update.needed(conn))) continue;
      console.log(`[db-updates] adding: ${update.name}`);
      await update.run(conn);
      applied += 1;
    }
    // The newest step's name shows in the host's log which version of this script (and so of the code) ran.
    const latest = updates[updates.length - 1]?.name ?? "none";
    console.log(
      applied === 0
        ? `[db-updates] database is up to date (${updates.length} checks, newest: ${latest})`
        : `[db-updates] done (${applied} update${applied === 1 ? "" : "s"} applied; newest check: ${latest})`,
    );
  } catch (error) {
    console.log(`[db-updates] skipped: ${error && (error.code || error.message) ? `${error.code ?? ""} ${String(error.message ?? "").split("\n")[0]}`.trim() : error}`);
  } finally {
    if (conn) await conn.end().catch(() => undefined);
  }
})();
