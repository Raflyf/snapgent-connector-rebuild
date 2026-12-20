use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{Mutex, oneshot};

use crate::hub::BRIDGE_VERSION;

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const MAX_MCP_STDOUT_LINE_BYTES: usize = 16 * 1024 * 1024;
const MAX_MCP_STDERR_LINE_BYTES: usize = 16 * 1024;

async fn read_line_capped<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<(String, bool)>> {
    let mut buf = Vec::new();
    let mut truncated = false;
    loop {
        let avail = reader.fill_buf().await?;
        if avail.is_empty() {
            if buf.is_empty() && !truncated {
                return Ok(None);
            }
            return Ok(Some((String::from_utf8_lossy(&buf).into_owned(), truncated)));
        }
        if let Some(pos) = avail.iter().position(|&b| b == b'\n') {
            let end = pos + 1;
            if !truncated {
                let remain = max_bytes.saturating_sub(buf.len());
                if end <= remain {
                    buf.extend_from_slice(&avail[..end]);
                } else {
                    buf.extend_from_slice(&avail[..remain]);
                    truncated = true;
                }
            }
            reader.consume(end);
            return Ok(Some((String::from_utf8_lossy(&buf).into_owned(), truncated)));
        }
        let len = avail.len();
        if !truncated {
            let remain = max_bytes.saturating_sub(buf.len());
            if len <= remain {
                buf.extend_from_slice(avail);
            } else {
                buf.extend_from_slice(&avail[..remain]);
                truncated = true;
            }
        }
        reader.consume(len);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub cwd: Option<String>,
}

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct RunningProcess {
    child: Child,
    stdin: Arc<Mutex<ChildStdin>>,
    reader_task: tokio::task::JoinHandle<()>,
    stderr_task: tokio::task::JoinHandle<()>,
}

pub struct McpServer {
    pub server_id: String,
    pub config: ServerConfig,
    running: Mutex<Option<RunningProcess>>,
    pending: PendingMap,
    next_id: AtomicU64,
    ready: AtomicBool,
    tools: Mutex<Vec<Value>>,
    last_error: Mutex<Option<String>>,
    logger: Arc<dyn Fn(&str) + Send + Sync>,
}

impl McpServer {
    pub fn new(
        server_id: String,
        config: ServerConfig,
        logger: Arc<dyn Fn(&str) + Send + Sync>,
    ) -> Arc<Self> {
        Arc::new(Self {
            server_id,
            config,
            running: Mutex::new(None),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            ready: AtomicBool::new(false),
            tools: Mutex::new(Vec::new()),
            last_error: Mutex::new(None),
            logger,
        })
    }

    pub async fn is_alive(&self) -> bool {
        if !self.ready.load(Ordering::Acquire) {
            return false;
        }
        let mut guard = self.running.lock().await;
        let Some(proc) = guard.as_mut() else {
            return false;
        };
        match proc.child.try_wait() {
            Ok(None) => true,
            _ => {
                self.ready.store(false, Ordering::Release);
                false
            }
        }
    }

    pub async fn tools_snapshot(&self) -> Vec<Value> {
        if !self.is_alive().await {
            return Vec::new();
        }
        self.tools.lock().await.clone()
    }

    pub async fn start(self: &Arc<Self>) -> bool {
        self.stop().await;

        let cmd_str = self.config.command.trim();
        if cmd_str.is_empty() {
            let msg = format!("[{}] missing command in config.json", self.server_id);
            (self.logger)(&msg);
            *self.last_error.lock().await = Some("Missing command".into());
            return false;
        }

        let mut cmd = Command::new(cmd_str);
        cmd.args(&self.config.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if let Some(cwd) = &self.config.cwd
            && !cwd.trim().is_empty()
        {
            cmd.current_dir(cwd);
        }
        for (k, v) in &self.config.env {
            cmd.env(k, v);
        }
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let msg = format!("[{}] failed to spawn '{}': {e}", self.server_id, cmd_str);
                (self.logger)(&msg);
                *self.last_error.lock().await = Some(msg);
                return false;
            }
        };

        let Some(stdin) = child.stdin.take() else {
            return false;
        };
        let Some(stdout) = child.stdout.take() else {
            return false;
        };
        let Some(stderr) = child.stderr.take() else {
            return false;
        };

        let pending_stdout = Arc::clone(&self.pending);
        let ready_flag = Arc::clone(self);
        let sid_out = self.server_id.clone();
        let log_out = Arc::clone(&self.logger);
        let reader_task = tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_line_capped(&mut reader, MAX_MCP_STDOUT_LINE_BYTES).await {
                    Ok(None) | Err(_) => break,
                    Ok(Some((_, true))) => {
                        (log_out)(&format!("[{sid_out}] dropped oversized MCP stdout frame"));
                        continue;
                    }
                    Ok(Some((line, false))) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                            continue;
                        };
                        if let Some(id) = msg.get("id").and_then(Value::as_u64) {
                            let tx = pending_stdout.lock().await.remove(&id);
                            if let Some(tx) = tx {
                                if let Some(err) = msg.get("error") {
                                    let err_msg = err
                                        .get("message")
                                        .and_then(Value::as_str)
                                        .unwrap_or("MCP server error")
                                        .to_string();
                                    let _ = tx.send(Err(err_msg));
                                } else {
                                    let res = msg.get("result").cloned().unwrap_or(Value::Null);
                                    let _ = tx.send(Ok(res));
                                }
                            }
                        }
                    }
                }
            }
            ready_flag.ready.store(false, Ordering::Release);
            let mut pend = pending_stdout.lock().await;
            for (_, tx) in pend.drain() {
                let _ = tx.send(Err("MCP server stdout closed".into()));
            }
            (log_out)(&format!("[{sid_out}] MCP stdout closed."));
        });

        let sid_err = self.server_id.clone();
        let log_err = Arc::clone(&self.logger);
        let stderr_task = tokio::spawn(async move {
            let mut reader = BufReader::new(stderr);
            loop {
                match read_line_capped(&mut reader, MAX_MCP_STDERR_LINE_BYTES).await {
                    Ok(None) | Err(_) => break,
                    Ok(Some((line, _))) => {
                        let trimmed = line.trim_end();
                        if !trimmed.is_empty() {
                            let short: String = trimmed.chars().take(400).collect();
                            let redacted = crate::redact_secrets(&short);
                            (log_err)(&format!("[{sid_err}] stderr: {redacted}"));
                        }
                    }
                }
            }
        });

        *self.running.lock().await = Some(RunningProcess {
            child,
            stdin: Arc::new(Mutex::new(stdin)),
            reader_task,
            stderr_task,
        });

        let init_res = self
            .request(
                "initialize",
                json!({
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": { "name": "snapgent-bridge", "version": BRIDGE_VERSION }
                }),
                Duration::from_secs(12),
            )
            .await;

        if let Err(e) = init_res {
            (self.logger)(&format!("[{}] MCP startup failed: {e}", self.server_id));
            *self.last_error.lock().await = Some(e);
            self.stop().await;
            return false;
        }

        let _ = self.notify("notifications/initialized", json!({})).await;

        match self.request("tools/list", json!({}), Duration::from_secs(20)).await {
            Ok(val) => {
                let raw_tools = val
                    .get("tools")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let valid: Vec<Value> = raw_tools
                    .into_iter()
                    .filter(|t| t.is_object() && t.get("name").and_then(Value::as_str).is_some())
                    .collect();
                let count = valid.len();
                *self.tools.lock().await = valid;
                *self.last_error.lock().await = None;
                self.ready.store(true, Ordering::Release);
                (self.logger)(&format!(
                    "[{}] MCP server up ({count} tools advertised)",
                    self.server_id
                ));
                true
            }
            Err(e) => {
                (self.logger)(&format!("[{}] MCP tools/list failed: {e}", self.server_id));
                *self.last_error.lock().await = Some(e);
                self.stop().await;
                false
            }
        }
    }

    pub async fn stop(&self) {
        self.ready.store(false, Ordering::Release);
        self.tools.lock().await.clear();
        let proc = self.running.lock().await.take();
        if let Some(mut p) = proc {
            p.reader_task.abort();
            p.stderr_task.abort();
            let _ = p.child.kill().await;
            let _ = p.child.wait().await;
        }
        let mut pend = self.pending.lock().await;
        for (_, tx) in pend.drain() {
            let _ = tx.send(Err("MCP server stopped".into()));
        }
    }

    async fn send_json(&self, payload: &Value) -> Result<(), String> {
        let stdin_arc = {
            let guard = self.running.lock().await;
            guard
                .as_ref()
                .map(|p| Arc::clone(&p.stdin))
                .ok_or_else(|| "MCP server is not running".to_string())?
        };
        let mut line = serde_json::to_string(payload).map_err(|e| e.to_string())?;
        line.push('\n');
        let mut stdin = stdin_arc.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("Failed writing to MCP stdin: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Failed flushing MCP stdin: {e}"))?;
        Ok(())
    }

    async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.send_json(&json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        }))
        .await
    }

    pub async fn request(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        if let Err(e) = self
            .send_json(&json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params,
            }))
            .await
        {
            self.pending.lock().await.remove(&id);
            return Err(e);
        }

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("MCP server channel closed".into()),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("MCP request '{method}' timed out"))
            }
        }
    }

    pub async fn call_tool(
        &self,
        name: &str,
        arguments: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        self.request(
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
            timeout,
        )
        .await
    }
}
