mod tools;
mod workspace;

use std::io::{self, BufRead, Write};

use serde_json::{Value, json};

fn send_message(out: &mut impl Write, message: &Value) {
    if let Ok(line) = serde_json::to_string(message) {
        let _ = out.write_all(line.as_bytes());
        let _ = out.write_all(b"\n");
        let _ = out.flush();
    }
}

fn handle_request(out: &mut impl Write, request: &Value) {
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    let params = request.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => {
            send_message(
                out,
                &json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": { "tools": { "listChanged": false } },
                        "serverInfo": { "name": "vscode-mcp", "version": "4.0.0-rust" }
                    }
                }),
            );
        }
        "ping" => {
            send_message(out, &json!({ "jsonrpc": "2.0", "id": id, "result": {} }));
        }
        "notifications/initialized" => {}
        "tools/list" => {
            let list = if workspace::active_workspace_folder().is_some() {
                tools::catalog()
            } else {
                Value::Array(Vec::new())
            };
            send_message(
                out,
                &json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": list } }),
            );
        }
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match tools::dispatch(name, &args) {
                Ok(output) => {
                    let text = match &output {
                        Value::String(s) => s.clone(),
                        other => serde_json::to_string(other).unwrap_or_default(),
                    };
                    send_message(
                        out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": text }],
                                "structuredContent": { "result": output }
                            }
                        }),
                    );
                }
                Err(msg) => {
                    send_message(
                        out,
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32603, "message": msg }
                        }),
                    );
                }
            }
        }
        other => {
            if !id.is_null() {
                send_message(
                    out,
                    &json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32601, "message": format!("Method not found: {other}") }
                    }),
                );
            }
        }
    }
}

fn main() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());
    let mut line = String::with_capacity(4096);
    let mut reader = stdin.lock();

    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if let Ok(req) = serde_json::from_str::<Value>(trimmed)
                    && req.is_object()
                {
                    handle_request(&mut out, &req);
                }
            }
        }
    }
}
