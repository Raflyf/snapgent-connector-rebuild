// SPDX-License-Identifier: GPL-3.0-or-later
import type { BridgeStatusPayload } from "./types/protocol";

const SUPPORTED_HOSTS: readonly string[] = [
  "chat.deepseek.com",
  "deepseek.com",
  "chatgpt.com",
  "chat.openai.com",
  "claude.ai",
  "gemini.google.com",
  "www.kimi.ai",
  "kimi.ai",
  "chat.z.ai",
  "chat.qwen.ai",
  "coder.qwen.ai",
  "arena.ai",
  "www.meta.ai",
  "meta.ai",
  "ptero.pro",
  "grok.com",
  "chat.mistral.ai",
  "www.perplexity.ai",
  "perplexity.ai",
  "copilot.microsoft.com",
  "copilot.com",
  "poe.com",
  "duck.ai",
  "huggingface.co",
  "openrouter.ai",
  "aistudio.google.com",
  "t3.chat",
];

const DEFAULT_AI_URL = "https://gemini.google.com/app";
const LIVE_VIEW_URL = "http://127.0.0.1:17614/";

const SERVER_META: Record<string, { title: string; role: string }> = {
  vscode: { title: "IDE Workspace", role: "Antigravity / VS Code / Cursor / JetBrains" },
  claude: { title: "Claude Code", role: "CLI agent harness (MCP server)" },
  codex: { title: "Codex CLI", role: "CLI agent harness (MCP server)" },
  figcraft: { title: "FigCraft", role: "Design & canvas automation" },
  rea: { title: "REA", role: "Reverse engineering suite" },
  word: { title: "Word", role: "DOCX document server" },
  agx: { title: "agx (Gemini Web)", role: "Headless Gemini Web relay (4 Neon / 4 Hydrogen)" },
  roblox: { title: "Roblox Studio", role: "Live place datamodel" },
};

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function makeSvgIcon(id: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  };

  if (id === "vscode") {
    add("polyline", { points: "16 18 22 12 16 6" });
    add("polyline", { points: "8 6 2 12 8 18" });
  } else if (id === "figcraft") {
    add("rect", { x: "3", y: "3", width: "7", height: "7", rx: "1.5" });
    add("rect", { x: "14", y: "14", width: "7", height: "7", rx: "1.5" });
    add("path", { d: "M10 6.5h4a2 2 0 0 1 2 2v5.5" });
  } else if (id === "rea") {
    add("rect", { x: "6", y: "6", width: "12", height: "12", rx: "2" });
    add("path", { d: "M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" });
  } else if (id === "word") {
    add("path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" });
    add("polyline", { points: "14 2 14 8 20 8" });
    add("line", { x1: "8", y1: "13", x2: "16", y2: "13" });
    add("line", { x1: "8", y1: "17", x2: "13", y2: "17" });
  } else if (id === "roblox") {
    add("polygon", { points: "12 2 21 7 21 17 12 22 3 17 3 7 12 2" });
    add("polyline", { points: "3 7 12 12 21 7" });
    add("line", { x1: "12", y1: "12", x2: "12", y2: "22" });
  } else {
    add("circle", { cx: "12", cy: "12", r: "8" });
    add("line", { x1: "12", y1: "8", x2: "12", y2: "16" });
    add("line", { x1: "8", y1: "12", x2: "16", y2: "12" });
  }
  return svg;
}

function renderEmpty(container: HTMLElement, connected: boolean, authRequired = false, hasToken = true): void {
  container.textContent = "";
  const note = document.createElement("div");
  note.className = "empty-note";
  if (connected) {
    note.textContent = "No MCP servers configured in config.json.";
  } else if (authRequired && !hasToken) {
    note.append("Paste ");
    const code = document.createElement("code");
    code.textContent = "auth_token";
    note.append(code, " from config.json below to connect.");
  } else if (authRequired && hasToken) {
    note.append("Auth rejected or bridge offline — check ");
    const code = document.createElement("code");
    code.textContent = "auth_token";
    note.append(code, " in config.json.");
  } else {
    note.append("Local bridge offline — run ");
    const code = document.createElement("code");
    code.textContent = "start.bat";
    note.append(code, " to connect your tools.");
  }
  container.appendChild(note);
}

let authEditorForced = false;

function render(s: BridgeStatusPayload): void {
  const pill = byId<HTMLDivElement>("pill");
  const state = byId<HTMLSpanElement>("state");
  const toolsNum = byId<HTMLSpanElement>("tools-num");
  const toolsUnit = byId<HTMLSpanElement>("tools-unit");
  const summary = byId<HTMLSpanElement>("srv-summary");
  const segBar = byId<HTMLDivElement>("seg-bar");
  const servers = byId<HTMLDivElement>("servers");
  const extVerEl = byId<HTMLSpanElement>("ext-ver");
  const bridgeVerEl = byId<HTMLSpanElement>("bridge-ver");
  if (!pill || !state || !toolsNum || !toolsUnit || !summary || !segBar || !servers || !extVerEl || !bridgeVerEl) return;

  const list = s.servers || [];
  const up = list.filter((x) => x.alive).length;
  const mcpOk = s.connected && (s.mcpAlive || up > 0 || (s.tools || 0) > 0);
  const studioOff = mcpOk && s.studio === false;
  const allUp = list.length > 0 && up === list.length;
  const ok = mcpOk && !studioOff;

  const tone = !s.connected
    ? s.authRequired && !s.hasToken
      ? "warn"
      : "bad"
    : ok && allUp
      ? "ok"
      : ok
        ? "ok"
        : "warn";
  pill.className = `pill ${tone}`;
  state.textContent = s.connected
    ? ok
      ? "Connected"
      : studioOff
        ? "No Studio"
        : "Waiting"
    : s.authRequired && !s.hasToken
      ? "Token required"
      : s.authRequired && s.hasToken
        ? "Auth check"
        : "Offline";

  const authCard = byId<HTMLElement>("auth-card");
  if (authCard) {
    const showAuth = !s.connected && (!!s.authRequired || !s.hasToken || authEditorForced) || authEditorForced;
    authCard.hidden = !showAuth;
    authCard.classList.toggle("ok", !!s.connected);
  }

  const extVer = chrome.runtime.getManifest().version;
  extVerEl.textContent = `v${extVer}`;
  bridgeVerEl.textContent = !s.connected
    ? "bridge offline"
    : s.bridgeVersion
      ? `bridge v${s.bridgeVersion}`
      : "bridge connected";

  toolsNum.textContent = s.connected ? String(s.tools || 0) : "0";
  toolsUnit.textContent = s.connected ? "tools ready" : "bridge offline";
  summary.textContent = s.connected && list.length > 0 ? `${up}/${list.length} active` : "0/0 active";

  const sorted = [...list].sort((a, b) => {
    if (a.id === "vscode") return -1;
    if (b.id === "vscode") return 1;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  segBar.textContent = "";
  if (!s.connected || sorted.length === 0) {
    const seg = document.createElement("span");
    seg.className = s.connected ? "seg" : "seg down";
    segBar.appendChild(seg);
  } else {
    for (const srv of sorted) {
      const seg = document.createElement("span");
      seg.className = `seg ${srv.alive ? "up" : "down"}`;
      seg.title = `${srv.id}: ${srv.alive ? `${srv.tools} tools` : "offline"}`;
      segBar.appendChild(seg);
    }
  }

  if (!s.connected || sorted.length === 0) {
    renderEmpty(servers, s.connected, !!s.authRequired, s.hasToken !== false);
    return;
  }

  servers.textContent = "";
  for (const srv of sorted) {
    const meta = SERVER_META[srv.id];
    const row = document.createElement("div");
    row.className = `server-row${srv.id === "vscode" ? " is-primary" : ""}${srv.alive ? "" : " is-down"}`;

    const left = document.createElement("div");
    left.className = "srv-left";

    const icBox = document.createElement("div");
    icBox.className = "srv-badge-ic";
    icBox.appendChild(makeSvgIcon(srv.id));

    const pin = document.createElement("span");
    pin.className = `srv-status-pin ${srv.alive ? "up" : "down"}`;
    icBox.appendChild(pin);

    const copy = document.createElement("div");
    copy.className = "srv-copy";

    const name = document.createElement("span");
    name.className = "srv-name";
    name.textContent = meta ? meta.title : srv.id;

    const role = document.createElement("span");
    role.className = "srv-role";
    role.textContent = meta ? meta.role : `MCP server · ${srv.id}`;

    copy.append(name, role);
    left.append(icBox, copy);

    const badge = document.createElement("span");
    badge.className = `srv-count${srv.alive ? "" : " down"}`;
    badge.textContent = srv.alive ? `${srv.tools} tools` : "offline";

    row.append(left, badge);
    servers.appendChild(row);
  }
}

function refresh(): void {
  chrome.runtime.sendMessage({ type: "status" }, (s?: BridgeStatusPayload) => {
    if (s) render(s);
  });
}

function setBtnLabel(btn: HTMLButtonElement, text: string): void {
  const span = btn.querySelector("span");
  if (span) span.textContent = text;
  else btn.textContent = text;
}

byId<HTMLButtonElement>("reconnect")?.addEventListener("click", (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  setBtnLabel(btn, "Connecting…");
  chrome.runtime.sendMessage({ type: "reconnect" }, () => {
    setTimeout(() => {
      setBtnLabel(btn, "Reconnect");
      refresh();
    }, 550);
  });
});

byId<HTMLButtonElement>("restart")?.addEventListener("click", (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  setBtnLabel(btn, "Restarting…");
  chrome.runtime.sendMessage({ type: "restart_mcp" }, () => {
    setBtnLabel(btn, "Restart");
    setTimeout(refresh, 600);
  });
});

byId<HTMLButtonElement>("resume")?.addEventListener("click", (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  setBtnLabel(btn, "Resuming…");
  chrome.tabs.query({}, (tabs) => {
    const active = tabs.find(
      (t) => t.active && t.url && SUPPORTED_HOSTS.some((h) => t.url!.includes(h))
    );
    const target =
      active || tabs.find((t) => t.url && SUPPORTED_HOSTS.some((h) => t.url!.includes(h)));
    if (!target || target.id === undefined) {
      setBtnLabel(btn, "Resume");
      return;
    }
    chrome.tabs.sendMessage(target.id, { type: "zs-resume", force: true }, (r?: { ok?: boolean }) => {
      setBtnLabel(btn, r && r.ok ? "Resumed" : "Resume");
      setTimeout(() => {
        setBtnLabel(btn, "Resume");
      }, 1500);
    });
  });
});

byId<HTMLButtonElement>("settings")?.addEventListener("click", () => {
  chrome.tabs.query({}, (tabs) => {
    const active = tabs.find(
      (t) => t.active && t.url && SUPPORTED_HOSTS.some((h) => t.url!.includes(h))
    );
    const target =
      active || tabs.find((t) => t.url && SUPPORTED_HOSTS.some((h) => t.url!.includes(h)));
    if (target && target.id !== undefined) {
      chrome.tabs.sendMessage(target.id, { type: "zs-open-menu" });
      chrome.tabs.update(target.id, { active: true });
    } else {
      chrome.tabs.create({ url: DEFAULT_AI_URL });
    }
  });
});

function saveAuthToken(): void {
  const input = byId<HTMLInputElement>("auth-input");
  const btn = byId<HTMLButtonElement>("auth-save");
  if (!input || !btn) return;
  const token = input.value.trim();
  btn.textContent = "Saving…";
  chrome.runtime.sendMessage({ type: "set_auth_token", token }, () => {
    input.value = "";
    authEditorForced = false;
    btn.textContent = "Save";
    setTimeout(refresh, 300);
  });
}

byId<HTMLButtonElement>("auth-save")?.addEventListener("click", saveAuthToken);
byId<HTMLInputElement>("auth-input")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") saveAuthToken();
});
byId<HTMLButtonElement>("auth-toggle")?.addEventListener("click", () => {
  authEditorForced = !authEditorForced;
  refresh();
});

byId<HTMLButtonElement>("liveview")?.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "get_auth_token" }, (res?: { token?: string }) => {
    const tok = res && res.token ? `#token=${encodeURIComponent(res.token)}` : "";
    chrome.tabs.create({ url: `${LIVE_VIEW_URL}${tok}` });
  });
});

chrome.runtime.onMessage.addListener((msg: { type?: string } & BridgeStatusPayload) => {
  if (msg && msg.type === "zs-status") render(msg);
});

refresh();
setInterval(refresh, 2000);
