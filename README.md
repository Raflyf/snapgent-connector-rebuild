# snapgentV4 (Rust + TypeScript Rebuild)

[![CI](https://github.com/Raflyf/snapgent-connector-rebuild/actions/workflows/ci.yml/badge.svg)](https://github.com/Raflyf/snapgent-connector-rebuild/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)

Native Rust and TypeScript rebuild of [herdodp/snapgent-connector](https://github.com/herdodp/snapgent-connector), replacing the Python and Electron runtime with standalone native binaries and a typed Manifest V3 browser extension.

## Architecture

- **`crates/snapgent-bridge` -> `bridge.exe`**
  - Native Tokio WebSocket server (`ws://127.0.0.1:17613` and `ws://[::1]:17613`) with strict `Host` validation, `Origin` validation, and constant-time CSPRNG bearer `auth_token` authentication (auto-generated in `config.json` and auto-synced to gitignored `extension/dist/bridge-token.json` so the unpacked extension connects immediately with zero copy-paste; popup override remains available).
  - Lightweight HTTP/1.1 live monitor and SSE stream (`http://127.0.0.1:17614/` with `/`, `/status`, and `/events`) enforcing `Host`, `Origin`/CORS allowlisting, and token authentication on `/status` and `/events`.
  - Concurrent stdio MCP server multiplexer (up to 32 concurrent requests, 16 WS clients, 16 MiB frame limit, bounded queues), per-connection replay/duplicate-call guard, server isolation, redacted/rotated logging (`logs/bridge_debug.log`), and auto-restart monitor. Config mutations (`add_server` / `remove_server`) are disabled by default unless `"allow_config_mutation": true` is set in `config.json`. `setup-config.ps1` auto-registers optional local MCP servers when detected (`figcraft`, `rea`, `word`, and headless Gemini Web relay `agx` via `agx mcp-serve` — when using `agx` alongside `vscode`, avoid sending concurrent prompts from both `agx` and a `gemini.google.com` snapgentV4 tab to the same `c_...` conversation ID).
- **`crates/snapgent-vscode-mcp` -> `vscode_mcp.exe`**
  - Native Rust stdio MCP server implementing 28 workspace tools (file operations, atomic `apply_patch`, search, symbol outline, Git, safe project scripts, and commands). Set `ZS_ALLOW_DISK_READS=1` (enabled by `setup-config.ps1` unless `ZS_ALLOW_DISK_READS=0` is set) to allow read-only tools (`read_file`, `list_dir`, `find_files`, `search_files`, etc.) to inspect absolute local drive paths (`C:/...`, `D:/...`, `~/...`) outside the active workspace while keeping writes/edits/deletes confined to the workspace root. Even with `ZS_ALLOW_DISK_READS=1`, a fail-closed sensitive-file denylist blocks secret files (`.env` / `.env.*` except `.env.example`/`.env.sample`/`.env.template`/`.env.dist`, `.ssh/`, `.aws/`, `.gnupg/`, `.kube/`, `id_rsa*`, `id_ed25519*`, `*.pem`, `*.key`, `*.pfx`, `*.p12`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `credentials.json`, browser cookie/login DBs, and Snapgent's own `config.json` / `bridge.token`), VCS metadata (`.git/`, `.hg/`, `.svn/`) is protected across all mutating tools, destructive shell commands are blocked, and tool outputs/logs redact common API keys, bearer tokens, and PEM private keys.
  - Native Win32 process detection (`CreateToolhelp32Snapshot`, zero `tasklist.exe` subprocess spawning) supporting **VS Code**, **VS Code Insiders**, **VSCodium**, **Antigravity IDE**, **Cursor**, **Windsurf**, **Trae**, **Kiro**, **Positron**, and **JetBrains IDEs** (IntelliJ IDEA, PyCharm, WebStorm, PhpStorm, CLion, GoLand, RustRover, Rider, DataGrip, RubyMine, Android Studio), plus `ZS_WORKSPACE` / `VSCODE_WORKSPACE` overrides for headless use or other editors such as Zed.
- **`extension/` -> `extension/dist/`**
  - Manifest V3 browser extension (Chromium and Firefox 128+) written in TypeScript and bundled with `esbuild`.
  - Supports 21 AI web interfaces: ChatGPT, Claude, DeepSeek, Gemini, Grok, Kimi, GLM (`chat.z.ai`), Qwen, Qwen Coder, Arena, Meta AI, Ptero, Mistral, Perplexity, Copilot, Poe, Duck.ai, HuggingChat, OpenRouter, AI Studio, and T3 Chat.
  - Adaptive Dark/Light overlay UI theme (`overlay-theme.css`) and automatic `tool_code` / tool-amnesia recovery (`core/config.ts`, `core/main.ts`, `providers/gemini.ts`).

## Prerequisites

- [Rust toolchain](https://rustup.rs/) (Edition 2024, `cargo`)
- [Node.js](https://nodejs.org/) and `npm` (for building `extension/`)
- Windows 10/11 (for `start.bat` and PowerShell helper scripts)

## Build from Source

Run the self-contained build script (it installs `extension/node_modules` automatically if missing, builds `bridge.exe` and `vscode_mcp.exe`, runs extension typecheck/bundle/tests, and writes `config.json`):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-all.ps1
```

Prebuilt Windows binaries (`bridge.exe`, `vscode_mcp.exe`) and zipped `extension/dist/` packages are published on [GitHub Releases](https://github.com/Raflyf/snapgent-connector-rebuild/releases) for tagged `v*` releases.

## Usage

1. Run `start.bat` to refresh `config.json` via `setup-config.ps1` and launch `bridge.exe`.
2. Load the unpacked extension from `extension/dist`:
   - **Chrome / Edge / Brave**: Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension\dist`.
   - **Firefox**: Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `extension\dist\manifest.json`.
3. Open a project in **VS Code**, **VS Code Insiders**, **VSCodium**, **Antigravity IDE**, **Cursor**, **Windsurf**, **Trae**, **Kiro**, **Positron**, or a **JetBrains IDE** (or set `ZS_WORKSPACE` to run without an IDE).
4. Open any supported AI web chat, open the **snapgentV4** extension popup, and start your session.
5. Optional: monitor live tool activity at `http://127.0.0.1:17614/`.

## Configuration

`setup-config.ps1` (called automatically by `start.bat`) writes `config.json` with `vscode_mcp.exe`, prints currently active IDEs and agent apps, and auto-registers:
- **Active MCP-capable CLI harnesses** when running when `start.bat` launches (or always when `ZS_AUTO_HARNESSES=1` / `-IncludeInstalledHarnesses` is set): **Claude Code** (`claude mcp serve`) and **Codex CLI** (`codex mcp-server`).
- **Optional local MCP servers** if installed on your machine: **Roblox Studio MCP**, **FigCraft**, **REA**, and **Word MCP**.

You can also customize `config.json` manually:

```json
{
  "mcpServers": {
    "vscode": {
      "command": "D:\\path\\to\\vscode_mcp.exe",
      "args": [],
      "env": {}
    }
  }
}
```

### Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ZS_BRIDGE_PORT` | `17613` | WebSocket bridge port on `127.0.0.1` / `::1` |
| `ZS_BRIDGE_STREAM_PORT` | `17614` | HTTP live monitor and SSE stream port (`ZS_BRIDGE_PORT + 1`) |
| `ZS_BRIDGE_ROOT` | Executable dir | Override directory containing `config.json` and `logs/` |
| `ZS_BRIDGE_TOKEN` | `config.json` `auth_token` | Override CSPRNG bearer token required by WebSocket and HTTP `/status` / `/events` |
| `ZS_BRIDGE_ALLOWED_EXTENSION_IDS` | Empty | Comma-separated extension ID allowlist (when set, restricts extension origins to exact IDs) |
| `ZS_ALLOW_REMOTE_CONFIG` | `0` | Set to `1` (or `"allow_config_mutation": true` in `config.json`) to allow `add_server` / `remove_server` over WebSocket |
| `ZS_BRIDGE_EXTRA_ORIGINS` | Empty | Comma-separated additional allowed WebSocket `Origin` values |
| `ZS_ALLOW_DISK_READS` | `1` (via `setup-config.ps1`) | Allow read-only tools to read normal cross-drive local files; sensitive secret files remain blocked fail-closed |
| `ZS_WORKSPACE` / `VSCODE_WORKSPACE` | Auto-detected | Explicitly set the workspace directory for `vscode_mcp.exe` |
| `ZS_AUTO_HARNESSES` | `0` | Set to `1` to register installed `claude` / `codex` CLI MCP servers even when not currently running |

In the extension overlay settings (**Security & Privacy**), confirmation prompts for `run_command`, `delete_file`, and `git_commit` default to **ON**, and sharing global `~/.gemini/config/AGENTS.md` and skill indexes with external AI websites defaults to **OFF** (opt-in).

## Workspace MCP Tools (28)

- **Workspace & Inspection**: `get_workspace_info`, `get_project_info`, `list_dir`, `list_tree`, `find_files`, `search_files`, `read_file`, `read_files`, `read_file_lines`, `get_file_info`, `get_file_outline`
- **File Editing**: `create_file`, `write_file`, `edit_file`, `apply_patch`, `create_directory`, `move_file`, `copy_file`, `delete_file`
- **Git**: `git_status`, `git_diff`, `git_log`, `git_branches`, `git_add`, `git_commit`
- **Execution**: `run_command`, `run_project_script`, `run_tests`

## Testing

```powershell
cargo test
```

```powershell
cd extension
npm run check
```

## License & Credits

- Licensed under **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** — see [LICENSE](./LICENSE).
- Rebuilt from and inspired by the original [`herdodp/snapgent-connector`](https://github.com/herdodp/snapgent-connector) project (licensed under GPL-3.0).
