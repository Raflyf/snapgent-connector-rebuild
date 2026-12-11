# snapgentV4 (Rust + TypeScript Rebuild)

[![CI](https://github.com/Raflyf/snapgent-connector-rebuild/actions/workflows/ci.yml/badge.svg)](https://github.com/Raflyf/snapgent-connector-rebuild/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](./LICENSE)

Native Rust and TypeScript rebuild of [herdodp/snapgent-connector](https://github.com/herdodp/snapgent-connector), replacing the Python and Electron runtime with standalone native binaries and a typed Manifest V3 browser extension.

## Architecture

- **`crates/snapgent-bridge` -> `bridge.exe`**
  - Native Tokio WebSocket server (`ws://127.0.0.1:17613` and `ws://[::1]:17613`) with strict `Origin` validation (`chrome-extension://`, `moz-extension://`, `safari-web-extension://`).
  - Lightweight HTTP/1.1 live monitor and SSE stream (`http://127.0.0.1:17614/` with `/`, `/status`, and `/events`).
  - Concurrent stdio MCP server multiplexer (up to 32 concurrent requests), per-connection replay/duplicate-call guard, server isolation, and auto-restart monitor.
- **`crates/snapgent-vscode-mcp` -> `vscode_mcp.exe`**
  - Native Rust stdio MCP server implementing 28 workspace tools (file operations, atomic `apply_patch`, search, symbol outline, Git, safe project scripts, and commands).
  - Native Win32 process detection (`CreateToolhelp32Snapshot`, zero `tasklist.exe` subprocess spawning) supporting **VS Code**, **VS Code Insiders**, **VSCodium**, and **Antigravity IDE**, plus `ZS_WORKSPACE` / `VSCODE_WORKSPACE` overrides.
- **`extension/` -> `extension/dist/`**
  - Manifest V3 browser extension (Chromium and Firefox 128+) written in TypeScript and bundled with `esbuild`.
  - Supports 13 AI web interfaces: ChatGPT, Claude, DeepSeek, Gemini, Grok, Kimi, GLM (`chat.z.ai`), Qwen, Qwen Coder, Arena, Meta AI, Ptero, and Mistral.
  - Adaptive Dark/Light overlay UI theme (`overlay-theme.css`) and automatic `tool_code` / tool-amnesia recovery (`core/config.ts`, `core/main.ts`, `providers/gemini.ts`).

## Prerequisites

- [Rust toolchain](https://rustup.rs/) (Edition 2024, `cargo`)
- [Node.js](https://nodejs.org/) and `npm` (for building `extension/`)
- Windows 10/11 (for `start.bat` and PowerShell helper scripts)

## Build from Source

1. Install extension dev dependencies:

```powershell
cd extension
npm install
cd ..
```

2. Build release Rust binaries (`bridge.exe`, `vscode_mcp.exe`), typecheck and bundle `extension/dist/`, and generate `config.json`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-all.ps1
```

## Usage

1. Run `start.bat` to refresh `config.json` via `setup-config.ps1` and launch `bridge.exe`.
2. Load the unpacked extension from `extension/dist`:
   - **Chrome / Edge / Brave**: Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension\dist`.
   - **Firefox**: Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `extension\dist\manifest.json`.
3. Open a project in **VS Code**, **VS Code Insiders**, **VSCodium**, or **Antigravity IDE**.
4. Open any supported AI web chat, open the **snapgentV4** extension popup, and start your session.
5. Optional: monitor live tool activity at `http://127.0.0.1:17614/`.

## Configuration

`setup-config.ps1` automatically writes `config.json` with the local `vscode_mcp.exe` server and optionally registers locally installed MCP servers if detected on your machine (such as Roblox Studio MCP, FigCraft, REA, or Word MCP).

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
| `ZS_BRIDGE_EXTRA_ORIGINS` | Empty | Comma-separated additional allowed WebSocket `Origin` values |
| `ZS_WORKSPACE` / `VSCODE_WORKSPACE` | Auto-detected | Explicitly set the workspace directory for `vscode_mcp.exe` |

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
