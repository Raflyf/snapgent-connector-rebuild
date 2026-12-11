param(
    [string]$RobloxVersionsPath = (Join-Path $env:LOCALAPPDATA "Roblox\Versions"),
    [string]$ConfigPath = (Join-Path $PSScriptRoot "config.json")
)

$ErrorActionPreference = "Stop"

function Set-ConfigProperty {
    param(
        [System.Management.Automation.PSObject]$Object,
        [string]$Name,
        [object]$Value
    )
    if ($Object.PSObject.Properties[$Name]) {
        $Object.$Name = $Value
    } else {
        $Object | Add-Member -MemberType NoteProperty -Name $Name -Value $Value
    }
}

$vscodeMcp = Join-Path $PSScriptRoot "vscode_mcp.exe"
if (-not (Test-Path -LiteralPath $vscodeMcp -PathType Leaf)) {
    throw "Rust vscode_mcp.exe was not found at '$vscodeMcp'. Run build-all.ps1 first."
}

if (Test-Path -LiteralPath $ConfigPath) {
    $configuration = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
    if (-not $configuration.PSObject.Properties["mcpServers"]) {
        $configuration | Add-Member -MemberType NoteProperty -Name mcpServers -Value ([pscustomobject]@{})
    }
} else {
    $configuration = [pscustomobject]@{
        mcpServers = [pscustomobject]@{}
    }
}

$vscodeServer = [pscustomobject]@{
    command = $vscodeMcp
    args    = @()
    env     = [pscustomobject]@{}
}
Set-ConfigProperty -Object $configuration.mcpServers -Name "vscode" -Value $vscodeServer
Write-Host "VS Code / Antigravity IDE MCP (Rust): $vscodeMcp"

# Optional: Roblox Studio MCP
$studioMcp = Get-ChildItem -Path (Join-Path $RobloxVersionsPath "version-*\StudioMCP.exe") -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
if ($studioMcp) {
    Set-ConfigProperty -Object $configuration.mcpServers -Name "roblox" -Value ([pscustomobject]@{
        command = $studioMcp.FullName
        args    = @("--stdio")
        env     = [pscustomobject]@{}
    })
    Write-Host "Roblox Studio MCP detected: $($studioMcp.FullName)"
}

# Optional: FigCraft MCP
$figcraftCandidates = @()
$figOnPath = Get-Command figcraft-cli.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($figOnPath) { $figcraftCandidates += $figOnPath.Source }
$figcraftCandidates += @(
    (Join-Path $env:LOCALAPPDATA "Programs\ArtCraft\FigCraft\figcraft-cli.exe"),
    (Join-Path $env:ProgramFiles "ArtCraft\FigCraft\figcraft-cli.exe"),
    (Join-Path $env:ProgramFiles "FigCraft\figcraft-cli.exe")
)
$figcraftCli = $figcraftCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
if ($figcraftCli) {
    Set-ConfigProperty -Object $configuration.mcpServers -Name "figcraft" -Value ([pscustomobject]@{
        command = $figcraftCli
        args    = @("mcp")
        env     = [pscustomobject]@{}
    })
    Write-Host "FigCraft MCP detected: $figcraftCli"
}

# Optional: REA MCP
$reaNode = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($reaNode) {
    $reaCandidates = @()
    if ($env:APPDATA) { $reaCandidates += Join-Path $env:APPDATA "npm\node_modules\rea-agents\scripts\rea.mjs" }
    $reaCandidates += Join-Path (Split-Path $reaNode.Source -Parent) "node_modules\rea-agents\scripts\rea.mjs"
    $reaScript = $reaCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if ($reaScript) {
        Set-ConfigProperty -Object $configuration.mcpServers -Name "rea" -Value ([pscustomobject]@{
            command = $reaNode.Source
            args    = @($reaScript, "--mcp")
            env     = [pscustomobject]@{}
        })
        Write-Host "REA MCP detected: $reaScript"
    }
}

# Optional: Word MCP (prefer direct cached word_mcp_server.exe to avoid uv cache locks on Windows)
$uvArchiveDir = Join-Path $env:LOCALAPPDATA "uv\cache\archive-v0"
$cachedWord = if (Test-Path -LiteralPath $uvArchiveDir) {
    Get-ChildItem -Path $uvArchiveDir -Recurse -Filter "word_mcp_server.exe" -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
} else { $null }

if ($cachedWord) {
    Set-ConfigProperty -Object $configuration.mcpServers -Name "word" -Value ([pscustomobject]@{
        command = $cachedWord.FullName
        args    = @()
        env     = [pscustomobject]@{
            FASTMCP_SHOW_CLI_BANNER = "false"
        }
    })
    Write-Host "Word MCP detected (direct binary): $($cachedWord.FullName)"
} else {
    $wordUvx = Get-Command uvx.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($wordUvx) {
        Set-ConfigProperty -Object $configuration.mcpServers -Name "word" -Value ([pscustomobject]@{
            command = $wordUvx.Source
            args    = @("--from", "office-word-mcp-server", "word_mcp_server")
            env     = [pscustomobject]@{
                UV_CACHE_DIR            = (Join-Path $env:LOCALAPPDATA "uv\cache-snapgent")
                FASTMCP_SHOW_CLI_BANNER = "false"
            }
        })
        Write-Host "Word MCP detected (uvx isolated cache): $($wordUvx.Source)"
    }
}

$json = ConvertTo-Json -InputObject $configuration -Depth 20
$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ConfigPath, "$json`n", $utf8WithoutBom)
