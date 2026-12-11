mod hub;
mod mcp;

use std::collections::{BTreeMap, HashMap};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use serde_json::{Map, Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, RwLock, Semaphore, mpsc};
use tokio_tungstenite::accept_hdr_async_with_config;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;

use crate::hub::{BRIDGE_VERSION, EventHub};
use crate::mcp::{McpServer, ServerConfig};

const MAX_CONCURRENT_REQUESTS: usize = 32;
const DUPLICATE_CALL_TTL_SECS: f64 = 300.0;
const TURNLESS_REPLAY_TTL_SECS: f64 = 5.0;
const EXTENSION_ORIGIN_SCHEMES: &[&str] = &[
    "chrome-extension",
    "moz-extension",
    "safari-web-extension",
];

fn root_dir() -> PathBuf {
    if let Ok(override_root) = env::var("ZS_BRIDGE_ROOT")
        && !override_root.trim().is_empty()
    {
        return PathBuf::from(override_root);
    }
    env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

fn format_timestamp() -> String {
    #[cfg(windows)]
    {
        use std::mem::zeroed;
        use windows_sys::Win32::Foundation::SYSTEMTIME;
        use windows_sys::Win32::System::SystemInformation::GetLocalTime;
        // SAFETY: SYSTEMTIME is a POD struct initialized by Win32 GetLocalTime.
        let mut st: SYSTEMTIME = unsafe { zeroed() };
        unsafe { GetLocalTime(&mut st) };
        format!("{:02}:{:02}:{:02}", st.wHour, st.wMinute, st.wSecond)
    }
    #[cfg(not(windows))]
    {
        use std::time::{SystemTime, UNIX_EPOCH};
        let secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() % 86_400)
            .unwrap_or(0);
        format!(
            "{:02}:{:02}:{:02}",
            secs / 3600,
            (secs % 3600) / 60,
            secs % 60
        )
    }
}

pub fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    // CSI sequence: parameter bytes 0x30..=0x3F, intermediate 0x20..=0x2F, final 0x40..=0x7E
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    // OSC sequence: terminated by BEL (\x07) or ST (\x1b\\)
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    chars.next();
                }
                None => {}
            }
            continue;
        }
        if ch == '\r' {
            continue;
        }
        if (ch as u32) < 0x20 && ch != '\n' && ch != '\t' {
            continue;
        }
        out.push(ch);
    }
    out
}

fn preview_text(input: &str, max_chars: usize) -> String {
    let clean = strip_ansi(input);
    let mut out = String::with_capacity(max_chars.min(clean.len()));
    let mut prev_space = false;
    let mut count = 0usize;
    for ch in clean.chars() {
        let mapped = if matches!(ch, '\n' | '\r' | '\t') {
            ' '
        } else {
            ch
        };
        if mapped == ' ' {
            if prev_space || count == 0 {
                continue;
            }
            prev_space = true;
        } else {
            prev_space = false;
        }
        out.push(mapped);
        count += 1;
        if count >= max_chars {
            break;
        }
    }
    out.trim_end().to_string()
}

fn make_logger(log_path: PathBuf) -> Arc<dyn Fn(&str) + Send + Sync> {
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let file_mutex = Mutex::new(
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .ok(),
    );
    Arc::new(move |msg: &str| {
        let ts = format_timestamp();
        let clean = strip_ansi(msg);
        let line = format!("[{ts}] {clean}");
        println!("{line}");
        if let Ok(mut guard) = file_mutex.try_lock()
            && let Some(f) = guard.as_mut()
        {
            let _ = writeln!(f, "{line}");
        }
    })
}

fn extra_origins() -> Vec<String> {
    env::var("ZS_BRIDGE_EXTRA_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

pub fn origin_allowed(origin: Option<&str>, extras: &[String]) -> bool {
    let Some(raw) = origin else {
        return true;
    };
    let candidate = raw.trim().to_ascii_lowercase();
    if candidate.is_empty() {
        return true;
    }
    if extras.iter().any(|e| e == &candidate) {
        return true;
    }
    if let Some((scheme, rest)) = candidate.split_once("://") {
        return !rest.is_empty() && EXTENSION_ORIGIN_SCHEMES.contains(&scheme);
    }
    false
}

pub fn valid_server_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

#[cfg(windows)]
fn process_running(exe_name: &str) -> Option<bool> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };

    struct HandleGuard(windows_sys::Win32::Foundation::HANDLE);
    impl Drop for HandleGuard {
        fn drop(&mut self) {
            // SAFETY: HandleGuard only wraps a valid non-INVALID snapshot handle.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    // SAFETY: Read-only Win32 process list snapshot.
    let raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if raw == INVALID_HANDLE_VALUE || raw.is_null() {
        return None;
    }
    let _guard = HandleGuard(raw);
    let target = exe_name.to_ascii_lowercase();

    // SAFETY: PROCESSENTRY32W is POD; zero-init with dwSize set per Win32 docs.
    let mut entry: PROCESSENTRY32W = unsafe { zeroed() };
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

    // SAFETY: Snapshot handle and dwSize are valid.
    if unsafe { Process32FirstW(raw, &mut entry) } == 0 {
        return Some(false);
    }
    loop {
        let len = entry
            .szExeFile
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
        if name == target {
            return Some(true);
        }
        // SAFETY: Snapshot handle is valid.
        if unsafe { Process32NextW(raw, &mut entry) } == 0 {
            break;
        }
    }
    Some(false)
}

#[cfg(not(windows))]
fn process_running(_exe_name: &str) -> Option<bool> {
    None
}

fn canonical_json(val: &Value) -> Value {
    match val {
        Value::Object(map) => {
            let sorted: BTreeMap<String, Value> = map
                .iter()
                .map(|(k, v)| (k.clone(), canonical_json(v)))
                .collect();
            let mut out = Map::new();
            for (k, v) in sorted {
                out.insert(k, v);
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(canonical_json).collect()),
        other => other.clone(),
    }
}

struct CachedCall {
    sig: String,
    at: Instant,
    response: Value,
}

type ClientSender = mpsc::UnboundedSender<String>;

struct Bridge {
    config_path: PathBuf,
    servers: RwLock<BTreeMap<String, Arc<McpServer>>>,
    catalog: RwLock<Vec<Value>>,
    clients: Mutex<HashMap<u64, ClientSender>>,
    last_calls: Mutex<HashMap<u64, CachedCall>>,
    next_client_id: AtomicU64,
    hub: Arc<EventHub>,
    logger: Arc<dyn Fn(&str) + Send + Sync>,
    extras: Vec<String>,
}

impl Bridge {
    fn new(root: PathBuf, hub: Arc<EventHub>, logger: Arc<dyn Fn(&str) + Send + Sync>) -> Arc<Self> {
        Arc::new(Self {
            config_path: root.join("config.json"),
            servers: RwLock::new(BTreeMap::new()),
            catalog: RwLock::new(Vec::new()),
            clients: Mutex::new(HashMap::new()),
            last_calls: Mutex::new(HashMap::new()),
            next_client_id: AtomicU64::new(1),
            hub,
            logger,
            extras: extra_origins(),
        })
    }

    fn load_config(&self) -> Result<BTreeMap<String, ServerConfig>, String> {
        if !self.config_path.exists() {
            return Ok(BTreeMap::new());
        }
        let raw = fs::read_to_string(&self.config_path)
            .map_err(|e| format!("Could not read {}: {e}", self.config_path.display()))?;
        let data: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid JSON in {}: {e}", self.config_path.display()))?;
        let servers = data
            .get("mcpServers")
            .and_then(Value::as_object)
            .ok_or_else(|| "config.json must contain an object named mcpServers.".to_string())?;

        let mut out = BTreeMap::new();
        for (id, val) in servers {
            if !valid_server_id(id) {
                continue;
            }
            if let Ok(cfg) = serde_json::from_value::<ServerConfig>(val.clone()) {
                out.insert(id.clone(), cfg);
            }
        }
        Ok(out)
    }

    async fn start_servers(self: &Arc<Self>) -> Result<(), String> {
        let configs = self.load_config()?;
        let mut map = BTreeMap::new();
        for (id, cfg) in configs {
            map.insert(id.clone(), McpServer::new(id, cfg, Arc::clone(&self.logger)));
        }
        let list: Vec<Arc<McpServer>> = map.values().cloned().collect();
        *self.servers.write().await = map;

        let mut handles = Vec::with_capacity(list.len());
        for srv in list {
            let bridge_ref = Arc::clone(self);
            handles.push(tokio::spawn(async move {
                srv.start().await;
                bridge_ref.rebuild_catalog().await;
                let msg = bridge_ref.connected_message().await;
                bridge_ref.broadcast(&msg).await;
            }));
        }
        for h in handles {
            let _ = h.await;
        }
        self.rebuild_catalog().await;
        self.log_health().await;
        Ok(())
    }

    async fn stop_servers(&self) {
        let list: Vec<Arc<McpServer>> = self.servers.read().await.values().cloned().collect();
        for srv in list {
            srv.stop().await;
        }
        self.servers.write().await.clear();
        self.catalog.write().await.clear();
    }

    async fn rebuild_catalog(&self) {
        let list: Vec<Arc<McpServer>> = self.servers.read().await.values().cloned().collect();
        let mut entries: Vec<(String, Value)> = Vec::new();
        for srv in list {
            for tool in srv.tools_snapshot().await {
                entries.push((srv.server_id.clone(), tool));
            }
        }
        let mut counts: HashMap<String, usize> = HashMap::new();
        for (_, tool) in &entries {
            if let Some(name) = tool.get("name").and_then(Value::as_str) {
                *counts.entry(name.to_string()).or_insert(0) += 1;
            }
        }
        let mut cat = Vec::with_capacity(entries.len());
        for (server_id, tool) in entries {
            let bare = tool
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let full_name = if counts.get(&bare).copied().unwrap_or(0) > 1 {
                format!("{server_id}/{bare}")
            } else {
                bare.clone()
            };
            cat.push(json!({
                "name": full_name,
                "bare_name": bare,
                "server": server_id,
                "description": tool.get("description").and_then(Value::as_str).unwrap_or(""),
                "inputSchema": tool.get("inputSchema").cloned().unwrap_or_else(|| json!({"type":"object","properties":{}})),
            }));
        }
        *self.catalog.write().await = cat;
    }

    async fn server_status(&self) -> Vec<Value> {
        let list: Vec<Arc<McpServer>> = self.servers.read().await.values().cloned().collect();
        let mut out = Vec::with_capacity(list.len());
        for srv in list {
            let alive = srv.is_alive().await;
            let count = if alive {
                srv.tools_snapshot().await.len()
            } else {
                0
            };
            out.push(json!({
                "id": srv.server_id,
                "alive": alive,
                "tools": count,
            }));
        }
        out
    }

    async fn log_health(&self) {
        let statuses = self.server_status().await;
        let ids: Vec<&str> = statuses
            .iter()
            .filter_map(|s| s.get("id").and_then(Value::as_str))
            .collect();
        let active: Vec<&str> = statuses
            .iter()
            .filter(|s| s.get("alive").and_then(Value::as_bool).unwrap_or(false))
            .filter_map(|s| s.get("id").and_then(Value::as_str))
            .collect();
        let total = self.catalog.read().await.len();
        (self.logger)(&format!(
            "configured {} MCP server(s): {}  (active: {})",
            statuses.len(),
            if ids.is_empty() { "none".into() } else { ids.join(", ") },
            if active.is_empty() { "none".into() } else { active.join(", ") }
        ));
        (self.logger)(&format!(
            "ready {total} tools available ({} MCP server(s))",
            statuses.len()
        ));
    }

    async fn connected_message(&self) -> Value {
        let statuses = self.server_status().await;
        let mcp_alive = statuses
            .iter()
            .any(|s| s.get("alive").and_then(Value::as_bool).unwrap_or(false));
        let tools = self.catalog.read().await.clone();
        json!({
            "type": "connected",
            "bridge_version": BRIDGE_VERSION,
            "mcp_alive": mcp_alive,
            "tools": tools,
            "servers": statuses,
        })
    }

    fn send_to(tx: &ClientSender, message: &Value) {
        if let Ok(line) = serde_json::to_string(message) {
            let _ = tx.send(line);
        }
    }

    async fn broadcast(&self, message: &Value) {
        let Ok(line) = serde_json::to_string(message) else {
            return;
        };
        let clients = self.clients.lock().await;
        for tx in clients.values() {
            let _ = tx.send(line.clone());
        }
    }

    async fn resolve_tool(&self, name: &str) -> Option<(Arc<McpServer>, String)> {
        let map = self.servers.read().await;
        if let Some((sid, bare)) = name.split_once('/')
            && let Some(srv) = map.get(sid)
        {
            let tools = srv.tools_snapshot().await;
            if tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some(bare))
            {
                return Some((Arc::clone(srv), bare.to_string()));
            }
        }
        let mut matches = Vec::new();
        for srv in map.values() {
            let tools = srv.tools_snapshot().await;
            if tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some(name))
            {
                matches.push(Arc::clone(srv));
            }
        }
        if matches.len() == 1 {
            return Some((matches.remove(0), name.to_string()));
        }
        None
    }

    async fn studio_status(&self) -> (Option<bool>, Option<bool>, Option<bool>) {
        let proc_name = if cfg!(windows) {
            "RobloxStudioBeta.exe"
        } else {
            "RobloxStudio"
        };
        let studio_proc = process_running(proc_name);
        let srv = self.servers.read().await.get("roblox").cloned();
        let Some(srv) = srv else {
            return (None, None, studio_proc);
        };
        let tools = srv.tools_snapshot().await;
        if tools.is_empty()
            || !tools
                .iter()
                .any(|t| t.get("name").and_then(Value::as_str) == Some("get_studio_state"))
        {
            return (None, None, studio_proc);
        }
        match srv
            .call_tool("get_studio_state", json!({}), Duration::from_secs(8))
            .await
        {
            Err(_) => (Some(false), studio_proc, studio_proc),
            Ok(result) => {
                let is_err = result.get("isError").and_then(Value::as_bool).unwrap_or(false);
                let text = result
                    .get("content")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|i| i.get("text").and_then(Value::as_str))
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if is_err
                    || text.contains("unable to find an active studio instance")
                    || text.contains("previously active studio has disconnected")
                {
                    (Some(false), studio_proc, studio_proc)
                } else {
                    (Some(true), Some(true), studio_proc)
                }
            }
        }
    }

    async fn handle_call_tool(self: &Arc<Self>, client_id: u64, tx: &ClientSender, req: &Value) {
        let req_id = req.get("id").cloned().unwrap_or(Value::Null);
        let Some(name) = req.get("name").and_then(Value::as_str) else {
            Self::send_to(
                tx,
                &json!({"type": "tool_result", "id": req_id, "ok": false, "error": "Invalid tool call."}),
            );
            return;
        };
        let arguments = req
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| json!({}));
        if !arguments.is_object() {
            Self::send_to(
                tx,
                &json!({"type": "tool_result", "id": req_id, "ok": false, "error": "Invalid tool call."}),
            );
            return;
        }
        let timeout_ms = req.get("timeout").and_then(Value::as_f64).unwrap_or(120_000.0);
        let timeout_secs = (timeout_ms / 1000.0).clamp(1.0, 300.0);

        let turn = req
            .get("turn")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let (sig, ttl) = if let Some(t) = turn {
            (
                serde_json::to_string(&canonical_json(&json!({"n": name, "a": arguments, "t": t}))).ok(),
                DUPLICATE_CALL_TTL_SECS,
            )
        } else {
            (
                serde_json::to_string(&canonical_json(&json!({"n": name, "a": arguments}))).ok(),
                TURNLESS_REPLAY_TTL_SECS,
            )
        };

        let force = req.get("force").and_then(Value::as_bool).unwrap_or(false);
        {
            let mut cache = self.last_calls.lock().await;
            cache.retain(|_, v| v.at.elapsed().as_secs_f64() <= DUPLICATE_CALL_TTL_SECS);
            if !force
                && let Some(ref s) = sig
                && let Some(prev) = cache.get(&client_id)
                && &prev.sig == s
                && prev.at.elapsed().as_secs_f64() <= ttl
            {
                let mut cached = prev.response.clone();
                cached["id"] = req_id;
                cached["duplicate"] = json!(true);
                Self::send_to(tx, &cached);
                (self.logger)(&format!(
                    "<- {name} (repeated identical call - answered from previous result)"
                ));
                return;
            }
            cache.remove(&client_id);
        }

        let mut resolved = self.resolve_tool(name).await;
        if let Some(allowed) = req.get("server").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            if resolved.is_none() && !name.contains('/') {
                let maybe_srv = self.servers.read().await.get(allowed).cloned();
                if let Some(srv) = maybe_srv
                    && srv
                        .tools_snapshot()
                        .await
                        .iter()
                        .any(|t| t.get("name").and_then(Value::as_str) == Some(name))
                {
                    resolved = Some((srv, name.to_string()));
                }
            }
            if let Some((ref srv, _)) = resolved
                && srv.server_id != allowed
            {
                Self::send_to(
                    tx,
                    &json!({
                        "type": "tool_result",
                        "id": req_id,
                        "ok": false,
                        "kind": "unknown_tool",
                        "error": format!("MCP tool not available for the selected server: {name}"),
                    }),
                );
                return;
            }
        }

        let Some((srv, bare_tool)) = resolved else {
            Self::send_to(
                tx,
                &json!({
                    "type": "tool_result",
                    "id": req_id,
                    "ok": false,
                    "kind": "unknown_tool",
                    "error": format!("Unknown or unavailable MCP tool: {name}"),
                }),
            );
            return;
        };

        let call_id = match &req_id {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            _ => format!("{bare_tool}-{}", client_id),
        };
        self.hub.begin(&call_id, name, &srv.server_id).await;

        match srv
            .call_tool(&bare_tool, arguments, Duration::from_secs_f64(timeout_secs))
            .await
        {
            Ok(result) => {
                let mut text_parts = Vec::new();
                let mut images = Vec::new();
                if let Some(items) = result.get("content").and_then(Value::as_array) {
                    for item in items {
                        match item.get("type").and_then(Value::as_str) {
                            Some("text") => {
                                if let Some(t) = item.get("text").and_then(Value::as_str) {
                                    text_parts.push(t.to_string());
                                }
                            }
                            Some("image") => {
                                if let Some(data) = item.get("data").and_then(Value::as_str) {
                                    let mime = item
                                        .get("mimeType")
                                        .and_then(Value::as_str)
                                        .unwrap_or("image/png");
                                    images.push(json!({"data": data, "mimeType": mime}));
                                }
                            }
                            _ => {}
                        }
                    }
                }
                if text_parts.is_empty()
                    && let Some(structured) = result.get("structuredContent")
                    && !structured.is_null()
                    && let Ok(s) = serde_json::to_string(structured)
                {
                    text_parts.push(s);
                }
                let text = text_parts.join("\n");
                let is_err = result.get("isError").and_then(Value::as_bool).unwrap_or(false);
                if is_err {
                    let err_text = if text.is_empty() {
                        "MCP tool failed.".to_string()
                    } else {
                        text.clone()
                    };
                    Self::send_to(
                        tx,
                        &json!({"type": "tool_result", "id": req_id, "ok": false, "error": err_text}),
                    );
                } else {
                    let resp = json!({
                        "type": "tool_result",
                        "id": req_id,
                        "ok": true,
                        "text": text,
                        "images": images,
                    });
                    Self::send_to(tx, &resp);
                    if let Some(s) = sig {
                        let cached = json!({
                            "type": "tool_result",
                            "ok": true,
                            "text": text,
                            "images": images,
                        });
                        self.last_calls.lock().await.insert(
                            client_id,
                            CachedCall {
                                sig: s,
                                at: Instant::now(),
                                response: cached,
                            },
                        );
                    }
                }
                let preview = preview_text(&text, 120);
                (self.logger)(&format!("<- {name} ({preview})"));
                self.hub.end(&call_id, !is_err, Some(text.len()), None).await;
            }
            Err(err_msg) => {
                let kind = if err_msg.contains("timed out") {
                    "timeout"
                } else {
                    "tool_error"
                };
                Self::send_to(
                    tx,
                    &json!({
                        "type": "tool_result",
                        "id": req_id,
                        "ok": false,
                        "kind": kind,
                        "error": err_msg,
                    }),
                );
                let short = preview_text(&err_msg, 200);
                (self.logger)(&format!("<- {name} ERROR: {short}"));
                self.hub.end(&call_id, false, None, Some(short)).await;
            }
        }
    }

    async fn handle_change_server(
        self: &Arc<Self>,
        tx: &ClientSender,
        req: &Value,
        remove: bool,
    ) {
        let req_id = req.get("id").cloned().unwrap_or(Value::Null);
        let server_id = req.get("server_id").and_then(Value::as_str).unwrap_or("");
        if !valid_server_id(server_id) || server_id == "roblox" {
            Self::send_to(
                tx,
                &json!({"type": "server_changed", "id": req_id, "ok": false, "error": "Invalid or protected MCP server id."}),
            );
            return;
        }
        let result: Result<(), String> = async {
            let mut config: Value = if self.config_path.exists() {
                let raw = fs::read_to_string(&self.config_path).map_err(|e| e.to_string())?;
                serde_json::from_str(&raw).map_err(|e| e.to_string())?
            } else {
                json!({})
            };
            let servers = config
                .as_object_mut()
                .ok_or_else(|| "config.json must be a JSON object.".to_string())?
                .entry("mcpServers")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .ok_or_else(|| "mcpServers must be a JSON object.".to_string())?;

            if remove {
                if server_id == "vscode" {
                    return Err("The VS Code MCP server cannot be removed.".into());
                }
                servers.remove(server_id);
            } else {
                let command = req
                    .get("command")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "MCP server command is required.".to_string())?;
                let args = req.get("args").cloned().unwrap_or_else(|| json!([]));
                let env = req.get("env").cloned().unwrap_or_else(|| json!({}));
                if !args.is_array() || !env.is_object() {
                    return Err("MCP server args must be an array and env an object.".into());
                }
                servers.insert(
                    server_id.to_string(),
                    json!({"command": command, "args": args, "env": env}),
                );
            }
            let tmp = self.config_path.with_extension("json.tmp");
            let formatted = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
            fs::write(&tmp, format!("{formatted}\n")).map_err(|e| e.to_string())?;
            fs::rename(&tmp, &self.config_path).map_err(|e| e.to_string())?;
            self.stop_servers().await;
            self.start_servers().await?;
            Ok(())
        }
        .await;

        match result {
            Ok(()) => {
                Self::send_to(
                    tx,
                    &json!({"type": "server_changed", "id": req_id, "ok": true, "restarting": false}),
                );
                let msg = self.connected_message().await;
                self.broadcast(&msg).await;
            }
            Err(err) => {
                Self::send_to(
                    tx,
                    &json!({"type": "server_changed", "id": req_id, "ok": false, "error": err}),
                );
            }
        }
    }

    async fn handle_request(self: &Arc<Self>, client_id: u64, tx: &ClientSender, req: Value) {
        let req_id = req.get("id").cloned().unwrap_or(Value::Null);
        let kind = req.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "ping" => Self::send_to(tx, &json!({"type": "pong", "id": req_id})),
            "studio_status" => {
                let (studio, studio_app, studio_proc) = self.studio_status().await;
                Self::send_to(
                    tx,
                    &json!({
                        "type": "studio_status",
                        "id": req_id,
                        "studio": studio,
                        "studio_app": studio_app,
                        "studio_proc": studio_proc,
                    }),
                );
            }
            "list_tools" => {
                let mut msg = self.connected_message().await;
                msg["type"] = json!("tools");
                msg["id"] = req_id;
                Self::send_to(tx, &msg);
            }
            "call_tool" => {
                self.handle_call_tool(client_id, tx, &req).await;
            }
            "restart_mcp" => {
                self.stop_servers().await;
                match self.start_servers().await {
                    Ok(()) => {
                        let statuses = self.server_status().await;
                        let alive = statuses
                            .iter()
                            .any(|s| s.get("alive").and_then(Value::as_bool).unwrap_or(false));
                        let tools = self.catalog.read().await.clone();
                        Self::send_to(
                            tx,
                            &json!({
                                "type": "mcp_status",
                                "id": req_id,
                                "ok": true,
                                "alive": alive,
                                "tools": tools,
                                "servers": statuses,
                            }),
                        );
                        let msg = self.connected_message().await;
                        self.broadcast(&msg).await;
                    }
                    Err(err) => {
                        Self::send_to(
                            tx,
                            &json!({"type": "mcp_status", "id": req_id, "ok": false, "alive": false, "error": err}),
                        );
                    }
                }
            }
            "add_server" => self.handle_change_server(tx, &req, false).await,
            "remove_server" => self.handle_change_server(tx, &req, true).await,
            "stream" | "progress" => {
                let mut fields = Map::new();
                if let Some(obj) = req.as_object() {
                    for (k, v) in obj {
                        if !matches!(k.as_str(), "type" | "frame" | "id") {
                            fields.insert(k.clone(), v.clone());
                        }
                    }
                    if let Some(nested) = obj.get("frame").and_then(Value::as_object) {
                        for (k, v) in nested {
                            fields.insert(k.clone(), v.clone());
                        }
                    }
                }
                let event = fields
                    .remove("event")
                    .and_then(|v| v.as_str().map(ToString::to_string))
                    .unwrap_or_else(|| kind.to_string());
                self.hub.publish(&event, fields).await;
            }
            "stream_status" => {
                let mut snap = self.hub.snapshot().await;
                snap["type"] = json!("stream_status");
                snap["id"] = req_id;
                Self::send_to(tx, &snap);
            }
            other => {
                Self::send_to(
                    tx,
                    &json!({"type": "error", "id": req_id, "error": format!("Unknown bridge request: {other}")}),
                );
            }
        }
    }

    async fn handle_connection(self: Arc<Self>, stream: TcpStream, peer: SocketAddr) {
        let extras = self.extras.clone();
        let logger = Arc::clone(&self.logger);
        let mut ws_cfg = WebSocketConfig::default();
        ws_cfg.max_message_size = Some(128 * 1024 * 1024);
        ws_cfg.max_frame_size = Some(128 * 1024 * 1024);

        let callback = move |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
            let origin = req
                .headers()
                .get("Origin")
                .and_then(|v| v.to_str().ok());
            if origin_allowed(origin, &extras) {
                Ok(resp)
            } else {
                (logger)(&format!("rejected websocket origin={origin:?} peer={peer}"));
                let err_resp = tokio_tungstenite::tungstenite::http::Response::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(Some("Origin not allowed.\n".to_string()))
                    .unwrap_or_else(|_| ErrorResponse::new(Some("Origin not allowed.\n".into())));
                Err(err_resp)
            }
        };

        let ws_stream = match accept_hdr_async_with_config(stream, callback, Some(ws_cfg)).await {
            Ok(ws) => ws,
            Err(_) => return,
        };

        let client_id = self.next_client_id.fetch_add(1, Ordering::Relaxed);
        let (mut ws_write, mut ws_read) = ws_stream.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();

        let nclients = {
            let mut clients = self.clients.lock().await;
            clients.insert(client_id, tx.clone());
            clients.len()
        };
        (self.logger)(&format!(
            "extension connected id={client_id} peer={peer} nclients={nclients}"
        ));

        let writer_task = tokio::spawn(async move {
            while let Some(payload) = rx.recv().await {
                if ws_write.send(Message::Text(payload.into())).await.is_err() {
                    break;
                }
            }
        });

        let hello = self.connected_message().await;
        Self::send_to(&tx, &hello);

        let limiter = Arc::new(Semaphore::new(MAX_CONCURRENT_REQUESTS));
        while let Some(frame) = ws_read.next().await {
            let msg = match frame {
                Ok(m) => m,
                Err(_) => break,
            };
            let raw = match msg {
                Message::Text(t) => t.to_string(),
                Message::Close(_) => break,
                Message::Ping(_) | Message::Pong(_) | Message::Binary(_) | Message::Frame(_) => continue,
            };
            let req: Value = match serde_json::from_str::<Value>(&raw) {
                Ok(v) if v.is_object() => v,
                Ok(_) => {
                    Self::send_to(&tx, &json!({"type": "error", "error": "Request must be a JSON object."}));
                    continue;
                }
                Err(_) => {
                    Self::send_to(&tx, &json!({"type": "error", "error": "Invalid JSON request."}));
                    continue;
                }
            };
            let bridge_ref = Arc::clone(&self);
            let tx_clone = tx.clone();
            let lim = Arc::clone(&limiter);
            tokio::spawn(async move {
                let Ok(_permit) = lim.acquire_owned().await else {
                    return;
                };
                bridge_ref.handle_request(client_id, &tx_clone, req).await;
            });
        }

        writer_task.abort();
        self.clients.lock().await.remove(&client_id);
        self.last_calls.lock().await.remove(&client_id);
        (self.logger)("extension disconnected");
    }

    async fn monitor_loop(self: Arc<Self>) {
        let mut failures: HashMap<String, u32> = HashMap::new();
        let mut next_try: HashMap<String, Instant> = HashMap::new();
        let mut last_state: Vec<(String, bool)> = Vec::new();

        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let servers: Vec<Arc<McpServer>> = self.servers.read().await.values().cloned().collect();
            let now = Instant::now();
            for srv in &servers {
                let sid = &srv.server_id;
                if srv.is_alive().await {
                    failures.remove(sid);
                    next_try.remove(sid);
                    continue;
                }
                if let Some(&due) = next_try.get(sid)
                    && now < due
                {
                    continue;
                }
                let count = failures.get(sid).copied().unwrap_or(0);
                if count < 3 || count % 20 == 0 {
                    (self.logger)(&format!(
                        "[{sid}] MCP server disconnected; restarting (attempt {}).",
                        count + 1
                    ));
                }
                if srv.start().await {
                    failures.remove(sid);
                    next_try.remove(sid);
                } else {
                    failures.insert(sid.clone(), count + 1);
                    let delay = (5u64 << count.min(6)).min(300);
                    next_try.insert(sid.clone(), now + Duration::from_secs(delay));
                }
            }
            let mut state = Vec::with_capacity(servers.len());
            for srv in &servers {
                state.push((srv.server_id.clone(), srv.is_alive().await));
            }
            if state != last_state {
                last_state = state;
                self.rebuild_catalog().await;
                self.log_health().await;
                let msg = self.connected_message().await;
                self.broadcast(&msg).await;
            }
        }
    }
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let root = root_dir();
    let port: u16 = env::var("ZS_BRIDGE_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(17613);
    let stream_port: u16 = env::var("ZS_BRIDGE_STREAM_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(port.saturating_add(1));

    let logger = make_logger(root.join("logs").join("bridge_debug.log"));
    let hub = EventHub::new();
    let bridge = Bridge::new(root, Arc::clone(&hub), Arc::clone(&logger));

    let listener_v4 = match TcpListener::bind(("127.0.0.1", port)).await {
        Ok(l) => l,
        Err(e) => {
            (logger)(&format!("FATAL: cannot bind 127.0.0.1:{port}: {e}"));
            std::process::exit(1);
        }
    };
    let listener_v6 = TcpListener::bind(("::1", port)).await.ok();

    (logger)(&format!("snapgent bridge v{BRIDGE_VERSION}"));
    if listener_v6.is_some() {
        (logger)(&format!(
            "listening on ws://127.0.0.1:{port} and ws://[::1]:{port} - load the extension and open a supported AI chat"
        ));
    } else {
        (logger)(&format!(
            "listening on ws://127.0.0.1:{port} - load the extension and open a supported AI chat"
        ));
    }

    let hub_http = Arc::clone(&hub);
    let log_http = Arc::clone(&logger);
    tokio::spawn(async move {
        (log_http)(&format!(
            "progress channel: http://127.0.0.1:{stream_port}/ (live view), /events (SSE), /status"
        ));
        if let Err(e) = hub::serve_http(hub_http, "127.0.0.1", stream_port).await {
            (log_http)(&format!("progress channel disabled: {e}"));
        }
    });

    let bridge_v4 = Arc::clone(&bridge);
    tokio::spawn(async move {
        loop {
            if let Ok((stream, peer)) = listener_v4.accept().await {
                let b = Arc::clone(&bridge_v4);
                tokio::spawn(b.handle_connection(stream, peer));
            }
        }
    });

    if let Some(l6) = listener_v6 {
        let bridge_v6 = Arc::clone(&bridge);
        tokio::spawn(async move {
            loop {
                if let Ok((stream, peer)) = l6.accept().await {
                    let b = Arc::clone(&bridge_v6);
                    tokio::spawn(b.handle_connection(stream, peer));
                }
            }
        });
    }

    let bridge_boot = Arc::clone(&bridge);
    let log_boot = Arc::clone(&logger);
    let monitor_handle = tokio::spawn(async move {
        if let Err(e) = bridge_boot.start_servers().await {
            (log_boot)(&format!("config error: {e}"));
        }
        bridge_boot.monitor_loop().await;
    });

    let _ = tokio::signal::ctrl_c().await;
    monitor_handle.abort();
    bridge.stop_servers().await;
    (logger)("bridge stopped");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origin_policy_blocks_web_origins_and_allows_extensions() {
        let extras = vec!["http://localhost:3000".to_string()];
        assert!(origin_allowed(None, &extras));
        assert!(origin_allowed(Some(""), &extras));
        assert!(origin_allowed(Some("chrome-extension://abcdef"), &extras));
        assert!(origin_allowed(Some("moz-extension://123456"), &extras));
        assert!(origin_allowed(Some("safari-web-extension://xyz"), &extras));
        assert!(origin_allowed(Some("http://localhost:3000"), &extras));
        assert!(!origin_allowed(Some("https://evil.example"), &extras));
        assert!(!origin_allowed(Some("http://127.0.0.1:8080"), &extras));
    }

    #[test]
    fn server_id_validation() {
        assert!(valid_server_id("vscode"));
        assert!(valid_server_id("my_server-1.0"));
        assert!(!valid_server_id(""));
        assert!(!valid_server_id("bad/id"));
        assert!(!valid_server_id("bad id"));
    }

    #[test]
    fn strip_ansi_removes_csi_osc_and_truncated_escapes() {
        let vitest = "\x1b[46m RUN \x1b[49m v3.2.7\n\x1b[41m Unhandled Errors \x1b[49m\x1b[31mboom";
        assert_eq!(strip_ansi(vitest), " RUN  v3.2.7\n Unhandled Errors boom");
        assert_eq!(
            preview_text(vitest, 40),
            "RUN v3.2.7 Unhandled Errors boom"
        );
        // Truncated escape sequence at end of string must not leak ESC
        assert_eq!(strip_ansi("ok\x1b[31"), "ok");
        // OSC hyperlink / window title sequence
        assert_eq!(strip_ansi("\x1b]0;Title\x07hello\x1b]8;;https://x\x1b\\world"), "helloworld");
    }
}
