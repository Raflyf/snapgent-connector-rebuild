// SPDX-License-Identifier: GPL-3.0-or-later
// core/camouflage.ts - tool chip rendering, turn decoration, and DOM camouflage.
var ZSCamouflage: Record<string, any> = (() => {
  "use strict";

  function createCamouflage(ctx: Record<string, any>) {
    const {
      P, A, diag, bareToolName, rememberImageTool, IMAGE_FEEDBACK_RE,
      feedbackIsError, argSummary, callBody, isRememberedHalted, forgetHalted,
      isRememberedExecuted, RESUME_FRESH_MS,
    } = ctx;

  // ════════════════════════════════════════════════════════════════════════
  //  SVG ICON SET  (stroke = currentColor, inherits the chip's theme colour)
  // ════════════════════════════════════════════════════════════════════════
  const SVG = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  const ICONS = {
    screen:  SVG('<rect x="3" y="4" width="18" height="13" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>'),
    roblox:  SVG('<path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>'),
    read:    SVG('<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'),
    edit:    SVG('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
    generate: SVG('<path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"/>'),
    tool:    SVG('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2-2z"/>'),
    result:  SVG('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
    check:   SVG('<polyline points="20 6 9 17 4 12"/>'),
    // Bell - the mid-session system-prompt re-statement. Deliberately NOT the
    // gear: the gear means "the agent is starting up", and a reminder is the
    // opposite (a session already long enough to need re-anchoring).
    remind:  SVG('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>'),
    error:   SVG('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'),
    gear:    SVG('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.17V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 8 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15H4.5a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 6 8a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 11 4.6h.09A1.65 1.65 0 0 0 12 3.09 2 2 0 0 1 16 3v.09A1.65 1.65 0 0 0 19 4.6l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 21.4 11h.1a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.5 1z"/>'),
  };
  const SPIN = '<span class="zs-spin"></span>';

  function iconFor(category, phase) {
    if (phase === "run") return SPIN;
    if (phase === "err") return ICONS.error;
    if (phase === "done") return ICONS.check;
    if (phase === "result") return ICONS.result;
    if (phase === "sys") return ICONS.gear;
    if (phase === "remind") return ICONS.remind;
    return ICONS[category] || ICONS.tool;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  CAMOUFLAGE / DECORATION  (chips are real "tool cards": header + an
  //  expandable body, themed by tool category and execution state)
  // ════════════════════════════════════════════════════════════════════════

  // Strip every trace of our decoration from a node. Needed because sites
  // virtualize (recycle) turn nodes: a node that was a command/result card can
  // be reused to render unrelated text.
  function resetDecoration(item) {
    const chip = item.querySelector(".zs-chip");
    if (chip) chip.remove();
    item.classList.remove("zs-hidden");
    item.querySelectorAll(".zs-hidden-part").forEach((e) => e.classList.remove("zs-hidden-part"));
    item.querySelectorAll(".zs-tool-hide").forEach((e) => e.classList.remove("zs-tool-hide"));
    item.querySelectorAll(".zs-cmd-mask").forEach((e) => e.classList.remove("zs-cmd-mask"));
    delete item.dataset.zs;
    delete item.dataset.zsig;
    delete item.dataset.zphase;
    delete item.dataset.zStopped;
    delete item.dataset.zargs;
    delete item.dataset.zopen;
    delete item.dataset.zanim;
    delete item.dataset.zdurfinal;
    delete item.dataset.zRegenLen;
    delete item.dataset.zRegenAt;
    delete item.__zsChip;
  }

  // A chip may only be painted on a TURN node. Sites virtualize: they detach
  // and recycle turn nodes, and a chip whose turn was torn down has been seen
  // surviving as a DIRECT CHILD OF <main> - measured live 2026-11-18, a "run"
  // card parked at the very top of the transcript, overlapping ChatGPT's chat
  // header while its elapsed time kept climbing forever. A container of turns
  // (or the app shell itself) is never a valid host: refuse to mount there and
  // strip any chip that already slipped out.
  function isTurnHost(el) {
    if (!el || !el.tagName) return false;
    if (el === document.body || el === document.documentElement) return false;
    if (el.tagName === "MAIN") return false;
    const sel = (P && P.msgSel) || "";
    if (!sel) return true;
    try {
      // The host a provider hands us is either the turn itself or a block
      // INSIDE it; both are fine. Only a node that is neither - and that holds
      // several turns - is a container the chip must never be pinned to.
      if (el.matches(sel) || el.closest(sel)) return true;
      if (el.querySelectorAll(sel).length > 2) return false;
    } catch {}
    return true;
  }

  // Injections live in a container that, on ChatGPT's 2026-11 layout, ALSO
  // holds the answer the model wrote. Masking the container therefore hid the
  // answer (chips with no narration between them). A provider can name the
  // exact subtree holding the injected text; everything else stays visible.
  function injectedHidePart(item) {
    try {
      return item && (P.injectedHideNode ? P.injectedHideNode(item) : null);
    } catch { return null; }
  }
  function hideInjectedWhole(item) {
    const part = injectedHidePart(item);
    if (part) {
      item.classList.remove("zs-hidden");
      part.classList.add("zs-hidden-part");
      return;
    }
    item.classList.add("zs-hidden");
  }
  function unhideInjectedWhole(item) {
    const part = injectedHidePart(item);
    if (part) part.classList.remove("zs-hidden-part");
    item.classList.remove("zs-hidden");
  }
  function injectedWholeHidden(item) {
    if (item.classList.contains("zs-hidden")) return true;
    const part = injectedHidePart(item);
    if (part && part.classList.contains("zs-hidden-part")) return true;
    return !!item.querySelector(".zs-hidden-part");
  }

  function findAlignedReplyRect(item, hostLeft) {
    const selectors = [
      ".markdown > p",
      ".markdown",
      "model-thoughts > *",
      "model-thoughts",
      ".presented-response-container",
      ".response-container-content",
      "message-content > *",
      "message-content",
    ];
    for (const sel of selectors) {
      for (const el of item.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 80 && r.left > hostLeft + 8) return r;
      }
    }
    const peerUser =
      (item.parentElement && item.parentElement.querySelector("user-query")) ||
      document.querySelector("user-query");
    if (peerUser) {
      const r = peerUser.getBoundingClientRect();
      if (r.width > 80 && r.left > hostLeft + 8) return r;
    }
    return null;
  }

  function alignChip(item, chip, whole) {
    if (!chip) return;
    if (P.chipAlignToReply && !whole && P.isAssistantItem && P.isAssistantItem(item)) {
      const hostEl = chip.parentElement;
      if (hostEl) {
        const hr = hostEl.getBoundingClientRect();
        const rr = hr.width > 80 ? findAlignedReplyRect(item, hr.left) : null;
        if (rr) {
          const dx = Math.max(0, Math.round(rr.left - hr.left));
          const maxW = Math.round(rr.width) + "px";
          const ml = dx + "px";
          if (chip.style.marginLeft !== ml) chip.style.marginLeft = ml;
          if (chip.style.maxWidth !== maxW) chip.style.maxWidth = maxW;
        }
      }
    } else if (chip.style.marginLeft || chip.style.maxWidth) {
      chip.style.marginLeft = "";
      chip.style.maxWidth = "";
    }
  }

  const decorate = {
    // Core renderer. opts: {label, detail, body, category, phase, cls, whole}
    chip(item, opts) {
      const { label, detail = "", body = "", category = "tool", phase, cls, whole } = opts;
      let chip = item.querySelector(".zs-chip");
      const hasBody = !!body;
      // The sweep calls us on nearly every DOM mutation, and the detail string
      // changes character by character while a command streams. Rebuilding
      // innerHTML on every one of those re-created the spinner and the state
      // icon ~4x/s: the ring restarted (a visible BLINK), the icon-pop animation
      // never reached its end so a FINISHED card showed no icon at all
      // (measured 2026-11-18: done chip's svg stuck at opacity:0 inside
      // zs-icon-pop), and a card the user had expanded lost its `open` class on
      // the next pass. Build the shell ONCE, then patch icon/label/detail in
      // place and carry the open state across every repaint.
      if (!isTurnHost(item)) {
        // Detached/recycled turn (or the app shell): never paint a chip here.
        if (chip && chip.parentElement === item) chip.remove();
        return null;
      }
      if (!chip) chip = document.createElement("div");
      // Open state outlives the NODE: ChatGPT/React replaces the turn's subtree
      // on unrelated updates, our chip element is re-created (chipGone), and the
      // fresh node has no `open` class - a card the user had just expanded
      // snapped shut ~1s later ("pas diklik ga mau kebuka", 2026-11-18). The
      // turn element (and its dataset) survives that churn, so the user's
      // decision is mirrored there and re-applied to every rebuilt chip.
      const wasOpen = chip.classList.contains("open") || item.dataset.zopen === "1";
      const keepEnter = chip.classList.contains("zs-chip-enter");
      const wantCls = `zs-chip cat-${category} ${cls || ""}${wasOpen ? " open" : ""}${keepEnter ? " zs-chip-enter" : ""}`;
      if (chip.className.trim() !== wantCls.trim()) chip.className = wantCls;

      let head = chip.querySelector(".zs-chip-head");
      if (!head) {
        chip.innerHTML =
          `<div class="zs-chip-head">` +
            `<span class="zs-chip-ic"></span>` +
            `<span class="zs-chip-tx"></span>` +
            `<span class="zs-chip-dt"></span>` +
          `</div>`;
        head = chip.querySelector(".zs-chip-head");
        head.style.cursor = "pointer";
        // Delegated once: the handler used to be re-bound on every innerHTML
        // rebuild, and the rebuild also wiped `open`, so a click looked dead.
        head.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const openNow = chip.classList.toggle("open");
          if (openNow) item.dataset.zopen = "1";
          else delete item.dataset.zopen;
        });
      }
      // Chevron exists only when there is a body to reveal.
      const cvNow = head.querySelector(".zs-chip-cv");
      if (hasBody && !cvNow) {
        head.insertAdjacentHTML("beforeend", `<span class="zs-chip-cv">${SVG('<polyline points="6 9 12 15 18 9"/>')}</span>`);
      } else if (!hasBody && cvNow) {
        cvNow.remove();
      }
      const bodyNow = chip.querySelector(".zs-chip-body");
      if (hasBody && !bodyNow) {
        chip.insertAdjacentHTML("beforeend", `<div class="zs-chip-body"><pre></pre></div>`);
      } else if (!hasBody && bodyNow) {
        bodyNow.remove();
      }

      // Icon: rewritten ONLY when the state changes, so the ring keeps turning
      // through the whole run and the settled tick pops exactly once.
      const icEl = chip.querySelector(".zs-chip-ic");
      const iconKey = `${category}|${phase}`;
      if (icEl && icEl.dataset.zicon !== iconKey) {
        icEl.dataset.zicon = iconKey;
        icEl.innerHTML = iconFor(category, phase);
      }
      const txEl = chip.querySelector(".zs-chip-tx");
      if (txEl && txEl.textContent !== label) txEl.textContent = label;

      // Entrance animation: once per turn+label, silent on repaint.
      const zanim = `${category}|${label}`;
      if (item.dataset.zanim !== zanim) {
        item.dataset.zanim = zanim;
        chip.classList.add("zs-chip-enter");
        setTimeout(() => chip.classList.remove("zs-chip-enter"), 300);
      }

      // Detail line: argument summary plus the live (run) or frozen (settled)
      // duration. Written here immediately - the 200ms ticker would otherwise
      // leave a fresh card showing the bare tool name.
      if (chip.querySelector(".zs-chip-dt")) {
        const dtEl = chip.querySelector(".zs-chip-dt");
        let dtText = detail;
        if (phase === "run" && item && item.dataset.zrunstart) {
          const ms = Date.now() - (+item.dataset.zrunstart || Date.now());
          const dur = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
          dtText = detail ? `${detail} · ${dur}` : dur;
        } else if (!whole && (phase === "done" || phase === "err" || phase === "idle")) {
          const keep = detail || item.dataset.zargs || "";
          dtText = [keep, item.dataset.zdurfinal || ""].filter(Boolean).join(" · ");
        }
        if (dtEl.textContent !== dtText) dtEl.textContent = dtText;
      }
      if (hasBody) {
        const pre = chip.querySelector(".zs-chip-body pre");
        if (pre && pre.textContent !== body) pre.textContent = body;
      }

      // LIVE DURATION. A running chip that only shows the tool NAME ("list_dir")
      // for the whole call reads as a stuck loader: the user cannot tell whether
      // anything is happening (report 2026-11-18, ChatGPT vs Claude's
      // "run_command command: bash · 39.0s"). The static detail (argument
      // summary) is painted above; here we stamp the start instant on the chip
      // so the global ticker can append the elapsed time to that same
      // .zs-chip-dt span - `path: x · 12.4s` - and keep it climbing.
      // The start is only set when absent so a re-render mid-run (detail
      // changed → innerHTML rebuilt) keeps counting from the real start.
      if (phase === "run" && !whole) {
        if (!item.dataset.zrunstart) item.dataset.zrunstart = String(Date.now());
        // Remember the argument summary so the settled card can still show
        // "path: … · 1.3s" after the loop stops passing it.
        if (detail) item.dataset.zargs = detail;
        chip.dataset.zstart = item.dataset.zrunstart;
        chip.dataset.zdt = detail || "";
      } else {
        // Freeze the total run time before dropping the start stamp, so the
        // done/err card keeps a final duration instead of losing it entirely.
        if (item && !whole && item.dataset.zrunstart &&
            (phase === "done" || phase === "err" || phase === "idle")) {
          const ms = Date.now() - (+item.dataset.zrunstart || Date.now());
          item.dataset.zdurfinal = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
          const dtEl = chip.querySelector(".zs-chip-dt");
          if (dtEl && !dtEl.textContent) {
            const keep = detail || item.dataset.zargs || "";
            const text = [keep, item.dataset.zdurfinal].filter(Boolean).join(" · ");
            if (text) dtEl.textContent = text;
          }
        }
        delete item.dataset.zrunstart;
        delete chip.dataset.zstart;
        delete chip.dataset.zdt;
      }

      if (whole) {
        // Fully injected turn (result / sys) → hide what carries the injected
        // text. On a dual-side turn that is only the user bubble, so the
        // model's answer in the same container survives (see injectedHidePart).
        if (chip.parentElement !== item) item.insertBefore(chip, item.firstChild);
        hideInjectedWhole(item);
      } else {
        unhideInjectedWhole(item);
        // findToolBlockSpot ALSO applies the .zs-tool-hide classes (its real job);
        // we call it for that even when we don't use its returned position.
        const spot = P.findToolBlockSpot(item, chip);
        if (P.chipAtItemLevel) {
          // Site re-renders the turn's content subtree (Angular/Gemini), which
          // wipes any chip placed INSIDE it. Anchor the chip at the turn-element
          // level instead, where it survives those re-renders; the hide classes
          // (re-applied by the sweep) handle masking the raw block.
          // A provider may supply chipAnchor(item) to redirect the chip into a
          // descendant (e.g. Kimi's turn is a flex ROW [avatar | content];
          // inserting at item.firstChild would make the chip the avatar's flex
          // sibling and shove the layout sideways, so it anchors in the content
          // column instead). Default: the turn root.
          const anchor = (P.chipAnchor && P.chipAnchor(item)) || item;
          // Default: pin the chip as the FIRST child - simple and immune to the
          // site re-appending fresh content later. A provider may opt into
          // `chipAppend` to place it LAST instead (reads in the model's actual
          // order: narration, then the tool call it wrote at the end of the
          // turn). `chipTrailRef(item)` lets it name a fixed trailing sibling
          // (e.g. Qwen's action-buttons row) the chip must stay BEFORE even
          // when "last" - see ensureOwnedChip's drift check for why this needs
          // upkeep that firstChild pinning never did.
          const wantLast = !!P.chipAppend;
          const trailRef = wantLast && P.chipTrailRef ? P.chipTrailRef(item) : null;
          const inPlace = chip.parentElement === anchor &&
            (wantLast ? chip.nextElementSibling === trailRef : anchor.firstElementChild === chip);
          if (!inPlace) {
            if (wantLast) anchor.insertBefore(chip, trailRef); // trailRef=null -> append
            else anchor.insertBefore(chip, anchor.firstChild);
          }
        } else if (spot) {
          spot.parent.insertBefore(chip, spot.ref);
        } else if (!chip.parentElement) {
          item.insertBefore(chip, item.firstChild);
        }
      }
      item.dataset.zs = cls || "1";
      // Remember the exact opts so a chip wiped by a site re-render can be
      // rebuilt identically (see ensureOwnedChip / the chipGone guards).
      alignChip(item, chip, whole);
      item.__zsChip = { ...opts };
      return chip;
    },

    // Re-apply a loop-owned chip after a site re-render wiped it (chip removed
    // and/or the .zs-tool-hide classes stripped). The loop owns the label/phase,
    // so we rebuild from the stored opts rather than re-running classification.
    ensureOwnedChip(item) {
      const opts = item.__zsChip;
      if (!opts) return;
      const chipEl = item.querySelector(".zs-chip");
      const chipGone = !chipEl;
      let rawVisible = false;
      if (!opts.whole) {
        // NOTE the thinking exclusion: reasoning models QUOTE the command
        // JSON/###LUA### in their think area, which the camouflage never hides
        // (by design) - counting those as "raw block visible" made this
        // rebuild fire on EVERY sweep forever (60Hz spam, seen live).
        rawVisible = [...item.querySelectorAll("pre, p, [class*='code'], .cm-line")].some(
          (e) => !e.closest(".zs-tool-hide") && !e.closest(".zs-chip") &&
                 !(P.thinkingSel && e.closest(P.thinkingSel)) &&
                 // Some sites (Arena) wrap a code block in a bare outer <pre>
                 // that has no hide class of its own - the real content (and
                 // the .zs-tool-hide class) live on a child wrapper instead.
                 // closest() only checks ancestors, so without this the outer
                 // <pre> reads as "raw command visible" FOREVER (its own
                 // textContent includes the hidden child's text), causing an
                 // infinite rebuild loop (~60/s, seen live on Arena).
                 !e.querySelector(".zs-tool-hide") &&
                 ZSParse.hasCommandShape(e.textContent || ""));
      }
      // A provider opted into `chipAppend` (chip trails the reply text instead
      // of pinning first) has no equivalent of firstChild's immunity to churn:
      // a site re-render can re-append fresh reply content AFTER our chip,
      // silently shoving it back above the text it was meant to trail. Catch
      // that drift too, not just an outright wipe - it's cheap (one property
      // read) and only applies to opted-in providers (Qwen).
      let drifted = false;
      if (!opts.whole && !chipGone && P.chipAtItemLevel && P.chipAppend) {
        const anchor = (P.chipAnchor && P.chipAnchor(item)) || item;
        const trailRef = P.chipTrailRef ? P.chipTrailRef(item) : null;
        drifted = chipEl.parentElement === anchor && chipEl.nextElementSibling !== trailRef;
      }
      if (chipGone || rawVisible || drifted) {
        // Tracker: the site wiped a loop-owned chip (re-render/node churn).
        diag("chip.rebuild", { name: opts.label, phase: opts.phase, chipGone, rawVisible, drifted });
        this.chip(item, opts);
      } else if (chipEl) {
        alignChip(item, chipEl, !!opts.whole);
      }
    },

    // owned=true → the agentic loop manages this item; the observer backs off.
    toolBox(item: any, name: string, phase: string, detail = "", owned = false, body = "", category = "") {
      if (!item) return;
      // Tracker: every phase TRANSITION of a command chip, with who drove it.
      // "loop" = the agentic loop (authoritative), "sweep" = DOM classification.
      if (item.dataset.zphase !== phase) {
        diag("chip.phase", {
          name, from: item.dataset.zphase || "(new)", to: phase,
          by: owned ? "loop" : "sweep", detail: detail || "",
        });
      }
      const cls = phase === "run" ? "run" : phase === "err" ? "err" : phase === "idle" ? "idle" : "done";
      this.chip(item, {
        label: name, detail: detail || "", body: body || "",
        category: category || ZS.toolCategory(name), phase, cls,
      });
      item.dataset.zphase = phase;
      if (owned) item.dataset.zloop = "1";
    },

    classify(item, next) {
      if (item.dataset.zloop) { this.ensureOwnedChip(item); return; } // loop owns it
      const txt = P.classifyText(item, ".zs-chip"); // excludes thinking AND our chip

      // NOTE on the "needs re-apply" guards below: some sites (Gemini/Angular)
      // re-render a turn's CHILDREN on every update - our chip and the
      // .zs-tool-hide classes are wiped while the dataset flags on the turn
      // element itself survive. So "already decorated" must always be
      // double-checked against the chip actually being present in the DOM.
      const chipGone = !item.querySelector(".zs-chip");

      // 1a. A mid-session RE-STATEMENT of the system prompt. Checked before the
      //     bootstrap branch because it carries SYS_MARKER too (that marker is
      //     what hides it), and without this it inherited the bootstrap's
      //     "Starting Up" gear - which reads as if the agent restarted, exactly
      //     the confusion Seb reported. Never animated: nothing is starting.
      if (txt.includes(ZS.RESEND_MARKER)) {
        if (item.dataset.zs !== "resend" || chipGone) {
          // The rider travels ON a tool result, so this one turn is both things.
          // Name the tool in the detail rather than dropping it - otherwise that
          // result is the only one in the conversation with no visible outcome.
          const m = txt.match(/Output of '([^']+)'/);
          this.chip(item, {
            label: "Reminder",
            detail: m ? `with ${m[1]} result` : "",
            category: "remind", phase: "remind", cls: "sys", whole: true,
          });
          item.dataset.zs = "resend";
          item.dataset.zphase = "remind";
        }
        return;
      }

      // 1. System-prompt bootstrap turn → animated while starting, gear when done.
      if (txt.includes(ZS.SYS_MARKER)) {
        const phase = A.starting ? "run" : "sys";
        if (item.dataset.zs !== "sys" || item.dataset.zphase !== phase || chipGone) {
          this.chip(item, { label: "Starting Up", category: "tool", phase, cls: "sys", whole: true });
          item.dataset.zphase = phase;
        }
        return;
      }

      // 2. Injected result / ERROR / note turns. ALWAYS a user turn we sent,
      //    keyed off our fixed output shapes (never command keywords).
      if (P.isUserItem(item) && ZSParse.isInjectedFeedback(txt)) {
        const m = txt.match(/Output of '([^']+)'/);
        const isErr = /^\s*ERROR\b/.test(txt);
        // Reload-proof image detection: a feedback carrying an image ends with the
        // IMAGE_FEEDBACK_RE marker. Learn the tool (persisted) so its command turn
        // above AND its next call get the "screen" chip even with no loop running.
        const hasImg = !isErr && IMAGE_FEEDBACK_RE.test(txt);
        if (hasImg && m) rememberImageTool(m[1]);
        const sig = (m ? m[1] : "note") + "|" + (isErr ? "err" : hasImg ? "img" : "result");
        if (item.dataset.zsig !== sig || !injectedWholeHidden(item) || chipGone) {
          this.chip(item, {
            label: m ? `${m[1]} · result` : "result",
            category: hasImg ? "screen" : m ? ZS.toolCategory(m[1]) : "tool",
            body: txt, phase: isErr ? "err" : "result",
            cls: isErr ? "err" : "result", whole: true,
          });
          item.dataset.zsig = sig;
        }
        return;
      }

      // 2b. FALLBACK for a command turn whose raw tool-call text is no longer
      // readable (e.g. Qwen disposes/never fully renders an off-screen Monaco
      // code block on a COLD page load - the dataset.zsCode cache only helps
      // WITHIN a session, since it needs to observe the block live to capture
      // it before disposal; reported live: every past tool-call chip vanished
      // after a page reload, leaving only its "· result" box). The turn's own
      // text no longer "looks like" a command, but the VERY NEXT turn being
      // our injected result (`Output of 'name'`) is definitive proof it WAS
      // one - settle it from that evidence instead of leaving the chip gone.
      if (P.isAssistantItem(item) && !ZSParse.hasCommandShape(txt) &&
          next && P.isUserItem(next)) {
        const nt = P.classifyText(next, ".zs-chip");
        const m = nt.match(/^\s*Output of '([^']+)'/);
        if (m) {
          const isErr = /^\s*ERROR\b/.test(nt);
          const phase = isErr ? "err" : "done";
          if (item.dataset.zphase !== phase || chipGone) {
            this.toolBox(item, m[1], phase, "", false);
          }
          return;
        }
      }

      // 3. Assistant command turns → live loading while streaming, ✓ when done.
      // ONLY in a real snapgentV3 session (started or bootstrapping). Without
      // this gate, a plain never-started chat where the model merely EXPLAINS
      // the command format (a {"command":...} example in its answer) got the
      // example MASKED behind a tool chip - hiding genuine content the user
      // asked for. Same principle as domHasZsSignal: a command shape alone is
      // not proof of a session. (Branches 1/2 above key off OUR OWN injected
      // markers, which only exist in real sessions, so they need no gate.)
      if (P.isAssistantItem(item) && ZSParse.hasCommandShape(txt) &&
          (A.started || A.starting)) {
        // Regenerate transition (see zRegenLen capture in regenResume): the site is
        // still showing the OLD command text after a post-stop regenerate, before it
        // wipes and re-streams. Keep the coherent red "stopped" look instead of
        // re-animating the stale old call as a fresh "run" spinner. Clears the moment
        // the content is actually replaced (stream length drops below the captured
        // baseline) or a short safety window elapses, after which normal
        // classification paints the freshly regenerated command.
        if (item.dataset.zRegenLen) {
          const baseLen = Number(item.dataset.zRegenLen);
          const armedAt = Number(item.dataset.zRegenAt || 0);
          const replaced = txt.length < baseLen - 8;      // old content wiped
          const expired = Date.now() - armedAt > 6000;    // safety fallback
          if (!replaced && !expired) {
            const nm = ZSParse.toolNameFromText(txt) || "command";
            this.toolBox(item, nm, "err", "stopped", false);
            return;
          }
          delete item.dataset.zRegenLen;
          delete item.dataset.zRegenAt;
        }
        // A turn the user manually halted (Stop / native stop) stays "stopped" -
        // never let this sweep repaint it ✓ done (or worse, re-spin it) just
        // because generation is still settling. The dataset marker is set where we
        // halt, but on Arena the A/B carousel re-renders the turn node on every
        // token, wiping the marker - so the spinner came back even after Stop. Also
        // derive "stopped" from the userStopped latch (which survives node swaps)
        // for the last turn; it's cleared on the next user message / deliberate
        // resume, so a settled turn is never falsely frozen later.
        // A turn that is GENERATING again (or whose tool the loop is actively
        // running), with NO active user-stop latch, has been REGENERATED - it is no
        // longer the halted turn. Clear its stale halt so isRememberedHalted (index
        // + text-prefix based) can't keep repainting the FRESH command red: a Gemini
        // regenerate reuses the same assistant index and a similar opening prefix,
        // so the old halt otherwise matches and the running command shows "stopped"
        // (red) until it settles. Gated on !A.userStopped so a real Stop that is
        // still settling (isGenerating can lag true for a beat) is NEVER cleared.
        const regenerating = !A.userStopped && (
          (item === P.lastAssistant() && P.isGenerating()) ||
          (A.running && A.toolItem === item)
        );
        if (regenerating) { delete item.dataset.zStopped; forgetHalted(item); }
        const stopped = !regenerating && (
          item.dataset.zStopped === "1" ||
          (A.userStopped && item === P.lastAssistant()) ||
          isRememberedHalted(item, txt));
        // Self-heal: a site re-render that swapped this turn's node wiped the
        // dataset marker - re-stamp it so the stop survives the next wipe of
        // the A.userStopped latch (a fresh user message clears it by design).
        if (stopped && item.dataset.zStopped !== "1") {
          item.dataset.zStopped = "1";
          diag("chip.rehalt", { name: ZSParse.toolNameFromText(txt) });
        }
        // The loop already SETTLED this very call (tool finished, we're waiting
        // for the model's next turn) but the site swapped the turn's DOM node,
        // wiping the chip, the zloop ownership AND the __zsChip opts. Without
        // this, the fresh node re-classifies as a spinning "run" chip (A.running
        // is still true) on an already-executed call. Re-own it with the settled
        // outcome. The count guard skips this once the model's NEXT turn exists,
        // so a follow-up call to the same tool still classifies live.
        if (!stopped && A.running && !A.toolRunning && A.toolSettle &&
            // Same TURN check. Node identity when available (virtualization-proof:
            // on Qwen the count doesn't grow for a new turn, and a back-to-back
            // call to the same tool defeats the name guard - the old outcome then
            // repainted the STREAMING next turn's chip as done/err). Falls back to
            // the count guard for providers without lastAssistantId.
            (A.toolSettle.id !== undefined && P.lastAssistantId
              ? P.lastAssistantId() === A.toolSettle.id
              : A.toolSettle.count === P.assistantCount()) &&
            item === P.lastAssistant() &&
            ZSParse.toolNameFromText(txt) === A.toolName) {
          diag("chip.reown", { name: A.toolName, phase: A.toolSettle.phase });
          this.toolBox(item, A.toolName, A.toolSettle.phase, A.toolSettle.detail,
            true, A.toolSettle.body, A.toolSettle.category);
          return;
        }
        // Is this command turn the IN-FLIGHT call - the one a running loop or the
        // bootstrap is about to own? The tell: it has NO injected result turn after
        // it yet. Every ALREADY-EXECUTED command turn is followed by its injected
        // result (a user turn matching isInjectedFeedback), so keying off that,
        // rather than item === lastAssistant(), robustly separates the in-flight
        // turn from settled history. This gives us the best of both:
        //  - The Kimi/bootstrap flash fix: while a loop/bootstrap is active, the
        //    in-flight turn stays "run" in the window between generation ending and
        //    the loop painting its own chip, WITHOUT depending on the flickery
        //    lastAssistant() (Kimi's Vue swaps the node) - no premature green flash.
        //  - No re-spin on REVISIT: when a started chat is re-opened and the loop
        //    or bootstrap runs again, every PAST command turn already has its result
        //    below it, so it settles to "done" instead of every old chip re-loading
        //    to a blue spinner (the Arena "all chips restarted loading" report).
        const resultAfter = next && P.isUserItem(next) &&
          ZSParse.isInjectedFeedback(P.classifyText(next, ".zs-chip"));
        const inFlight = (A.running || A.starting) && !resultAfter;
        // Regenerate grace: keep the freshly-regenerated command turn "run" in the
        // gap between regenResume clearing the stop latch and the watchdog starting
        // the loop, so it never flashes a premature ✓ "done" (see regenResume). The
        // anchor slides with generation and expires ~2.5s after it truly stops.
        const resumeGrace = A.resumeArmed && item === P.lastAssistant() &&
          Date.now() - (A.resumeArmedAt || 0) < 2500;
        const live = !stopped && (
          inFlight || resumeGrace || (item === P.lastAssistant() && P.isGenerating())
        );
        // Orphaned command: a COMPLETE command turn that is the last assistant with
        // NO result below it, not live and not loop-owned, whose generation is now
        // stale (typically the page/extension was reloaded while this command sat
        // un-executed). The auto-resume watchdog deliberately refuses to run a
        // reload-restored generation (the "execute_luau leaked into the new chat"
        // leak guard - same lastGenAt staleness test used here), so it will NEVER
        // execute. Painting it a green ✓ "done" falsely implies the tool ran and
        // succeeded; show a neutral, greyed "not run" state instead (cosmetic only -
        // we intentionally do NOT auto-execute it).
        // A command turn we have no evidence ever executed: not loop-owned, no
        // injected result below it, and not in the off-DOM executed memory (the
        // memory keeps this virtualization-safe - a scrolled-back turn whose result
        // detached is still known-executed and never mislabelled).
        const neverRun = !item.dataset.zloop && !resultAfter &&
          !isRememberedExecuted(item, txt);
        // Superseded orphan: abandoned command - a NEWER assistant turn exists below
        // it yet it never ran (e.g. stopped then regenerated into a fresh turn on
        // Qwen). It will never execute, so it must show neither a green ✓ "done" NOR
        // a live spinner. inFlight is not turn-specific: with the loop running the
        // NEW turn, this old no-result turn would otherwise also read as "run" - the
        // "both the old and the new chip spinning at once" seen live.
        const supersededOrphan = neverRun && item !== P.lastAssistant();
        // Reload orphan: the LAST command turn, not live, whose generation is stale -
        // the page/extension was reloaded while it sat un-executed and the watchdog
        // refuses to run a reload-restored generation (leak guard). Also never a
        // false green ✓; show a neutral, greyed "not run" (we do NOT auto-execute it).
        // Tied to RESUME_FRESH_MS, never a separate literal: this must not paint
        // "not run" while the resume watchdog is still entitled to execute the
        // command. With the two numbers out of step (8s here vs the watchdog's
        // window) a command that WAS about to run got labelled dead first.
        const staleLastOrphan = neverRun && item === P.lastAssistant() && !live &&
          Date.now() - A.lastGenAt > RESUME_FRESH_MS;
        const orphanPending = !stopped && (supersededOrphan || staleLastOrphan);
        // Handoff window: a JUST-finished last-assistant command with no result yet
        // that the loop has not taken over (A.running not yet true, so `live` is
        // false). Without this it flashes a premature ✓ "done" for the frames
        // between generation ending and the loop starting, THEN re-spins when the
        // loop paints its own chip - most visible on the instant virtual commands
        // (list_mcp_servers/list_commands). Keep it spinning instead; staleLastOrphan
        // takes over after 8s if the loop genuinely never runs it.
        // Same window as the watchdog: while it can still fire, the honest state
        // is "waiting to run" (spinner), not a settled verdict either way.
        const pendingExec = !stopped && !orphanPending && !live &&
          neverRun && item === P.lastAssistant() && Date.now() - A.lastGenAt <= RESUME_FRESH_MS;
        let phase = stopped ? "err" : (orphanPending ? "idle" : ((live || pendingExec) ? "run" : "done"));
        // A SUPERSEDED command (a newer command turn sits below it) was never a
        // failure: the loop deliberately ran the later block instead. Painting it
        // "not run" read as "the tool you asked for never ran" (user report
        // 2026-11-20) when the truth is "this block was skipped because the reply
        // went on to name another command". Keep the grey idle state, but say what
        // happened. The genuinely dead case (stale LAST turn after a reload) keeps
        // "not run": there the command really did never execute.
        let detail = stopped ? "stopped"
          : (staleLastOrphan ? "not run" : (supersededOrphan ? "skipped" : ""));
        // A DSML turn is the model calling a tool in its OWN markup, which can
        // never be executed - it always resolves to the "dsml" parse_error. So
        // once it has FINISHED streaming, "waiting to run" (spinner) and "not
        // run" (grey) are both wrong: it is not pending, it is already decided.
        // Left alone it inherited pendingExec and span for the whole
        // RESUME_FRESH_MS window before settling grey (reported live 2026-08-22).
        // Gated on !live on purpose: while the model is still WRITING the block
        // it must behave like any other command and show the spinner, or a slow
        // generation gives the user no feedback at all that anything is happening
        // - the chip paints "run" as it streams, then repaints red here the
        // moment generation ends. When our error result lands below, the
        // error-aware settle just below is skipped (phase is no longer "done") so
        // the more precise "bad format" wording survives.
        if (!stopped && !live && phase !== "err" && ZSParse.DSML_RE.test(txt)) {
          phase = "err"; detail = "wrong format";
        }
        // Error-aware settle: a command whose injected result RIGHT BELOW is an
        // ERROR must never wear a green ✓. The loop paints this correctly while
        // it owns the turn, but a revisited conversation (or a node swap that
        // dropped ownership) re-derives the phase here - from the conversation
        // itself, so it stays correct without any loop state.
        if (phase === "done" && next && P.isUserItem(next)) {
          const nt = P.classifyText(next, ".zs-chip");
          // feedbackIsError also catches an MCP tool's in-body error (the result
          // reads "Output of '…': Error executing code…", which our ERROR prefix
          // test would miss - the Blender case), so a revisited conversation
          // re-settles it red, matching what the loop painted live.
          if (ZSParse.isInjectedFeedback(nt) && feedbackIsError(nt)) {
            phase = "err"; detail = "error";
            if (item.dataset.zphase !== "err") diag("chip.errSettle", { name: ZSParse.toolNameFromText(txt) });
          }
        }
        // ARGUMENT SUMMARY while the call is live. This branch paints detail=""
        // for run/idle by design (the loop used to own that text), but it ALSO
        // repaints on rawVisible/chipGone - which silently WIPED the loop's
        // `path: …` detail and left a bare tool name spinning (2026-11-18
        // report). Re-derive the summary from the command block itself, so the
        // chip reads `list_dir  path: immersed-tube-tunnel · 3.1s` no matter who
        // repainted it. Static part only; the ticker appends the elapsed time.
        if (!detail && (phase === "run" || phase === "idle" || phase === "done" || phase === "err")) {
          try {
            const calls = ZSParse.parseToolCalls(txt);
            if (calls && calls.length) {
              detail = argSummary(calls[calls.length - 1]);
              // Keep the settled summary on the turn: a later repaint (rawVisible
              // flip, site re-render) passes detail="" and would otherwise blank
              // the argument line of an already-settled card.
              if (detail && (phase === "done" || phase === "err")) item.dataset.zargs = detail;
            }
          } catch { /* parser is advisory here; never break classification */ }
        }
        // A command block that is VISIBLE right now (its hide classes live on
        // child nodes that sites like Gemini re-create on every update, and the
        // block may render only AFTER the chip was first placed mid-stream).
        // Excludes the reasoning area (P.thinkingSel) like ensureOwnedChip:
        // thinking-quoted commands otherwise keep this true forever, and the
        // forced repaint recomputes `live` each sweep - the chip then FLAPS
        // done→run→done with the generation flicker (seen live as a settled
        // green chip blinking back to a blue spinner).
        const rawVisible = [...item.querySelectorAll("pre, p, [class*='code'], .cm-line")].some(
          (e) => !e.classList.contains("zs-tool-hide") && !e.closest(".zs-tool-hide") &&
                 !e.closest(".zs-chip") && !(P.thinkingSel && e.closest(P.thinkingSel)) &&
                 // see ensureOwnedChip's matching guard: a bare outer <pre>
                 // wrapping a hidden child wrapper otherwise reads as visible
                 // forever (Arena code-block markup).
                 !e.querySelector(".zs-tool-hide") &&
                 ZSParse.hasCommandShape(e.textContent || ""));
        // A tool learned to return images gets the "screen" chip even though its
        // name alone wouldn't reveal it (parity with Roblox screen_capture). The
        // fact can land AFTER this turn first settled (imageTools loads from
        // storage async, or the result turn below is classified later the same
        // pass), so repaint when the current chip's category is stale too - the
        // phase-only guard would otherwise freeze it on the generic wrench.
        const nm = ZSParse.toolNameFromText(txt);
        const cat = A.imageTools.has(bareToolName(nm)) ? "screen" : undefined;
        const chipNow = item.querySelector(".zs-chip");
        const catStale = cat === "screen" && chipNow && !chipNow.classList.contains("cat-screen");
        // CHEVRON BODY for a re-derived card. The loop passes the call payload
        // as `body` while IT owns the turn, but a reload/revisit re-derives the
        // chip from the conversation here with body=undefined - so `.zs-chip-cv`
        // (the collapse/expand chevron) was never created and the settled card
        // read as "not expandable" ("belum ada icon v" - report 2026-11-18).
        // Rebuild that payload from the parsed call so the chevron exists and
        // opens the same JSON the card showed while it ran. An already painted
        // body wins: on a live turn it carries the real tool output.
        let chipBody = "";
        if (phase === "run" || phase === "done" || phase === "err") {
          const preNow = chipNow && chipNow.querySelector(".zs-chip-body pre");
          if (preNow && preNow.textContent) chipBody = preNow.textContent;
          if (!chipBody) {
            try {
              const calls = ZSParse.parseToolCalls(txt);
              if (calls && calls.length) chipBody = callBody(calls[calls.length - 1]);
            } catch { /* parser is advisory here; never break classification */ }
          }
        }
        // Chip drift for chipAppend providers (Kimi): the RUN chip is painted by
        // the SWEEP (owned=false, no zloop) until the loop takes over at
        // tool.start ~2s later, so ensureOwnedChip's drift fix (zloop-only) does
        // NOT run during that window. Meanwhile Vue mounts the copy/regenerate
        // toolbar (chipTrailRef) and inserts it ABOVE our chip node, flashing the
        // action buttons over the chip until something repaints it. Detect that
        // drift here too so the sweep re-seats the chip (chip() re-anchors before
        // trailRef) without waiting for the loop. Mirrors ensureOwnedChip.
        let drifted = false;
        if (P.chipAtItemLevel && P.chipAppend && chipNow) {
          const anchor = (P.chipAnchor && P.chipAnchor(item)) || item;
          const trailRef = P.chipTrailRef ? P.chipTrailRef(item) : null;
          drifted = chipNow.parentElement === anchor && chipNow.nextElementSibling !== trailRef;
        }
        if (item.dataset.zphase !== phase || chipGone || rawVisible || catStale || drifted) {
          // Tracker: WHY the sweep chose this phase (only when it changes -
          // chipGone/rawVisible repaints of the same phase stay silent).
          if (item.dataset.zphase !== phase) {
            // Extra suspicion flag: a command that settled ✓ done while it is
            // still the LAST assistant with NO injected result below it - the
            // exact shape of the "chip shows done but the model is still writing"
            // report. genDebug() (if the provider exposes it) breaks isGenerating
            // into its sub-signals so we can see WHICH one flickered false.
            const suspectDone = phase === "done" &&
              item === P.lastAssistant() && !resultAfter;
            diag("chip.why", {
              name: nm, to: phase,
              stopped, live, inFlight, resumeGrace, pendingExec,
              isLast: item === P.lastAssistant(), resultAfter,
              gen: P.isGenerating(), run: A.running, starting: A.starting,
              zStopped: item.dataset.zStopped === "1",
              remembered: isRememberedHalted(item, txt),
              lastGenAgoMs: Date.now() - A.lastGenAt,
              suspectDone,
              ...(P.genDebug ? { g: P.genDebug() } : {}),
            });
          }
          this.toolBox(item, nm, phase, detail, false, chipBody, cat);
        } else if (chipNow) {
          alignChip(item, chipNow, false);
        }
        return;
      }

      // A user-halted turn whose CONTENT the site cleared. Arena's native stop
      // (which our Stop button clicks) empties the turn's .prose and shows
      // "Generation stopped" - so the command JSON vanishes, branch 3's command
      // shape no longer matches, and the empty-text guard just below would bail
      // every sweep, freezing a spinning "run" chip forever. Settle any lingering
      // run chip to "stopped" right here, BEFORE that guard. Idempotent: skips
      // once already at the err phase.
      const haltedTurn =
        item.dataset.zStopped === "1" ||
        (A.userStopped && item === P.lastAssistant());
      if (haltedTurn && P.isAssistantItem(item) && item.dataset.zphase !== "err"
          && item.querySelector(".zs-chip")) {
        const tx = item.querySelector(".zs-chip-tx");
        const name = ZSParse.toolNameFromText(txt) || (tx && tx.textContent) || "tool";
        this.toolBox(item, name, "err", "stopped", false);
        return;
      }

      // Transient empty render (Angular swaps a turn's subtree before refilling
      // it): the text vanishes for a frame. Never strip a decorated turn on
      // that - the next sweep re-evaluates it with real content.
      if (!txt.trim() && (item.dataset.zphase || item.dataset.zs)) return;

      // 4. Plain text turn. If this node still wears decoration (a recycled
      //    virtualized node), strip it so we never hide genuine content.
      if (item.dataset.zs || item.dataset.zphase || item.querySelector(".zs-chip")) {
        // Tracker: a decorated node re-classified as PLAIN TEXT (virtualized
        // node recycled, or the turn's command text vanished) - its decoration
        // (chip + zStopped marker) is stripped here. If a chip "un-settles"
        // mysteriously, this is the smoking gun to look for.
        diag("chip.reset", { was: item.dataset.zphase || item.dataset.zs || "chip-only" });
        resetDecoration(item);
      }
    },

    sweep() {
      // Strip chips that escaped their turn (detached/recycled nodes). They are
      // what parked a spinning card on top of the site's own header.
      for (const stray of document.querySelectorAll(".zs-chip")) {
        const host = stray.parentElement;
        if (host && !isTurnHost(host)) stray.remove();
      }
      // Pass each turn's FOLLOWING turn too: a command chip needs it to know
      // whether its injected result was an ERROR (error-aware settle above).
      const items = P.allItems();
      for (let i = 0; i < items.length; i++) this.classify(items[i], items[i + 1] || null);
      // Safety net for stopped turns whose chip lives OUTSIDE the enumerated
      // message list. On Arena an A/B comparison renders each candidate as a
      // slide in the carousel's OWN nested <ol>, not the main flex-col-reverse
      // list - so allItems()/classify never see that node and a "run" spinner
      // left by a Stop would spin forever. zStopped is only ever set on a
      // deliberate halt, so settling any run-phase chip under such a node is
      // safe wherever it lives. Idempotent: skips once at the err phase.
      for (const chip of document.querySelectorAll(".zs-chip.run")) {
        let item = chip.parentElement;
        while (item && !(item.dataset && item.dataset.zStopped)) item = item.parentElement;
        if (item && item.dataset.zphase !== "err") {
          const tx = chip.querySelector(".zs-chip-tx");
          this.toolBox(item, (tx && tx.textContent) || "tool", "err", "stopped", false);
        }
      }
    },
  };


    return {
      decorate,
      resetDecoration,
      injectedHidePart,
      hideInjectedWhole,
      unhideInjectedWhole,
      injectedWholeHidden,
    };
  }

  return { createCamouflage };
})();
