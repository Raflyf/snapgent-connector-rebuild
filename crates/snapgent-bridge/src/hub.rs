use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, broadcast};

pub const BRIDGE_VERSION: &str = "4.0.0-rust";
const STREAM_BACKLOG: usize = 200;

pub const INDEX_HTML: &str = r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>snapgentV4 bridge (Rust) · live</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 :root{color-scheme:dark}
 body{margin:0;background:#12141a;color:#e6e8ee;font:13px/1.45 ui-sans-serif,"Segoe UI",sans-serif}
 header{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid rgba(255,255,255,.08);position:sticky;top:0;background:#1b1d22}
 h1{font-size:14px;margin:0;font-weight:700;letter-spacing:.2px}
 .dot{width:8px;height:8px;border-radius:50%;background:#4ade80}
 .dot.busy{background:#fbbf24}
 .muted{color:#9aa3b2}
 .mono{font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
 #now{padding:12px 18px;border-bottom:1px solid rgba(255,255,255,.08)}
 #now .row{display:flex;justify-content:space-between;gap:12px;padding:3px 0}
 table{width:100%;border-collapse:collapse}
 th,td{text-align:left;padding:7px 18px;border-bottom:1px solid rgba(255,255,255,.06);white-space:nowrap}
 th{color:#9aa3b2;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.6px}
 tr.start td:nth-child(2){color:#fbbf24}
 tr.end td:nth-child(2){color:#4ade80}
 tr.end.bad td:nth-child(2){color:#f87171}
 td.cmd{max-width:46vw;overflow:hidden;text-overflow:ellipsis}
</style></head><body>
<header><span class="dot" id="dot"></span><h1>snapgentV4 bridge (Rust)</h1>
 <span class="muted mono" id="meta">connecting…</span></header>
<div id="now"><div class="row muted"><span>running now</span><span class="mono" id="queue">0</span></div><div id="busy"></div></div>
<table><thead><tr><th>time</th><th>event</th><th>tool</th><th>ms</th><th>tok</th><th>detail</th></tr></thead>
<tbody id="rows"></tbody></table>
<script>
const rows=document.getElementById('rows'),dot=document.getElementById('dot'),
      meta=document.getElementById('meta'),busy=document.getElementById('busy'),
      queue=document.getElementById('queue');
const esc=(s)=>String(s==null?'':s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function add(f){
  const tr=document.createElement('tr');
  const bad=f.ok===false||f.error;
  tr.className=(f.event==='tool_start'?'start':f.event==='tool_end'?'end':'')+(bad?' bad':'');
  const t=new Date((f.at||Date.now()/1000)*1000).toLocaleTimeString();
  const detail=f.error||f.detail||f.phase||f.server||(f.chars!=null?f.chars+' chars':'');
  tr.innerHTML='<td class="mono muted">'+t+'</td><td>'+esc(f.event)+'</td><td class="cmd">'+esc(f.tool||'')+
    '</td><td class="mono">'+(f.ms!=null?esc(f.ms):'')+'</td><td class="mono">'+(f.tok!=null?esc(f.tok):'')+
    '</td><td class="cmd muted">'+esc(detail)+'</td>';
  rows.prepend(tr);
  while(rows.children.length>200) rows.lastChild.remove();
}
async function poll(){
  try{
    const s=await (await fetch('/status',{cache:'no-store'})).json();
    meta.textContent='v'+(s.version||'?')+' · seq '+s.seq+' · '+s.subscribers+' subscriber(s)';
    queue.textContent=s.queue;
    dot.className='dot'+(s.queue?' busy':'');
    busy.innerHTML=(s.busy||[]).map(b=>'<div class="row"><span>'+esc(b.tool||'?')+
      '</span><span class="mono">'+(((b.elapsed_ms||0)/1000).toFixed(1))+'s</span></div>').join('')
      ||'<div class="row muted"><span>idle</span><span></span></div>';
  }catch(e){ meta.textContent='bridge unreachable'; dot.className='dot busy'; }
}
const es=new EventSource('/events');
es.onmessage=()=>{};
['tool_start','tool_end','tool_loading','stream','stall','progress'].forEach(n=>es.addEventListener(n,e=>{
  try{ add(Object.assign({event:n},JSON.parse(e.data))); }catch(_){}
}));
poll(); setInterval(poll,1000);
</script></body></html>"#;

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

#[derive(Default)]
struct HubState {
    seq: u64,
    recent: VecDeque<Value>,
    busy: HashMap<String, Value>,
    subscribers: usize,
}

pub struct EventHub {
    state: Mutex<HubState>,
    tx: broadcast::Sender<Value>,
}

impl EventHub {
    pub fn new() -> Arc<Self> {
        let (tx, _) = broadcast::channel(512);
        Arc::new(Self {
            state: Mutex::new(HubState::default()),
            tx,
        })
    }

    pub async fn snapshot(&self) -> Value {
        let st = self.state.lock().await;
        let now = now_secs();
        let busy: Vec<Value> = st
            .busy
            .values()
            .map(|entry| {
                let mut row = entry.clone();
                if let Some(started) = row.get("started").and_then(Value::as_f64) {
                    row["elapsed_ms"] = json!(((now - started).max(0.0) * 1000.0) as u64);
                }
                row
            })
            .collect();
        json!({
            "seq": st.seq,
            "queue": st.busy.len(),
            "busy": busy,
            "subscribers": st.subscribers,
        })
    }

    pub async fn publish(&self, event: &str, mut fields: Map<String, Value>) -> Value {
        let mut st = self.state.lock().await;
        st.seq += 1;
        fields.insert("seq".into(), json!(st.seq));
        fields.insert("at".into(), json!(now_secs()));
        fields.insert("event".into(), json!(event));
        let frame = Value::Object(fields);
        st.recent.push_back(frame.clone());
        while st.recent.len() > STREAM_BACKLOG {
            st.recent.pop_front();
        }
        let _ = self.tx.send(frame.clone());
        frame
    }

    pub async fn begin(&self, call_id: &str, tool: &str, server: &str) {
        let started = now_secs();
        let entry = json!({
            "id": call_id,
            "tool": tool,
            "server": server,
            "started": started,
        });
        {
            let mut st = self.state.lock().await;
            st.busy.insert(call_id.to_string(), entry.clone());
        }
        if let Value::Object(map) = entry {
            self.publish("tool_start", map).await;
        }
    }

    pub async fn end(&self, call_id: &str, ok: bool, chars: Option<usize>, error: Option<String>) {
        let entry = {
            let mut st = self.state.lock().await;
            st.busy.remove(call_id)
        };
        let now = now_secs();
        let started = entry
            .as_ref()
            .and_then(|e| e.get("started").and_then(Value::as_f64))
            .unwrap_or(now);
        let tool = entry
            .as_ref()
            .and_then(|e| e.get("tool").cloned())
            .unwrap_or(Value::Null);
        let mut fields = Map::new();
        fields.insert("id".into(), json!(call_id));
        fields.insert("tool".into(), tool);
        fields.insert("ok".into(), json!(ok));
        fields.insert("ms".into(), json!(((now - started).max(0.0) * 1000.0) as u64));
        if let Some(c) = chars {
            fields.insert("chars".into(), json!(c));
            fields.insert("tok".into(), json!(c / 4));
        }
        if let Some(err) = error {
            fields.insert("error".into(), json!(err));
        }
        self.publish("tool_end", fields).await;
    }

    async fn subscribe(&self, since: u64) -> (Vec<Value>, broadcast::Receiver<Value>) {
        let mut st = self.state.lock().await;
        st.subscribers += 1;
        let backlog: Vec<Value> = st
            .recent
            .iter()
            .filter(|f| f.get("seq").and_then(Value::as_u64).unwrap_or(0) > since)
            .cloned()
            .collect();
        (backlog, self.tx.subscribe())
    }

    async fn unsubscribe(&self) {
        let mut st = self.state.lock().await;
        st.subscribers = st.subscribers.saturating_sub(1);
    }
}

pub async fn serve_http(hub: Arc<EventHub>, host: &str, port: u16) -> std::io::Result<()> {
    let listener = TcpListener::bind((host, port)).await?;
    loop {
        let (stream, _) = listener.accept().await?;
        let hub_clone = Arc::clone(&hub);
        tokio::spawn(async move {
            let _ = handle_http_conn(stream, hub_clone).await;
        });
    }
}

async fn handle_http_conn(stream: TcpStream, hub: Arc<EventHub>) -> std::io::Result<()> {
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).await? == 0 {
        return Ok(());
    }
    // Drain request headers (bounded to prevent abuse).
    let mut line = String::new();
    for _ in 0..64 {
        line.clear();
        let n = reader.read_line(&mut line).await?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");
    if method != "GET" && method != "HEAD" {
        let resp = "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        write_half.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let (path, query) = raw_target.split_once('?').unwrap_or((raw_target, ""));
    match path {
        "/" => {
            let body = INDEX_HTML.as_bytes();
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            write_half.write_all(header.as_bytes()).await?;
            if method == "GET" {
                write_half.write_all(body).await?;
            }
        }
        "/status" => {
            let mut snap = hub.snapshot().await;
            snap["version"] = json!(BRIDGE_VERSION);
            let body = serde_json::to_vec(&snap).unwrap_or_default();
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            write_half.write_all(header.as_bytes()).await?;
            if method == "GET" {
                write_half.write_all(&body).await?;
            }
        }
        "/events" | "/stream" => {
            let since = parse_since(query);
            let header = concat!(
                "HTTP/1.1 200 OK\r\n",
                "Content-Type: text/event-stream\r\n",
                "Cache-Control: no-cache\r\n",
                "Connection: keep-alive\r\n",
                "X-Accel-Buffering: no\r\n\r\n",
                ": connected\n\n"
            );
            write_half.write_all(header.as_bytes()).await?;
            write_half.flush().await?;

            let (backlog, mut rx) = hub.subscribe(since).await;
            let res = stream_sse(&mut write_half, backlog, &mut rx).await;
            hub.unsubscribe().await;
            let _ = res;
        }
        _ => {
            let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            write_half.write_all(resp.as_bytes()).await?;
        }
    }
    Ok(())
}

async fn stream_sse(
    writer: &mut tokio::net::tcp::OwnedWriteHalf,
    backlog: Vec<Value>,
    rx: &mut broadcast::Receiver<Value>,
) -> std::io::Result<()> {
    for frame in backlog {
        write_sse_frame(writer, &frame).await?;
    }
    loop {
        match tokio::time::timeout(Duration::from_secs(15), rx.recv()).await {
            Ok(Ok(frame)) => write_sse_frame(writer, &frame).await?,
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(broadcast::error::RecvError::Closed)) => break,
            Err(_) => {
                writer.write_all(b": ping\n\n").await?;
                writer.flush().await?;
            }
        }
    }
    Ok(())
}

async fn write_sse_frame(
    writer: &mut tokio::net::tcp::OwnedWriteHalf,
    frame: &Value,
) -> std::io::Result<()> {
    let seq = frame.get("seq").and_then(Value::as_u64).unwrap_or(0);
    let event = frame.get("event").and_then(Value::as_str).unwrap_or("message");
    let body = serde_json::to_string(frame).unwrap_or_else(|_| "{}".into());
    let chunk = format!("id: {seq}\nevent: {event}\ndata: {body}\n\n");
    writer.write_all(chunk.as_bytes()).await?;
    writer.flush().await
}

fn parse_since(query: &str) -> u64 {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=')
            && k == "since"
        {
            return v.parse().unwrap_or(0);
        }
    }
    0
}
