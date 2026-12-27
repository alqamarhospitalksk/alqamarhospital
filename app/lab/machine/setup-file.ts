// Makes the setup.cmd for the lab PC: one file holding the installer, the connector and this machine's values, so
// nothing has to be typed there. The two scripts are in public/lab-machine/; the key is put in here, in the browser,
// and is never part of a file on the server.

export type SetupValues = { server: string; key: string; machineIp: string; port: number };

// What is wrong with the address or port, or null. They are written into a script, so only these exact shapes pass.
export function setupProblem(machineIp: string, port: string) {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(machineIp);
  if (!parts || parts.slice(1).some((part) => Number(part) > 255)) return "Enter the machine's IP address, e.g. 192.168.22.11.";
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return "Enter the port, e.g. 1001.";
  return null;
}

// The batch part asks Windows for administrator rights, then hands the two scripts below it to PowerShell. Windows
// never reads past "exit /b" as commands.
const HEADER = `@echo off
rem CBC machine connector: double-click on the lab PC and allow it. This file contains a key: delete it afterwards.
set "CBC_SETUP_FILE=%~f0"
net session >nul 2>&1
if not errorlevel 1 goto install
powershell -NoProfile -Command "Start-Process -FilePath $env:CBC_SETUP_FILE -Verb RunAs"
if errorlevel 1 pause
exit /b
:install
powershell -NoProfile -ExecutionPolicy Bypass -Command "$parts = [IO.File]::ReadAllText($env:CBC_SETUP_FILE) -split '(?m)^#== (?:SETUP|CONNECTOR) ==\\r?\\n'; $connector = $parts[2]; & ([ScriptBlock]::Create($parts[1]))"
pause
exit /b
`;

export function setupFile(setup: string, connector: string, { server, key, machineIp, port }: SetupValues) {
  if (!/^https?:\/\/[\w.:-]+$/.test(server) || !/^cbc_[\w-]{20,}$/.test(key) || setupProblem(machineIp, String(port))) throw new Error("Unexpected setup values.");
  const filled = setup.replace("@@SERVER@@", server).replace("@@KEY@@", key).replace("@@MACHINE_IP@@", machineIp).replace("@@PORT@@", String(port));
  // Batch files need Windows line ends, whatever the server's copies have.
  return `${HEADER}#== SETUP ==\n${filled.trimEnd()}\n#== CONNECTOR ==\n${connector.trimEnd()}\n`.replace(/\r?\n/g, "\r\n");
}

async function script(name: string) {
  const response = await fetch(`/lab-machine/${name}`, { cache: "no-store" });
  const text = response.ok ? await response.text() : "";
  // A host that answers with an error page instead of the file must not end up inside the setup.
  if (!text.startsWith("#")) throw new Error(`${name} is missing on the server (public/lab-machine).`);
  return text;
}

export async function downloadSetup(values: SetupValues) {
  const [setup, connector] = await Promise.all([script("setup.ps1"), script("cbc-connector.ps1")]);
  const url = URL.createObjectURL(new Blob([setupFile(setup, connector, values)], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "setup.cmd";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
