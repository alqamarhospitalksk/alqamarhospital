import { execFile, spawn } from "node:child_process";
import { closeSync, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { promisify } from "node:util";
import * as mariadb from "mariadb";
import { db } from "./db";

const execFileAsync = promisify(execFile);

// BACKUP_DIR lets a host point backups at a folder that survives deploys (the app folder itself is rebuilt).
const BACKUPS_DIR = process.env.BACKUP_DIR?.trim() || path.join(process.cwd(), "backups");

// The dev machine's MariaDB client tools aren't necessarily on PATH (this project connects
// via Prisma's own driver, not a CLI) — these are the known install locations on this
// machine's WAMP stack. MYSQLDUMP_PATH/MYSQL_PATH env vars override for any other machine.
const CANDIDATE_DIRS = [
  "C:/wamp64/bin/mariadb/mariadb11.3.2/bin",
  "C:/Program Files/MariaDB 11.4/bin",
  "C:/Program Files/MariaDB 10.11/bin",
  "C:/xampp/mysql/bin",
];

function resolveBinary(envVar: string, exeNames: string[]): string {
  const override = process.env[envVar];
  if (override && existsSync(override)) return override;
  for (const dir of CANDIDATE_DIRS) {
    for (const exe of exeNames) {
      const full = path.join(dir, exe);
      if (existsSync(full)) return full;
    }
  }
  return exeNames[0];
}

// On Linux the programs have no ".exe", so the fallback name must not either.
const isWindows = process.platform === "win32";
const mysqldumpPath = () => resolveBinary("MYSQLDUMP_PATH", isWindows ? ["mysqldump.exe", "mariadb-dump.exe"] : ["mysqldump", "mariadb-dump"]);
const mysqlClientPath = () => resolveBinary("MYSQL_PATH", isWindows ? ["mysql.exe", "mariadb.exe"] : ["mysql", "mariadb"]);

function dbConfig() {
  return {
    host: process.env.DB_HOST ?? "localhost",
    port: process.env.DB_PORT ?? "3306",
    user: process.env.DB_USER ?? "root",
    password: process.env.DB_PASSWORD ?? "",
    database: process.env.DB_NAME ?? "clinicdb",
  };
}

function ensureBackupsDir() {
  if (!existsSync(BACKUPS_DIR)) mkdirSync(BACKUPS_DIR, { recursive: true });
  return BACKUPS_DIR;
}

function timestamp() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

// Self-contained log, deliberately outside the app database — a Clean run wipes every DB
// table, so an audit trail stored there would erase itself the moment it recorded the action.
export function logDevAction(message: string) {
  const dir = ensureBackupsDir();
  appendFileSync(path.join(dir, "dev-actions.log"), `${new Date().toISOString()} ${message}\n`, "utf8");
}

export async function runBackup(labelPrefix = "backup"): Promise<{ filename: string; filePath: string }> {
  const dir = ensureBackupsDir();
  const { host, port, user, password, database } = dbConfig();
  const filename = `${labelPrefix}-${database}-${timestamp()}.sql`;
  const filePath = path.join(dir, filename);
  const args = [
    `--host=${host}`,
    `--port=${port}`,
    `--user=${user}`,
    ...(password ? [`--password=${password}`] : []),
    "--single-transaction",
    "--routines",
    "--triggers",
    `--result-file=${filePath}`,
    database,
  ];
  try {
    await execFileAsync(mysqldumpPath(), args, { windowsHide: true });
  } catch (error) {
    // Shared hosting (GoDaddy Node.js) has no mysqldump program: dump through the database connection instead.
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      await nodeBackup(filePath);
    } else {
      throw new Error(`mysqldump failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  logDevAction(`BACKUP created: ${filename}`);
  return { filename, filePath };
}

// ---- Backup and restore without the mysqldump / mysql programs --------------------------------------------

const NODE_BACKUP_MARKER = "-- Al Qamar node backup v1";

const envSetting = (name: string, fallback: string) => (process.env[name] ?? fallback).trim().replace(/^["']|["']$/g, "");

// Same connection settings as lib/db.ts (including SSL), but a plain connection, so rows come back as
// the exact text stored (dateStrings, bigNumberStrings) and the dump does not shift dates or round numbers.
function openConnection() {
  const ssl = process.env.DB_SSL === "strict"
    ? { ssl: true as const }
    : process.env.DB_SSL === "off" || (process.env.NODE_ENV !== "production" && process.env.DB_SSL !== "true")
      ? {}
      : { ssl: { rejectUnauthorized: false } };
  return mariadb.createConnection({
    host: envSetting("DB_HOST", "localhost"),
    port: Number(envSetting("DB_PORT", "3306")),
    user: envSetting("DB_USER", "root"),
    password: envSetting("DB_PASSWORD", ""),
    database: envSetting("DB_NAME", "clinicdb"),
    connectTimeout: 10000,
    dateStrings: true,
    bigNumberStrings: true,
    ...ssl,
  });
}

const SQL_ESCAPES: Record<string, string> = { "\\": "\\\\", "'": "\\'", "\0": "\\0", "\n": "\\n", "\r": "\\r", "\x1a": "\\Z" };

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? "1" : "0";
  if (Buffer.isBuffer(value)) return value.length ? `0x${value.toString("hex")}` : "''";
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  return `'${text.replace(/[\\'\0\n\r\x1a]/g, (c) => SQL_ESCAPES[c])}'`;
}

const ROWS_PER_INSERT = 200;

async function nodeBackup(filePath: string) {
  const conn = await openConnection();
  try {
    writeFileSync(
      filePath,
      `${NODE_BACKUP_MARKER}\n-- Created ${new Date().toISOString()}\nSET FOREIGN_KEY_CHECKS=0;\nSET UNIQUE_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\nSET NAMES utf8mb4;\n\n`,
      "utf8"
    );
    // One consistent picture of the data, even while staff keep working.
    await conn.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
    const tables: { name: string }[] = await conn.query(
      "SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY TABLE_NAME"
    );
    for (const { name } of tables) {
      const [create] = await conn.query(`SHOW CREATE TABLE \`${name}\``);
      appendFileSync(filePath, `DROP TABLE IF EXISTS \`${name}\`;\n${create["Create Table"]};\n\n`, "utf8");

      let columns: string[] | null = null;
      let pending: string[] = [];
      const flush = () => {
        if (pending.length === 0 || !columns) return;
        appendFileSync(filePath, `INSERT INTO \`${name}\` (${columns.map((c) => `\`${c}\``).join(",")}) VALUES\n${pending.join(",\n")};\n`, "utf8");
        pending = [];
      };
      for await (const row of conn.queryStream(`SELECT * FROM \`${name}\``)) {
        columns ??= Object.keys(row);
        pending.push(`(${columns.map((c) => sqlLiteral(row[c])).join(",")})`);
        if (pending.length >= ROWS_PER_INSERT) flush();
      }
      flush();
      appendFileSync(filePath, "\n", "utf8");
    }
    appendFileSync(filePath, "SET FOREIGN_KEY_CHECKS=1;\nSET UNIQUE_CHECKS=1;\n", "utf8");
    await conn.query("ROLLBACK");
  } finally {
    await conn.end();
  }
}

// Splits a node backup into statements. A ";" inside a quoted value does not end a statement.
function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      current += ch;
      if (ch === "\\") current += sql[++i] ?? "";
      else if (ch === quote) quote = null;
    } else if (ch === "'" || ch === "`") {
      quote = ch;
      current += ch;
    } else if (ch === "-" && sql[i + 1] === "-" && (i === 0 || sql[i - 1] === "\n")) {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

async function nodeRestore(filePath: string) {
  const sql = readFileSync(filePath, "utf8");
  if (!sql.startsWith(NODE_BACKUP_MARKER)) {
    throw new Error("This server has no mysql program, so it can only restore backups made by this console. Import other files with phpMyAdmin.");
  }
  const conn = await openConnection();
  try {
    for (const statement of splitStatements(sql)) await conn.query(statement);
  } finally {
    await conn.end();
  }
}

export function listBackups() {
  const dir = ensureBackupsDir();
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => {
      const stat = statSync(path.join(dir, f));
      return { filename: f, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// The bytes of one backup file, for the Download button. Only plain .sql names inside the backups folder.
export function readBackupFile(filename: string) {
  const safeName = path.basename(filename);
  if (safeName !== filename || !safeName.endsWith(".sql")) throw new Error("Invalid backup filename.");
  const filePath = path.join(ensureBackupsDir(), safeName);
  if (!existsSync(filePath)) throw new Error("Backup file not found.");
  return readFileSync(filePath);
}

// Far above any real backup of this database; it only stops a wrong file from filling the host's disk.
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

// Saves a .sql file sent from the developer's PC into the backups folder, so it can be restored like any
// other backup and stays listed afterwards. The body is streamed to disk rather than held in memory, and
// written under a ".part" name until complete, so a broken upload never shows up as a backup.
export async function saveUploadedBackup(originalName: string, body: ReadableStream<Uint8Array> | null) {
  if (!originalName.toLowerCase().endsWith(".sql")) throw new Error("Choose a .sql backup file.");
  if (!body) throw new Error("The file is empty.");

  const base = path.basename(originalName).replace(/\.sql$/i, "").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "backup";
  const filename = `uploaded-${timestamp()}-${base}.sql`;
  const filePath = path.join(ensureBackupsDir(), filename);
  const partPath = `${filePath}.part`;

  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) callback(new Error("The file is larger than 500 MB."));
      else callback(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(body as WebReadableStream<Uint8Array>), limit, createWriteStream(partPath));
    if (size === 0) throw new Error("The file is empty.");
    renameSync(partPath, filePath);
  } catch (error) {
    rmSync(partPath, { force: true });
    throw error;
  }

  logDevAction(`UPLOAD saved: ${filename} (from ${path.basename(originalName)}, ${size} bytes)`);
  return { filename, sizeBytes: size };
}

export async function runRestore(filename: string): Promise<void> {
  const safeName = path.basename(filename);
  if (safeName !== filename || !safeName.endsWith(".sql")) throw new Error("Invalid backup filename.");
  const dir = ensureBackupsDir();
  const filePath = path.join(dir, safeName);
  if (!existsSync(filePath)) throw new Error("Backup file not found.");

  const { host, port, user, password, database } = dbConfig();
  const args = [
    `--host=${host}`,
    `--port=${port}`,
    `--user=${user}`,
    ...(password ? [`--password=${password}`] : []),
    database,
  ];

  try {
    await new Promise<void>((resolve, reject) => {
      const inputFd = openSync(filePath, "r");
      const child = spawn(mysqlClientPath(), args, { stdio: [inputFd, "pipe", "pipe"], windowsHide: true });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
      child.on("error", (err) => {
        closeSync(inputFd);
        reject(err);
      });
      child.on("close", (code) => {
        closeSync(inputFd);
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `mysql exited with code ${code}`));
      });
    });
  } catch (error) {
    // No mysql program on this host (GoDaddy Node.js): replay the file through the database connection.
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    await nodeRestore(filePath);
  }

  logDevAction(`RESTORE applied: ${safeName}`);
}

// Setup data that "Clean records" leaves alone: who works here, what is sold and charged, and the
// people and suppliers the hospital deals with. Everything else (patients, visits, receipts, money,
// admissions, store stock and sales, counters, logs) is a record and is erased. A table added in the
// future is therefore erased unless it is listed here (a backup is always taken first).
const SETUP_TABLES = [
  "users",
  "sessions", // kept so staff stay logged in; the users they belong to are kept
  "hospital_settings",
  "doctors",
  "employees",
  "diagnostic_catalog_items", // tests, X-ray, ultrasound, ECG, ECO price list
  "diagnostic_test_parameters", // result templates of those tests
  "room_beds",
  "admission_category_fees",
  "expense_categories",
  "suppliers",
  "medicine_items", // medicine catalog (stock lives in batches, which are erased)
  "medicine_options",
  "medicine_packaging_levels",
];

// Same as runClean, but keeps SETUP_TABLES, so the hospital can start fresh without re-entering its setup.
export function runCleanRecords() {
  return runClean(SETUP_TABLES);
}

export async function runClean(keepTables: string[] = []): Promise<{ backupFilename: string; tablesCleared: string[] }> {
  const backup = await runBackup(keepTables.length ? "pre-clean-records" : "pre-clean");

  const tables = await db.$queryRawUnsafe<{ TABLE_NAME: string }[]>(
    "SELECT TABLE_NAME FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'"
  );
  // _prisma_migrations tracks which migrations have been applied to the schema itself —
  // wiping it would desync Prisma's migration state even though the schema is untouched
  // (TRUNCATE only clears rows, not table structure).
  const tableNames = tables.map((t) => t.TABLE_NAME).filter((name) => name !== "_prisma_migrations" && !keepTables.includes(name));

  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS=0");
    for (const name of tableNames) {
      await tx.$executeRawUnsafe(`TRUNCATE TABLE \`${name}\``);
    }
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS=1");
  });

  logDevAction(`${keepTables.length ? "CLEAN RECORDS (setup data kept)" : "CLEAN"} executed — ${tableNames.length} tables truncated (safety backup: ${backup.filename})`);
  return { backupFilename: backup.filename, tablesCleared: tableNames };
}
