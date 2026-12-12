// The hospital's test price list (names, prices, modules) and the result template of each test.
//
//   npx tsx scripts/attach-lab-templates.ts          attaches templates in the database named by DB_NAME etc. (developer PC)
//   npx tsx scripts/attach-lab-templates.ts --json   rewrites scripts/data/lab-price-list.json
//
// The JSON file is what the GoDaddy server reads: scripts/apply-db-updates.cjs inserts the tests from it
// once, at start-up ("lab test price list"). GoDaddy's "Import SQL" cannot be used for this: it replaces the
// whole database. Run --json again whenever TESTS, MATCHES or the template library below changes, and
// commit the JSON.
//
// A test that already has a template is never given another, so a template the Lab built or edited is not
// replaced. Tests with no clear library match (CP, Home/Hospital Medicine, and the imaging tests, which have
// no result screen) get none. The library ranges are typical adult values: the Lab should check them.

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

// [name, price, module]. Names are kept exactly as the hospital wrote them.
// "Home Medicine" and "Hospital Medicine" (Rs 0) are not really tests, but the hospital asked for them in the list.
const L = MODULE;
const TESTS: [string, number, string][] = [
  ["ALK PHOSPAT", 200, L], ["APTT", 700, L], ["ASO Titer", 500, L], ["B_HCG", 1500, L], ["BETA  HCG", 1500, L],
  ["Blood Group", 100, L], ["Brucella", 300, L], ["BT / CT", 300, L], ["CBC", 500, L], ["CHO", 200, L],
  ["CHOLESTROL", 200, L], ["CP", 500, L], ["CREAT", 200, L], ["CRP", 1000, L], ["Dengue IgG / IgM", 700, L],
  ["Dengue NS1", 700, L], ["ECHO", 1000, "ECO"], ["ESR", 300, L], ["FBC", 500, L], ["FBS", 100, L],
  ["FSH", 1500, L], ["G6PD", 1500, L], ["H. pylori", 400, L], ["Hb%", 200, L], ["Hb1c", 1200, L],
  ["HBA1C", 1200, L], ["HBsAg (ELISA)", 1500, L], ["HBsAg / HCV", 500, L], ["HCV (ELISA)", 1500, L], ["HIV", 500, L],
  ["HIV (ELISA)", 2000, L], ["Home Medicine", 0, L], ["Hospital Medicine", 0, L], ["HPSA", 800, L], ["ICT", 400, L],
  ["ICT T.B", 500, L], ["ICT TB", 400, L], ["LFTs", 600, L], ["LH", 1500, L], ["LIPID PROFILE", 800, L],
  ["MP", 300, L], ["PT / APTT", 1200, L], ["PT+INR", 800, L], ["Pus For C/S", 1500, L], ["RA Factor", 500, L],
  ["RBS", 100, L], ["RFTs", 600, L], ["S. Amylase", 500, L], ["S. Bil (D / ID)", 500, L], ["SEMAN ANALYSIS", 500, L],
  ["SERUM AMYLASE", 500, L], ["SERUM BILROBIN", 500, L], ["SERUM CALCIUM", 400, L], ["SERUM ELECTROLYTE", 1200, L], ["SGPT", 200, L],
  ["T B SEROLOGY", 400, L], ["T BILROBIN", 200, L], ["T.3", 1000, L], ["T.4", 1000, L], ["T.G", 200, L],
  ["TESTO STERON", 2500, L], ["TFTs", 3000, L], ["Toxo", 400, L], ["Trop-I", 1500, L], ["Trop-T", 1500, L],
  ["TSH", 1000, L], ["Typhidot", 400, L], ["U/S", 700, "ULTRASOUND"], ["UITRA SOUND", 700, "ULTRASOUND"], ["UPT", 100, L],
  ["UREA", 200, L], ["Uric Acid", 200, L], ["Urine R/E", 100, L], ["Urine Sugar", 100, L], ["VDRL", 400, L],
  ["VIDAL", 400, L], ["Vit D", 2500, L],
];

// "CBC" was in the catalog at Rs 200 before this list, which says Rs 500. Changed only while it still holds the
// old price, so a price someone has set since is never overwritten.
const PRICE_FIXES = [{ module: MODULE, name: "CBC", from: 200, to: 500 }];
function rowsOf(templateName: string) {
  const template = LAB_TEMPLATE_LIBRARY.find((t) => t.name === templateName);
  if (!template) throw new Error(`No library template called "${templateName}".`);
  const parsed = parseParameters(template.rows);
  if ("error" in parsed) throw new Error(`${templateName}: ${parsed.error}`);
  return { rows: parsed.rows, remarks: template.remarks ?? null };
}

function writeJson() {
  const tests = TESTS.map(([name, price, module]) => {
    const templateName = module === MODULE ? MATCHES[name] : undefined;
    const template = templateName ? rowsOf(templateName) : { rows: [], remarks: null };
    return { module, name, price, remarks: template.remarks, rows: template.rows };
  });
  const file = path.join(__dirname, "data", "lab-price-list.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ tests, priceFixes: PRICE_FIXES }, null, 1) + "\n", "utf8");
  console.log(`Wrote ${file}: ${tests.length} tests, ${tests.filter((t) => t.rows.length).length} with a template.`);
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

(process.argv.includes("--json") ? Promise.resolve(writeJson()) : attach()).catch((error) => {
  console.error(error);
  process.exit(1);
});
