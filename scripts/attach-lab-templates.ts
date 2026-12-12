// One-off: gives the imported price-list tests a result template, taken from the ready-made library
// (lib/lab-template-library.ts), the same rows the Configuration page's "Load template" fills in.
//
//   npx tsx scripts/attach-lab-templates.ts          attaches them in the database named by DB_NAME etc.
//   npx tsx scripts/attach-lab-templates.ts --sql    writes deploy/lab-templates.sql for phpMyAdmin instead
//
// Only a test that has NO template yet is touched, so a template the Lab already built (like CBC) or
// edited is never replaced, and running it twice changes nothing. Tests with no clear library match
// (CP, Home/Hospital Medicine, and the imaging tests, which have no result screen) are left without one.
// The library ranges are typical adult values: the Lab should check them against its own kit.

import fs from "node:fs";
import path from "node:path";
import mariadb from "mariadb";
import { LAB_TEMPLATE_LIBRARY } from "../lib/lab-template-library";
import { parseParameters } from "../lib/lab-results";

// price-list test name -> library template name (all in the LABORATORY module)
const MATCHES: Record<string, string> = {
  "ASO Titer": "ASO Titre",
  "B_HCG": "Beta HCG (B-HCG)",
  "BETA  HCG": "Beta HCG (B-HCG)",
  "Blood Group": "Blood Group & Rh",
  "Brucella": "Brucella Titre",
  "BT / CT": "BT / CT",
  "CREAT": "Serum Creatinine",
  "CRP": "CRP (C-Reactive Protein)",
  "ESR": "ESR",
  "FBC": "CBC (Complete Blood Count)",
  "FBS": "Blood Glucose Fasting",
  "FSH": "FSH",
  "H. pylori": "H. Pylori Antigen (Stool)",
  "Hb%": "Hemoglobin (Hb)",
  "Hb1c": "HbA1c",
  "HBA1C": "HbA1c",
  "HBsAg (ELISA)": "HBsAg",
  "HBsAg / HCV": "HBS/HCV",
  "HCV (ELISA)": "Anti-HCV",
  "HIV": "HIV Screening",
  "HIV (ELISA)": "HIV Screening",
  "ICT": "ICT",
  "LFTs": "LFT (Liver Function Tests)",
  "LIPID PROFILE": "Lipid Profile",
  "MP": "Malaria Parasite (MP)",
  "PT+INR": "PT / INR",
  "RA Factor": "RA Factor",
  "RBS": "Blood Glucose Random",
  "RFTs": "RFT (Renal Function Tests)",
  "S. Amylase": "Serum Amylase",
  "SERUM AMYLASE": "Serum Amylase",
  "S. Bil (D / ID)": "Serum Bilirubin (Total, Direct, Indirect)",
  "SERUM BILROBIN": "Serum Bilirubin (Total, Direct, Indirect)",
  "SEMAN ANALYSIS": "Semen Analysis",
  "SERUM CALCIUM": "Serum Calcium",
  "SERUM ELECTROLYTE": "Serum Electrolytes",
  "TESTO STERON": "Testosterone",
  "TFTs": "Thyroid Profile",
  "Toxo": "Toxoplasma IgG / IgM",
  "TSH": "TSH",
  "Typhidot": "Typhidot (IgM / IgG)",
  "UPT": "Pregnancy Test (Urine)",
  "UREA": "Blood Urea",
  "Uric Acid": "Serum Uric Acid",
  "Urine R/E": "Urine R/E (Complete Urine Examination)",
  "Urine Sugar": "Urine for Sugar",
  "VDRL": "VDRL",
  "VIDAL": "Widal Test",
  "Vit D": "Vitamin D (25-OH)",
  // Added to the library afterwards, for the tests that had no clear match above.
  "ALK PHOSPAT": "Alkaline Phosphatase (ALP)",
  "APTT": "APTT",
  "CHO": "Total Cholesterol",
  "CHOLESTROL": "Total Cholesterol",
  "Dengue IgG / IgM": "Dengue IgM / IgG",
  "Dengue NS1": "Dengue NS1 Antigen",
  "G6PD": "G6PD (Quantitative)",
  "HPSA": "H. Pylori Antigen (Stool)", // HPSA = H. pylori stool antigen
  "ICT T.B": "ICT for TB",
  "ICT TB": "ICT for TB",
  "LH": "LH",
  "PT / APTT": "PT / APTT",
  "Pus For C/S": "Pus Culture & Sensitivity",
  "SGPT": "SGPT (ALT)",
  "T B SEROLOGY": "TB Serology (IgG / IgM)",
  "T BILROBIN": "Total Bilirubin",
  "T.3": "T3 (Total)",
  "T.4": "T4 (Total)",
  "T.G": "Triglycerides (T.G)",
  "Trop-I": "Troponin-I",
  "Trop-T": "Troponin-T",
};

const MODULE = "LABORATORY";
const sql = (value: string | number | null) => (value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`);

function rowsOf(templateName: string) {
  const template = LAB_TEMPLATE_LIBRARY.find((t) => t.name === templateName);
  if (!template) throw new Error(`No library template called "${templateName}".`);
  const parsed = parseParameters(template.rows);
  if ("error" in parsed) throw new Error(`${templateName}: ${parsed.error}`);
  return { rows: parsed.rows, remarks: template.remarks ?? null };
}

function writeSql() {
  const out = [
    "-- Result templates for the imported tests (from the built-in library). Import in phpMyAdmin AFTER lab-tests.sql.",
    "-- A test that already has template rows is skipped, so nothing built or edited by the Lab is replaced.",
    "",
  ];
  for (const [testName, templateName] of Object.entries(MATCHES)) {
    const { rows, remarks } = rowsOf(templateName);
    const target = `(SELECT \`id\` FROM \`diagnostic_catalog_items\` WHERE \`module\` = ${sql(MODULE)} AND \`name\` = ${sql(testName)})`;
    const noTemplateYet = `NOT EXISTS (SELECT 1 FROM \`diagnostic_test_parameters\` WHERE \`catalog_item_id\` = ${target})`;
    out.push(`-- ${testName}  <-  ${templateName}`);
    rows.forEach((row, index) => {
      out.push(
        `INSERT INTO \`diagnostic_test_parameters\` (\`catalog_item_id\`, \`sort_order\`, \`kind\`, \`name\`, \`unit\`, \`alt_unit\`, \`alt_factor\`, \`ref_low\`, \`ref_high\`, \`ref_text\`) ` +
          `SELECT i.\`id\`, ${index}, ${sql(row.kind)}, ${sql(row.name)}, ${sql(row.unit)}, ${sql(row.altUnit)}, ${sql(row.altFactor)}, ${sql(row.refLow)}, ${sql(row.refHigh)}, ${sql(row.refText)} ` +
          `FROM \`diagnostic_catalog_items\` i WHERE i.\`module\` = ${sql(MODULE)} AND i.\`name\` = ${sql(testName)} AND ` +
          // Only the first row decides; later rows must see "no template yet" too, so they check for row 0 of THIS import instead.
          (index === 0
            ? `NOT EXISTS (SELECT 1 FROM \`diagnostic_test_parameters\` p WHERE p.\`catalog_item_id\` = i.\`id\`);`
            : `EXISTS (SELECT 1 FROM \`diagnostic_test_parameters\` p WHERE p.\`catalog_item_id\` = i.\`id\` AND p.\`sort_order\` = ${index - 1} AND p.\`name\` = ${sql(rows[index - 1].name)}) AND NOT EXISTS (SELECT 1 FROM \`diagnostic_test_parameters\` p WHERE p.\`catalog_item_id\` = i.\`id\` AND p.\`sort_order\` = ${index});`),
      );
    });
    if (remarks) out.push(`UPDATE \`diagnostic_catalog_items\` SET \`default_remarks\` = ${sql(remarks)} WHERE \`module\` = ${sql(MODULE)} AND \`name\` = ${sql(testName)} AND \`default_remarks\` IS NULL;`);
    out.push("");
  }
  const file = path.join(__dirname, "..", "deploy", "lab-templates.sql");
  fs.writeFileSync(file, out.join("\n"), "utf8");
  console.log(`Wrote ${file} (${Object.keys(MATCHES).length} tests).`);
}

async function attach() {
  const clean = (value: string | undefined, fallback = "") => (value && value.trim() ? value.trim() : fallback);
  const conn = await mariadb.createConnection({
    host: clean(process.env.DB_HOST, "localhost"),
    port: Number(clean(process.env.DB_PORT, "3306")),
    user: clean(process.env.DB_USER, "root"),
    password: clean(process.env.DB_PASSWORD),
    database: clean(process.env.DB_NAME, "clinicdb"),
    connectTimeout: 10000,
  });
  try {
    let attached = 0;
    const notFound: string[] = [];
    const alreadyHave: string[] = [];
    for (const [testName, templateName] of Object.entries(MATCHES)) {
      const items = await conn.query("SELECT `id` FROM `diagnostic_catalog_items` WHERE `module` = ? AND `name` = ?", [MODULE, testName]);
      if (!items.length) { notFound.push(testName); continue; }
      const id = items[0].id as number;
      const existing = await conn.query("SELECT COUNT(*) AS n FROM `diagnostic_test_parameters` WHERE `catalog_item_id` = ?", [id]);
      if (Number(existing[0].n) > 0) { alreadyHave.push(testName); continue; }
      const { rows, remarks } = rowsOf(templateName);
      await conn.beginTransaction();
      try {
        for (const [index, row] of rows.entries()) {
          await conn.query(
            "INSERT INTO `diagnostic_test_parameters` (`catalog_item_id`, `sort_order`, `kind`, `name`, `unit`, `alt_unit`, `alt_factor`, `ref_low`, `ref_high`, `ref_text`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [id, index, row.kind, row.name, row.unit, row.altUnit, row.altFactor, row.refLow, row.refHigh, row.refText],
          );
        }
        if (remarks) await conn.query("UPDATE `diagnostic_catalog_items` SET `default_remarks` = ? WHERE `id` = ? AND `default_remarks` IS NULL", [remarks, id]);
        await conn.commit();
        attached += 1;
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    }
    console.log(`Templates attached: ${attached}. Already had a template (left alone): ${alreadyHave.length ? alreadyHave.join(", ") : "none"}. Test not in the catalog: ${notFound.length ? notFound.join(", ") : "none"}.`);
  } finally {
    await conn.end();
  }
}

(process.argv.includes("--sql") ? Promise.resolve(writeSql()) : attach()).catch((error) => {
  console.error(error);
  process.exit(1);
});
