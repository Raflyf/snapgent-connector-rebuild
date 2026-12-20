use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, Semaphore, broadcast};

pub const BRIDGE_VERSION: &str = "4.0.0-rust";
const STREAM_BACKLOG: usize = 200;
const MAX_HTTP_CONNS: usize = 32;
const MAX_SSE_SUBSCRIBERS: usize = 16;
const MAX_HEADER_LINE_BYTES: usize = 8 * 1024;
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone)]
pub struct HttpConfig {
    pub port: u16,
    pub auth_token: String,
    pub extras: Vec<String>,
    pub allowed_ext_ids: Vec<String>,
}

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
<div id="auth" style="display:none;padding:10px 18px;border-bottom:1px solid rgba(255,255,255,.08);background:#251d1d;color:#fecaca">
 <form id="auth-form" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
  <span>Bridge auth token required (from <code>config.json</code>):</span>
  <input id="auth-input" type="password" autocomplete="off" placeholder="Paste auth_token" style="background:#12141a;color:#e6e8ee;border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:4px 8px;min-width:240px">
  <button type="submit" style="background:#2563eb;color:#fff;border:0;border-radius:6px;padding:5px 12px;cursor:pointer">Connect</button>
 </form>
</div>
<div id="now"><div class="row muted"><span>running now</span><span class="mono" id="queue">0</span></div><div id="busy"></div></div>
<table><thead><tr><th>time</th><th>event</th><th>tool</th><th>ms</th><th>tok</th><th>detail</th></tr></thead>
<tbody id="rows"></tbody></table>
<script>
const rows=document.getElementById('rows'),dot=document.getElementById('dot'),
      meta=document.getElementById('meta'),busy=document.getElementById('busy'),
      queue=document.getElementById('queue'),authBox=document.getElementById('auth'),
      authForm=document.getElementById('auth-form'),authInput=document.getElementById('auth-input');
let token=sessionStorage.getItem('zs_bridge_token')||'';
if(location.hash&&location.hash.includes('token=')){
  const hp=new URLSearchParams(location.hash.slice(1));
  const ht=hp.get('token');
  if(ht){ token=ht; sessionStorage.setItem('zs_bridge_token',token); history.replaceState(null,'','/'); }
}
let es=null;
const esc=(s)=>String(s==null?'':s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function tokQuery(){ return token?('?token='+encodeURIComponent(token)):''; }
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
function connectStream(){
  if(es){ es.close(); es=null; }
  if(!token) return;
  es=new EventSource('/events'+tokQuery());
  es.onmessage=()=>{};
  ['tool_start','tool_end','tool_loading','stream','stall','progress'].forEach(n=>es.addEventListener(n,e=>{
    try{ add(Object.assign({event:n},JSON.parse(e.data))); }catch(_){}
  }));
}
async function poll(){
  try{
    const res=await fetch('/status'+tokQuery(),{cache:'no-store'});
    if(res.status===401){
      authBox.style.display='';
      meta.textContent='auth required';
      dot.className='dot busy';
      return;
    }
    authBox.style.display='none';
    const s=await res.json();
    meta.textContent='v'+(s.version||'?')+' · seq '+s.seq+' · '+s.subscribers+' subscriber(s)';
    queue.textContent=s.queue;
    dot.className='dot'+(s.queue?' busy':'');
    busy.innerHTML=(s.busy||[]).map(b=>'<div class="row"><span>'+esc(b.tool||'?')+
      '</span><span class="mono">'+(((b.elapsed_ms||0)/1000).toFixed(1))+'s</span></div>').join('')
      ||'<div class="row muted"><span>idle</span><span></span></div>';
    if(!es) connectStream();
  }catch(e){ meta.textContent='bridge unreachable'; dot.className='dot busy'; }
}
authForm.addEventListener('submit',(e)=>{
  e.preventDefault();
  token=authInput.value.trim();
  if(token) sessionStorage.setItem('zs_bridge_token',token);
  authInput.value='';
  connectStream();
  poll();
});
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

    async fn subscribe(&self, since: u64) -> Option<(Vec<Value>, broadcast::Receiver<Value>)> {
        let mut st = self.state.lock().await;
        if st.subscribers >= MAX_SSE_SUBSCRIBERS {
            return None;
        }
        st.subscribers += 1;
        let backlog: Vec<Value> = st
            .recent
            .iter()
            .filter(|f| f.get("seq").and_then(Value::as_u64).unwrap_or(0) > since)
            .cloned()
            .collect();
        Some((backlog, self.tx.subscribe()))
    }

    async fn unsubscribe(&self) {
        let mut st = self.state.lock().await;
        st.subscribers = st.subscribers.saturating_sub(1);
    }
}

pub fn http_origin_allowed(origin: Option<&str>, cfg: &HttpConfig, has_valid_token: bool) -> bool {
    let Some(raw) = origin else {
        return true;
    };
    let candidate = raw.trim().to_ascii_lowercase();
    if candidate.is_empty() {
        return true;
    }
    let same_origin_v4 = format!("http://127.0.0.1:{}", cfg.port);
    let same_origin_lh = format!("http://localhost:{}", cfg.port);
    let same_origin_v6 = format!("http://[::1]:{}", cfg.port);
    if candidate == same_origin_v4 || candidate == same_origin_lh || candidate == same_origin_v6 {
        return true;
    }
    crate::origin_allowed(Some(&candidate), &cfg.extras, &cfg.allowed_ext_ids, has_valid_token)
}

async fn read_line_limited<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    let mut buf = Vec::new();
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            if buf.is_empty() {
                return Ok(None);
            }
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let take = pos + 1;
            if buf.len() + take > max_bytes {
                reader.consume(take);
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "HTTP header line exceeded limit",
                ));
            }
            buf.extend_from_slice(&available[..take]);
            reader.consume(take);
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        let len = available.len();
        if buf.len() + len > max_bytes {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "HTTP header line exceeded limit",
            ));
        }
        buf.extend_from_slice(available);
        reader.consume(len);
    }
}

pub async fn serve_http(hub: Arc<EventHub>, host: &str, cfg: HttpConfig) -> std::io::Result<()> {
    let listener = TcpListener::bind((host, cfg.port)).await?;
    let limiter = Arc::new(Semaphore::new(MAX_HTTP_CONNS));
    loop {
        let (stream, _) = listener.accept().await?;
        let Ok(permit) = Arc::clone(&limiter).try_acquire_owned() else {
            drop(stream);
            continue;
        };
        let hub_clone = Arc::clone(&hub);
        let cfg_clone = cfg.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let _ = handle_http_conn(stream, hub_clone, cfg_clone).await;
        });
    }
}

async fn write_simple_http(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    status: &str,
    content_type: &str,
    body: &[u8],
    cors_origin: Option<&str>,
) -> std::io::Result<()> {
    let cors = match cors_origin {
        Some(o) => format!("Access-Control-Allow-Origin: {o}\r\nVary: Origin\r\n"),
        None => String::new(),
    };
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\n{cors}Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    write_half.write_all(header.as_bytes()).await?;
    if !body.is_empty() {
        write_half.write_all(body).await?;
    }
    Ok(())
}

async fn handle_http_conn(
    stream: TcpStream,
    hub: Arc<EventHub>,
    cfg: HttpConfig,
) -> std::io::Result<()> {
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let Ok(Ok(Some(request_line))) =
        tokio::time::timeout(HTTP_READ_TIMEOUT, read_line_limited(&mut reader, MAX_HEADER_LINE_BYTES)).await
    else {
        return Ok(());
    };

    let mut host_hdr: Option<String> = None;
    let mut origin_hdr: Option<String> = None;
    let mut auth_hdr: Option<String> = None;
    let mut token_hdr: Option<String> = None;
    let mut too_large = false;

    for _ in 0..64 {
        match tokio::time::timeout(HTTP_READ_TIMEOUT, read_line_limited(&mut reader, MAX_HEADER_LINE_BYTES)).await {
            Ok(Ok(Some(line))) => {
                if line == "\r\n" || line == "\n" {
                    break;
                }
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim().to_ascii_lowercase();
                    let val = v.trim().to_string();
                    match key.as_str() {
                        "host" => host_hdr = Some(val),
                        "origin" => origin_hdr = Some(val),
                        "authorization" => auth_hdr = Some(val),
                        "x-snapgent-token" => token_hdr = Some(val),
                        _ => {}
                    }
                }
            }
            Ok(Err(_)) => {
                too_large = true;
                break;
            }
            _ => return Ok(()),
        }
    }
    if too_large {
        let _ = write_simple_http(&mut write_half, "431 Request Header Fields Too Large", "text/plain", b"Header too large\n", None).await;
        return Ok(());
    }

    if !crate::host_allowed(host_hdr.as_deref(), cfg.port) {
        let _ = write_simple_http(&mut write_half, "403 Forbidden", "text/plain", b"Host not allowed.\n", None).await;
        return Ok(());
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");
    if method != "GET" && method != "HEAD" {
        let _ = write_simple_http(&mut write_half, "405 Method Not Allowed", "text/plain", b"", None).await;
        return Ok(());
    }

    let (path, query) = raw_target.split_once('?').unwrap_or((raw_target, ""));
    let candidate_tok = crate::extract_token(query, auth_hdr.as_deref(), token_hdr.as_deref());
    let has_valid_token = !cfg.auth_token.is_empty()
        && candidate_tok
            .as_deref()
            .map(|t| crate::ct_eq(t, &cfg.auth_token))
            .unwrap_or(false);

    let origin_ok = http_origin_allowed(origin_hdr.as_deref(), &cfg, has_valid_token);
    if !origin_ok {
        let _ = write_simple_http(&mut write_half, "403 Forbidden", "text/plain", b"Origin not allowed.\n", None).await;
        return Ok(());
    }
    let cors_origin = origin_hdr
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.contains('\r') && !s.contains('\n'));

    match path {
        "/" => {
            let body = if method == "GET" { INDEX_HTML.as_bytes() } else { b"" };
            write_simple_http(&mut write_half, "200 OK", "text/html; charset=utf-8", body, None).await?;
        }
        "/status" => {
            if !has_valid_token {
                let body = if method == "GET" { br#"{"error":"Unauthorized"}"#.as_slice() } else { b"" };
                write_simple_http(&mut write_half, "401 Unauthorized", "application/json", body, cors_origin).await?;
                return Ok(());
            }
            let mut snap = hub.snapshot().await;
            snap["version"] = json!(BRIDGE_VERSION);
            let encoded = serde_json::to_vec(&snap).unwrap_or_default();
            let body = if method == "GET" { encoded.as_slice() } else { b"" };
            write_simple_http(&mut write_half, "200 OK", "application/json", body, cors_origin).await?;
        }
        "/events" | "/stream" => {
            if !has_valid_token {
                let body = if method == "GET" { br#"{"error":"Unauthorized"}"#.as_slice() } else { b"" };
                write_simple_http(&mut write_half, "401 Unauthorized", "application/json", body, cors_origin).await?;
                return Ok(());
            }
            let since = parse_since(query);
            let Some((backlog, mut rx)) = hub.subscribe(since).await else {
                write_simple_http(&mut write_half, "503 Service Unavailable", "text/plain", b"Too many subscribers.\n", cors_origin).await?;
                return Ok(());
            };
            let cors = match cors_origin {
                Some(o) => format!("Access-Control-Allow-Origin: {o}\r\nVary: Origin\r\n"),
                None => String::new(),
            };
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n{cors}Cache-Control: no-cache\r\nConnection: keep-alive\r\nX-Accel-Buffering: no\r\n\r\n: connected\n\n"
            );
            write_half.write_all(header.as_bytes()).await?;
            write_half.flush().await?;

            let res = stream_sse(&mut write_half, backlog, &mut rx).await;
            hub.unsubscribe().await;
            let _ = res;
        }
        _ => {
            write_simple_http(&mut write_half, "404 Not Found", "text/plain", b"", None).await?;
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
