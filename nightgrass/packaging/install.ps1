# Install Nightgrass outside the Ludvig project.
# The gallery copy lives in -InstallDir. Ludvig stays where it is.
param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "Nightgrass")
)

$ErrorActionPreference = "Stop"
$Source = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $Source "server.ts"))) {
    throw "Nightgrass source was not found next to this installer."
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir "data") | Out-Null

Copy-Item -LiteralPath (Join-Path $Source "server.ts") -Destination (Join-Path $InstallDir "server.ts") -Force
Copy-Item -LiteralPath (Join-Path $Source "package.json") -Destination (Join-Path $InstallDir "package.json") -Force
$publicDest = Join-Path $InstallDir "public"
if (Test-Path -LiteralPath $publicDest) { Remove-Item -LiteralPath $publicDest -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $Source "public") -Destination $publicDest -Recurse

foreach ($pair in @(
    @{ Name = "roots.json"; Body = "[]" },
    @{ Name = "feeds.json"; Body = "[]" },
    @{ Name = "streams.json"; Body = "[]" },
    @{ Name = "meta.json"; Body = "{}" }
)) {
    $file = Join-Path $InstallDir "data\$($pair.Name)"
    if (-not (Test-Path -LiteralPath $file)) {
        [System.IO.File]::WriteAllText($file, $pair.Body)
    }
}

$bunDest = Join-Path $InstallDir "bun.exe"
$bunCmd = Get-Command bun -ErrorAction SilentlyContinue
$bunSource = $null
if ($bunCmd) {
    $candidate = $bunCmd.Source
    if ($candidate -like "*.exe") { $bunSource = $candidate }
    else {
        $beside = Join-Path (Split-Path -Parent $candidate) "bun.exe"
        if (Test-Path -LiteralPath $beside) { $bunSource = $beside }
    }
}
if ($bunSource) {
    Copy-Item -LiteralPath $bunSource -Destination $bunDest -Force
} elseif (-not (Test-Path -LiteralPath $bunDest)) {
    $machine = [Environment]::GetEnvironmentVariable("PROCESSOR_ARCHITECTURE", "Machine")
    $zipName = if ($machine -eq "ARM64") { "bun-windows-aarch64.zip" } else { "bun-windows-x64.zip" }
    $zip = Join-Path $env:TEMP $zipName
    Invoke-WebRequest -Uri "https://github.com/oven-sh/bun/releases/latest/download/$zipName" -OutFile $zip
    $unpack = Join-Path $env:TEMP ("nightgrass-bun-" + [guid]::NewGuid().ToString("n"))
    Expand-Archive -LiteralPath $zip -DestinationPath $unpack -Force
    $found = Get-ChildItem -Path $unpack -Filter bun.exe -Recurse | Select-Object -First 1
    if (-not $found) { throw "The Bun download did not contain bun.exe." }
    Copy-Item -LiteralPath $found.FullName -Destination $bunDest -Force
    Remove-Item -LiteralPath $unpack -Recurse -Force
}

$launch = @'
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
$bun = Join-Path $PSScriptRoot "bun.exe"
if (-not (Test-Path -LiteralPath $bun)) { throw "Nightgrass is missing bun.exe. Run the installer again." }
$port = if ($env:PORT) { $env:PORT } else { 4317 }
$up = $false
try {
    Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 2 | Out-Null
    $up = $true
} catch {}
if (-not $up) {
    Start-Process -FilePath $bun -ArgumentList @("run", "server.ts") -WorkingDirectory $PSScriptRoot -WindowStyle Minimized
    $deadline = (Get-Date).AddSeconds(25)
    do {
        Start-Sleep -Milliseconds 400
        try {
            Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 2 | Out-Null
            $up = $true
        } catch {}
    } while (-not $up -and (Get-Date) -lt $deadline)
}
if (-not $up) { throw "Nightgrass did not start on port $port." }
Start-Process "http://127.0.0.1:$port/"
'@
Set-Content -LiteralPath (Join-Path $InstallDir "launch.ps1") -Value $launch -Encoding utf8

$shell = New-Object -ComObject WScript.Shell
$targets = @(
    (Join-Path ([Environment]::GetFolderPath("Desktop")) "Nightgrass.lnk"),
    (Join-Path ([Environment]::GetFolderPath("Programs")) "Nightgrass.lnk")
)
foreach ($shortcut in $targets) {
    $link = $shell.CreateShortcut($shortcut)
    $link.TargetPath = "powershell.exe"
    $link.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $InstallDir "launch.ps1")`""
    $link.WorkingDirectory = $InstallDir
    $link.WindowStyle = 7
    $link.Description = "Nightgrass media gallery"
    $link.Save()
}

$marker = @{
    installed = (Get-Date).ToString("o")
    source = $Source
    dir = $InstallDir
} | ConvertTo-Json
Set-Content -LiteralPath (Join-Path $InstallDir "install.json") -Value $marker -Encoding utf8

Write-Output "installed=$InstallDir"
Write-Output "bun=$bunDest"
Write-Output "shortcut=$($targets[0])"
