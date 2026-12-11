$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "[1/3] Building Rust release binaries (bridge.exe, vscode_mcp.exe)..."
cargo build --release
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$targetDir = (cargo metadata --no-deps --format-version 1 | ConvertFrom-Json).target_directory
Copy-Item (Join-Path $targetDir "release\bridge.exe") (Join-Path $PSScriptRoot "bridge.exe") -Force
Copy-Item (Join-Path $targetDir "release\vscode_mcp.exe") (Join-Path $PSScriptRoot "vscode_mcp.exe") -Force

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
