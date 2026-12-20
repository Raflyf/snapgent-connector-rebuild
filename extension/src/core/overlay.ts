// SPDX-License-Identifier: GPL-3.0-or-later
// core/overlay.ts - floating/inline status bar, menus, minimized orb, banners, and input cover.
var ZSOverlay: Record<string, any> = (() => {
  "use strict";

  // ════════════════════════════════════════════════════════════════════════
  //  UI  (control panel, onboarding, stop button, banners, toast, input cover)
  // ════════════════════════════════════════════════════════════════════════
  function createOverlay(ctx: Record<string, any>) {
    const {
      P, A, bg, diag, AI_SITES, GITHUB_URL, HUD_HIDDEN_KEY, TARGET_STORAGE_KEY,
      normalizeTargetId, getSelectedTargetId, setSelectedTargetId,
      isMcpEnabled, setMcpEnabled, activeTools, ensureTools, bareToolName,
      startSession, stopLoop, scrollSuppressed, zsSessSectionHtml, zsSessSetOn,
      getBackgroundSessions, setBackgroundSessions, getRemoteCommands, setRemoteCommands,
      getShareGlobalContext, setShareGlobalContext, getConfirmCommands, setConfirmCommands,
      getRemoteAdopter, turnKey, isSkillEnabled, setSkillEnabled, antislopNames,
      setAntislopEnabled, getAllSkills, loadWorkspaceSkills, getGlobalSkills,
      saveGlobalSkill, removeGlobalSkill, validateSkillText, importSkillText,
      SKILL_MAX_BYTES,
    } = ctx;
    let root, bar, stateEl, actionBtn, stopBtn, targetSelect, switchBtn, menuEl, unstableEl, hideBtn, dotBtn;
    let hudHidden = false; // collapsed status card → round blue button (persisted)
    let targetBtn, targetNameEl, targetMenuEl;
    let cover, coverRaf, barRaf;
    let openMenuFn = null; // set by build(); lets the popup force the panel open via runtime message
    let bridgeOk = false, workspaceReady = false, workspaceProbePending = false, workspaceProbeAt = 0;
    let workspaceProbeFails = 0;
    let studioDown = false, placeDown = false, appDown = false, addonOk = false, studioProcUp = false;
    let wasConnected = false, bridgeBannerEl = null;

    function positionMenu(anchor) {
      if (!menuEl || menuEl.hidden) return;
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
      const menuWidth = Math.min(menuEl.offsetWidth || 274, viewportWidth - 16);
      const left = Math.max(8, Math.min(anchor.right - menuWidth, viewportWidth - menuWidth - 8));
      const spaceAbove = anchor.top - 16;
      const leftPx = `${Math.round(left)}px`;
      if (spaceAbove >= 180 || spaceAbove >= viewportHeight - anchor.bottom - 16) {
        const bottomPx = `${Math.round(viewportHeight - anchor.top + 6)}px`;
        const maxHPx = `${Math.max(100, Math.min(spaceAbove, viewportHeight - 16))}px`;
        const posKey = `up|${leftPx}|${bottomPx}|${maxHPx}`;
        if (menuEl.dataset.posKey === posKey) return;
        menuEl.dataset.posKey = posKey;
        menuEl.style.left = leftPx;
        menuEl.style.right = "auto";
        menuEl.style.top = "auto";
        menuEl.style.bottom = bottomPx;
        menuEl.style.maxHeight = maxHPx;
      } else {
        const top = Math.min(viewportHeight - 108, anchor.bottom + 6);
        const topPx = `${Math.round(top)}px`;
        const maxHPx = `${Math.max(100, viewportHeight - top - 8)}px`;
        const posKey = `dn|${leftPx}|${topPx}|${maxHPx}`;
        if (menuEl.dataset.posKey === posKey) return;
        menuEl.dataset.posKey = posKey;
        menuEl.style.left = leftPx;
        menuEl.style.right = "auto";
        menuEl.style.top = topPx;
        menuEl.style.bottom = "auto";
        menuEl.style.maxHeight = maxHPx;
      }
    }

    function build() {
      root = document.createElement("div");
      root.id = "zs-root";
      // One consolidated status bar, anchored just above the site's composer
      // (positioned every frame by placeBar). It carries everything: live status,
      // the primary action (Start / Stop) and a "more"
      // menu (other AI sites and options). No floating panel,
      // no overlay on the input - the composer stays fully usable for plain chat.
      root.innerHTML = `
        <div id="zs-bar">
          <span id="zs-state"></span>
          <div class="zs-sw-container"><label class="zs-sw-switch" title="Start or active agent status"><input id="zs-action" class="zs-sw-toggle" type="checkbox"><span class="zs-sw-indicator zs-sw-left">Live</span><span class="zs-sw-indicator zs-sw-right">Start</span><span class="zs-sw-button" aria-hidden="true"><svg class="zs-sw-ic zs-sw-ic-play" viewBox="0 0 16 16" fill="currentColor"><path d="M5 3.4c0-.5.55-.8.98-.52l7.1 4.6c.38.25.38.8 0 1.04l-7.1 4.6c-.43.28-.98-.02-.98-.52V3.4z"/></svg><svg class="zs-sw-ic zs-sw-ic-on" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 8.5 6.5 11.5 12.5 5"/></svg></span></label></div>
          <button id="zs-stop" type="button" hidden><svg class="zs-stop-ic" width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2"/></svg><span>Stop</span></button>
          <div class="zs-target-wrap" title="Choose which MCP server receives commands">
            <select id="zs-target" aria-label="MCP target" hidden tabindex="-1">
              <option value="vscode">VS Code</option>
              <option value="roblox">Roblox Studio</option>
            </select>
            <button id="zs-target-btn" type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Choose MCP target"><svg class="zs-ctl-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="8 7 3 12 8 17"/><polyline points="16 7 21 12 16 17"/></svg><span id="zs-target-name">VS Code</span><svg class="zs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg></button>
          </div>
          <button id="zs-switch" type="button" aria-label="Switch AI and options" title="Switch AI and options"><svg class="zs-ctl-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg><span id="zs-switch-name"></span><svg class="zs-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></button>
          <button id="zs-bar-hide" type="button" aria-label="Minimize status bar" title="Minimize status bar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 15 12 9 18 15"/></svg></button>
        </div>
        <button id="zs-dot" type="button" hidden aria-label="Show Snapgent status" title="Show Snapgent status"><span class="zs-orb" aria-hidden="true"><span class="zs-sphere"></span><svg class="zs-orb-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><mask id="zs-orb-waves" maskUnits="userSpaceOnUse"><g fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round"><path d="M5,50 C25,50 30,20 50,20 C70,20 75,50 95,50"></path><path d="M5,50 C25,50 30,20 50,20 C70,20 75,50 95,50"></path><path d="M5,50 C25,50 30,80 50,80 C70,80 75,50 95,50"></path><path d="M5,50 C25,50 30,80 50,80 C70,80 75,50 95,50"></path></g></mask><mask id="zs-orb-blurriness" maskUnits="userSpaceOnUse"><g><circle cx="50" cy="50" r="50" fill="white"></circle><ellipse cx="50" cy="50" rx="25" ry="25" fill="black"></ellipse></g></mask><mask id="zs-orb-clipping" maskUnits="userSpaceOnUse"><ellipse cx="50" cy="50" rx="25" ry="50" fill="white"></ellipse></mask><mask id="zs-orb-fade" maskUnits="userSpaceOnUse"><ellipse cx="50" cy="50" rx="45" ry="50" fill="white"></ellipse></mask></defs><g class="zs-orb-shapes" mask="url(#zs-orb-fade)"><g mask="url(#zs-orb-clipping)"><circle cx="50" cy="50" r="50" fill="currentColor" mask="url(#zs-orb-waves)"></circle></g><g mask="url(#zs-orb-blurriness)"><circle cx="50" cy="50" r="50" fill="currentColor" mask="url(#zs-orb-waves)"></circle></g></g></svg></span></button>
        <div id="zs-menu" hidden></div>
        <div id="zs-target-menu" hidden></div>
        ${P.unstableWarning ? `<button id="zs-unstable" type="button" aria-label="Provider notice" hidden><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg><span>unstable</span></button>` : ""}
      `;
      document.documentElement.appendChild(root);
      bar = root.querySelector("#zs-bar");
      stateEl = root.querySelector("#zs-state");
      actionBtn = root.querySelector("#zs-action");
      stopBtn = root.querySelector("#zs-stop");
      targetSelect = root.querySelector("#zs-target");
      targetBtn = root.querySelector("#zs-target-btn");
      targetNameEl = root.querySelector("#zs-target-name");
      targetMenuEl = root.querySelector("#zs-target-menu");
      switchBtn = root.querySelector("#zs-switch");
      hideBtn = root.querySelector("#zs-bar-hide");
      dotBtn = root.querySelector("#zs-dot");
      const applyHud = () => {
        if (bar) {
          bar.hidden = hudHidden;
          bar.style.display = hudHidden ? "none" : "flex";
        }
        if (dotBtn) dotBtn.hidden = !hudHidden;
        if (hudHidden && menuEl) menuEl.hidden = true;
        if (hudHidden && targetMenuEl) targetMenuEl.hidden = true;
        if (hudHidden && unstableEl) unstableEl.hidden = true;
      };
      const persistHud = () => {
        try { chrome.storage.local.set({ [HUD_HIDDEN_KEY]: hudHidden }); } catch {}
      };
      if (hideBtn) {
        hideBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          hudHidden = true;
          applyHud();
          persistHud();
        });
      }
      if (dotBtn) {
        dotBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          hudHidden = false;
          applyHud();
          persistHud();
        });
      }
      try {
        chrome.storage.local.get(HUD_HIDDEN_KEY, (r) => {
          hudHidden = !!(r && r[HUD_HIDDEN_KEY]);
          applyHud();
        });
      } catch {}
      const swName = root.querySelector("#zs-switch-name");
      if (swName) swName.textContent = P.displayName || P.id;
      setTarget(getSelectedTargetId());
      targetSelect.addEventListener("change", () => {
        const previousTargetId = getSelectedTargetId();
        const nextTargetId = normalizeTargetId(targetSelect.value);
        const restorePreviousTarget = (error) => {
          setSelectedTargetId(previousTargetId);
          setTarget(previousTargetId);
          renderBar();
          console.error("[snapgentV3] Could not save selected MCP target:", error);
          toast(`Could not save MCP target: ${String((error && error.message) || error)}`);
        };
        setSelectedTargetId(nextTargetId);
        setTarget(nextTargetId);
        renderBar();
        try {
          chrome.storage.local.set({ [TARGET_STORAGE_KEY]: nextTargetId }, () => {
            const error = chrome.runtime && chrome.runtime.lastError;
            if (error) {
              restorePreviousTarget(error);
              return;
            }
            location.reload();
          });
        } catch (error) {
          restorePreviousTarget(error);
        }
      });
      menuEl = root.querySelector("#zs-menu");
      // Custom MCP target dropdown (same look as the Switch AI menu). The hidden
      // <select> stays the data source so the existing change handler is reused.
      const targetTick = () => {
        if (targetMenuEl.hidden) return;
        positionTargetMenu();
        requestAnimationFrame(targetTick);
      };
      const setTargetMenuOpen = (open) => {
        targetMenuEl.hidden = !open;
        if (targetBtn) targetBtn.setAttribute("aria-expanded", String(open));
        if (open) {
          targetMenuEl.dataset.posKey = "";
          renderTargetMenu();
          positionTargetMenu();
          requestAnimationFrame(targetTick);
        }
      };
      // Stop host page pointerdown/mousedown listeners (e.g. Radix/modal focus traps)
      // from stealing focus or swallowing clicks inside our dropdown.
      for (const evName of ["pointerdown", "mousedown"]) {
        targetMenuEl.addEventListener(evName, (e) => e.stopPropagation());
      }
      targetMenuEl.addEventListener("click", (e) => {
        const opt = e.target && e.target.closest ? e.target.closest(".zs-target-opt") : null;
        if (!opt) return;
        e.stopPropagation();
        setTargetMenuOpen(false);
        const nextId = opt.dataset.id;
        if (!nextId || nextId === getSelectedTargetId()) {
          setTarget(getSelectedTargetId());
          renderBar();
          return;
        }
        targetSelect.value = nextId;
        targetSelect.dispatchEvent(new Event("change"));
      });
      targetBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (menuEl) menuEl.hidden = true;
        setTargetMenuOpen(targetMenuEl.hidden);
      });
      document.addEventListener("click", (e) => {
        if (targetMenuEl.hidden) return;
        if (!targetMenuEl.contains(e.target) && !targetBtn.contains(e.target)) setTargetMenuOpen(false);
      }, true);
      bar.classList.add(`zs-prov-${P.id}`); // lets CSS tune per-site (e.g. font)
      // Provider hook on <html> so overlay.css can tune site-specific CHIP layout
      // (not just the bar). Meta's turn root is full-width with the reply in a
      // nested centered column, so whole-turn chips (result/sys) need re-centering.
      document.documentElement.classList.add(`zs-site-${P.id}`);

      actionBtn.addEventListener("click", (e) => { if (A.starting || A.started) { e.preventDefault(); e.stopImmediatePropagation(); } });
      actionBtn.addEventListener("click", onActionClick);
      actionBtn.addEventListener("click", () => { setTimeout(() => { if (!A.starting && !A.started) actionBtn.checked = false; }, 900); });
      stopBtn.addEventListener("click", stopLoop);
      unstableEl = root.querySelector("#zs-unstable");
      if (unstableEl) {
        // Set the native tooltip via PROPERTY, not the HTML template: the warning
        // text may contain double quotes (e.g. GLM's "No response…"), which would
        // terminate a title="..." attribute early and truncate the tooltip.
        unstableEl.title = P.unstableWarning;
        unstableEl.addEventListener("click", (e) => { e.stopPropagation(); toast(P.unstableWarning); });
      }
      buildMenu();
      // Both bar controls open the same panel; the heart lands on the Support
      // section (last), the model button opens at the top with Switch AI.
      for (const evName of ["pointerdown", "mousedown"]) {
        menuEl.addEventListener(evName, (e) => e.stopPropagation());
      }
      const toggleMenu = (toSupport) => {
        menuEl.hidden = !menuEl.hidden;
        if (!menuEl.hidden) {
          menuEl.dataset.posKey = "";
          // Rebuild on every open, not just once at page load: the initial
          // buildMenu() call runs before the bridge status (server list/health)
          // has arrived, so the very first render always shows an empty/stale
          // target selector otherwise - nothing ever refreshed it after.
          buildMenu();
          // On a FRESH open, menuEl has no max-height yet - that's only applied by
          // placeBar()'s positioning pass, which runs on the next rAF tick (it's a
          // separate loop, not synchronous with this click). Without it the panel
          // has no overflow yet, so scrollHeight === clientHeight and setting
          // scrollTop here is a no-op - the "jump to Support" silently failed on
          // the very first open (reported live on Arena). Deferring one frame lets
          // placeBar's already-queued tick clip the box first, so there's real
          // scroll room by the time we set scrollTop.
          requestAnimationFrame(() => {
            if (!menuEl.hidden) menuEl.scrollTop = toSupport ? menuEl.scrollHeight : 0;
          });
        }
      };
      switchBtn.addEventListener("click", (e) => { e.stopPropagation(); setTargetMenuOpen(false); toggleMenu(false); });
      openMenuFn = (toSupport) => { if (menuEl.hidden) toggleMenu(toSupport); };
      document.addEventListener("click", (e) => {
        if (menuEl.hidden) return;
        if (!menuEl.contains(e.target) && !switchBtn.contains(e.target))
          menuEl.hidden = true;
      }, true);

      applyTheme();
      setInterval(applyTheme, 2000); // follow the host page toggling its theme
      renderBar();
      placeBar(); // start the per-frame anchoring loop
    }

    // The primary button does different things depending on the current state
    // (set by renderBar via actionBtn.dataset.kind).
    function onActionClick() {
      const kind = actionBtn.dataset.kind;
      if (kind === "start" || kind === "start-degraded") startSession();
    }

    // ── Custom prompt (persisted) ───────────────────────────────────────────
    // The user's extra instructions, persisted in chrome.storage.local and
    // appended UNDER the system prompt at session start. Cached here so
    // startSession can read it synchronously.
    let customPrompt = "";
    try {
      chrome.storage.local.get("zsCustomPrompt", (r) => {
        if (r && typeof r.zsCustomPrompt === "string") {
          customPrompt = r.zsCustomPrompt;
        }
      });
    } catch {}
    function getCustomPrompt() { return customPrompt; }

    // ── Custom MCP servers (addons) ─────────────────────────────────────────
    // Cached names for user-added MCP servers. The bridge remains the source of
    // truth; this cache keeps addon names available in the target selector.
    let customMcpServers = [];
    try {
      chrome.storage.local.get("zsCustomMcpServers", (r) => {
        if (r && Array.isArray(r.zsCustomMcpServers)) {
          customMcpServers = r.zsCustomMcpServers;
        }
      });
    } catch {}
    function saveCustomMcpServers() {
      try { chrome.storage.local.set({ zsCustomMcpServers: customMcpServers }); } catch {}
    }
    // The bridge (config.json + live health) is the SOURCE OF TRUTH for which
    // addon servers actually exist. Self-heal the local display-name cache when
    // a configured server isn't already known.
    function mergedMcpServers() {
      const live = ((A.bridge && A.bridge.servers) || []).filter((sv) => sv.id !== "roblox");
      const byId = new Map(customMcpServers.map((s) => [s.id, s]));
      const merged = live.map((sv) => {
        const cached = byId.get(sv.id);
        return {
          id: sv.id, name: (cached && cached.name) || sv.id, command: cached && cached.command,
          alive: sv.alive, tools: sv.tools,
        };
      });
      // Self-heal: cache didn't know about a server the bridge actually has.
      let healed = false;
      for (const sv of live) {
        if (!byId.has(sv.id)) { customMcpServers.push({ id: sv.id, name: sv.id }); healed = true; }
      }
      if (healed) saveCustomMcpServers();
      // A server we just added/removed but the bridge hasn't reported back on
      // yet (mid-restart) - still show it, health unknown, so it doesn't blink
      // out of the list during the few seconds the bridge is restarting.
      for (const s of customMcpServers) {
        if (!merged.some((m) => m.id === s.id)) merged.push({ ...s, alive: undefined, tools: undefined });
      }
      return merged;
    }

    function getTargetName(id = getSelectedTargetId()) {
      id = normalizeTargetId(id);
      if (id === "roblox") return "Roblox Studio";
      if (id === "vscode") return "VS Code";
      if (id === "effectcraft") return "EffectCraft";
      if (id === "agx") return "agx (Gemini Web)";
      const server = mergedMcpServers().find((item) => item.id === id);
      return server ? server.name : id;
    }
    const targetNameHtml = () =>
      getTargetName().replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

    function setTarget(id = getSelectedTargetId()) {
      id = normalizeTargetId(id);
      const options = [
        { id: "vscode", name: "VS Code" },
        { id: "roblox", name: "Roblox Studio" },
        { id: "effectcraft", name: "EffectCraft" },
        ...mergedMcpServers()
          .filter((server) => !["vscode", "roblox", "effectcraft"].includes(server.id))
          .map((server) => ({ id: server.id, name: getTargetName(server.id) })),
      ].filter((option) => isMcpEnabled(option.id));
      if (!options.some((option) => option.id === id)) {
        options.push({ id, name: getTargetName(id) });
      }
      const targetName = (options.find((option) => option.id === id) || { name: id }).name;
      const optionsKey = options.map((option) => `${option.id}:${option.name}`).join("|");
      if (targetSelect) {
        if (targetSelect.dataset.optionsKey !== optionsKey) {
          targetSelect.innerHTML = options
            .map((option) => `<option value="${option.id.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">${option.name.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]))}</option>`)
            .join("");
          targetSelect.dataset.optionsKey = optionsKey;
        }
        targetSelect.value = id;
        targetSelect.disabled = false; // never locked: the user may switch MCP target at any time
      }
      const nameEl = targetNameEl || (bar && bar.querySelector("#zs-target-name")) || (root && root.querySelector("#zs-target-name"));
      if (nameEl) nameEl.textContent = targetName;
      if (targetMenuEl && !targetMenuEl.hidden) renderTargetMenu();
    }

    function renderTargetMenu() {
      const selectedTargetId = getSelectedTargetId();
      if (!targetMenuEl || !targetSelect) return;
      const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      // Skip the rewrite when nothing changed: periodic status updates call
      // setTarget() -> renderTargetMenu() and would otherwise destroy the buttons
      // between mouse-down and mouse-up, so the click never fires.
      const menuKey = selectedTargetId + "|" + [...targetSelect.options].map((o) => `${o.value}:${o.textContent}`).join("|");
      if (targetMenuEl.dataset.menuKey === menuKey && targetMenuEl.childElementCount) return;
      targetMenuEl.dataset.menuKey = menuKey;
      const rows = [...targetSelect.options].map((o) => {
        const cur = o.value === selectedTargetId;
        return `<button type="button" class="zs-site-opt zs-target-opt${cur ? " zs-target-cur" : ""}" data-id="${esc(o.value)}"><span class="zs-site-name"><span>${esc(o.textContent)}</span></span>${cur ? `<span class="zs-site-badge">active</span>` : ""}</button>`;
      }).join("");
      targetMenuEl.innerHTML =
        `<section class="zs-menu-sec"><div class="zs-sec-label"><span>MCP target</span></div>${rows}</section>`;
    }

    function positionTargetMenu() {
      if (!targetMenuEl || targetMenuEl.hidden || !targetBtn) return;
      const a = targetBtn.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const w = Math.min(targetMenuEl.offsetWidth || 220, vw - 16);
      const leftPx = `${Math.round(Math.max(8, Math.min(a.left, vw - w - 8)))}px`;
      const spaceAbove = a.top - 16;
      if (spaceAbove >= 160 || spaceAbove >= vh - a.bottom - 16) {
        const bottomPx = `${Math.round(vh - a.top + 6)}px`;
        const maxHPx = `${Math.max(100, Math.min(spaceAbove, vh - 16))}px`;
        const posKey = `up|${leftPx}|${bottomPx}|${maxHPx}`;
        if (targetMenuEl.dataset.posKey === posKey) return;
        targetMenuEl.dataset.posKey = posKey;
        targetMenuEl.style.left = leftPx;
        targetMenuEl.style.right = "auto";
        targetMenuEl.style.top = "auto";
        targetMenuEl.style.bottom = bottomPx;
        targetMenuEl.style.maxHeight = maxHPx;
      } else {
        const top = Math.min(vh - 108, a.bottom + 6);
        const topPx = `${Math.round(top)}px`;
        const maxHPx = `${Math.max(100, vh - top - 8)}px`;
        const posKey = `dn|${leftPx}|${topPx}|${maxHPx}`;
        if (targetMenuEl.dataset.posKey === posKey) return;
        targetMenuEl.dataset.posKey = posKey;
        targetMenuEl.style.left = leftPx;
        targetMenuEl.style.right = "auto";
        targetMenuEl.style.top = topPx;
        targetMenuEl.style.bottom = "auto";
        targetMenuEl.style.maxHeight = maxHPx;
      }
    }
    // ── The "more" menu (⋯) ─────────────────────────────────────────────────
    // One popover holding every secondary control. Opens above the bar.
    // ── MCP settings popup (toggle which servers are enabled) ───────────────
    function allMcpOptions() {
      const base = [
        { id: "vscode", name: "VS Code" },
        { id: "roblox", name: "Roblox Studio" },
        { id: "effectcraft", name: "EffectCraft" },
      ];
      const extra = mergedMcpServers()
        .filter((s) => !base.some((b) => b.id === s.id))
        .map((s) => ({ id: s.id, name: getTargetName(s.id) }));
      return [...base, ...extra];
    }

    function openMcpSettings() {
      const selectedTargetId = getSelectedTargetId();
      const backgroundSessions = getBackgroundSessions();
      const remoteCommands = getRemoteCommands();
      const shareGlobalContext = getShareGlobalContext ? getShareGlobalContext() : false;
      const confirmCommands = getConfirmCommands ? getConfirmCommands() : true;
      const remoteAdopter = getRemoteAdopter();
      const old = document.getElementById("zs-mcp-pop");
      if (old) old.remove();
      const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      const servers = mergedMcpServers();
      const rows = allMcpOptions().map((o) => {
        const sv = servers.find((s) => s.id === o.id);
        const toolCount = (sv && sv.tools) || (o.id === "roblox" && A.bridge && A.bridge.tools) || 0;
        const meta = toolCount ? `${toolCount} tools` : "";
        return `<label class="zs-mcp-row"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">${esc(o.name)}</span><span class="zs-mcp-row-meta">${esc(meta)}</span></span><input type="checkbox" class="zs-mcp-check" data-id="${esc(o.id)}" ${isMcpEnabled(o.id) ? "checked" : ""}><span class="zs-mcp-toggle"></span></label>`;
      }).join("");
      const pop = document.createElement("div");
      pop.id = "zs-mcp-pop";
      pop.innerHTML =
        `<div class="zs-mcp-pop-card" role="dialog" aria-label="MCP settings">` +
          `<div class="zs-mcp-pop-head"><span>MCP servers</span><button class="zs-mcp-pop-close" aria-label="Close">&#10005;</button></div>` +
          `<div class="zs-mcp-pop-note">Only enabled servers appear in the dropdown and are read by the AI. Disabled servers cost no tokens.</div>` +
          `<div class="zs-mcp-pop-list">${rows}</div>` +
          `<div class="zs-mcp-pop-head" style="border-top:1px solid rgba(128,128,128,.25);margin-top:4px"><span>Sessions</span></div>` +
          `<label class="zs-mcp-row" title="Let a hidden tab keep its session running instead of parking it"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">Background sessions</span><span class="zs-mcp-row-meta">Keep working while this tab is in the background</span></span><input type="checkbox" id="zs-bg-sessions" ${backgroundSessions ? "checked" : ""}></label>` +
          `<label class="zs-mcp-row" title="Run a command that arrives in a reply written somewhere else, e.g. from the ChatGPT mobile app"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">Remote commands</span><span class="zs-mcp-row-meta">Run commands from replies written on another device (requires confirmation for shell/delete)</span></span><input type="checkbox" id="zs-remote-commands" ${remoteCommands ? "checked" : ""}></label>` +
          `<div class="zs-mcp-pop-head" style="border-top:1px solid rgba(128,128,128,.25);margin-top:4px"><span>Security &amp; Privacy</span></div>` +
          `<label class="zs-mcp-row" title="Ask before executing run_command, delete_file, or git_commit"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">Confirm shell &amp; delete</span><span class="zs-mcp-row-meta">Prompt before run_command, delete_file, git_commit</span></span><input type="checkbox" id="zs-confirm-commands" ${confirmCommands ? "checked" : ""}></label>` +
          `<label class="zs-mcp-row" title="Off by default: share ~/.gemini/config/AGENTS.md and skills index with external AI chats"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">Share global ~/.gemini config</span><span class="zs-mcp-row-meta">Send global AGENTS.md &amp; skill index to AI site</span></span><input type="checkbox" id="zs-share-global" ${shareGlobalContext ? "checked" : ""}></label>` +
          
        `</div>`;
      document.documentElement.appendChild(pop);

      const close = () => {
        pop.remove();
        // If the active target was just disabled, move to the first enabled one
        // and reload so the whole extension restarts against it.
        if (!isMcpEnabled(getSelectedTargetId())) {
          const next = allMcpOptions().find((o) => isMcpEnabled(o.id));
          if (next) {
            setSelectedTargetId(next.id);
            const reloadPage = () => { try { location.reload(); } catch {} };
            try { chrome.storage.local.set({ [TARGET_STORAGE_KEY]: getSelectedTargetId() }, reloadPage); } catch { reloadPage(); }
            return;
          }
        }
        setTarget(getSelectedTargetId());
      };
      pop.addEventListener("click", (e) => { if (e.target === pop) close(); });
      pop.querySelector(".zs-mcp-pop-close").addEventListener("click", close);
      const bgBox = pop.querySelector("#zs-bg-sessions");
      if (bgBox) bgBox.addEventListener("change", () => setBackgroundSessions(bgBox.checked));
      const remoteBox = pop.querySelector("#zs-remote-commands");
      if (remoteBox) remoteBox.addEventListener("change", () => {
        setRemoteCommands(remoteBox.checked);
        // Turning it on must not fire a command that was already on screen: make
        // the reply in front of the user the baseline, so only replies that turn
        // up from now on are adopted.
        if (remoteBox.checked && remoteAdopter) {
          const item = P.lastAssistant();
          remoteAdopter.clear();
          remoteAdopter.setBaseline(item ? turnKey(item) : null);
        }
      });
      const confirmBox = pop.querySelector("#zs-confirm-commands");
      if (confirmBox && setConfirmCommands) confirmBox.addEventListener("change", () => setConfirmCommands(confirmBox.checked));
      const shareBox = pop.querySelector("#zs-share-global");
      if (shareBox && setShareGlobalContext) shareBox.addEventListener("change", () => setShareGlobalContext(shareBox.checked));
      pop.querySelectorAll(".zs-mcp-check").forEach((box) =>
        box.addEventListener("change", () => {
          setMcpEnabled(box.dataset.id, box.checked);
          // Refresh the dropdown right away so a re-enabled server is selectable
          // without waiting for the popup to close.
          setTarget(getSelectedTargetId());
        }));
    }

    // ── Skills settings popup (toggle which workspace skills are listed) ────
    function openSkillsSettings() {
      const selectedTargetId = getSelectedTargetId();
      const allSkills = getAllSkills();
      const globalSkills = getGlobalSkills();
      const old = document.getElementById("zs-mcp-pop");
      if (old) old.remove();
      const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      const pop = document.createElement("div");
      pop.id = "zs-mcp-pop";
      let mode = "list"; // "list" | "paste" | "review"
      let draft = "";
      let importMsg = "";
      const renderImport = () => {
        const v = mode === "review" ? validateSkillText(draft) : null;
        const body = mode === "paste"
          ? `<input type="file" id="zs-skill-file" accept=".md,.txt,text/markdown,text/plain" style="margin-bottom:6px;font-size:11px;max-width:100%">` +
            `<textarea id="zs-skill-text" rows="10" style="width:100%;box-sizing:border-box;font:11px ui-monospace,Consolas,monospace;background:transparent;color:inherit;border:1px solid rgba(128,128,128,.4);border-radius:6px;padding:6px" placeholder="Paste the full SKILL.md here (with --- name / description --- frontmatter)">${esc(draft)}</textarea>` +
            `<div class="zs-mcp-pop-note" style="color:#ff6b6b">${esc(importMsg)}</div>` +
            `<div style="display:flex;gap:8px;margin-top:8px"><button id="zs-skill-cancel" class="zs-gear" style="flex:1">Cancel</button><button id="zs-skill-review" class="zs-gear" style="flex:1">Review</button></div>`
          : `<div class="zs-mcp-pop-note" style="color:#ffb454">Review carefully. Third-party skills can contain instructions that make the AI run commands or change files. It will be saved DISABLED until you turn it on.</div>` +
            `<div class="zs-mcp-pop-note"><b>${esc(v.name || "")}</b> - ${esc(v.description || "")}</div>` +
            `<pre style="max-height:220px;overflow:auto;white-space:pre-wrap;font:11px ui-monospace,Consolas,monospace;border:1px solid rgba(128,128,128,.4);border-radius:6px;padding:6px;margin:6px 0">${esc(draft)}</pre>` +
            `<div class="zs-mcp-pop-note" style="color:#ff6b6b">${esc(importMsg)}</div>` +
            `<div style="display:flex;gap:8px;margin-top:8px"><button id="zs-skill-back" class="zs-gear" style="flex:1">Back</button><button id="zs-skill-global" class="zs-gear" style="flex:1">Save to global</button><button id="zs-skill-confirm" class="zs-gear" style="flex:1">Confirm import</button></div>`;
        pop.innerHTML =
          `<div class="zs-mcp-pop-card" role="dialog" aria-label="Import skill">` +
            `<div class="zs-mcp-pop-head"><span>Import skill</span><button class="zs-mcp-pop-close" aria-label="Close">&#10005;</button></div>` +
            body + `</div>`;
        pop.querySelector(".zs-mcp-pop-close").addEventListener("click", () => pop.remove());
        const fileInput = pop.querySelector("#zs-skill-file");
        if (fileInput) fileInput.addEventListener("change", () => {
          const f = fileInput.files && fileInput.files[0];
          if (!f) return;
          if (f.size > SKILL_MAX_BYTES) { importMsg = "File too large (max 20 KB)."; renderImport(); return; }
          const reader = new FileReader();
          reader.onload = () => {
            draft = String(reader.result || "");
            importMsg = "";
            renderImport();
          };
          reader.onerror = () => { importMsg = "Could not read the file."; renderImport(); };
          reader.readAsText(f);
        });
        const on = (id, fn) => { const el = pop.querySelector(id); if (el) el.addEventListener("click", fn); };
        on("#zs-skill-cancel", () => { mode = "list"; importMsg = ""; draft = ""; render(); });
        on("#zs-skill-review", () => {
          draft = pop.querySelector("#zs-skill-text").value;
          const chk = validateSkillText(draft);
          if (!chk.ok) { importMsg = chk.error; renderImport(); return; }
          if (allSkills.some((s) => s.name === chk.name)) { importMsg = `A skill named "${chk.name}" already exists.`; renderImport(); return; }
          importMsg = ""; mode = "review"; renderImport();
        });
        on("#zs-skill-back", () => { mode = "paste"; importMsg = ""; renderImport(); });
        on("#zs-skill-global", () => {
          const res = saveGlobalSkill(draft);
          if (!res.ok) { importMsg = res.error; renderImport(); return; }
          mode = "list"; draft = ""; importMsg = "";
          render();
        });
        on("#zs-skill-confirm", async () => {
          const res: { ok: boolean; error?: string; name?: string } = await importSkillText(draft);
          if (!res.ok) { importMsg = res.error || "Import failed."; renderImport(); return; }
          mode = "list"; draft = ""; importMsg = "";
          await loadWorkspaceSkills();
          if (pop.isConnected) render();
        });
      };
      const render = () => {
        if (mode !== "list") { renderImport(); return; }
        const rows = allSkills.length
          ? allSkills.map((s) => `<label class="zs-mcp-row"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">${esc(s.name)}</span><span class="zs-mcp-row-meta">${esc(s.description)}</span></span><input type="checkbox" class="zs-mcp-check" data-name="${esc(s.name)}" ${isSkillEnabled(s.name) ? "checked" : ""}><span class="zs-mcp-toggle"></span></label>`).join("")
          : `<div class="zs-mcp-pop-note">No skills found in .snapgent/skills/ (VS Code workspace only).</div>`;
        pop.innerHTML =
          `<div class="zs-mcp-pop-card" role="dialog" aria-label="Skills settings">` +
            `<div class="zs-mcp-pop-head"><span>Skills</span><button class="zs-mcp-pop-close" aria-label="Close">&#10005;</button></div>` +
            `<div class="zs-mcp-pop-note">Only enabled skills are listed in the prompt. Changes apply to the next chat session.</div>` +
            `<div class="zs-mcp-pop-list">${rows}</div>` +
            `<div class="zs-mcp-pop-note" style="margin-top:10px"><b>Global library</b> (stored in this browser; install into a workspace to use)</div>` +
            (Object.keys(globalSkills).length
              ? Object.keys(globalSkills).map((n) => `<div class="zs-mcp-row"><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">${esc(n)}</span><span class="zs-mcp-row-meta">${esc(globalSkills[n].description)}</span></span><button class="zs-gear zs-gskill-install" data-name="${esc(n)}">Install</button><button class="zs-gear zs-gskill-del" data-name="${esc(n)}">Delete</button></div>`).join("")
              : `<div class="zs-mcp-pop-note">Empty. Use "Save to global" while reviewing an import.</div>`) +
            `<div style="margin-top:8px"><button id="zs-skill-import" class="zs-gear" style="width:100%">+ Import skill</button></div>` +
          `</div>`;
        pop.querySelector(".zs-mcp-pop-close").addEventListener("click", () => pop.remove());
        pop.querySelectorAll(".zs-gskill-install").forEach((b) => b.addEventListener("click", () => {
          const g = globalSkills[b.dataset.name];
          if (!g) return;
          draft = g.text; importMsg = "";
          if (allSkills.some((s) => s.name === b.dataset.name)) { importMsg = `A skill named "${b.dataset.name}" already exists in this workspace.`; }
          mode = "review"; render();
        }));
        pop.querySelectorAll(".zs-gskill-del").forEach((b) => b.addEventListener("click", () => {
          removeGlobalSkill(b.dataset.name); render();
        }));
        const impBtn = pop.querySelector("#zs-skill-import");
        if (impBtn) impBtn.addEventListener("click", () => { mode = "paste"; draft = ""; importMsg = ""; render(); });
        pop.querySelectorAll(".zs-mcp-check").forEach((box) =>
          box.addEventListener("change", () => setSkillEnabled(box.dataset.name, box.checked)));
      };
      pop.addEventListener("click", (e) => { if (e.target === pop) pop.remove(); });
      document.documentElement.appendChild(pop);
      render();
      if (selectedTargetId === "vscode") loadWorkspaceSkills().then(() => { if (pop.isConnected) openSkillsSettings(); });
    }

    // Skills section of the Switch AI menu: the bundled Antislop row first, then
    // the workspace skills (VS Code only). Rows that do not apply to the selected
    // MCP target are dimmed and disabled. Switching target reloads the page, so
    // this only needs to be right when the menu is built.
    function skillsSectionHtml() {
      const selectedTargetId = getSelectedTargetId();
      const allSkills = getAllSkills();
      const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      const bundled = antislopNames();
      const wsOk = selectedTargetId === "vscode";
      const row = (cls, attr, name, meta, checked, dim) =>
        `<label class="zs-mcp-row zs-skill-row${dim ? " zs-skill-dim" : ""}"${dim ? ' title="Not available for this MCP target"' : ""}><span class="zs-mcp-row-info"><span class="zs-mcp-row-name">${esc(name)}</span><span class="zs-mcp-row-meta">${esc(meta)}</span></span><input type="checkbox" class="zs-mcp-check ${cls}" ${attr} ${checked ? "checked" : ""} ${dim ? "disabled" : ""}><span class="zs-mcp-toggle"></span></label>`;
      let rows = "";
      for (const s of allSkills) {
        if (bundled.includes(s.name)) continue;
        rows += row("zs-skill-check", `data-name="${esc(s.name)}"`, s.name, s.description, isSkillEnabled(s.name), !wsOk);
      }
      return `<section class="zs-menu-sec"><div class="zs-sec-label"><span>Skills</span></div>${rows}<div class="zs-mcp-pop-note" id="zs-skills-msg">Changes apply to the next chat session.</div></section>`;
    }

    function buildMenu() {
      const here = (P.displayName || "").toLowerCase();
      const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
      let sites = "";
      for (const s of AI_SITES) {
        const current = s.name.toLowerCase() === here;
        const label = `<span class="zs-site-name"><span>${s.name}</span><span class="zs-site-host">${hostOf(s.url)}</span></span>`;
        sites += current
          ? `<div class="zs-site-opt zs-site-here">${label}<span class="zs-site-badge">active</span></div>`
          : `<button class="zs-site-opt" data-u="${s.url}">${label}<span class="zs-site-go">&rarr;</span></button>`;
      }
      menuEl.innerHTML =
        `<div class="zs-menu-head"><span class="zs-menu-logo">snapgent</span><span class="zs-menu-tag">v4.0 · bridge</span></div>
         <section class="zs-menu-sec">
           <div class="zs-sec-label zs-sec-label-row"><span>Switch AI</span><span class="zs-head-tools"><button id="zs-skills-settings" class="zs-gear" title="Skills" aria-label="Skills"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button><button id="zs-mcp-settings" class="zs-gear" title="MCP settings" aria-label="MCP settings"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button></span></div>
           <div class="zs-site-grid">${sites}</div>
         </section>
         ${skillsSectionHtml()}
         ${zsSessSectionHtml()}`;
      const open = (url) => { try { window.open(url, "_blank", "noopener"); } catch {} menuEl.hidden = true; };
      menuEl.querySelectorAll("button.zs-site-opt, .zs-tip-opt").forEach((b) =>
        b.addEventListener("click", () => open(b.dataset.u)));
      const gear = menuEl.querySelector("#zs-mcp-settings");
      if (gear) gear.addEventListener("click", (e) => { e.stopPropagation(); menuEl.hidden = true; openMcpSettings(); });
      const skillsMsg = menuEl.querySelector("#zs-skills-msg");
      const antiBox = menuEl.querySelector(".zs-antislop-check");
      if (antiBox) antiBox.addEventListener("change", async () => {
        const want = antiBox.checked;
        antiBox.disabled = true;
        const res = await setAntislopEnabled(want);
        antiBox.disabled = false;
        if (!res.ok) {
          antiBox.checked = !want;
          if (skillsMsg) skillsMsg.textContent = res.error;
        } else if (skillsMsg) {
          skillsMsg.textContent = "Changes apply to the next chat session.";
        }
      });
      menuEl.querySelectorAll(".zs-skill-check").forEach((box) =>
        box.addEventListener("change", () => setSkillEnabled(box.dataset.name, box.checked)));
      const starBtn = menuEl.querySelector("#zs-skills-settings");
      if (starBtn) starBtn.addEventListener("click", (e) => { e.stopPropagation(); menuEl.hidden = true; openSkillsSettings(); });
      const sessBox = menuEl.querySelector("#zs-save-session");
      if (sessBox) sessBox.addEventListener("change", () => zsSessSetOn(sessBox.checked));
    }

    // ── First-time onboarding card (bridge missing) ─────────────────────────
    let setupCard = null, setupSeen = false, setupRaf = null;
    try {
      chrome.storage.local.get("zsSetupSeen", (r) => {
        if (r && r.zsSetupSeen) setupSeen = true;
      });
    } catch {}

    function buildSetup() {
      setupCard = document.createElement("div");
      setupCard.id = "zs-setup";
      setupCard.hidden = true;
      setupCard.innerHTML =
        `<div id="zs-setup-head"><span id="zs-setup-logo">snapgentV4</span><span id="zs-setup-tag">Setup</span></div>` +
        `<div id="zs-setup-sub">3 quick steps.</div>` +
        `<ol id="zs-setup-steps">` +
          `<li>Open <b>Settings</b></li>` +
          `<li>Run <code>start.bat</code></li>` +
          `<li>Press <b>Start</b></li>` +
        `</ol>` +
        `<div class="zs-setup-copy-row">` +
          `<input type="text" id="zs-setup-link" readonly value="${GITHUB_URL}">` +
          `<button id="zs-setup-copy">Copy</button>` +
        `</div>` +
        `<button id="zs-setup-dismiss">OK</button>`;
      document.documentElement.appendChild(setupCard);

      setupCard.querySelector("#zs-setup-copy").addEventListener("click", () => {
        try { navigator.clipboard.writeText(GITHUB_URL); } catch {
          const inp = setupCard.querySelector("#zs-setup-link");
          inp.select(); try { document.execCommand("copy"); } catch {}
        }
        const btn = setupCard.querySelector("#zs-setup-copy");
        btn.textContent = "Copied!";
        setTimeout(() => { btn.textContent = "Copy"; }, 1600);
      });

      setupCard.querySelector("#zs-setup-dismiss").addEventListener("click", () => {
        setupSeen = true;
        try { chrome.storage.local.set({ zsSetupSeen: true }); } catch {}
        hideSetup();
      });
    }

    // The onboarding card is pinned to the top-right corner (via CSS), out of the
    // way of the composer; nothing to reposition per frame.
    function placeSetup() {}

    function showSetup() {
      if (!setupCard) buildSetup();
      if (setupCard.hidden) {
        setupCard.hidden = false;
        cancelAnimationFrame(setupRaf);
        placeSetup();
      }
    }

    function hideSetup() {
      if (setupCard) setupCard.hidden = true;
      cancelAnimationFrame(setupRaf);
    }

    function refreshSetup(bridgeConnected) {
      if (setupSeen || bridgeConnected) { hideSetup(); return; }
      // Bridge is down, but if the user is just READING an existing
      // conversation with no snapgentV3 session (the "No agent here" state),
      // a "bridge down" onboarding popup is pure noise - they may not want an
      // agent here at all (user request). Keep it for the states where the
      // bridge actually matters: a fresh/empty chat (the Start affordance is
      // showing) or a conversation with a live/starting session.
      if (!A.started && !A.starting && !P.chatIsEmpty()) { hideSetup(); return; }
      showSetup();
    }

    // The single source of truth for the bar's content. Decides the status tone,
    // the state line and the primary action from the live state:
    //  • starting        → spinner, "Starting the Roblox agent…"
    //  • session active   → "Agent active · N tools" (no action)
    //  • fresh blank chat → "Standby…" (or a bridge/Studio warning), action = Start
    //  • existing chat    → "No agent in this chat" (informs only, no action)
    function renderBar() {
      const selectedTargetId = getSelectedTargetId();
      if (!bar) return;
      setTarget(getSelectedTargetId());
      actionBtn.title = "";
      // indicator = an optional leading spinner; msg = the wrappable text.
      let toneClass = "standby", indicator = "", msg = "", label = "", kind = "", disabled = false, warn = false;
      // Orphaned page: check FIRST and return. Nothing below can be true any
      // more - the status poll is stopped, so every value it would render (the
      // connected state, "Agent active", and the tool count) is a frozen snapshot of a
      // build this page no longer talks to. Leaving those up contradicted the
      // "reload this page" banner sitting right next to them, which is exactly
      // the confusing state Seb caught on 2026-08-14.
      // No action button here: the banner already carries the Reload one.
      if (A.staleExtension) {
        toneClass = "warn"; warn = true;
        msg = `<b>Disconnected</b> · reload page`;
      }
      // Show "Starting…" for the whole bootstrap. If the user actually leaves for
      // a new (empty) chat, syncSessionState clears A.starting, so this naturally
      // falls back to that chat's own state - no fragile per-key check here (fresh
      // chats share a key, and the conversation id only appears mid-bootstrap).
      else if (A.starting) {
        toneClass = "starting";
        indicator = `<span class="zs-loader"><span class="zs-loader-inner"></span></span>`;
        msg = `Start engine`;
        label = "Start engine"; kind = "starting"; disabled = true;
      } else if (A.started && selectedTargetId !== "roblox") {
        const server = (A.bridge.servers || []).find((item) => item.id === selectedTargetId);
        const tools = activeTools().length || (server && server.tools) || 0;
        if (!A.bridge.connected) {
          toneClass = "warn"; warn = true;
          msg = `<b>Active</b> · run start.bat`;
        } else if (!bridgeOk) {
          toneClass = "warn"; warn = true;
          msg = `<b>Active</b> · ${targetNameHtml()} offline`;
        } else {
          toneClass = "active";
          msg = `<b>Active</b> · ${targetNameHtml()}`;
        }
      } else if (A.started) {
        // Prefer the ADVERTISED list length (A.toolList - the AGGREGATE catalogue
        // across every connected MCP server, already filtered by the vision/blocked
        // gate so it matches what the model actually has: e.g. screen_capture is
        // absent on non-vision providers like Kimi). After a page reload A.toolList
        // is empty until the next list_tools, so fall back to the sum of every
        // server's per-server health count (Roblox + addons like Blender) - NOT the
        // Roblox-only count, which made the total drop to just 27 after a reload.
        const selectedServer = A.bridge &&
          (A.bridge.servers || []).find((item) => item.id === selectedTargetId);
        const tools = activeTools().length ||
          (selectedServer && selectedServer.tools) ||
          (selectedTargetId === "roblox" && A.bridge && A.bridge.tools) || 0;
        // "N tools" only means StudioMCP itself is up - it advertises its full
        // catalogue even with no Studio/place attached (see probe_studio() in
        // bridge.py), so showing it while Studio/place isn't actually usable
        // reads as "everything's fine" when tool calls will just fail. Surface
        // the real blocker instead in that case.
        if (A.bridge && A.bridge.connected === false) {
          // placeDown/appDown/studioDown are all false in this case (they're
          // only computed when the bridge IS connected - see setStatus), so
          // without this check the bridge dropping fell through to the
          // stale "N tools" text below, reading as if nothing was wrong.
          toneClass = "warn"; warn = true;
          msg = `<b>Active</b> · run start.bat`;
        } else if ((placeDown || appDown || studioDown) && addonOk) {
          // DEGRADED session by CHOICE: the user started the agent with Roblox
          // down but other MCP server(s) alive (the "Start agent (Roblox
          // offline)" path) - they may only want the addon tools (e.g. Blender).
          // Keep the warning tone as the honest health signal, but do NOT keep the
          // red imperative "open Roblox Studio" nag on screen for the whole
          // session (warn=false → no zs-state-warn red text). The full nag
          // still shows when NO server is usable (the branches below).
          toneClass = "warn";
          msg = `<b>Active</b> · Roblox offline`;
        } else if (placeDown) {
          toneClass = "warn"; warn = true;
          msg = `<b>Active</b> · open a place in Studio`;
        } else if (appDown || studioDown) {
          toneClass = "warn"; warn = true;
          msg = studioProcUp
            ? `<b>Active</b> · Studio not connected`
            : `<b>Active</b> · open Studio`;
        } else {
          toneClass = "active";
          // The green "Agent active" text is the live status signal.
          msg = `<b>Active</b>`;
        }
      } else if (P.isFreshChat() || P.chatIsEmpty()) {
        // Treat ANY empty chat (no turns yet) as the standby/start case - not just
        // the strict fresh-chat match. isFreshChat() also requires an exact root
        // path AND the editor already mounted; on a cold load (e.g. arriving from a
        // search-engine link) the SPA can show pathname/editor before they settle,
        // which used to drop into the discouraging "No agent here" branch on a page
        // that is actually empty and startable. "No agent here" is only correct for
        // an EXISTING conversation (one that has turns) we did not start.
        if (selectedTargetId === "none") {
          toneClass = "standby";
          msg = `No MCP target selected`;
          label = `▶︎ Start`; kind = "start"; disabled = true;
          actionBtn.title = "Select an MCP target first";
        } else {
          const selectedServer = (A.bridge.servers || []).find((item) => item.id === selectedTargetId);
          const vscodeWorkspaceMissing = selectedTargetId === "vscode" &&
            !!A.bridge.connected && !!selectedServer && !!selectedServer.alive &&
            !(selectedServer.tools > 0);
          if (selectedTargetId !== "roblox" &&
              (!bridgeOk || (selectedTargetId === "vscode" && !workspaceReady))) {
            toneClass = "warn"; warn = true;
            msg = !A.bridge.connected
              ? `Run <b>start.bat</b>`
              : selectedTargetId === "vscode" && (bridgeOk || vscodeWorkspaceMissing)
                ? workspaceProbePending
                  ? `Checking <b>VS Code workspace</b>…`
                  : `Open a <b>folder in VS Code</b>`
                : `<b>${targetNameHtml()} unavailable</b>`;
            label = `▶︎ Start`; kind = "start"; disabled = true;
          } else if (bridgeOk && (selectedTargetId !== "vscode" || workspaceReady)) {
            toneClass = "standby";
            msg = `Ready.`;
            label = `▶︎ Start`; kind = "start";
          } else if (addonOk) {
            // Roblox is down but another MCP server is live: allow a DEGRADED start
            // (yellow). The agent runs on the other server(s); Roblox tools stay
            // unavailable until Studio is back. Button enabled, but visibly warned.
            toneClass = "warn"; warn = true;
            msg = !A.bridge.connected
              ? `Run <b>start.bat</b>`
              : studioProcUp
                ? `<b>Studio not connected</b>`
                : `<b>Studio offline</b>`;
            label = "▶︎ Start (offline)"; kind = "start-degraded";
          } else {
            toneClass = "warn"; warn = true;
            msg = !A.bridge.connected
              ? `Run <b>start.bat</b>`
              : placeDown
                ? `Open a <b>place</b> in Studio`
                : (appDown || studioDown) && studioProcUp
                  ? `Studio not connected`
                  : appDown
                    ? `Open <b>Studio</b>`
                    : studioDown
                      ? `Open <b>Studio</b>`
                      : `Open <b>Studio</b>`;
            label = `▶︎ Start`; kind = "start";
          }
          if (selectedTargetId === "roblox") disabled = !bridgeOk && !addonOk;
        }
      } else {
        toneClass = "noagent";
        msg = `No agent. Open a new chat.`;
      }
      // Parked on visibility: the loop is alive but deliberately frozen because
      // this tab is not the foreground tab of its window. Say so explicitly -
      // otherwise the bar keeps claiming "Agent active" while nothing advances,
      // which reads as a hang (and is what users reported as "it died in the
      // background"). No red warn tone: this is a normal, recoverable pause.
      if (A.parked && (A.running || A.starting)) {
        toneClass = "warn"; warn = false;
        msg = `<b>Paused</b> · open this tab`;
      }
      // Provider mode guard: some sites (e.g. Arena) only work in one chat mode.
      // When the provider reports the current mode is unsupported, override the
      // bar into a visible warning and disable Start until the user switches back.
      // Skipped once a session is started/starting (the mode is fixed for the
      // conversation by then). Reactive: renderBar runs on every sweep, so the
      // warning appears/clears the instant the user changes the mode dropdown.
      if (!A.started && !A.starting && P.modeWarning) {
        const modeWarn = P.modeWarning();
        if (modeWarn) {
          toneClass = "warn";
          warn = true;
          msg = String(modeWarn).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
          if (kind === "start" || kind === "start-degraded") disabled = true;
        }
      }
      // Only touch the DOM when something actually changed. renderBar runs on
      // every sweep; rewriting stateEl.innerHTML each time recreated the spinner
      // <span> and RESTARTED its CSS animation, so "Starting…" appeared to stutter.
      const busy = !stopBtn.hidden;
      // Keep target and provider selectors available before startup so the user
      // can choose both sides of the connection before launching the agent.
      const showExtras = true;
      const sig = [toneClass, indicator, msg, label, kind, disabled, warn, busy, showExtras].join("|");
      if (sig === lastBarSig) return;
      lastBarSig = sig;
      // Set the tone WITHOUT clobbering other classes (e.g. zs-bar-inline, which
      // placeBar adds for the in-flow mount - overwriting className broke the
      // layout, making the bar fall back to fixed positioning and overlap).
      bar.classList.remove("tone-standby", "tone-active", "tone-warn", "tone-noagent", "tone-starting");
      bar.classList.add(`tone-${toneClass}`);
      stateEl.innerHTML = indicator + `<span class="zs-state-txt">${msg}</span>`;
      stateEl.classList.toggle("zs-state-warn", warn);
      actionBtn.setAttribute("aria-label", label);
      actionBtn.dataset.kind = kind;
      actionBtn.disabled = disabled;
      // The Stop button replaces the action button while the agent is busy.
      // With no kind (e.g. agent active, or an existing chat) there's no primary
      // action to offer, so the button is hidden entirely.
      { const swBox = actionBtn.closest(".zs-sw-container") || actionBtn; const swOn = !!(A.starting || A.started); clearTimeout(actionBtn._zsHideT); actionBtn.checked = swOn; swBox.style.display = (!swOn && (busy || !kind)) ? "none" : ""; }
      // AI selector + tips/support: only once a session is live. Discord stays
      // visible in every state (it's the help link).
      if (switchBtn) switchBtn.style.display = showExtras ? "" : "none";
    }
    let lastBarSig = "";

    // Thin wrappers kept for the core's call sites; the decision lives in renderBar.
    function setStarted(_v?: boolean) { renderBar(); }
    function setStarting(_v?: boolean) { renderBar(); }

    function setStatus(s) {
      const selectedTargetId = getSelectedTargetId();
      A.bridge = s;
      if (!bar) return;
      const servers = s.servers || [];
      if (selectedTargetId !== "roblox") {
        const selected = servers.find((item) => item.id === selectedTargetId);
        const serverConnected = !!s.connected && !!selected && !!selected.alive;
        const ready = serverConnected &&
          ((selected.tools || 0) > 0 || activeTools().length > 0);
        bridgeOk = ready;
        studioDown = false;
        placeDown = false;
        appDown = false;
        studioProcUp = false;
        addonOk = false;
        setTarget(getSelectedTargetId());
        if (wasConnected && !s.connected) bridgeAlert(true);
        if (s.connected) bridgeAlert(false);
        wasConnected = s.connected;
        if (s.connected && !setupSeen) {
          setupSeen = true;
          try { chrome.storage.local.set({ zsSetupSeen: true }); } catch {}
        }
        // Workspace probe throttle. A 5 s floor was too tight: renderBar() is
        // re-entrant (status timer + DOM mutations + this block's own finally()),
        // so the probe could fire twice in a row and reach ~24 list_dir/min -
        // measured 29,280 probe calls in one day, which starved real tool calls
        // and made the bridge look unreachable. The success floor is 120 s: a live
        // probe log showed 788 list_dir results (592 of them this exact probe) in
        // six hours, i.e. one probe every 30 s, all of them saying the same thing.
        // Backoff grows after a failure and success resets it to the floor.
        const probeFloor = workspaceReady === false && workspaceProbeFails > 0
          ? Math.min(5000 * Math.pow(2, Math.min(workspaceProbeFails, 5)), 300000)
          : 120000;
        if (selectedTargetId === "vscode" && serverConnected && !workspaceProbePending &&
            Date.now() - workspaceProbeAt >= probeFloor) {
          workspaceProbeAt = Date.now();
          workspaceProbePending = true;
          ensureTools(false).then(() => {
            const workspaceTool = activeTools().find((tool) => bareToolName(tool.name) === "list_dir");
            bridgeOk = serverConnected &&
              ((selected.tools || 0) > 0 || activeTools().length > 0);
            if (!workspaceTool) {
              workspaceReady = false;
              workspaceProbeFails += 1;
              return;
            }
            return bg({
              type: "call_tool",
              name: workspaceTool.name,
              arguments: { path: "." },
              timeout: 5000,
            }).then((result) => {
              workspaceReady = !!(result && result.ok);
              workspaceProbeFails = workspaceReady ? 0 : workspaceProbeFails + 1;
            });
          }).catch((error) => {
            workspaceReady = false;
            workspaceProbeFails += 1;
            console.warn("[snapgentV3] Could not verify VS Code workspace:", error);
          }).finally(() => {
            workspaceProbePending = false;
            // Do NOT call renderBar() here: this block runs *inside* renderBar(),
            // so it would recurse and re-arm the probe immediately - one of the
            // causes of the list_dir probe storm.
          });
        } else if (selectedTargetId === "vscode" && !serverConnected) {
          workspaceReady = false;
        }
        renderBar();
        refreshSetup(s.connected);
        return;
      }
      // snapgentV3 status tracks ONLY the primary Roblox MCP server. Every other
      // server is an addon and must NEVER make the status/gate look connected while
      // Roblox itself is down. Old bridges don't send per-server health, so fall
      // back to the aggregate signals they do send (mcpAlive / total tools).
      const roblox = servers.find((x) => x.id === "roblox");
      const mcpUp = roblox ? !!roblox.alive : (!!s.mcpAlive || servers.some((x) => x.alive));
      // Roblox-only count drives the connectivity gate; an addon must never make
      // the Roblox target appear usable while Roblox itself is down...
      const robloxTools = roblox ? (roblox.tools || 0) : (s.tools || 0);
      const mcpOk = s.connected && (mcpUp || robloxTools > 0);
      // ...but the DISPLAYED count is the aggregate across every server (Roblox +
      // addons like Blender), so it stays consistent with the bar and doesn't
      // under-report when addon servers are loaded.
      const totalTools = servers.reduce((n, x) => n + (x.tools || 0), 0) || s.tools || robloxTools;
      // studio === false means the MCP server answered but the Studio is not USABLE
      // (no place loaded). studioApp tells the two sub-cases apart:
      //   studioApp === false → no Studio connected at all (app closed OR its MCP
      //                         server option is disabled - indistinguishable).
      //   studioApp === true  → Studio open but no place loaded (home screen / place
      //                         closed mid-session). THIS is the case that used to
      //                         wrongly read "Connected".
      // null/undefined = unknown (old bridge / probe busy) → don't degrade.
      const studioOff = mcpOk && s.studio === false;
      const noApp = studioOff && s.studioApp === false;
      const noPlace = studioOff && s.studioApp === true;
      const ok = mcpOk && !studioOff;
      // Studio PROCESS running on the machine (bridge-side tasklist check).
      // Splits noApp into its two truly different situations: Studio not
      // launched at all vs Studio OPEN but its MCP plugin never registered
      // with the bridge. The plugin only attempts to register ONCE (at Studio
      // boot or on a panel/toggle interaction) and never retries by itself,
      // so for the second case "open Roblox Studio" is dead-end advice - the
      // action that actually works (validated live 3x, 2026-07-11) is opening
      // Assistant Settings > MCP Servers inside the already-open Studio.
      const procUp = s.studioProc === true;
      let txt;
      if (!s.connected) txt = "Bridge offline, run start.bat";
      else if (!mcpOk) txt = "Bridge OK, open Roblox Studio";
      else if (noPlace) txt = "Roblox Studio is open but no place is loaded - open a place";
      else if (noApp) txt = procUp
        ? "Studio is open but not connected - in Studio, open Assistant Settings > MCP Servers (or toggle its MCP server off/on)"
        : "Roblox Studio not connected - open it and enable its MCP server";
      else if (studioOff) txt = "Studio not connected";
      else txt = `Connected · ${totalTools} tools ready`;
      stateEl.title = txt;
      bridgeOk = ok;
      studioDown = studioOff;
      placeDown = noPlace;
      appDown = noApp;
      studioProcUp = procUp;
      // A non-Roblox MCP (Blender, Sketchfab, ...) that is actually alive. When
      // Roblox itself is down but such a server is present, the session can still
      // start in a DEGRADED mode - the agent just can't touch Roblox until Studio
      // is back. Gated on s.connected so a dropped bridge never reads as usable.
      addonOk = !!s.connected && servers.some((x) => x.id !== "roblox" && x.alive && (x.tools || 0) > 0);
      // Bridge-drop alert: a clear, persistent red banner the moment a
      // previously-connected bridge goes offline. Clears on reconnect.
      if (wasConnected && !s.connected) bridgeAlert(true);
      if (s.connected) bridgeAlert(false);
      wasConnected = s.connected;
      // Once the bridge has connected at least once, onboarding is done: never
      // resurface the "download the bridge" setup card again (otherwise, if the
      // bridge later drops, it would reappear on top of the bridge-lost banner).
      if (s.connected && !setupSeen) {
        setupSeen = true;
        try { chrome.storage.local.set({ zsSetupSeen: true }); } catch {}
      }
      renderBar();
      refreshSetup(s.connected);
    }

    // The page outlived its extension build (reload / Chrome auto-update /
    // disable+enable). Distinct from bridgeAlert on purpose: opposite cause,
    // opposite fix, and this one NEVER self-heals, so the banner has no Close
    // button and offers the reload directly rather than telling the user to go
    // restart a bridge that was never down.
    function staleExtensionAlert() {
      // Latch it BEFORE painting, so the bar drops its frozen "Agent active ·
      // N tools" in the same pass and never contradicts the banner.
      A.staleExtension = true;
      renderBar();
      if (bridgeBannerEl) { bridgeBannerEl.remove(); bridgeBannerEl = null; }
      if (root.querySelector(".zs-banner.zs-stale")) return;
      const b = document.createElement("div");
      b.className = "zs-banner limit zs-stale";
      b.innerHTML = `<div class="zs-banner-t">Reload page</div>
        <div class="zs-banner-m">snapgentV4 was updated. Reload this page to continue.</div>
        <div class="zs-banner-acts"><button class="zs-banner-reload">Reload page</button></div>`;
      b.querySelector(".zs-banner-reload").addEventListener("click", () => location.reload());
      root.appendChild(b);
      bridgeBannerEl = b;
    }

    // Show (on=true) / clear (on=false) the bridge-disconnected red banner.
    function bridgeAlert(on) {
      if (!on) {
        if (bridgeBannerEl) { bridgeBannerEl.remove(); bridgeBannerEl = null; }
        return;
      }
      if (bridgeBannerEl) return; // already shown
      const b = document.createElement("div");
      b.className = "zs-banner limit";
      b.innerHTML = `<div class="zs-banner-t">Bridge disconnected</div>
        <div class="zs-banner-m">Local bridge stopped. Run start.bat and keep the selected target app open.</div>
        <div class="zs-banner-acts"><button class="zs-banner-x">Close</button></div>`;
      b.querySelector(".zs-banner-x").addEventListener("click", () => { b.remove(); if (bridgeBannerEl === b) bridgeBannerEl = null; });
      root.appendChild(b);
      bridgeBannerEl = b;
    }

    // Show (v=true) / hide the "■ Stop" button while the agent is busy. The
    // primary action button swaps out for it (handled in renderBar via busy).
    // Forced hidden during bootstrap (A.starting) so the bar stays on "Starting…"
    // (else it flickers Starting → Stop → Starting as generation toggles). The
    // caller decides the rest, including native-stop de-duplication.
    function showStop(v) {
      if (!stopBtn) return;
      // Stay visible while winding down (A.stopping), so the button doesn't blink
      // off when the live generation signal toggles as the loop drains.
      const allow = (v || A.stopping) && !A.starting;
      const was = stopBtn.hidden;
      stopBtn.hidden = !allow;
      // Restore the normal, clickable Stop look whenever we're shown for a fresh
      // active turn (not a stop-in-progress).
      if (allow && !A.stopping && stopBtn.dataset.state === "stopping") {
        stopBtn.disabled = false;
        stopBtn.innerHTML = `<svg class="zs-stop-ic" width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="2"/></svg><span>Stop</span>`;
        delete stopBtn.dataset.state;
      }
      if (was !== stopBtn.hidden) renderBar(); // reflect the action/stop swap
    }

    // Instant feedback the moment the user clicks Stop: lock the button into a
    // disabled stopping state so they see it registered, even though the
    // loop takes a beat to actually wind down (finish the in-flight tool/await).
    function markStopping() {
      if (!stopBtn) return;
      stopBtn.hidden = false;
      stopBtn.disabled = true;
      stopBtn.dataset.state = "stopping";
      stopBtn.innerHTML = `<span class="zs-spin" aria-hidden="true"></span><span>Stopping…</span>`;
      renderBar();
    }

    // A gentle, one-time nudge: the user typed on a fresh chat without starting
    // the agent. We do NOT block the send (plain chat is fine) - we just point at
    // the Start button so they discover how to enable Roblox control.
    let nudged = false;
    function nudgeStart() {
      if (A.started || !P.isFreshChat()) return;
      if (!nudged) {
        nudged = true;
        toast(`Click “▶︎ Start” to begin.`);
      }
      if (!actionBtn) return;
      actionBtn.classList.add("zs-flash");
      setTimeout(() => actionBtn.classList.remove("zs-flash"), 1200);
    }

    // ── Theme auto-detection (light / dark) ─────────────────────────────────
    // The panel and the in-conversation chips are dark-themed by default. On a
    // LIGHT host page the chips' light text on a near-transparent tint becomes
    // invisible, so we detect the page's effective background luminance and add
    // `.zs-light` to <html>; overlay.css then flips to readable light colours.
    // Most chat sites declare their theme EXPLICITLY (a `dark`/`light` class on
    // <html>/<body>, a data-theme attribute, or CSS color-scheme) - far more
    // reliable than luminance, since many (e.g. z.ai) leave <html>/<body> with a
    // transparent background and paint the theme on a deeper container. Returns
    // "light" | "dark" | null (no explicit signal).
    function pageThemeHint() {
      const de = document.documentElement, b = document.body;
      const cls = (de.className + " " + (b ? b.className : "")).toLowerCase();
      if (/\bdark\b/.test(cls)) return "dark";
      if (/\blight\b/.test(cls)) return "light";
      const attr = (de.getAttribute("data-theme") || de.getAttribute("data-color-mode") ||
                    de.getAttribute("data-color-scheme") || "").toLowerCase();
      if (/dark/.test(attr)) return "dark";
      if (/light/.test(attr)) return "light";
      const cs = (getComputedStyle(de).colorScheme || "").toLowerCase();
      if (/dark/.test(cs) && !/light/.test(cs)) return "dark";
      if (/light/.test(cs) && !/dark/.test(cs)) return "light";
      return null;
    }
    // Fallback only: luminance of the first opaque background up the tree.
    function effectiveBg() {
      let n = document.body;
      while (n && n !== document.documentElement) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && !/(transparent)/.test(c) && !/,\s*0\s*\)$/.test(c)) return c;
        n = n.parentElement;
      }
      return getComputedStyle(document.documentElement).backgroundColor || "rgb(255,255,255)";
    }
    function applyTheme() {
      let light;
      const hint = pageThemeHint();
      if (hint) {
        light = hint === "light";
      } else {
        const m = (effectiveBg().match(/\d+(?:\.\d+)?/g) || []).map(Number);
        if (m.length < 3) return;
        light = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2] > 140;
      }
      document.documentElement.classList.toggle("zs-light", light);
    }

    // Where the bar lives INSIDE the site's composer. We insert it as a real,
    // in-flow DOM node (between the model tabs and the input on DeepSeek), so it
    // takes the full composer width and never overlaps the site's own controls.
    // The mount point is derived from each provider's composerFrame()+getEditor(),
    // or a provider can override it via barMount(). Returns {parent, before}.
    // The provider decides the exact mount (it knows which element is the input
    // box and where a child reflows cleanly). If a provider doesn't supply one,
    // we fall back to the floating bar rather than risk overlapping its layout.
    function computeBarMount() {
      if (!P.barMount) return null;
      const m = P.barMount();
      return (m && m.parent && m.parent.isConnected) ? m : null;
    }

    // Floating fallback geometry (used only when no inline mount is available).
    const BAR_MAX_W = 560, BAR_GAP = 8;

    // Anchored mode bookkeeping: the composer element whose top padding we are
    // borrowing to seat the bar (see the anchored branch below). Cleared when we
    // leave anchored mode so the site's composer returns to its normal layout.
    let anchorPadEl = null;
    function clearAnchorPad() {
      if (anchorPadEl) { try { anchorPadEl.style.paddingTop = ""; } catch {} anchorPadEl = null; }
    }

    // Position the floating "⚠ unstable" pill just above the bar's left edge.
    function placeUnstable() {
      const u = unstableEl;
      if (!u) return;
      if (!bar || bar.style.display === "none") { if (!u.hidden) u.hidden = true; return; }
      const br = bar.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      // Hide when the bar is off-screen (scrolled away / clipped) so the pill never
      // gets clamped to the viewport edge and floats over unrelated page content.
      if (!br.width || br.bottom < 0 || br.top > vh || br.right < 0 || br.left > vw || br.top < uhGuard()) {
        if (!u.hidden) u.hidden = true;
        return;
      }
      if (u.hidden) u.hidden = false;
      const uh = u.offsetHeight || 20;
      u.style.left = Math.round(br.left) + "px";
      u.style.top = Math.round(br.top - uh - 5) + "px";
    }
    const uhGuard = () => (unstableEl && unstableEl.offsetHeight ? unstableEl.offsetHeight : 20) + 9;

    // Position of the collapsed-status button: OUTSIDE the text input, pinned
    // above the composer's right edge (same band the bar occupies when open), so
    // it never covers the editor, the send/stop control or the voice button.
    function placeDot() {
      if (!dotBtn || dotBtn.hidden) return;
      const e = (P.composerFrame && P.composerFrame()) || (P.barAnchor && P.barAnchor()) || (P.getEditor && P.getEditor());
      if (!e) { dotBtn.style.display = "none"; return; }
      const r = e.getBoundingClientRect();
      if (!r.width) { dotBtn.style.display = "none"; return; }
      dotBtn.style.display = "inline-flex";
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const dw = dotBtn.offsetWidth || 36;
      const dh = dotBtn.offsetHeight || 36;
      const left = Math.max(8, Math.min(vw - dw - 8, Math.round(r.right - dw - 4)));
      const top = Math.max(4, Math.round(r.top - dh - 10));
      dotBtn.style.left = left + "px";
      dotBtn.style.top = top + "px";
    }

    // Host popups (model pickers, menus, dialogs, popovers) that open over the
    // composer band must not sit under our max-z-index bar. Checked ~7x/sec and
    // only against the band the bar occupies, so persistent sidebars never match.
    const POPUP_SEL = '[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog[open],[data-radix-popper-content-wrapper]';
    let popupCheckAt = 0;
    let popupCover = false;
    function hostPopupOverBar() {
      // Never fight our own dropdowns: while one is open the user is mid-click.
      if ((menuEl && !menuEl.hidden) || (targetMenuEl && !targetMenuEl.hidden)) return false;
      const now = Date.now();
      if (now - popupCheckAt < 300) return popupCover;
      popupCheckAt = now;
      popupCover = false;
      try {
        const f = (P.composerFrame && P.composerFrame()) || (P.getEditor && P.getEditor());
        if (!f) return false;
        const fr = f.getBoundingClientRect();
        if (!fr.width) return false;
        const band = { left: fr.left, right: fr.right, top: fr.top - 56, bottom: fr.top + 44 };
        for (const el of document.querySelectorAll(POPUP_SEL)) {
          if ((root && root.contains(el)) || (bar && bar.contains(el))) continue;
          if (el.contains(f) || f.contains(el) || (bar && el.contains(bar))) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 60 || r.height < 40) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === "hidden" || cs.display === "none" || cs.opacity === "0" || el.getAttribute("aria-hidden") === "true") continue;
          if (r.left < band.right && r.right > band.left && r.top < band.bottom && r.bottom > band.top) {
            popupCover = true;
            break;
          }
        }
      } catch {}
      return popupCover;
    }

    function placeBar() {
      barRaf = requestAnimationFrame(placeBar);
      if (!bar) return;
      const menuOpen = !!(menuEl && !menuEl.hidden);
      const targetOpen = !!(targetMenuEl && !targetMenuEl.hidden);
      if (bar.classList.contains("zs-menu-open") !== menuOpen) bar.classList.toggle("zs-menu-open", menuOpen);
      if (bar.classList.contains("zs-target-open") !== targetOpen) bar.classList.toggle("zs-target-open", targetOpen);

      // Self-heal: a SPA navigation or a full re-render on the host (seen on Arena
      // when the message frame jumps/teleports to the bottom) can detach our whole
      // #zs-root from <html>, taking the bar with it - and nothing re-adds it, so
      // the panel just vanishes. Re-append it whenever it's been detached; this
      // rAF loop is resilient (its next frame is scheduled before any body code),
      // so the panel reappears on the very next frame.
      if (root && !root.isConnected) {
        try { document.documentElement.appendChild(root); } catch {}
      }

      // Collapsed on purpose: keep the card down and park the round blue button
      // instead (it sits outside the input). The frame loop stays alive, so the
      // button follows the composer if the layout moves.
      if (hudHidden) {
        bar.style.display = "none";
        clearAnchorPad();
        if (menuEl) menuEl.hidden = true;
        if (targetMenuEl) targetMenuEl.hidden = true;
        if (unstableEl && !unstableEl.hidden) unstableEl.hidden = true;
        placeDot();
        return;
      }
      if (dotBtn && !dotBtn.hidden) dotBtn.hidden = true;

      // The instability warning floats just ABOVE the bar (not inside it), so it
      // never crowds the row on narrow composers like Gemini. Placed AFTER the
      // hide checks below so it never trails a bar that was just hidden.
      if (
        (P.captchaPresent && P.captchaPresent()) ||
        (P.overlayBlocking && P.overlayBlocking()) ||
        hostPopupOverBar()
      ) {
        bar.style.display = "none";
        clearAnchorPad();
        if (menuEl) menuEl.hidden = true;
        if (unstableEl && !unstableEl.hidden) unstableEl.hidden = true;
        return;
      }
      queueMicrotask(placeUnstable);

      // Preferred: in-flow mount inside the composer (no overlap, full width).
      const mount = computeBarMount();
      if (mount) {
        clearAnchorPad();
        if (bar.parentElement !== mount.parent || bar.nextElementSibling !== mount.before) {
          try { mount.parent.insertBefore(bar, mount.before || null); } catch {}
        }
        if (!bar.classList.contains("zs-bar-inline")) {
          bar.classList.add("zs-bar-inline");
          bar.style.cssText = ""; // drop any leftover float positioning
        }
        // Transparent (blends in) when mounted INSIDE the input box; surface card
        // when mounted ABOVE it. The provider's barMount() signals which via .inside.
        bar.classList.toggle("zs-bar-inside", !!mount.inside);
        bar.style.display = "flex";
        if (menuEl && !menuEl.hidden) {
          const br = bar.getBoundingClientRect();
          positionMenu(br);
        }
        return;
      }

      // Anchored mode: the provider wants the integrated, in-composer LOOK but
      // its composer is a framework-reconciled subtree we must NOT insert our
      // node into (e.g. Kimi's Vue tree - inserting #zs-bar there makes Vue's
      // next diff reuse the bar node as a host and nest the editor inside it).
      // So we keep the bar in our own #zs-root, position it (position:fixed) to
      // hug the composer's top edge at full width, and RESERVE that strip with
      // padding-top on the composer so it reads as in-flow without ever becoming
      // a child of the framework's DOM. barAnchor() returns the element to hug.
      const anchorEl = (P.barAnchor && P.barAnchor()) || null;
      if (anchorEl && anchorEl.isConnected) {
        bar.classList.remove("zs-bar-inline", "zs-bar-inside");
        bar.classList.add("zs-bar-anchored");
        if (root && bar.parentElement !== root) root.appendChild(bar);
        const r = anchorEl.getBoundingClientRect();
        if (!r.width) { bar.style.display = "none"; clearAnchorPad(); if (menuEl) menuEl.hidden = true; return; }
        bar.style.display = "flex";
        const bh = bar.offsetHeight || 34;
        if (anchorPadEl && anchorPadEl !== anchorEl) clearAnchorPad();
        anchorPadEl = anchorEl;
        anchorEl.style.paddingTop = (bh + 6) + "px"; // reserve the strip the bar sits in (+gap)
        bar.style.left = Math.round(r.left) + "px";
        bar.style.top = Math.round(r.top) + "px";
        bar.style.width = Math.round(r.width) + "px";
        if (menuEl && !menuEl.hidden) {
          bar.classList.remove("zs-bar-inline"); // ensure fixed geometry for menu math
          positionMenu({ left: r.left, right: r.left + r.width, top: r.top, bottom: r.top + (bar.offsetHeight || 34) });
        }
        return;
      }
      bar.classList.remove("zs-bar-anchored");
      clearAnchorPad();

      // Fallback: float just above the editor (fixed positioning), for sites
      // where no clean inline mount could be resolved.
      if (bar.classList.contains("zs-bar-inline")) {
        bar.classList.remove("zs-bar-inline");
        if (root && bar.parentElement !== root) root.appendChild(bar);
      }
      const f = (P.getEditor && P.getEditor()) || (P.composerFrame && P.composerFrame());
      if (!f) { bar.style.display = "none"; if (menuEl) menuEl.hidden = true; return; }
      bar.style.display = "flex";
      const r = f.getBoundingClientRect();
      if (!r.width) { bar.style.display = "none"; return; }
      const w = Math.min(r.width, BAR_MAX_W);
      const left = Math.round(r.left + (r.width - w) / 2);
      const bh = bar.offsetHeight || 40;
      const top = Math.max(4, Math.round(r.top - bh - BAR_GAP));
      bar.style.width = w + "px";
      bar.style.left = left + "px";
      bar.style.top = top + "px";
      // Keep the open "more" menu anchored to the bar, opening upward.
      if (menuEl && !menuEl.hidden) {
        const br = bar.getBoundingClientRect();
        positionMenu(br);
      }
    }

    // Called by the core's sweep + after state changes: refresh the bar content.
    // (Positioning runs continuously in placeBar; this only updates what's shown.)
    function updateStartGate() { renderBar(); }

    // Masks the input box while the extension types/sends, so the copied text
    // and the submit aren't visible to the user.
    // Returns a FULLY OPAQUE colour that matches what is VISUALLY behind the cover.
    // The cover must hide the typed text, so it can't be translucent - but simply
    // returning the first solid ancestor is wrong when the composer surface itself
    // is translucent: Meta's card is rgba(56,56,56,0.8) over a dark page, so its
    // real on-screen colour is a BLEND (~rgb(50,50,50)), lighter than the bare page
    // (rgb(24,24,25)). Filling the cover with the page colour made it visibly
    // darker than the composer. So collect the background layers from `el` up to
    // the first opaque ancestor and FLATTEN them (alpha compositing) into one solid
    // colour that reproduces the composer's actual appearance.
    function opaqueBg(el) {
      const layers = [];
      let n = el;
      while (n && n !== document.documentElement) {
        const c = parseColor(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) {
          layers.push(c);
          if (c.a >= 0.999) break; // opaque base reached - nothing behind matters
        }
        n = n.parentElement;
      }
      // Guarantee an opaque base at the bottom of the stack.
      if (!layers.length || layers[layers.length - 1].a < 0.999) {
        const base = parseColor(getComputedStyle(document.body).backgroundColor) ||
                     { r: 255, g: 255, b: 255, a: 1 };
        layers.push({ r: base.r, g: base.g, b: base.b, a: 1 });
      }
      // We collected top-most (el) first, so composite from the opaque base (last)
      // upward toward el (first).
      let out = layers[layers.length - 1];
      for (let i = layers.length - 2; i >= 0; i--) out = blendOver(layers[i], out);
      return `rgb(${Math.round(out.r)}, ${Math.round(out.g)}, ${Math.round(out.b)})`;
    }
    // Parse an rgb()/rgba() computed colour into {r,g,b,a}. Returns null for
    // "transparent"/unparseable. getComputedStyle always yields rgb/rgba form.
    function parseColor(c) {
      if (!c || c === "transparent") return null;
      const m = c.match(/rgba?\(([^)]+)\)/i);
      if (!m) return null;
      const p = m[1].split(",").map((x) => parseFloat(x));
      return { r: p[0], g: p[1], b: p[2], a: p.length >= 4 ? p[3] : 1 };
    }
    // Source-over compositing of a (possibly translucent) fg onto an opaque bg.
    function blendOver(fg, bg) {
      const a = fg.a;
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
      };
    }

    function inputCover(on) {
      const ed = P.getEditor();
      // Scrolling up through history hides the busy cover as well: the user is
      // browsing, not watching the agent. The INTENT flag stays untouched, so
      // the cover returns by itself once the scroll window expires and the loop
      // is still genuinely running.
      if (on && scrollSuppressed()) {
        if (cover) cover.style.display = "none";
        if (ed) ed.classList.remove("zs-typing");
        // Cover is hidden while the user browses history, so let the site's own
        // placeholder show again; the intent flag stays on and place() hides it
        // once the cover returns.
        document.documentElement.classList.remove("zs-cover-on");
        cancelAnimationFrame(coverRaf);
        return;
      }
      if (!on) {
        if (cover) { cover.style.display = "none"; cover.dataset.on = ""; }
        if (ed) ed.classList.remove("zs-typing");
        // Agent finished: the composer's own placeholder ("Ask ChatGPT") must
        // come back the moment the cover is lifted (user request 2026-11-18).
        document.documentElement.classList.remove("zs-cover-on");
        cancelAnimationFrame(coverRaf);
        return;
      }
      if (!ed) return;
      // Hide the site's placeholder for as long as the cover is intended on, so
      // "Agent is working…" is the only readable line in the composer band.
      document.documentElement.classList.add("zs-cover-on");
      ed.classList.add("zs-typing"); // make the typed text itself invisible
      if (!cover) {
        cover = document.createElement("div");
        cover.id = "zs-input-cover";
        cover.innerHTML = `<span class="zs-loader" aria-hidden="true"><span class="zs-loader-inner"></span></span><span class="zs-cover-main">Processing</span>`;
        document.documentElement.appendChild(cover);
      }
      cover.dataset.on = "1"; // intent flag: keep the place() loop alive while set
      cover.style.display = "flex";
      const place = () => {
        // Loop runs while the cover is INTENDED on (dataset.on), not while it's
        // visible - so we can hide it for an overlay and still restore it after.
        if (!cover || cover.dataset.on !== "1") return;
        const e = P.getEditor();
        if (!e) { coverRaf = requestAnimationFrame(place); return; }
        // Re-assert the typing mask on the CURRENT editor node: sites that
        // recreate the editor on each inject/clear (Kimi's Vue) drop the class,
        // which would un-hide the raw text and un-cap its height. Cheap idempotent
        // add every frame keeps the mask + height cap glued to the live node.
        if (!e.classList.contains("zs-typing")) e.classList.add("zs-typing");
        // The cover is SIZED to coverTarget() when a provider supplies one, else
        // to the editor node itself. Some composers (Meta AI) make the editable a
        // tiny line inside a much larger rounded card - covering only the editor
        // left the rest of the card exposed and CLICKABLE (a careful click focused
        // the editor and let the user type behind the cover). Meta returns its
        // whole composer card so the cover blankets the entire input band and its
        // pointer-events:auto blocks every click. The typing mask above still lives
        // on the real editor node `e`.
        const covNode = (P.coverTarget && P.coverTarget()) || e;
        // While a blocking modal (login / consent) or bot-check is up, hide the
        // cover so it doesn't sit on top of the modal; it reappears once the
        // overlay clears (the loop keeps running).
        if (
          (P.overlayBlocking && P.overlayBlocking()) ||
          (P.captchaPresent && P.captchaPresent())
        ) {
          cover.style.display = "none";
          coverRaf = requestAnimationFrame(place);
          return;
        }
        cover.style.display = "flex";
        let r = covNode.getBoundingClientRect();
        // Clip the cover to the composer's VISIBLE band. Some composers grow the
        // inner editor node past a scrolling ancestor that clips it (Kimi's Vue
        // RECREATES .chat-input-editor on every inject/clear, dropping the
        // .zs-typing height cap, so the editor balloons to ~1500px while its
        // .chat-input-editor-container caps the visible box via overflow:auto).
        // Measuring the raw editor then centres the cover on the giant editor's
        // midpoint - far below the visible input - so it "vanishes" off the box.
        // Intersect with the nearest clipping ancestor to track what's on screen.
        // The SAME clipping applies horizontally, and for the same reason: a
        // composer whose editor is a flex item grows to its content width when a
        // long unbroken line is injected, while an ancestor with overflow-x:hidden
        // keeps the PAGE looking right. Seen on ChatGPT at Start, where the editor
        // is filled with the (large) system prompt: the inner
        // .prosemirror-parent widened past its `-my-2.5 flex overflow-x-hidden`
        // wrapper, so the cover - position:fixed and sized to the raw rect - stuck
        // out to the RIGHT of the composer card. Clip on each axis independently:
        // the ancestor that clips X is not always the one that clips Y.
        let clipY = false, clipX = false;
        for (let a = covNode.parentElement, i = 0; a && a !== document.body && i < 8 && !(clipX && clipY); a = a.parentElement, i++) {
          const st = getComputedStyle(a);
          const clips = (v) => v === "auto" || v === "scroll" || v === "hidden";
          const ar = a.getBoundingClientRect();
          if (!clipY && clips(st.overflowY)) {
            clipY = true;
            const top = Math.max(r.top, ar.top);
            const bottom = Math.min(r.bottom, ar.bottom);
            if (bottom > top) r = new DOMRect(r.left, top, r.width, bottom - top);
          }
          if (!clipX && clips(st.overflowX)) {
            clipX = true;
            const left = Math.max(r.left, ar.left);
            const right = Math.min(r.right, ar.right);
            if (right > left) r = new DOMRect(left, r.top, right - left, r.height);
          }
        }
        // Never paint outside the composer card. The cover is position:fixed and
        // re-placed every rAF from a freshly measured rect, which is correct while
        // the page is still - but a site that ANIMATES its composer updates layout
        // AFTER our callback, so for the whole animation the cover trails one frame
        // behind. Seen on ChatGPT at Start: injecting the system prompt grows the
        // composer 58px -> 156px, the page gains a scrollbar, the content column
        // narrows and the composer slides 29px left - while the cover kept the
        // previous coordinates and hung 28px past the card's right edge. It only
        // showed on the FIRST send, because afterwards the composer is already
        // docked at the bottom and stops moving. Clamping to the composer frame
        // makes a stale rect impossible to see: worst case the cover is briefly a
        // few px small, which reads as nothing.
        const frame = P.composerFrame && P.composerFrame();
        if (frame) {
          const fr = frame.getBoundingClientRect();
          // Only clamp to a frame that really wraps the cover target, so a provider
          // whose frame is narrower than its editor can never shrink the cover.
          const cx = r.left + r.width / 2;
          if (fr.width > 0 && fr.left <= cx && fr.right >= cx) {
            const left = Math.max(r.left, fr.left);
            const right = Math.min(r.right, fr.right);
            if (right - left > 40) r = new DOMRect(left, r.top, right - left, r.height);
          }
        }
        // Optionally overshoot the editor box by PAD px on every side. Some
        // composers (Gemini's Quill) keep typed text near rounded corners, so a
        // cover sized EXACTLY to the editor leaves slivers of text peeking; those
        // providers set coverPad to bleed past the edges. A native <textarea>
        // (DeepSeek) needs none - overshooting there just makes the cover overflow
        // the composer, so it defaults to 0.
        const PAD = P.coverPad || 0;
        // Optional vertical nudge: some composers (Gemini's Quill) report an
        // editor rect that sits a few px below the visual input box centre, so
        // the centred "Agent is working…" text looks low. A provider can shift it.
        const OFFY = P.coverOffsetY || 0;
        // Height is at least MIN_H so the label is readable even over a
        // single-line composer. CENTER the cover on the editor's vertical middle
        // rather than anchoring its TOP to the editor top: a short (e.g. 20px)
        // textarea bumped to 36px would otherwise grow only DOWNWARD, leaving the
        // "Agent is working…" label sitting high in the composer's input band
        // (seen on Cloudflare's 1-line textarea). For a composer already taller
        // than MIN_H the maths reduces to the old `r.top - PAD`, so DeepSeek/Gemini
        // are unchanged.
        // Hard ceiling: even though .zs-typing caps the editor's visual height
        // (see overlay.css), belt-and-suspenders clamp the cover so a composer
        // whose growing element escapes that CSS cap on some provider can never
        // turn the "Agent is working…" cover into a full-page white slab.
        const MAXH = P.coverMaxH || 200;
        const h = Math.min(Math.max(r.height + PAD * 2, 36), MAXH);
        const centerY = r.top + r.height / 2 + OFFY;
        cover.style.left = (r.left - PAD) + "px";
        cover.style.top = (centerY - h / 2) + "px";
        cover.style.width = (r.width + PAD * 2) + "px";
        cover.style.height = h + "px";
        // TRANSPARENT surface (user request 2026-11-18: "background item di bikin
        // transparant aja"). The typed text is already invisible via .zs-typing,
        // so the cover does not need a painted slab - it just has to sit on top
        // and eat the clicks. Kept deliberately not opaque: matching the composer
        // colour read as a solid block dropped over the input.
        cover.style.background = "transparent";
        // When the cover blankets a whole composer card (coverTarget), match its
        // corner radius so the cover's square corners don't poke past the card's
        // rounded ones. Editor-sized covers keep the CSS default.
        if (P.coverTarget) cover.style.borderRadius = getComputedStyle(covNode).borderRadius;
        coverRaf = requestAnimationFrame(place);
      };
      place();
    }

    function toast(msg) {
      const t = document.createElement("div");
      t.className = "zs-toast";
      t.textContent = msg;
      root.appendChild(t);
      setTimeout(() => t.classList.add("show"), 10);
      setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 3500);
    }

    // Live "what it is doing right now" line under the cover label, fed by the
    // 200ms meter: the streaming token estimate while the model writes the call,
    // then the command + measured time while the bridge runs it. Without it the
    // cover was a static "Agent is working…" for whole minutes.
    function setCoverDetail(text) {
      if (!cover || cover.dataset.on !== "1") return;
      let sub = cover.querySelector(".zs-cover-sub");
      if (!sub) {
        sub = document.createElement("span");
        sub.className = "zs-cover-sub";
        cover.appendChild(sub);
      }
      const next = text || "";
      if (sub.textContent !== next) sub.textContent = next;
    }

    function banner(kind, title, msg) {
      const b = document.createElement("div");
      b.className = `zs-banner ${kind}`;
      b.innerHTML = `<div class="zs-banner-t"></div><div class="zs-banner-m"></div>
        <div class="zs-banner-acts">
          <button class="zs-banner-x">Close</button>
        </div>`;
      b.querySelector(".zs-banner-t").textContent = title;
      b.querySelector(".zs-banner-m").textContent = msg;
      b.querySelector(".zs-banner-x").addEventListener("click", () => b.remove());
      root.appendChild(b);
    }

    // Left-hand snapgentV3 popup showing the latest screen_capture. Fed from the
    // in-memory base64 (a data: URL always renders), so it works identically on
    // every provider and never touches the site's DOM. Only the most recent
    // capture is kept - a new one replaces the old.
    function showImages(images, toolName) {
      root.querySelectorAll(".zs-shot").forEach((e) => e.remove());
      const wrap = document.createElement("div");
      wrap.className = "zs-shot";
      const hdr = document.createElement("div");
      hdr.className = "zs-shot-hdr";
      const ttl = document.createElement("span");
      ttl.className = "zs-shot-ttl";
      ttl.textContent = `${toolName} · ${images.length} image${images.length > 1 ? "s" : ""}`;
      const close = document.createElement("button");
      close.className = "zs-shot-x";
      close.textContent = "✕";
      close.addEventListener("click", () => wrap.remove());
      hdr.appendChild(ttl);
      hdr.appendChild(close);
      wrap.appendChild(hdr);
      const body = document.createElement("div");
      body.className = "zs-shot-body";
      for (const img of images) {
        const el = document.createElement("img");
        el.className = "zs-shot-img";
        el.src = `data:${img.mimeType || "image/jpeg"};base64,${img.data}`;
        body.appendChild(el);
      }
      wrap.appendChild(body);
      root.appendChild(wrap);
    }

    build();
    return { setStatus, renderBar, setTarget: (id) => { setTarget(id); renderBar(); }, getTargetName, staleExtensionAlert, setStarted, setStarting, showStop, markStopping, inputCover, setCoverDetail, toast, banner, showImages, nudgeStart, updateStartGate, refreshSetup, getCustomPrompt, openMenu: (toSupport?: boolean) => openMenuFn && openMenuFn(toSupport) };
    }


  return { createOverlay };
})();
