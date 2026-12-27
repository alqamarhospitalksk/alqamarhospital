# CBC machine connector. Runs on the lab PC, which has the machine on its network cable and the internet on Wi-Fi.
#
#   CBC machine --cable--> this program --internet--> hospital app (/api/lab-machine/ingest)
#
# 1. Takes the HL7 messages the machine sends. Works whichever side opens the connection: it listens on the port for
#    the machine to call, and also keeps trying to call the machine itself.
# 2. Saves each message in the queue folder, and only then answers the machine "received" (ACK), well inside its
#    15 second limit. It never waits for the internet to do that.
# 3. Sends the queue to the app. When the internet is down the messages wait on this PC and go later.
#
# Needs nothing but Windows PowerShell 5.1, which every Windows 10/11 PC has. Installed by the setup.cmd that the "CBC machine" page makes (setup.ps1 beside this file).
# Plain ASCII on purpose: PowerShell 5.1 misreads other characters in a file without a byte order mark.
param([string]$DataFolder = (Join-Path $env:ProgramData 'CbcConnector'))

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$config = Get-Content (Join-Path $DataFolder 'config.json') -Raw | ConvertFrom-Json
$machineIp = [Net.IPAddress]::Parse($config.machineIp)
$port = [int]$config.port
$endpoint = $config.server.TrimEnd('/') + '/api/lab-machine/ingest'

$queue = Join-Path $DataFolder 'queue'
$sent = Join-Path $DataFolder 'sent'
$refused = Join-Path $DataFolder 'refused'
foreach ($folder in $queue, $sent, $refused) { [void][IO.Directory]::CreateDirectory($folder) }
$logFile = Join-Path $DataFolder 'connector.log'

function Write-Log([string]$text) {
    $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $text
    Write-Host $line
    try {
        if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 2MB) { Move-Item $logFile "$logFile.old" -Force }
        [IO.File]::AppendAllText($logFile, $line + "`r`n")
    } catch { }
}

# One byte = one character, so a message is cut and answered without changing any of its bytes.
$latin1 = [Text.Encoding]::GetEncoding(28591)
$VT = [char]11; $FS = [char]28; $CR = [char]13

$script:counter = 0
function Save-Message([string]$text) {
    $script:counter++
    $name = '{0:yyyyMMdd-HHmmss-fff}-{1:d4}.hl7' -f (Get-Date), ($script:counter % 10000)
    # Written under another name first, so a half-written file is never sent.
    $part = Join-Path $queue "$name.part"
    [IO.File]::WriteAllBytes($part, $latin1.GetBytes($text))
    [IO.File]::Move($part, (Join-Path $queue $name))
    Write-Log "Message received from the machine ($($text.Length) bytes), saved as $name"
}

# The answer HL7 expects: same message number, same version, "AA" = accepted.
function Get-Ack([string]$text) {
    $header = ($text -split "[\r\n]") | Where-Object { $_.StartsWith('MSH') } | Select-Object -First 1
    if (-not $header -or $header.Length -lt 8) { return $null }
    $f = [string]$header[3]
    $fields = $header.Split($header[3])
    $get = { param($n) if ($fields.Count -gt $n) { $fields[$n] } else { '' } }
    $type = (& $get 8).Split($header[4])
    if ($type[0] -eq 'ACK') { return $null }
    $event = if ($type.Count -gt 1) { 'ACK' + $header[4] + $type[1] } else { 'ACK' }
    $id = & $get 9
    $mode = & $get 10; if (-not $mode) { $mode = 'P' }
    $version = & $get 11; if (-not $version) { $version = '2.3.1' }
    $msh = @('MSH', (& $get 1), 'LIS', '', (& $get 2), (& $get 3), (Get-Date -Format 'yyyyMMddHHmmss'), '', $event, $id, $mode, $version, '', '', '', '', '', (& $get 17)) -join $f
    $msa = @('MSA', 'AA', $id, 'Message accepted', '', '', '0') -join $f
    return "$VT$msh$CR$msa$CR$FS$CR"
}

function New-Link($client, [string]$direction) {
    $client.NoDelay = $true
    $client.Client.SetSocketOption([Net.Sockets.SocketOptionLevel]::Socket, [Net.Sockets.SocketOptionName]::KeepAlive, $true)
    Write-Log "Connected with the machine ($direction)"
    return @{ client = $client; stream = $client.GetStream(); text = New-Object Text.StringBuilder; last = [DateTime]::UtcNow; direction = $direction }
}

# Reads what has arrived. Returns $false when the connection is over.
$readBuffer = New-Object byte[] 65536
function Read-Link($link) {
    $socket = $link.client.Client
    while ($socket.Poll(0, [Net.Sockets.SelectMode]::SelectRead)) {
        if ($socket.Available -eq 0) { return $false }
        $count = $link.stream.Read($readBuffer, 0, $readBuffer.Length)
        if ($count -le 0) { return $false }
        [void]$link.text.Append($latin1.GetString($readBuffer, 0, $count))
        $link.last = [DateTime]::UtcNow
        if ($link.text.Length -gt 20MB) { Write-Log 'Too much data without an end of message: dropped'; return $false }
    }
    return $true
}

function Send-Ack($link, [string]$message) {
    $ack = Get-Ack $message
    if ($ack) {
        $bytes = $latin1.GetBytes($ack)
        $link.stream.WriteTimeout = 5000
        $link.stream.Write($bytes, 0, $bytes.Length)
    }
}

# Takes every complete message (between VT and FS) out of what has arrived: save first, answer second. If it cannot be
# saved the error ends the connection without an answer, and the machine sends it again.
function Receive-Messages($link, [bool]$flush) {
    if ($link.text.Length -eq 0) { return }
    $text = $link.text.ToString()
    $done = 0
    while ($true) {
        $start = $text.IndexOf($VT, $done)
        if ($start -lt 0) { break }
        $end = $text.IndexOf($FS, $start)
        if ($end -lt 0) { break }
        $message = $text.Substring($start + 1, $end - $start - 1)
        if ($message.Trim()) { Save-Message $message; Send-Ack $link $message }
        $done = $end + 1
    }
    if ($done -gt 0) { $text = $text.Substring($done).TrimStart($CR, [char]10); [void]$link.text.Clear(); [void]$link.text.Append($text) }
    # Something that never ended the HL7 way: kept as it is, so it can be read on the CBC machine page.
    if ($flush -and $text.Length -gt 0) {
        [void]$link.text.Clear()
        if ($text.Trim()) { Write-Log 'Data without the usual HL7 frame: kept as it is'; Save-Message $text; Send-Ack $link $text }
    }
}

$http = New-Object Net.Http.HttpClient
$http.Timeout = [TimeSpan]::FromSeconds(30)
$http.DefaultRequestHeaders.Authorization = New-Object Net.Http.Headers.AuthenticationHeaderValue('Bearer', $config.key)
function Start-Post($body) {
    $content = New-Object Net.Http.StringContent((ConvertTo-Json $body -Compress), [Text.Encoding]::UTF8, 'application/json')
    return $http.PostAsync($endpoint, $content)
}

$listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Any, $port)
# Two copies would share the messages between them.
$listener.ExclusiveAddressUse = $true
try { $listener.Start(); Write-Log "Started. Listening on port $port for $machineIp, sending to $endpoint" }
catch { $listener = $null; Write-Log "Started, but port $port is used by another program on this PC: the machine cannot call it. Only calling the machine at $machineIp. ($($_.Exception.InnerException.Message))" }

$links = New-Object Collections.ArrayList
$calling = $null; $callTask = $null; $callSince = [DateTime]::MinValue; $nextCall = [DateTime]::MinValue
$post = $null; $postFile = $null; $nextPost = [DateTime]::MinValue; $nextStatus = [DateTime]::MinValue
$lastProblem = ''; $lastStatus = ''; $nextClean = [DateTime]::MinValue

while ($true) {
    $now = [DateTime]::UtcNow
    try {
        # The machine calls us.
        while ($listener -and $listener.Pending()) {
            $client = $listener.AcceptTcpClient()
            $from = $client.Client.RemoteEndPoint.Address
            if ($from.Equals($machineIp)) { [void]$links.Add((New-Link $client 'the machine called this PC')) }
            else { Write-Log "Refused a connection from $from"; $client.Close() }
        }

        # We call the machine, while there is no connection.
        if ($null -eq $calling -and $links.Count -eq 0 -and $now -ge $nextCall) {
            $calling = New-Object Net.Sockets.TcpClient
            $callTask = $calling.ConnectAsync($machineIp, $port)
            $callSince = $now
        }
        if ($null -ne $calling) {
            if ($callTask.IsCompleted -or ($now - $callSince).TotalSeconds -gt 5) {
                if ($callTask.Status -eq 'RanToCompletion' -and $links.Count -eq 0) { [void]$links.Add((New-Link $calling 'this PC called the machine')) }
                else { [void]$callTask.Exception; $calling.Close() }
                $calling = $null
                $nextCall = $now.AddSeconds(10)
            }
        }

        foreach ($link in @($links)) {
            $open = $false
            try {
                $open = Read-Link $link
                Receive-Messages $link ((-not $open) -or ($now - $link.last).TotalSeconds -gt 5)
            } catch { $open = $false; Write-Log "Connection problem: $($_.Exception.Message)" }
            if (-not $open) { $link.client.Close(); $links.Remove($link); Write-Log 'The machine closed the connection' }
        }
    } catch { Write-Log "Problem: $($_.Exception.Message)"; Start-Sleep -Milliseconds 500 }

    # The app side: one request at a time, never waited for.
    try {
        if ($null -ne $post) {
            if ($post.IsCompleted) {
                $problem = ''
                $file = $postFile
                if ($post.Status -ne 'RanToCompletion') { $problem = 'The hospital app cannot be reached (internet?)' }
                else {
                    $code = [int]$post.Result.StatusCode
                    $post.Result.Dispose()
                    if ($code -eq 200) {
                        if ($file) { Move-Item $file (Join-Path $sent (Split-Path $file -Leaf)) -Force; Write-Log "Sent to the hospital app: $(Split-Path $file -Leaf)" }
                    }
                    elseif ($code -eq 401) { $problem = 'The hospital app refused the key. Press New key on the CBC machine page and run the new setup.cmd' }
                    # The app will never take this one: set aside so it does not hold up the rest.
                    elseif (($code -eq 400 -or $code -eq 413) -and $file) { Move-Item $file (Join-Path $refused (Split-Path $file -Leaf)) -Force; Write-Log "Refused by the hospital app ($code): $(Split-Path $file -Leaf)" }
                    else { $problem = "The hospital app answered with error $code" }
                }
                if ($problem -ne $lastProblem) { if ($problem) { Write-Log $problem } else { Write-Log 'The hospital app is reachable' }; $lastProblem = $problem }
                $nextPost = if ($problem) { $now.AddSeconds(20) } else { $now }
                $post = $null; $postFile = $null
            }
        }
        elseif ($now -ge $nextPost) {
            $waiting = @([IO.Directory]::GetFiles($queue, '*.hl7') | Sort-Object)
            $status = if ($links.Count -gt 0) { 'Machine connected: ' + $links[0].direction } else { 'Waiting for the machine' }
            if ($waiting.Count -gt 0) {
                $postFile = $waiting[0]
                $post = Start-Post @{ status = $status; message = [Convert]::ToBase64String([IO.File]::ReadAllBytes($postFile)) }
                $nextStatus = $now.AddSeconds(60); $lastStatus = $status
            }
            elseif ($now -ge $nextStatus -or $status -ne $lastStatus) {
                $post = Start-Post @{ status = $status }
                $nextStatus = $now.AddSeconds(60); $lastStatus = $status
            }
        }

        # Sent messages stay on this PC for 30 days.
        if ($now -ge $nextClean) {
            Get-ChildItem $sent -Filter '*.hl7' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force
            $nextClean = $now.AddHours(12)
        }
    } catch { Write-Log "Sending problem: $($_.Exception.Message)"; $post = $null; $postFile = $null; $nextPost = $now.AddSeconds(20) }

    Start-Sleep -Milliseconds 150
}
