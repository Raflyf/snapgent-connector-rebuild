param(
    [string]$RobloxVersionsPath = $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "Roblox\Versions" } else { "" }),
    [string]$ConfigPath = (Join-Path $PSScriptRoot "config.json"),
    [switch]$IncludeInstalledHarnesses = ($env:ZS_AUTO_HARNESSES -eq "1")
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

function Get-RunningProcessSnapshot {
    try {
        return @(Get-CimInstance Win32_Process -Property Name, CommandLine -ErrorAction Stop | ForEach-Object {
            [pscustomobject]@{
                Name        = if ($_.Name) { $_.Name.ToLowerInvariant() } else { "" }
                CommandLine = if ($_.CommandLine) { $_.CommandLine.ToLowerInvariant() } else { "" }
            }
        })
    } catch {
        return @(Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
            [pscustomobject]@{
                Name        = if ($_.ProcessName) { ($_.ProcessName + ".exe").ToLowerInvariant() } else { "" }
                CommandLine = ""
            }
        })
    }
}

function Test-ProcessRunning {
    param(
        [object[]]$Processes,
        [string[]]$ExeNames,
        [string]$CmdPattern = ""
    )
    foreach ($p in $Processes) {
        if ($ExeNames -contains $p.Name) {
            return $true
        }
        if ($CmdPattern -and $p.CommandLine -and ($p.CommandLine -match $CmdPattern)) {
            return $true
        }
    }
    return $false
}

function New-McpCommandEntry {
    param(
        [string]$CommandPath,
        [string[]]$Arguments
    )
    $ext = [System.IO.Path]::GetExtension($CommandPath).ToLowerInvariant()
    if ($ext -eq ".cmd" -or $ext -eq ".bat") {
        return [pscustomobject]@{
            command = "cmd.exe"
            args    = @("/c", $CommandPath) + $Arguments
            env     = [pscustomobject]@{}
        }
    }
    return [pscustomobject]@{
        command = $CommandPath
        args    = $Arguments
        env     = [pscustomobject]@{}
    }
}

$vscodeMcp = Join-Path $PSScriptRoot "vscode_mcp.exe"
if (-not (Test-Path -LiteralPath $vscodeMcp -PathType Leaf)) {
    throw "Rust vscode_mcp.exe was not found at '$vscodeMcp'. Run build-all.ps1 first."
}

$configuration = $null
if (Test-Path -LiteralPath $ConfigPath) {
    try {
        $rawCfg = Get-Content -LiteralPath $ConfigPath -Raw -ErrorAction Stop
        if ($rawCfg -and $rawCfg.Trim()) {
            $configuration = $rawCfg | ConvertFrom-Json -ErrorAction Stop
        }
    } catch {
        Write-Warning "Existing config.json was invalid JSON and will be regenerated."
        $configuration = $null
    }
}
if (-not $configuration) {
    $configuration = [pscustomobject]@{
        mcpServers = [pscustomobject]@{}
    }
} elseif (-not $configuration.PSObject.Properties["mcpServers"] -or -not $configuration.mcpServers) {
    Set-ConfigProperty -Object $configuration -Name "mcpServers" -Value ([pscustomobject]@{})
}

# Ensure CSPRNG bridge auth_token exists (preserved across runs) and config mutation defaults to false
$existingToken = if ($configuration.PSObject.Properties["auth_token"]) { [string]$configuration.auth_token } else { "" }
if (-not $existingToken -or -not $existingToken.Trim()) {
    $tokenBytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($tokenBytes)
    } finally {
        $rng.Dispose()
    }
    $newToken = ($tokenBytes | ForEach-Object { $_.ToString("x2") }) -join ""
    Set-ConfigProperty -Object $configuration -Name "auth_token" -Value $newToken
    Write-Host "Generated CSPRNG auth_token in config.json."
} else {
    Write-Host "Existing bridge auth_token preserved in config.json."
}
$activeToken = [string]$configuration.auth_token
$extDistDir = Join-Path $PSScriptRoot "extension\dist"
if ($activeToken -and (Test-Path -LiteralPath $extDistDir -PathType Container)) {
    $tokenFile = Join-Path $extDistDir "bridge-token.json"
    $tokenJson = ConvertTo-Json -InputObject ([pscustomobject]@{ token = $activeToken })
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($tokenFile, "$tokenJson`n", $utf8NoBom)
    Write-Host "Auto-synced auth_token to extension\dist\bridge-token.json (no manual paste needed)."
}
if (-not $configuration.PSObject.Properties["allow_config_mutation"]) {
    Set-ConfigProperty -Object $configuration -Name "allow_config_mutation" -Value $false
}

# Remove stale auto-detected entries whose binary no longer exists on this machine
foreach ($managedKey in @("claude", "codex", "roblox", "figcraft", "rea", "word", "agx")) {
    $prop = $configuration.mcpServers.PSObject.Properties[$managedKey]
    if (-not $prop -or -not $prop.Value) { continue }
    $cmdPath = [string]$prop.Value.command
    $exists = $false
    if ($cmdPath) {
        if ([System.IO.Path]::IsPathRooted($cmdPath)) {
            $exists = Test-Path -LiteralPath $cmdPath -PathType Leaf
            if ($exists -and $prop.Value.args -and $prop.Value.args.Count -gt 0) {
                $firstArg = [string]$prop.Value.args[0]
                if ($firstArg -eq "-B" -and $prop.Value.args.Count -gt 1) {
                    $scriptArg = [string]$prop.Value.args[1]
                    if ([System.IO.Path]::IsPathRooted($scriptArg) -and -not (Test-Path -LiteralPath $scriptArg -PathType Leaf)) {
                        $exists = $false
                    }
                } elseif ([System.IO.Path]::IsPathRooted($firstArg) -and -not (Test-Path -LiteralPath $firstArg -PathType Leaf)) {
                    $exists = $false
                }
            }
        } else {
            $exists = [bool](Get-Command $cmdPath -ErrorAction SilentlyContinue | Select-Object -First 1)
        }
    }
    if (-not $exists) {
        $configuration.mcpServers.PSObject.Properties.Remove($managedKey)
    }
}

$allowDiskReads = if ($env:ZS_ALLOW_DISK_READS -eq "0") { "0" } else { "1" }
$vscodeServer = [pscustomobject]@{
    command = $vscodeMcp
    args    = @()
    env     = [pscustomobject]@{
        ZS_ALLOW_DISK_READS = $allowDiskReads
    }
}
Set-ConfigProperty -Object $configuration.mcpServers -Name "vscode" -Value $vscodeServer
Write-Host "IDE Workspace MCP (Rust): $vscodeMcp"

$runningProcs = Get-RunningProcessSnapshot

$ideCatalog = @(
    @{ Label = "VS Code";           Exes = @("code.exe") },
    @{ Label = "VS Code Insiders";  Exes = @("code - insiders.exe") },
    @{ Label = "VSCodium";          Exes = @("vscodium.exe") },
    @{ Label = "Antigravity";       Exes = @("antigravity.exe", "antigravity ide.exe") },
    @{ Label = "Cursor";            Exes = @("cursor.exe") },
    @{ Label = "Windsurf";          Exes = @("windsurf.exe") },
    @{ Label = "Trae";              Exes = @("trae.exe") },
    @{ Label = "Kiro";              Exes = @("kiro.exe") },
    @{ Label = "Positron";          Exes = @("positron.exe") },
    @{ Label = "JetBrains IDE";     Exes = @("idea64.exe", "idea.exe", "pycharm64.exe", "pycharm.exe", "webstorm64.exe", "webstorm.exe", "phpstorm64.exe", "phpstorm.exe", "clion64.exe", "clion.exe", "goland64.exe", "goland.exe", "rustrover64.exe", "rustrover.exe", "rider64.exe", "rider.exe", "datagrip64.exe", "datagrip.exe", "rubymine64.exe", "rubymine.exe", "studio64.exe") }
)
$activeIdes = @($ideCatalog | Where-Object { Test-ProcessRunning -Processes $runningProcs -ExeNames $_.Exes } | ForEach-Object { $_.Label })
if ($activeIdes.Count -gt 0) {
    Write-Host "Active IDE detected: $($activeIdes -join ', ')"
} elseif ($env:ZS_WORKSPACE -or $env:VSCODE_WORKSPACE) {
    $wsOverride = if ($env:ZS_WORKSPACE) { $env:ZS_WORKSPACE } else { $env:VSCODE_WORKSPACE }
    Write-Host "Headless workspace override active: $wsOverride"
} else {
    Write-Host "No supported IDE currently running (open VS Code / Antigravity / Cursor / Windsurf / JetBrains, or set ZS_WORKSPACE)."
}

# Auto-detect MCP-capable CLI harnesses when running (or when -IncludeInstalledHarnesses / ZS_AUTO_HARNESSES=1 is set)
$harnessServers = @(
    @{
        Key        = "claude"
        Label      = "Claude Code"
        ExeNames   = @("claude.exe")
        CmdPattern = '(^|[\\/ ])claude(\.exe|\.cmd)?($|\s)'
        Commands   = @("claude.exe", "claude.cmd", "claude")
        McpArgs    = @("mcp", "serve")
    },
    @{
        Key        = "codex"
        Label      = "Codex CLI"
        ExeNames   = @("codex.exe")
        CmdPattern = '(^|[\\/ ])codex(\.exe|\.cmd)?($|\s)'
        Commands   = @("codex.exe", "codex.cmd", "codex")
        McpArgs    = @("mcp-server")
    }
)

foreach ($h in $harnessServers) {
    $isActive = Test-ProcessRunning -Processes $runningProcs -ExeNames $h.ExeNames -CmdPattern $h.CmdPattern
    $cmdFound = $null
    foreach ($candidate in $h.Commands) {
        $resolved = Get-Command $candidate -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($resolved -and $resolved.Source) {
            $cmdFound = $resolved.Source
            break
        }
    }

    if ($cmdFound -and ($isActive -or $IncludeInstalledHarnesses)) {
        $entry = New-McpCommandEntry -CommandPath $cmdFound -Arguments $h.McpArgs
        Set-ConfigProperty -Object $configuration.mcpServers -Name $h.Key -Value $entry
        $modeTag = if ($isActive) { "active" } else { "installed" }
        Write-Host "$($h.Label) MCP registered ($modeTag): $cmdFound $($h.McpArgs -join ' ')"
    } elseif ($cmdFound) {
        Write-Host "$($h.Label) CLI installed (not running; open $($h.Label) before start.bat or set ZS_AUTO_HARNESSES=1 to register)"
    }
}

if (Test-ProcessRunning -Processes $runningProcs -ExeNames @("opencode.exe", "opencode-desktop.exe", "openhop.exe") -CmdPattern '(^|[\\/ ])opencode(\.exe|\.cmd)?($|\s)') {
    Write-Host "OpenCode detected (active client app; acts as an MCP client rather than a stdio MCP server)"
}

# Optional: Roblox Studio MCP
$studioMcp = if ($RobloxVersionsPath -and (Test-Path -LiteralPath $RobloxVersionsPath)) {
    Get-ChildItem -Path (Join-Path $RobloxVersionsPath "version-*\StudioMCP.exe") -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
} else { $null }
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
if ($env:LOCALAPPDATA) { $figcraftCandidates += (Join-Path $env:LOCALAPPDATA "Programs\ArtCraft\FigCraft\figcraft-cli.exe") }
if ($env:ProgramFiles) {
    $figcraftCandidates += @(
        (Join-Path $env:ProgramFiles "ArtCraft\FigCraft\figcraft-cli.exe"),
        (Join-Path $env:ProgramFiles "FigCraft\figcraft-cli.exe")
    )
}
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

# Optional: Word MCP (prefer direct installed/cached word_mcp_server.exe to avoid uvx cache locks/Access Denied on Windows)
$wordCandidates = @()
$archiveRoots = @()
if ($env:LOCALAPPDATA) {
    $archiveRoots += @(
        (Join-Path $env:LOCALAPPDATA "uv\cache-snapgent\archive-v0"),
        (Join-Path $env:LOCALAPPDATA "uv\cache\archive-v0")
    )
}
foreach ($archiveRoot in $archiveRoots) {
    if (Test-Path -LiteralPath $archiveRoot) {
        $wordCandidates += Get-ChildItem -Path $archiveRoot -Recurse -Filter "word_mcp_server.exe" -File -ErrorAction SilentlyContinue
    }
}
$directWordPaths = @()
if ($env:APPDATA) { $directWordPaths += (Join-Path $env:APPDATA "uv\tools\office-word-mcp-server\Scripts\word_mcp_server.exe") }
if ($env:USERPROFILE) { $directWordPaths += (Join-Path $env:USERPROFILE ".local\bin\word_mcp_server.exe") }
foreach ($directPath in $directWordPaths) {
    if (Test-Path -LiteralPath $directPath) {
        $wordCandidates += Get-Item -LiteralPath $directPath -ErrorAction SilentlyContinue
    }
}
$wordInPath = Get-Command word_mcp_server.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($wordInPath -and $wordInPath.Source) {
    $wordCandidates += Get-Item -LiteralPath $wordInPath.Source -ErrorAction SilentlyContinue
}
$cachedWord = $wordCandidates | Sort-Object LastWriteTime -Descending | Select-Object -First 1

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
        $uvCacheDir = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "uv\cache-snapgent" } else { Join-Path ([System.IO.Path]::GetTempPath()) "snapgent-uv-cache" }
        $uvCacheWritable = $false
        try {
            New-Item -ItemType Directory -Path $uvCacheDir -Force -ErrorAction Stop | Out-Null
            $probeFile = Join-Path $uvCacheDir ".write-probe"
            [System.IO.File]::WriteAllText($probeFile, "ok")
            Remove-Item -LiteralPath $probeFile -Force -ErrorAction SilentlyContinue
            $uvCacheWritable = $true
        } catch {
            $uvCacheDir = Join-Path ([System.IO.Path]::GetTempPath()) "snapgent-uv-cache"
            try { New-Item -ItemType Directory -Path $uvCacheDir -Force -ErrorAction SilentlyContinue | Out-Null } catch {}
        }
        Set-ConfigProperty -Object $configuration.mcpServers -Name "word" -Value ([pscustomobject]@{
            command = $wordUvx.Source
            args    = @("--from", "office-word-mcp-server", "word_mcp_server")
            env     = [pscustomobject]@{
                UV_CACHE_DIR            = $uvCacheDir
                FASTMCP_SHOW_CLI_BANNER = "false"
            }
        })
        Write-Host "Word MCP detected (uvx cache=$uvCacheDir, localappdata_ok=$uvCacheWritable): $($wordUvx.Source)"
    }
}

# Optional: agx MCP (headless Gemini Web relay: 4 Neon / 4 Hydrogen)
$agxCandidates = @()
if ($env:AGX_ROOT -and $env:AGX_ROOT.Trim()) {
    $agxCandidates += $env:AGX_ROOT.Trim()
}
$agxCandidates += (Join-Path (Split-Path $PSScriptRoot -Parent) "agx")
if ($env:USERPROFILE) {
    $agxCandidates += @(
        (Join-Path $env:USERPROFILE "agx"),
        (Join-Path $env:USERPROFILE ".agx")
    )
}
$agxConfigured = $false
foreach ($agxRoot in ($agxCandidates | Select-Object -Unique)) {
    if (-not $agxRoot) { continue }
    $agxScript = Join-Path $agxRoot "bin\agx"
    if (-not (Test-Path -LiteralPath $agxScript -PathType Leaf)) { continue }
    $agxPy = Join-Path $agxRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path -LiteralPath $agxPy -PathType Leaf)) {
        $sysPy = Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -First 1
        $agxPy = if ($sysPy) { $sysPy.Source } else { $null }
    }
    if (-not $agxPy) { continue }
    Set-ConfigProperty -Object $configuration.mcpServers -Name "agx" -Value ([pscustomobject]@{
        command = $agxPy
        args    = @("-B", $agxScript, "mcp-serve")
        env     = [pscustomobject]@{
            PYTHONIOENCODING = "utf-8"
        }
    })
    Write-Host "agx MCP detected: $agxScript"
    $agxConfigured = $true
    break
}

if (-not $agxConfigured -and $env:USERPROFILE) {
    $pluginMcpPath = Join-Path $env:USERPROFILE ".gemini\config\plugins\agx-relay\mcp_config.json"
    if (Test-Path -LiteralPath $pluginMcpPath -PathType Leaf) {
        try {
            $pluginCfg = Get-Content -LiteralPath $pluginMcpPath -Raw | ConvertFrom-Json
            $geminiSrv = $pluginCfg.mcpServers.gemini
            if ($geminiSrv -and $geminiSrv.command) {
                Set-ConfigProperty -Object $configuration.mcpServers -Name "agx" -Value ([pscustomobject]@{
                    command = $geminiSrv.command
                    args    = @($geminiSrv.args)
                    env     = [pscustomobject]@{
                        PYTHONIOENCODING = "utf-8"
                    }
                })
                Write-Host "agx MCP detected (via agx-relay plugin): $pluginMcpPath"
            }
        } catch {}
    }
}

$json = ConvertTo-Json -InputObject $configuration -Depth 20
$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($ConfigPath, "$json`n", $utf8WithoutBom)
