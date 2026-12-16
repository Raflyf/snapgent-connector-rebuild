import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadClassicScript(relPath, globalName) {
  const code = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const ctx = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakMap,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
  });
  vm.runInContext(code, ctx, { filename: relPath });
  return ctx[globalName];
}

const ZSParse = loadClassicScript("dist/core/parser.js", "ZSParse");
const ZSGuard = loadClassicScript("dist/core/guard.js", "ZSGuard");

test("ZSParse parses MCP_TOOL JSON blocks and standalone command JSON", () => {
  const wrapped = [
    "Sure, checking files.",
    "###MCP_TOOL###",
    '{"command":"read_file","params":{"path":"README.md"}}',
    "###END_MCP_TOOL###",
  ].join("\n");
  const calls = ZSParse.parseToolCalls(wrapped);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tool, "read_file");
  assert.deepEqual(calls[0].arguments, { path: "README.md" });

  const inline = 'Running: ```json\n{"tool":"list_dir","arguments":{"path":"src"}}\n```';
  const calls2 = ZSParse.parseToolCalls(inline);
  assert.equal(calls2.length, 1);
  assert.equal(calls2[0].tool, "list_dir");
  assert.deepEqual(calls2[0].arguments, { path: "src" });
});

test("ZSParse handles LUA blocks, datamodel tags, and Copy chrome stripping", () => {
  const lua = "###LUA:Server###\nCopy print('hello')\n###END_LUA###";
  const calls = ZSParse.parseToolCalls(lua);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tool, "execute_luau");
  assert.equal(calls[0].arguments.datamodel_type, "Server");
  assert.equal(calls[0].arguments.code, "print('hello')");
});

test("ZSParse string-aware brace matching ignores braces inside code strings", () => {
  const txt = '{"command":"write_file","params":{"path":"a.js","content":"function f() { return { ok: true }; }"}} trailing text';
  const calls = ZSParse.parseToolCalls(txt);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tool, "write_file");
  assert.equal(calls[0].arguments.content, "function f() { return { ok: true }; }");
});

test("ZSParse detects streaming open tool blocks and DSML markers", () => {
  assert.equal(ZSParse.hasOpenToolBlock("###MCP_TOOL###\n{\"command\":\"read_file\"}"), true);
  assert.equal(ZSParse.hasOpenToolBlock("###LUA###\nprint(1)"), true);
  assert.equal(ZSParse.hasOpenToolBlock('{"command":"edit_file","params":{"path":"x"'), true);
  assert.equal(ZSParse.hasOpenToolBlock('{"command":"list_dir"}'), false);

  const dsml = '<|DSML|>tool_calls>\n<|DSML|>invoke name="read_file">';
  assert.equal(ZSParse.DSML_RE.test(dsml), true);
  assert.equal(ZSParse.hasCommandShape(dsml), true);
  assert.equal(ZSParse.hasToolSignature(dsml), false);
});

test("ZSParse salvages cut-off trailing closing braces conservatively", () => {
  const cut = '{"command":"read_file","params":{"path":"Cargo.toml"';
  const salvaged = ZSParse.salvageCutOff(cut);
  assert.ok(salvaged);
  assert.equal(salvaged.tool, "read_file");
  assert.deepEqual(salvaged.arguments, { path: "Cargo.toml" });

  // Cut mid-string must NOT be salvaged
  const midString = '{"command":"write_file","params":{"content":"partial';
  assert.equal(ZSParse.salvageCutOff(midString), null);
});

test("ZSParse identifies injected feedback shapes and extracts tool names", () => {
  assert.equal(ZSParse.isInjectedFeedback("Output of 'list_dir':\nCargo.toml"), true);
  assert.equal(ZSParse.isInjectedFeedback("ERROR: missing path"), true);
  assert.equal(ZSParse.isInjectedFeedback("(System note: retry)"), true);
  assert.equal(ZSParse.isInjectedFeedback("Normal assistant reply"), false);
  assert.equal(ZSParse.toolNameFromText('{"command":"git_status'), "git_status");
});

test("ZSGuard retry policy allows retry only when frame was never sent", () => {
  assert.equal(ZSGuard.mayRetryAfterDisconnect({ kind: "disconnected", sent: false }), true);
  assert.equal(ZSGuard.mayRetryAfterDisconnect({ kind: "disconnected", sent: true }), false);
  assert.equal(ZSGuard.mayRetryAfterDisconnect({ kind: "disconnected" }), false);
  assert.match(ZSGuard.inFlightFailure("write_file"), /write_file/);
});

test("ZSGuard holdUntilScrollLapses waits until unsuppressed and honors stop", async () => {
  let tick = 0;
  const ok = await ZSGuard.holdUntilScrollLapses({
    isSuppressed: () => tick < 3,
    isStopped: () => false,
    now: () => tick * 100,
    sleep: async () => { tick += 1; },
    pollMs: 10,
    capMs: 1000,
  });
  assert.equal(ok, true);
  assert.equal(tick, 3);

  const aborted = await ZSGuard.holdUntilScrollLapses({
    isSuppressed: () => true,
    isStopped: () => true,
    now: () => 0,
    sleep: async () => {},
  });
  assert.equal(aborted, false);
});

test("ZSGuard scroll tracker isolates per-element positions and call memory deduplicates canonically", () => {
  const tracker = ZSGuard.createScrollTracker(20);
  assert.equal(tracker.observe("sidebar", 900), false);
  assert.equal(tracker.observe("transcript", 400), false);
  assert.equal(tracker.observe("transcript", 450), false);
  assert.equal(tracker.observe("transcript", 410), true);
  tracker.forget("sidebar");
  assert.equal(tracker.size(), 1);

  const mem = ZSGuard.createCallMemory({ limit: 4 });
  mem.remember("turn-1", { tool: "edit_file", arguments: { b: 2, a: 1 } });
  assert.equal(mem.has("turn-1", { tool: "edit_file", arguments: { a: 1, b: 2 } }), true);
  assert.equal(mem.has("turn-2", { tool: "edit_file", arguments: { a: 1, b: 2 } }), false);
});

test("ZSGuard formatRunStats formats args, token estimates, and durations", () => {
  const out = ZSGuard.formatRunStats({
    arg: "path: src",
    inChars: 400,
    chars: 4800,
    ms: 1420,
  });
  assert.equal(out, "path: src · in ~100 tok · out ~1.2k tok · 1.4s");
});

test("ZSGenericProvider registers Mistral and all 8 new providers with valid ZSProviderAPI contracts", () => {
  const genericCode = fs.readFileSync(path.join(ROOT, "dist/core/generic-provider.js"), "utf8");
  const parseCode = fs.readFileSync(path.join(ROOT, "dist/core/parser.js"), "utf8");
  const providerFiles = [
    ["dist/providers/mistral.js", "mistral", "Mistral"],
    ["dist/providers/perplexity.js", "perplexity", "Perplexity"],
    ["dist/providers/copilot.js", "copilot", "Copilot"],
    ["dist/providers/poe.js", "poe", "Poe"],
    ["dist/providers/duckai.js", "duckai", "Duck.ai"],
    ["dist/providers/huggingface.js", "huggingface", "HuggingChat"],
    ["dist/providers/openrouter.js", "openrouter", "OpenRouter"],
    ["dist/providers/aistudio.js", "aistudio", "AI Studio"],
    ["dist/providers/t3chat.js", "t3chat", "T3 Chat"],
  ];

  const requiredFns = [
    "allItems",
    "isUserItem",
    "isAssistantItem",
    "itemText",
    "classifyText",
    "lastAssistant",
    "readAssistant",
    "getEditor",
    "editorText",
    "chatIsEmpty",
    "isFreshChat",
    "typeAndSend",
    "stopGeneration",
    "isGenerating",
    "isBusyNow",
    "captchaPresent",
    "scanError",
    "conversationKey",
    "installSendHooks",
    "findToolBlockSpot",
  ];

  for (const [relPath, expectedId, expectedName] of providerFiles) {
    const ctx = vm.createContext({
      console,
      setTimeout,
      clearTimeout,
      Date,
      Math,
      JSON,
      Map,
      Set,
      WeakMap,
      RegExp,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
      HTMLTextAreaElement: function HTMLTextAreaElement() {},
      HTMLInputElement: function HTMLInputElement() {},
      location: { hostname: "example.test", pathname: "/chat/abc-123", search: "" },
      document: { querySelector: () => null, querySelectorAll: () => [] },
      window: {},
    });
    vm.runInContext(parseCode, ctx, { filename: "dist/core/parser.js" });
    vm.runInContext(genericCode, ctx, { filename: "dist/core/generic-provider.js" });
    const providerCode = fs.readFileSync(path.join(ROOT, relPath), "utf8");
    vm.runInContext(providerCode, ctx, { filename: relPath });

    const p = ctx.ZSProvider;
    assert.ok(p, `${relPath} should define ZSProvider`);
    assert.equal(p.id, expectedId);
    assert.equal(p.displayName, expectedName);
    for (const fn of requiredFns) {
      assert.equal(typeof p[fn], "function", `${expectedId}.${fn} must be a function`);
    }
    assert.equal(p.conversationKey(), `${expectedId}:/chat/abc-123`);
    assert.equal(p.isFreshChat(), false);
    assert.equal(p.scanError(), `The ${expectedName} input box is not available.`);
    const fakeItem = {
      nodeType: 1,
      tagName: "DIV",
      matches: () => false,
      childNodes: [
        { nodeType: 1, tagName: "P", matches: () => false, childNodes: [{ nodeType: 3, nodeValue: "Line 1" }] },
        { nodeType: 1, tagName: "P", matches: () => false, childNodes: [{ nodeType: 3, nodeValue: "Line 2" }] },
      ],
    };
    assert.equal(p.classifyText(fakeItem).trim(), "Line 1\nLine 2");
  }
});

test("ZS.buildSystemPrompt loads harness rules, workspace info, connected MCPs, and deduplicated skills", () => {
  const ZS = loadClassicScript("dist/core/config.js", "ZS");
  const out = ZS.buildSystemPrompt({
    siteName: "Gemini",
    targetServer: "vscode",
    targetName: "VS Code",
    workspaceInfo: { name: "proj", path: "D:/code/project/proj", is_git_repository: true },
    globalRules: "GLOBAL_RULE_LINE",
    workspaceRules: "WS_RULE_LINE",
    skills: [{ name: "git-commit", description: "ws override desc", path: ".snapgent/skills/git-commit/SKILL.md" }],
    globalSkills: [
      { name: "git-commit", description: "global ignored dup", path: "~/.gemini/config/skills/git-commit/SKILL.md" },
      { name: "gemini-web", description: "Gemini Web selector", path: "~/.gemini/config/plugins/agx-relay/skills/gemini-web/SKILL.md" },
      { name: "rust-skills", description: "Rust rules", path: "~/.gemini/config/skills/rust-skills/SKILL.md" },
    ],
    connectedServers: [
      { id: "vscode", tools: 28, alive: true },
      { id: "word", tools: 54, alive: true },
      { id: "agx", tools: 9, alive: true },
    ],
    customPrompt: "User note",
  });
  assert.match(out, /D:\/code\/project\/proj \(git repo: yes\)/);
  assert.match(out, /GLOBAL_RULE_LINE/);
  assert.match(out, /WS_RULE_LINE/);
  assert.match(out, /ws override desc/);
  assert.doesNotMatch(out, /global ignored dup/);
  assert.match(out, /rust-skills: Rust rules/);
  assert.match(out, /gemini-web: Gemini Web selector \(~\/\.gemini\/config\/plugins\/agx-relay\/skills\/gemini-web\/SKILL\.md\)/);
  assert.match(out, /vscode \(28 tools\), word \(54 tools\), agx \(9 tools\)/);
  assert.match(out, /agx_relay_chat/);
  assert.match(out, /call `list_commands` with server "vscode"/);
  assert.match(out, /User's Custom prompt:\nUser note/);
});
