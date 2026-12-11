// SPDX-License-Identifier: GPL-3.0-or-later
// core/generic-provider.ts - shared adaptive DOM adapter for standard web AI chat UIs.
// Classic MV3 script loaded before providers/*.js when a provider delegates to ZSGenericProvider.create(cfg).
var ZSGenericProvider: Record<string, any> = (() => {
  "use strict";

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const BLOCK_TAGS = /^(ADDRESS|ARTICLE|BLOCKQUOTE|DIV|H1|H2|H3|H4|H5|H6|LI|P|PRE|SECTION)$/;

  function create(cfg: Record<string, any>): ZSProviderAPI {
    let diag: DiagFn = () => {};
    let lockedEditor: any = null;
    let sampledItem: any = null;
    let sampledLen = 0;
    let grewAt = 0;
    const ids = new WeakMap();
    let nextId = 0;

    const S = {
      user: cfg.user,
      assistant: cfg.assistant,
      editor: cfg.editor || 'div[contenteditable="true"][role="textbox"],textarea[placeholder*="Ask" i],textarea[placeholder*="Message" i],textarea',
      send: cfg.send || 'button[type="submit"],button[aria-label*="Send" i],button[aria-label*="Submit" i],button[aria-label*="Ask" i]',
      stop: cfg.stop || 'button[aria-label*="Stop" i],button[aria-label*="Cancel" i]',
      errors: cfg.errors || '[role="alert"],[data-testid*="error"],[class*="error-message"]',
      captcha: cfg.captcha || 'iframe[src*="challenges.cloudflare.com"],iframe[src*="hcaptcha.com"],iframe[src*="recaptcha"],.cf-turnstile,.h-captcha,.g-recaptcha',
    };

    const timings = cfg.timings || {
      GEN_IDLE_MS: 2000,
      REASON_IDLE_MS: 15000,
      WARMUP_MS: 60000,
      REASON_NOREPLY_MS: 120000,
      STABLE_MS: 10000,
      RESPONSE_TIMEOUT_MS: 300000,
    };

    const visible = (el: any) => !!el && el.isConnected && el.getClientRects().length > 0;
    const excluded = (el: any) => !el.closest("#zs-root");
    const isEnabledBtn = (b: any) =>
      !!b && visible(b) && excluded(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true";

    const isUserItem = (item: any) => !!item && item.matches(S.user);
    const isAssistantItem = (item: any) => !!item && item.matches(S.assistant) && !isUserItem(item);
    const allItems = () => [...document.querySelectorAll(`${S.user},${S.assistant}`)].filter(excluded);
    const assistantItems = () => allItems().filter(isAssistantItem);
    const assistantCount = () => assistantItems().length;
    const userCount = () => allItems().filter(isUserItem).length;
    const lastAssistant = () => {
      const items = assistantItems();
      return items.length ? items[items.length - 1] : null;
    };

    function getEditor() {
      if (visible(lockedEditor) && excluded(lockedEditor)) return lockedEditor;
      for (const editor of document.querySelectorAll(S.editor)) {
        if (excluded(editor) && visible(editor)) return editor;
      }
      return null;
    }

    const editorText = () => {
      const editor = getEditor();
      return editor ? ("value" in editor ? editor.value : editor.innerText || editor.textContent || "") : "";
    };

    const chatIsEmpty = () => allItems().length === 0;
    const isFreshChat = () => chatIsEmpty() && !!getEditor();

    const composerFrame = () => {
      const editor = getEditor();
      if (!editor) return null;
      const f = editor.closest("form");
      if (f) return f;
      let cur: any = editor.parentElement;
      for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
        if (cur.querySelector("button")) return cur;
        cur = cur.parentElement;
      }
      return editor.parentElement;
    };
    const barAnchor = () => composerFrame();

    function textWithout(root: any, excludeSel?: string) {
      if (!root) return "";
      const skip = [".zs-chip", excludeSel].filter(Boolean).join(",");
      let text = "";
      const walk = (node: any) => {
        if (node.nodeType === Node.TEXT_NODE) {
          text += node.nodeValue || "";
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || (skip && node.matches(skip))) return;
        if (node.tagName === "BR") {
          text += "\n";
          return;
        }
        const block = BLOCK_TAGS.test(node.tagName);
        if (block && text && !text.endsWith("\n")) text += "\n";
        for (const child of node.childNodes) walk(child);
        if (block && !text.endsWith("\n")) text += "\n";
      };
      walk(root);
      return text;
    }

    const itemText = (item: any) => textWithout(item);
    const classifyText = (item: any, excludeSel?: string) => textWithout(item, excludeSel);
    const streamText = (item: any) => textWithout(item);
    const streamLen = (item?: any) => streamText(item === undefined ? lastAssistant() : item).length;

    const lastAssistantId = () => {
      const item = lastAssistant();
      if (!item) return null;
      const id = item.getAttribute("data-message-id") || item.getAttribute("data-messageid") || item.id;
      if (id) return id;
      if (!ids.has(item)) ids.set(item, ++nextId);
      return ids.get(item);
    };

    function sampleStream() {
      const item = lastAssistant();
      const length = streamLen(item);
      const now = Date.now();
      if (item !== sampledItem || length < sampledLen - 400) {
        sampledItem = item;
        sampledLen = length;
        grewAt = now;
      } else if (length > sampledLen) {
        sampledLen = length;
        grewAt = now;
      }
    }

    const scopeRoot = () => composerFrame() || document;
    const buttons = () =>
      [...scopeRoot().querySelectorAll("button,[role='button']")].filter(
        (button) => excluded(button) && visible(button)
      );

    const buttonLabel = (button: any) => [
      button.getAttribute("aria-label"),
      button.getAttribute("title"),
      button.getAttribute("data-testid"),
      button.textContent,
      ...[...button.querySelectorAll("[aria-label]")].map((el: any) => el.getAttribute("aria-label")),
    ].filter(Boolean).join(" ");

    const stopButton = () =>
      buttons().find(
        (button) =>
          isEnabledBtn(button) &&
          (button.matches(S.stop) || /\b(stop|cancel|halt)\b/i.test(buttonLabel(button)))
      ) || null;

    const sendButton = () => {
      const candidates = buttons();
      return (
        candidates.find((button) => button.matches(S.send)) ||
        candidates.find((button) => /\b(send|submit|ask)\b/i.test(buttonLabel(button))) ||
        null
      );
    };

    const isHardGenerating = () => !!stopButton();
    const isGenerating = () => {
      sampleStream();
      return isHardGenerating() || (sampledLen > 0 && Date.now() - grewAt < timings.GEN_IDLE_MS);
    };
    const isBusyNow = isGenerating;

    function snapshot() {
      return { th: 0, rp: streamLen() };
    }

    function readAssistant() {
      const item = lastAssistant();
      return {
        present: !!item,
        reply: item ? streamText(item).trim() : "",
        thinking: "",
        item,
      };
    }

    async function waitFor(predicate: () => boolean, timeout: number) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (predicate()) return true;
        await sleep(120);
      }
      return false;
    }

    function setInputLock(on: boolean) {
      const editor = on ? getEditor() : (lockedEditor || getEditor());
      lockedEditor = on ? editor : null;
      if (!editor) return;
      if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
        if (on) editor.setAttribute("readonly", "");
        else editor.removeAttribute("readonly");
      } else {
        editor.setAttribute("contenteditable", on ? "false" : "true");
      }
    }

    function writeText(editor: any, text: string) {
      if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
        editor.removeAttribute("readonly");
        const prototype = editor instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
        if (setter) setter.call(editor, text);
        else editor.value = text;
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text,
        }));
        if (lockedEditor === editor) editor.setAttribute("readonly", "");
        return;
      }
      editor.focus();
      editor.setAttribute("contenteditable", "true");
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const inserted = document.execCommand("insertText", false, text);
      if (!inserted || editorText().trim() !== text.trim()) {
        editor.textContent = text;
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: text,
        }));
      }
      if (lockedEditor === editor) editor.setAttribute("contenteditable", "false");
    }

    async function typeAndSend(text: string) {
      const editor = getEditor();
      if (!editor) throw new Error(`${cfg.displayName} input box not found`);
      const beforeUsers = userCount();
      writeText(editor, text);
      const ready = await waitFor(() => isEnabledBtn(sendButton()), 10000);
      const button = sendButton();
      if (ready && isEnabledBtn(button)) {
        button.click();
      } else if (!isHardGenerating()) {
        const o = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        editor.dispatchEvent(new KeyboardEvent("keydown", o));
        editor.dispatchEvent(new KeyboardEvent("keyup", o));
      } else {
        throw new Error(`${cfg.displayName} send button did not become available`);
      }
      const sent = await waitFor(
        () => editorText().trim() === "" || userCount() > beforeUsers || isHardGenerating(),
        5000
      );
      if (!sent) throw new Error(`${cfg.displayName} did not confirm the message was sent`);
    }

    function stopGeneration() {
      const button = stopButton();
      if (button) button.click();
    }

    const enforceComposer = () => ({ ready: !!getEditor() });
    async function ensureComposerReady(reason: string) {
      const ready = !!getEditor();
      diag("mode_ready", { reason, provider: cfg.id, ready });
      return { ready };
    }

    function captchaPresent() {
      for (const el of document.querySelectorAll(S.captcha)) {
        if (visible(el) && excluded(el)) return true;
      }
      return false;
    }

    const modalSel = '[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog[open],[class*="Modal_"],[class*="modal-overlay" i],[class*="ModalOverlay"]' + (cfg.modal ? "," + cfg.modal : "");
    function overlayBlocking() {
      for (const el of document.querySelectorAll(modalSel)) {
        if (!excluded(el) || el.contains(getEditor())) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 120 && r.height > 80 && r.top < innerHeight && r.bottom > 0) return true;
      }
      return false;
    }

    function scanError() {
      for (const el of document.querySelectorAll(S.errors)) {
        if (!visible(el) || !excluded(el) || el.closest(`${S.user},${S.assistant}`)) continue;
        const text = (el.innerText || el.textContent || "").trim();
        if (text.length > 8 && text.length < 600) return text.slice(0, 240);
      }
      if (!getEditor() && document.querySelector('a[href*="login"],a[href*="signin"],a[href*="sign-in"]')) {
        return cfg.signInNotice || `Sign in to ${cfg.displayName} to start a chat.`;
      }
      return getEditor() ? null : `The ${cfg.displayName} input box is not available.`;
    }

    const isTooLongMsg = (text: string) => /conversation.{0,30}(too long|limit)|context.{0,20}limit/i.test(text);
    const isBusyMsg = (text: string) => /try again later|temporarily unavailable|rate limit|too many requests/i.test(text);
    const turnHalted = () => false;
    const findContinueBtn = () => null;
    const clickContinueBtn = () => false;

    const freshSet = new Set(cfg.freshPaths || ["/", "/chat", "/new"]);
    const conversationKey = () =>
      freshSet.has(location.pathname) && !location.search.includes("chatID=")
        ? ""
        : `${cfg.id}:${location.pathname}${location.search}`;

    function installSendHooks(handlers: any) {
      document.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
        const editor = getEditor();
        if (!editor || !(editor === event.target || editor.contains(event.target)) ||
            !editorText().trim() || handlers.isBlocked()) return;
        if (!handlers.isStarted()) {
          if (chatIsEmpty()) handlers.onBlockedAttempt();
          return;
        }
        handlers.onUserMessage(assistantCount());
      }, true);

      document.addEventListener("click", (event) => {
        const target = event.target as HTMLElement | null;
        const button = target && target.closest ? target.closest("button,[role='button']") : null;
        if (!button || !getEditor()) return;
        if (stopButton() === button) {
          handlers.onNativeStop();
          return;
        }
        if (sendButton() !== button || !isEnabledBtn(button) || handlers.isBlocked()) return;
        if (!handlers.isStarted()) {
          if (chatIsEmpty()) handlers.onBlockedAttempt();
          return;
        }
        handlers.onUserMessage(assistantCount());
      }, true);
    }

    const commandShape = /"(?:command|tool)"\s*:\s*"|###\s*(?:lua|mcp_tool)/i;
    function findToolBlockSpot(item: any) {
      let found: any = null;
      item.querySelectorAll("pre,code,p,li").forEach((el: any) => {
        if (el.closest(".zs-chip, .zs-tool-hide")) return;
        const text = (el.textContent || "").trim();
        if (text && commandShape.test(text)) {
          el.classList.add("zs-tool-hide");
          found = found || { parent: el.parentElement, ref: el };
        }
      });
      return found;
    }

    return {
      id: cfg.id,
      displayName: cfg.displayName,
      sendRetryLimit: cfg.sendRetryLimit ?? 1,
      supportsVision: !!cfg.supportsVision,
      timings,
      chipAtItemLevel: true,
      reliableCounts: true,
      init({ diag: d }: ProviderInitOpts = {}) { if (d) diag = d; },
      allItems, isUserItem, isAssistantItem, itemText, classifyText,
      assistantCount, userCount, lastAssistant, lastAssistantId, readAssistant,
      streamLen, snapshot,
      getEditor, editorText, chatIsEmpty, isFreshChat, composerFrame, barAnchor,
      setInputLock, typeAndSend, stopGeneration,
      isGenerating, isBusyNow, isHardGenerating,
      enforceComposer, ensureComposerReady, captchaPresent, overlayBlocking,
      turnHalted, findContinueBtn, clickContinueBtn,
      scanError, isTooLongMsg, isBusyMsg,
      attachImages: () => false,
      clearAttachments: () => {},
      conversationKey, installSendHooks, findToolBlockSpot,
    };
  }

  return { create };
})();
