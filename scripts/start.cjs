// Starts the production server (`npm start`), after the "prestart" checks.
//
// Why this exists: GoDaddy's container sets NODE_EXTRA_CA_CERTS to its own certificate file
// (/usr/local/share/golden-containers/private-roots.pem), which the app is not allowed to read. The first
// encrypted connection (the database) then makes Node log "Warning: Ignoring extra certs ... Permission
// denied". Node cannot use an unreadable file anyway, so dropping the setting changes nothing except that
// the warning goes away. A readable file is left alone.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const certs = process.env.NODE_EXTRA_CA_CERTS;
if (certs) {
  // Really open and read it: on GoDaddy a permission check (access) says "readable" while the actual
  // read is refused by the container, which is exactly what Node then hits.
  try {
    const fd = fs.openSync(certs, "r");
    try {
      fs.readSync(fd, Buffer.alloc(1), 0, 1, 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    delete process.env.NODE_EXTRA_CA_CERTS;
    console.log(`[start] NODE_EXTRA_CA_CERTS points to a file the app cannot read (${error.code}); not using it`);
  }
}

const nextBin = path.join(__dirname, "..", "node_modules", "next", "dist", "bin", "next");
let child = null;
let restarting = false;

function startServer() {
  child = spawn(process.execPath, [nextBin, "start", ...process.argv.slice(2)], { stdio: "inherit", env: process.env });
  child.on("exit", (code, signal) => {
    if (restarting) return; // we stopped it on purpose to start it again on the new build
    process.exit(code ?? (signal ? 1 : 0));
  });
}

// Swap the server onto a freshly built .next. The old process is stopped first so the port is free.
function restartServer() {
  const old = child;
  restarting = true;
  old.once("exit", () => {
    restarting = false;
    console.log("[start] restarting the server on the new build");
    startServer();
  });
  old.kill("SIGTERM");
  setTimeout(() => old.kill("SIGKILL"), 10000).unref();
}

startServer();
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child && child.kill(signal));

// The site is already serving the existing build. If the code is newer than that build, build it here, in the
// background (see scripts/ensure-build.cjs), and restart the server on it. A failed build changes nothing.
// A short delay lets the server come up first so the health check is not slowed by the build.
if (process.env.ENSURE_BUILD !== "false") {
  setTimeout(() => {
    const builder = spawn(process.execPath, [path.join(__dirname, "ensure-build.cjs"), "--rebuild-if-stale"], { stdio: "inherit", env: process.env });
    builder.on("exit", (code) => {
      if (code === 42) restartServer();
    });
  }, 20000).unref();
}
