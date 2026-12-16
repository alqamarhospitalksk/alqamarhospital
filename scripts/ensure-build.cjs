// Runs before `next start` (npm "prestart", after ensure-deps) and after every `npm run build` (with --stamp).
//
// Why this exists: GoDaddy Node.js Hosting copies the preview's folder to the live server and, when it finds
// a .next folder there, starts it as it is ("node_modules and build output present from preview - serving
// directly"). That .next is whatever was built last time, so new code reached the server but the live site
// kept showing the old screens.
//
// So every build records a fingerprint of the source code it was built from (.next/source-stamp.json). At
// start, if the fingerprint is missing or does not match the code on disk, the app is built again first. The
// new build goes to a separate folder and only replaces .next once it has succeeded, so a failed build leaves
// the old (working) site running instead of no site at all.
//
// Set ENSURE_BUILD=false to switch the start-time check off.
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const distDir = path.join(root, process.env.NEXT_DIST_DIR || ".next");
const STAMP = "source-stamp.json";
const NEW_BUILD_EXIT = 42; // tells scripts/start.cjs that .next was replaced

// Everything that changes what `next build` produces. public/ is served straight from disk, and tsconfig.json
// and package-lock.json are rewritten by tools on the host, so they are left out to avoid needless rebuilds.
const SOURCE_DIRS = ["app", "lib"];
const SOURCE_FILES = ["instrumentation.ts", "instrumentation-node.ts", "next.config.mjs", "proxy.ts", "package.json", "prisma/schema.prisma"];
const SOURCE_EXT = /\.(tsx?|jsx?|cjs|mjs|css|json)$/;

function listFiles(dir) {
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(rel));
    else if (SOURCE_EXT.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(rel);
  }
  return out;
}

// Line endings are normalised, so a build made on a Windows PC matches the same code checked out on Linux.
function sourceFingerprint() {
  const hash = crypto.createHash("sha256");
  const files = [...SOURCE_DIRS.flatMap(listFiles), ...SOURCE_FILES.filter((f) => fs.existsSync(path.join(root, f)))].sort();
  for (const file of files) {
    hash.update(file + "\0");
    hash.update(fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n"));
    hash.update("\0");
  }
  return { fingerprint: hash.digest("hex"), files: files.length };
}

function readStamp(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, STAMP), "utf8")).fingerprint ?? null;
  } catch {
    return null;
  }
}

function writeStamp(dir, fingerprint) {
  fs.writeFileSync(path.join(dir, STAMP), JSON.stringify({ fingerprint, builtAt: new Date().toISOString() }));
}

function hasBuild(dir) {
  return fs.existsSync(path.join(dir, "BUILD_ID"));
}

// Rename a folder; Windows (antivirus, a build worker still closing files) can refuse for a moment, so
// retry, and copy as a last resort.
function moveDir(from, to) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
  fs.cpSync(from, to, { recursive: true });
  fs.rmSync(from, { recursive: true, force: true });
}

function rebuild(fingerprint) {
  const tempName = ".next-rebuild";
  const tempDir = path.join(root, tempName);
  const tsconfig = path.join(root, "tsconfig.json");
  const tsconfigBefore = fs.existsSync(tsconfig) ? fs.readFileSync(tsconfig, "utf8") : null;
  fs.rmSync(tempDir, { recursive: true, force: true });

  // Always regenerate the database client before compiling. A client left over from an older schema fails the
  // type check ("Property 'ownerPayout' does not exist ...") and the build is thrown away. It takes seconds
  // and needs no network; if it fails (read-only folder) the build still runs and reports its own errors.
  const prismaBin = path.join(root, "node_modules", "prisma", "build", "index.js");
  if (fs.existsSync(prismaBin)) {
    const generated = spawnSync(process.execPath, [prismaBin, "generate"], { cwd: root, stdio: "inherit", env: process.env });
    if (generated.status !== 0) console.log(`[ensure-build] WARNING: prisma generate failed (exit ${generated.status}); building with the existing client`);
  }

  const started = Date.now();
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const result = spawnSync(process.execPath, [nextBin, "build", "--webpack"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production", NEXT_DIST_DIR: tempName },
  });
  // Next adds the temporary folder to tsconfig.json; put the file back as it was.
  if (tsconfigBefore !== null) fs.writeFileSync(tsconfig, tsconfigBefore);

  if (result.status !== 0 || !hasBuild(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    console.log(`[ensure-build] ERROR: the build failed (exit ${result.status}). Keeping the previous build, which shows the OLD screens.`);
    return false;
  }

  writeStamp(tempDir, fingerprint);
  const oldDir = path.join(root, ".next-old");
  fs.rmSync(oldDir, { recursive: true, force: true });
  const hadOld = fs.existsSync(distDir);
  if (hadOld) moveDir(distDir, oldDir);
  try {
    moveDir(tempDir, distDir);
  } catch (error) {
    // Put the previous build back so the site still starts.
    fs.rmSync(distDir, { recursive: true, force: true });
    if (hadOld) moveDir(oldDir, distDir);
    throw error;
  }
  fs.rmSync(oldDir, { recursive: true, force: true });
  console.log(`[ensure-build] new build ready in ${Math.round((Date.now() - started) / 1000)} s`);
  return true;
}

try {
  const { fingerprint, files } = sourceFingerprint();

  if (process.argv.includes("--stamp")) {
    // After `npm run build`: remember which code this build came from.
    if (hasBuild(distDir)) writeStamp(distDir, fingerprint);
    process.exit(0);
  }

  // A short code version, printed so the host's log shows WHICH code was deployed. It is the same on every
  // machine for the same commit; compare it with `node scripts/ensure-build.cjs --version` on your PC.
  const version = fingerprint.slice(0, 12);
  if (process.argv.includes("--version")) {
    console.log(`[ensure-build] code version ${version} (${files} source files)`);
    process.exit(0);
  }

  if (process.env.ENSURE_BUILD === "false") process.exit(0);
  const built = hasBuild(distDir) ? readStamp(distDir) : null;
  if (built === fingerprint) {
    console.log(`[ensure-build] build is current - code version ${version} (${files} source files checked)`);
    process.exit(0);
  }
  console.log(`[ensure-build] code version ${version}`);

  // Called by scripts/start.cjs once the site is already serving: build in the background and tell the caller
  // (exit code 42) that a new build replaced .next, so it restarts the server on it.
  if (process.argv.includes("--rebuild-if-stale")) {
    console.log("[ensure-build] the build is older than the code - building the new version in the background");
    process.exit(rebuild(fingerprint) ? NEW_BUILD_EXIT : 0);
  }

  // Normal start (npm "prestart"). The host stops a start that is not serving within about two minutes, and a
  // build takes longer than that on one CPU, so it was cut off every time and the new version never went live.
  // When an older build exists, start it at once; start.cjs then builds the new one in the background and
  // restarts the server on it. Only with no build at all (nothing to serve) does the build run first.
  if (hasBuild(distDir)) {
    console.log("[ensure-build] the build is older than the code - starting the existing build now; the new build is made in the background and the site restarts on it when ready");
    process.exit(0);
  }
  console.log("[ensure-build] no build found - building the app now (this takes a few minutes)");
  rebuild(fingerprint);
} catch (error) {
  // Never block start-up: at worst the existing build starts as before.
  console.log(`[ensure-build] check skipped: ${error && error.message ? error.message : error}`);
}
