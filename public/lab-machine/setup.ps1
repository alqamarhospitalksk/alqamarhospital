# Installs or updates the CBC machine connector on the lab PC. Not run on its own: the "CBC machine" page puts it,
# the connector and the values below into one setup.cmd (app/lab/machine/setup-file.ts), which runs it as administrator
# with the connector's text in $connector. Plain ASCII on purpose, like the connector.
$server = '@@SERVER@@'
$key = '@@KEY@@'
$machineIp = '@@MACHINE_IP@@'
$port = @@PORT@@

$ErrorActionPreference = 'Stop'
$task = 'CBC machine connector'
$program = Join-Path $env:ProgramFiles 'CbcConnector'
$data = Join-Path $env:ProgramData 'CbcConnector'
$log = Join-Path $data 'connector.log'

try {
    Write-Host ''
    Write-Host 'CBC machine connector: setup' -ForegroundColor Cyan
    Write-Host "Hospital app: $server"
    Write-Host "CBC machine:  $machineIp, port $port"
    Write-Host ''

    # The key is checked before anything is installed.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    try {
        $answer = Invoke-RestMethod -Uri "$server/api/lab-machine/ingest" -Method Post -ContentType 'application/json' -Headers @{ Authorization = "Bearer $key" } -Body '{"status":"Being set up"}' -TimeoutSec 30
        Write-Host "The hospital app accepted the key ($($answer.machine))." -ForegroundColor Green
    } catch {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { throw 'The hospital app did not accept the key in this file: a newer key was made. Press "New key" on the CBC machine page and download setup.cmd again.' }
        throw "The hospital app could not be reached at $server. Check the internet on this PC. ($($_.Exception.Message))"
    }

    if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $task; Start-Sleep -Seconds 2 }

    # The program sits where only an administrator can change it, and runs as the low-rights "Local Service" account.
    [void](New-Item -ItemType Directory -Force $program, $data)
    [IO.File]::WriteAllText((Join-Path $program 'cbc-connector.ps1'), $connector, [Text.Encoding]::ASCII)
    @{ server = $server; key = $key; machineIp = $machineIp; port = $port } | ConvertTo-Json | Out-File (Join-Path $data 'config.json') -Encoding ascii
    # The folder holds the key and patients' results: administrators, the system and the connector only.
    & icacls $data /inheritance:r /grant '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not protect the data folder.' }

    # Lets only the machine in, and only on this port.
    Get-NetFirewallRule -DisplayName $task -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    [void](New-NetFirewallRule -DisplayName $task -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -RemoteAddress $machineIp)

    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$program\cbc-connector.ps1`""
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    [void](Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force)
    $started = Get-Date
    Start-ScheduledTask -TaskName $task
    Start-Sleep -Seconds 5
    if ((Get-ScheduledTask -TaskName $task).State -ne 'Running') { throw "Installed, but the connector stopped straight away. See $log" }
    Write-Host 'Connector installed and running. It starts by itself with Windows.' -ForegroundColor Green

    # The cable: a direct Ethernet connection to the machine beside the Wi-Fi that brings the internet.
    Write-Host ''
    $subnet = $machineIp.Substring(0, $machineIp.LastIndexOf('.') + 1)
    $mine = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress.StartsWith($subnet) })
    if ($mine.Count -eq 0) { Write-Host "This PC has no address starting with $subnet. Set the Ethernet port to $($subnet)12, mask 255.255.255.0, gateway and DNS empty." -ForegroundColor Yellow }
    elseif ($mine.Count -gt 1) { Write-Host "Two network connections of this PC use $subnet addresses ($(($mine | ForEach-Object { $_.InterfaceAlias }) -join ', ')). Windows may look for the machine on the wrong one: give the cable and the machine another range." -ForegroundColor Yellow }
    else {
        Write-Host "This PC on the machine's cable: $($mine[0].IPAddress) ($($mine[0].InterfaceAlias))"
        if (Get-NetRoute -InterfaceIndex $mine[0].InterfaceIndex -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue) { Write-Host "The Ethernet port has a gateway: Windows may look for the internet on the machine's cable. Clear the gateway and leave the internet to the Wi-Fi." -ForegroundColor Yellow }
    }
    if (Test-Connection $machineIp -Count 2 -Quiet) { Write-Host "The machine answers at $machineIp." -ForegroundColor Green }
    else { Write-Host "No answer from $machineIp. Is the machine on and the cable in? (Some machines never answer this check.)" -ForegroundColor Yellow }

    Write-Host 'Waiting up to 30 seconds for the machine to connect...'
    $connected = $false
    while (-not $connected -and ((Get-Date) - $started).TotalSeconds -lt 35) {
        # Only lines written since this start count.
        $lines = @(Get-Content $log -Tail 50 -ErrorAction SilentlyContinue | Where-Object { $_.Length -gt 21 -and [string]::CompareOrdinal($_.Substring(0, 19), $started.ToString('yyyy-MM-dd HH:mm:ss')) -ge 0 })
        $connected = @($lines | Where-Object { $_ -like '*Connected with the machine*' }).Count -gt 0
        if (-not $connected) { Start-Sleep -Seconds 1 }
    }
    if ($connected) { Write-Host 'The CBC machine is connected. Run a sample: the result appears on the CBC machine page.' -ForegroundColor Green }
    else {
        $pc = if ($mine.Count -gt 0) { $mine[0].IPAddress } else { "$($subnet)12" }
        Write-Host 'The machine has not connected yet. On the machine open Setup > Common > LIS Setup and enter:' -ForegroundColor Yellow
        Write-Host "   IP address $pc (this PC), port $port, protocol HL7. Save, and restart the machine if it asks."
        Write-Host 'The connector keeps waiting for it; nothing needs to be run again.'
    }
    Write-Host ''
    Write-Host 'Delete this setup file now: it contains the key.'
}
catch { Write-Host ''; Write-Host $_.Exception.Message -ForegroundColor Red }
