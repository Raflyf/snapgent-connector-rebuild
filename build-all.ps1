$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    throw "Rust toolchain (cargo) was not found in PATH. Install from https://rustup.rs/ or use a prebuilt GitHub Release ZIP."
}
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "Node.js / npm was not found in PATH. Install Node.js 22+ from https://nodejs.org/."
}

Write-Host "[1/3] Building Rust release binaries (bridge.exe, vscode_mcp.exe)..."
cargo build --release --locked
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$targetDir = (cargo metadata --no-deps --format-version 1 | ConvertFrom-Json).target_directory
$destBridge = Join-Path $PSScriptRoot "bridge.exe"
$destVscode = Join-Path $PSScriptRoot "vscode_mcp.exe"

foreach ($exePath in @($destBridge, $destVscode)) {
    $procName = [System.IO.Path]::GetFileNameWithoutExtension($exePath)
    Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and ($_.Path -ieq $exePath)
    } | ForEach-Object {
        Write-Host "Stopping running $($_.ProcessName).exe (pid $($_.Id)) before copying..."
        Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
        $_.WaitForExit(3000) | Out-Null
    }
}

Copy-Item (Join-Path $targetDir "release\bridge.exe") $destBridge -Force
Copy-Item (Join-Path $targetDir "release\vscode_mcp.exe") $destVscode -Force

Write-Host "[2/3] Checking extension dependencies, running tests, and building extension/dist..."
Push-Location (Join-Path $PSScriptRoot "extension")
try {
    if (-not (Test-Path -LiteralPath "node_modules")) {
        npm ci
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
    npm run check
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Write-Host "[3/3] Updating local config.json..."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "setup-config.ps1")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Get-Item (Join-Path $PSScriptRoot "bridge.exe"), (Join-Path $PSScriptRoot "vscode_mcp.exe") |
    Select-Object Name, @{N="SizeKB";E={[math]::Round($_.Length/1KB,1)}} |
    Format-Table -AutoSize
Write-Host "Done. Load unpacked extension from: $(Join-Path $PSScriptRoot 'extension\dist')"
