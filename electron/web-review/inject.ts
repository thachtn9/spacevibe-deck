/** Runs only in the unprivileged page world; every emitted value is untrusted. */
export function reviewInjection(accent = "#4e8cff"): string {
  return `(${installReview.toString()})(${JSON.stringify(accent)})`;
}

// Kept as a script literal so the Electron compiler does not pull DOM globals into main.
const installReview = new Function(
  "accent",
  String.raw`
  if (window.__deckReview) return;

  const host = document.createElement("div");
  host.dataset.deckReview = "overlay";
  host.style.cssText =
    "position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;overflow:visible;z-index:2147483647;pointer-events:none;";
  try {
    if ("popover" in host) host.popover = "manual";
  } catch {}
  const shadow = host.attachShadow({ mode: "closed" });

  function promoteTopLayer() {
    try {
      if (typeof host.showPopover === "function") {
        if (host.matches(":popover-open")) host.hidePopover();
        host.showPopover();
      }
    } catch {}
  }

  const style = document.createElement("style");
  style.textContent = [
    "* { box-sizing: border-box; }",
    ".dr-toolbar { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); display: none; align-items: center; gap: 4px; padding: 5px 6px; max-width: calc(100vw - 24px); background: #202022; border: 1px solid #39393c; border-radius: 999px; box-shadow: 0 8px 24px #0006; pointer-events: auto; user-select: none; cursor: grab; touch-action: none; font: 13px/1.4 -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif; color: #f5f5f5; }",
    ".dr-brand { display: flex; align-items: center; gap: 6px; padding: 0 8px; color: #bdbdc4; font-size: 12px; font-weight: 600; }",
    ".dr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 32px; padding: 6px 11px; background: transparent; border: 0; border-radius: 999px; color: #bdbdc4; font: inherit; cursor: pointer; transition: background-color 120ms ease, color 120ms ease; white-space: nowrap; }",
    ".dr-btn:hover, .dr-btn-close:hover, .dr-popover-close:hover { background: #ffffff14; color: #fff; }",
    ".dr-btn.active { background: #414145; color: #fff; }",
    ".dr-folder-btn { max-width: 180px; background: #2b2b2f; color: #e4e4ea; font-size: 12px; border: 1px solid #3d3d42; }",
    ".dr-folder-btn.unset { border-color: #d99b26; color: #f7c96f; }",
    ".dr-folder-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 130px; }",
    ".dr-session-btn { background: #26292e; border: 1px solid #383c44; color: #c8d1e0; font-size: 11px; padding: 5px 9px; }",
    ".dr-dot { width: 7px; height: 7px; border-radius: 50%; background: #3ecf8e; flex: 0 0 auto; }",
    ".dr-dot.working { background: " + accent + "; animation: dr-pulse 1.1s ease-in-out infinite; }",
    "@keyframes dr-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.85); } }",
    ".dr-divider { height: 18px; width: 1px; margin: 0 3px; background: #ffffff20; flex: 0 0 auto; }",
    ".dr-btn-close, .dr-popover-close { display: grid; place-items: center; flex: 0 0 auto; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: #bdbdc4; cursor: pointer; }",
    "button:focus-visible, .dr-pin:focus-visible { outline: 2px solid " + accent + "; outline-offset: 2px; }",
    ".dr-menu { position: absolute; top: calc(100% + 8px); left: 0; min-width: 260px; max-width: min(380px, calc(100vw - 24px)); max-height: 300px; overflow-y: auto; padding: 6px; background: #242426; border: 1px solid #414145; border-radius: 12px; box-shadow: 0 12px 32px #0008; z-index: 40; cursor: default; }",
    ".dr-menu[hidden] { display: none; }",
    ".dr-menu-title { padding: 4px 8px 6px; color: #9a9aa4; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }",
    ".dr-menu-item { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: 100%; padding: 7px 9px; border: 0; border-radius: 8px; background: transparent; color: #eeeef2; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }",
    ".dr-menu-item:hover { background: #ffffff12; }",
    ".dr-menu-item.selected { background: #6f9cff22; color: #fff; }",
    ".dr-menu-sub { color: #8e8e98; font-size: 11px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    ".dr-menu-sep { height: 1px; margin: 5px 4px; background: #ffffff18; }",
    ".dr-toast { position: absolute; top: calc(100% + 8px); left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; width: max-content; max-width: min(420px, calc(100vw - 24px)); padding: 8px 12px; border-radius: 10px; background: #202022; border: 1px solid #3d3d42; color: #e5e5ec; font-size: 12px; line-height: 1.4; box-shadow: 0 6px 18px #0006; cursor: default; }",
    ".dr-toast[hidden] { display: none; }",
    ".dr-toast-link { border: 0; background: transparent; color: " + accent + "; font: inherit; font-weight: 600; cursor: pointer; padding: 0; white-space: nowrap; }",
    ".dr-box { position: fixed; display: none; border: 1px solid " + accent + "; background: #6f9cff0a; border-radius: 3px; pointer-events: none; }",
    ".dr-multi-box { position: fixed; border: 2px solid #28c780; background: #28c78016; border-radius: 3px; pointer-events: none; z-index: 18; }",
    ".dr-multi-badge { position: absolute; top: -9px; left: -9px; min-width: 18px; height: 18px; padding: 0 4px; display: grid; place-items: center; border-radius: 999px; background: #28c780; color: #0b2217; font: 700 10px/1 -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif; box-shadow: 0 1px 4px #0006; }",
    ".dr-caption { position: absolute; bottom: calc(100% + 6px); left: 0; max-width: min(360px, calc(100vw - 24px)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 5px 8px; border-radius: 6px; background: #202022; color: #eeeef1; font: 12px/1.4 -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif; pointer-events: none; }",
    ".dr-popover { position: fixed; display: none; width: 356px; max-width: calc(100vw - 24px); padding: 12px; background: #242426; border: 1px solid #414145; border-radius: 14px; box-shadow: 0 14px 36px #0008; z-index: 30; pointer-events: auto; color: #f5f5f5; font: 14px/1.5 -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif; user-select: text; color-scheme: dark; }",
    ".dr-popover-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; min-width: 0; }",
    ".dr-tag { position: relative; padding: 2px 6px; border-radius: 5px; background: #34343a; color: #c9c9d1; font-size: 10px; font-weight: 700; letter-spacing: .04em; cursor: pointer; user-select: none; transition: background-color 120ms ease, color 120ms ease; }",
    ".dr-tag:hover { background: #45454e; color: #fff; }",
    ".dr-tag[data-tip]:hover::after, .dr-tag[data-tip]:focus-visible::after { content: attr(data-tip); position: absolute; left: 0; bottom: calc(100% + 6px); padding: 4px 8px; border-radius: 6px; background: #141416; border: 1px solid #3f3f46; color: #f0f0f5; font-size: 11px; font-weight: 500; letter-spacing: 0; white-space: nowrap; box-shadow: 0 4px 12px #0008; pointer-events: none; z-index: 50; }",
    ".dr-tag.done { background: #183d2c; color: #5ce0a0; }",
    ".dr-tag.working { background: #1e2d48; color: #8ab4ff; }",
    ".dr-tag.error { background: #442024; color: #ff8a93; }",
    ".dr-target-desc { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #d1d1d7; font-size: 13px; font-weight: 500; }",
    ".dr-folder-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; padding: 6px 9px; border-radius: 8px; background: #1c1c1f; border: 1px solid #34343a; font-size: 12px; color: #bdbdc6; }",
    ".dr-folder-bar-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }",
    ".dr-folder-bar-btn { border: 0; background: transparent; color: " + accent + "; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; padding: 0; flex: 0 0 auto; }",
    ".dr-textarea { display: block; width: 100%; height: 88px; min-height: 70px; max-height: 180px; margin: 0 0 10px; padding: 10px 12px; resize: vertical; background: #1b1b1d; border: 1px solid #48484d; border-radius: 8px; color: #f5f5f5; font: inherit; outline: none; caret-color: " + accent + "; }",
    ".dr-textarea::placeholder { color: #8f8f99; }",
    ".dr-textarea:focus { border-color: " + accent + "; box-shadow: 0 0 0 1px " + accent + "; }",
    ".dr-textarea::selection { background: #6f9cff50; }",
    ".dr-result-prompt { margin: 0 0 8px; padding: 7px 10px; border-radius: 8px; background: #1b1b1e; border-left: 3px solid " + accent + "; color: #c7c7d1; font-size: 12px; max-height: 72px; overflow-y: auto; white-space: pre-wrap; }",
    ".dr-result-body { margin: 0 0 10px; padding: 10px 12px; border-radius: 8px; background: #18181b; border: 1px solid #35353b; color: #f0f0f5; font-size: 13px; line-height: 1.55; max-height: 240px; overflow-y: auto; white-space: pre-wrap; word-break: break-word; }",
    ".dr-result-body.loading { display: flex; align-items: center; gap: 9px; color: #b8c4dc; }",
    ".dr-popover-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }",
    ".dr-popover-hint { color: #9a9aa4; font-size: 11px; white-space: nowrap; }",
    ".dr-popover-actions { display: flex; align-items: center; gap: 6px; margin-left: auto; }",
    ".dr-btn-secondary, .dr-btn-primary { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 6px 12px; border: 0; border-radius: 7px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }",
    ".dr-btn-secondary { background: #303036; color: #dcdce4; }",
    ".dr-btn-secondary:hover { background: #3c3c44; color: #fff; }",
    ".dr-btn-primary { background: " + accent + "; color: #10141e; }",
    ".dr-btn-primary:hover { filter: brightness(1.08); }",
    ".dr-btn-primary:disabled { opacity: .45; cursor: not-allowed; filter: none; }",
    ".dr-pin { position: fixed; display: grid; place-items: center; width: 26px; height: 26px; padding: 0; background: " + accent + "; border: 2px solid #18181b; border-radius: 50%; color: #10141e; font: 700 11px/1 -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif; box-shadow: 0 3px 8px #0006; z-index: 20; cursor: pointer; pointer-events: auto; user-select: none; }",
    ".dr-pin:hover { filter: brightness(1.12); transform: scale(1.06); }",
    ".dr-pin.is-loading { background: #1e2430; color: #9ec0ff; border-color: " + accent + "; }",
    ".dr-pin.is-loading::after { content: \"\"; position: absolute; inset: -4px; border-radius: 50%; border: 2px solid transparent; border-top-color: " + accent + "; border-right-color: " + accent + "; animation: dr-spin .85s linear infinite; }",
    ".dr-pin.is-done { background: #28c780; color: #0b2217; }",
    ".dr-pin.is-error { background: #ef5a68; color: #24090c; }",
    ".dr-spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid #ffffff26; border-top-color: " + accent + "; animation: dr-spin .85s linear infinite; flex: 0 0 auto; }",
    "@keyframes dr-spin { to { transform: rotate(360deg); } }",
    "@media (max-width: 520px) { .dr-toolbar { top: 12px; } .dr-brand span { display: none; } .dr-btn { padding: 6px 8px; } .dr-folder-label { max-width: 84px; } }",
    "@media (prefers-reduced-motion: reduce) { *, *::after { transition: none !important; animation: none !important; } }",
  ].join("\n");
  shadow.append(style);

  // 1. Floating Pill Toolbar (without bulk Send button)
  const toolbar = document.createElement("div");
  toolbar.className = "dr-toolbar";
  toolbar.innerHTML = [
    '<div class="dr-brand" title="Drag to move toolbar">',
    '  <svg style="width:14px;height:14px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
    "  <span>Deck</span>",
    "</div>",
    '<button type="button" class="dr-btn dr-folder-btn unset" id="dr-folder-btn" title="Select project folder">',
    '  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
    '  <span class="dr-folder-label" id="dr-folder-label">Select folder</span>',
    "</button>",
    '<div class="dr-divider"></div>',
    '<button type="button" class="dr-btn active" data-mode="browse">Browse</button>',
    '<button type="button" class="dr-btn" data-mode="element">Element</button>',
    '<button type="button" class="dr-btn" data-mode="region">Region</button>',
    '<button type="button" class="dr-btn dr-session-btn" id="dr-session-btn" hidden title="Active project session">',
    '  <span class="dr-dot" id="dr-session-dot"></span>',
    '  <span id="dr-session-label">Session</span>',
    "</button>",
    '<button type="button" class="dr-btn-close" aria-label="Close toolbar" title="Close Toolbar (Esc)">✕</button>',
    '<div class="dr-menu" id="dr-folder-menu" hidden role="menu" aria-label="Project folders"></div>',
    '<div class="dr-menu" id="dr-session-menu" hidden role="menu" aria-label="Project session"></div>',
    '<div class="dr-toast" id="dr-toast" hidden role="status" aria-live="polite"><span id="dr-toast-text"></span><button type="button" class="dr-toast-link" id="dr-toast-action" hidden></button></div>',
  ].join("");
  shadow.append(toolbar);

  // 2. Selection Box and Caption
  const box = document.createElement("div");
  box.className = "dr-box";
  const caption = document.createElement("span");
  caption.className = "dr-caption";
  box.append(caption);
  shadow.append(box);

  // 3. Comment / Result Popover
  const popover = document.createElement("div");
  popover.className = "dr-popover";
  popover.innerHTML = [
    '<div class="dr-popover-header">',
    '  <button type="button" class="dr-tag" id="dr-p-tag" data-tip="Click to copy element info" title="Click to copy element info" style="border:0;">ELEMENT</button>',
    '  <span class="dr-target-desc" id="dr-p-desc"></span>',
    '  <button type="button" class="dr-popover-close" id="dr-p-close" aria-label="Close" title="Close (Esc)">✕</button>',
    "</div>",
    '<div id="dr-compose-view">',
    '  <textarea class="dr-textarea" id="dr-p-text" aria-label="Requested change" placeholder="What should change here?"></textarea>',
    '  <div class="dr-popover-footer">',
    '    <span class="dr-popover-hint">Ctrl+Enter to send</span>',
    '    <div class="dr-popover-actions">',
    '      <button type="button" class="dr-btn-secondary" id="dr-p-cancel">Cancel</button>',
    '      <button type="button" class="dr-btn-primary" id="dr-p-send" disabled>',
    '        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m22 2-7 20-4-9-9-4Z"/><path d="m22 2-11 11"/></svg>',
    "        <span>Send</span>",
    "      </button>",
    "    </div>",
    "  </div>",
    "</div>",
  ].join("");
  shadow.append(popover);

  document.documentElement.append(host);
  promoteTopLayer();

  // Shield our closed Shadow DOM from modal/drawer focus traps (Radix, MUI, AntD, CDK):
  // 1) Stop focusin/focus/focusout at window capture (after native focus already landed)
  //    so document-level focus traps never steal focus back into the modal.
  for (const evType of ["focusin", "focus", "focusout"]) {
    window.addEventListener(
      evType,
      (e) => {
        if (e.composedPath().includes(host)) {
          e.stopImmediatePropagation();
        }
      },
      true,
    );
  }
  // 2) Stop pointer/mouse/key events in bubble phase at host so all controls inside our
  //    Shadow DOM (textarea, Send, drag) work normally, while modal outside-click and
  //    document hotkey listeners never see them.
  for (const evType of ["pointerdown", "mousedown", "touchstart", "click"]) {
    host.addEventListener(evType, (e) => {
      e.stopPropagation();
    });
  }
  for (const evType of ["keydown", "keyup", "keypress"]) {
    host.addEventListener(evType, (e) => {
      if (popover.style.display === "block" && !(e.altKey && (e.key === "x" || e.key === "X"))) {
        e.stopPropagation();
      }
    });
  }

  let mode = "browse",
    hovered = null,
    start = null,
    chosen = null,
    multiSelected = [],
    pins = [],
    lastPoint = null,
    toolbarVisible = false,
    pendingTarget = null,
    appState = {
      connected: false,
      roots: [],
      selectedRoot: "",
      currentSession: null,
    },
    hiddenCompletedIds = new Set();

  const folderBtn = toolbar.querySelector("#dr-folder-btn");
  const folderLabel = toolbar.querySelector("#dr-folder-label");
  const folderMenu = toolbar.querySelector("#dr-folder-menu");
  const sessionBtn = toolbar.querySelector("#dr-session-btn");
  const sessionDot = toolbar.querySelector("#dr-session-dot");
  const sessionLabel = toolbar.querySelector("#dr-session-label");
  const sessionMenu = toolbar.querySelector("#dr-session-menu");
  const toast = toolbar.querySelector("#dr-toast");
  const toastText = toolbar.querySelector("#dr-toast-text");
  const toastAction = toolbar.querySelector("#dr-toast-action");

  const pTag = popover.querySelector("#dr-p-tag");
  const pDesc = popover.querySelector("#dr-p-desc");
  const pClose = popover.querySelector("#dr-p-close");
  const composeView = popover.querySelector("#dr-compose-view");
  const pText = popover.querySelector("#dr-p-text");
  const pCancel = popover.querySelector("#dr-p-cancel");
  const pSend = popover.querySelector("#dr-p-send");

  const trim = (value, max = 500) => String(value || "").slice(0, max);
  const baseName = (p) => {
    if (!p) return "";
    const clean = String(p).replace(/\/+$/, "");
    return clean.slice(clean.lastIndexOf("/") + 1) || clean;
  };
  const formatRemaining = (ms) => {
    const totalMin = Math.max(1, Math.ceil((ms || 0) / 60000));
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return h > 0 ? h + "h " + m + "m" : m + "m";
  };

  let toastTimer = null;
  function showToast(text, actionLabel, onAction, timeoutMs = 5000) {
    clearTimeout(toastTimer);
    toastText.textContent = text;
    if (actionLabel && onAction) {
      toastAction.textContent = actionLabel;
      toastAction.hidden = false;
      toastAction.onclick = () => {
        toast.hidden = true;
        onAction();
      };
    } else {
      toastAction.hidden = true;
      toastAction.onclick = null;
    }
    toast.hidden = false;
    if (timeoutMs > 0) {
      toastTimer = setTimeout(() => {
        toast.hidden = true;
      }, timeoutMs);
    }
  }

  function updateSendDisabled() {
    pSend.disabled = !pText.value.trim() || !appState.selectedRoot;
  }

  function renderFolderUI() {
    const root = appState.selectedRoot;
    if (root) {
      folderLabel.textContent = baseName(root);
      folderBtn.title = "Project folder: " + root;
      folderBtn.classList.remove("unset");
    } else {
      folderLabel.textContent = "Select folder";
      folderBtn.title = "Choose project folder for Deck Review";
      folderBtn.classList.add("unset");
    }
    updateSendDisabled();

    folderMenu.replaceChildren();
    const heading = document.createElement("div");
    heading.className = "dr-menu-title";
    heading.textContent = "Project Folder";
    folderMenu.append(heading);

    const roots = Array.isArray(appState.roots) ? appState.roots : [];
    for (const candidate of roots) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dr-menu-item" + (candidate === root ? " selected" : "");
      const name = document.createElement("span");
      name.textContent = (candidate === root ? "✓ " : "") + baseName(candidate);
      const sub = document.createElement("span");
      sub.className = "dr-menu-sub";
      sub.textContent = candidate;
      btn.append(name, sub);
      btn.onclick = (e) => {
        e.stopPropagation();
        folderMenu.hidden = true;
        window.dispatchEvent(
          new CustomEvent("deck:web-review-set-root", { detail: JSON.stringify({ root: candidate }) }),
        );
      };
      folderMenu.append(btn);
    }

    if (roots.length) {
      const sep = document.createElement("div");
      sep.className = "dr-menu-sep";
      folderMenu.append(sep);
    }
    const browseBtn = document.createElement("button");
    browseBtn.type = "button";
    browseBtn.className = "dr-menu-item";
    browseBtn.textContent = "Browse local folder in Deck…";
    browseBtn.onclick = (e) => {
      e.stopPropagation();
      folderMenu.hidden = true;
      window.dispatchEvent(new CustomEvent("deck:web-review-pick-root"));
    };
    folderMenu.append(browseBtn);
  }

  function renderSessionUI() {
    const s = appState.currentSession;
    const anyWorking = pins.some((p) => ["spawning", "queued", "dispatching", "working"].includes(p.status));
    if (!s && !anyWorking) {
      sessionBtn.hidden = true;
      sessionMenu.hidden = true;
      return;
    }
    sessionBtn.hidden = false;
    const busy = anyWorking || s?.phase === "working";
    sessionDot.classList.toggle("working", busy);
    sessionLabel.textContent = busy ? "Working…" : s ? "Session" : "Starting…";

    sessionMenu.replaceChildren();
    const title = document.createElement("div");
    title.className = "dr-menu-title";
    title.textContent = "Project Session · GPT-6.2-Sol (low · fast)";
    sessionMenu.append(title);

    if (s) {
      const info = document.createElement("div");
      info.className = "dr-menu-item";
      info.style.cursor = "default";
      const line1 = document.createElement("span");
      line1.textContent = baseName(s.root) || s.root;
      const line2 = document.createElement("span");
      line2.className = "dr-menu-sub";
      line2.textContent = "Shared across all screens in this project";
      info.append(line1, line2);
      sessionMenu.append(info);

      const sep = document.createElement("div");
      sep.className = "dr-menu-sep";
      sessionMenu.append(sep);

      const openDeck = document.createElement("button");
      openDeck.type = "button";
      openDeck.className = "dr-menu-item";
      openDeck.textContent = "Open session in Deck";
      openDeck.onclick = (e) => {
        e.stopPropagation();
        sessionMenu.hidden = true;
        window.dispatchEvent(
          new CustomEvent("deck:web-review-focus-session", {
            detail: JSON.stringify({ paneId: s.paneId, root: s.root }),
          }),
        );
      };
      sessionMenu.append(openDeck);

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "dr-menu-item";
      resetBtn.textContent = "Close & start fresh session on next send";
      resetBtn.onclick = (e) => {
        e.stopPropagation();
        sessionMenu.hidden = true;
        window.dispatchEvent(
          new CustomEvent("deck:web-review-reset-session", {
            detail: JSON.stringify({ root: s.root }),
          }),
        );
      };
      sessionMenu.append(resetBtn);
    }
  }

  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const bounds = (r) => ({
    x: Math.max(0, r.x),
    y: Math.max(0, r.y),
    width: Math.max(1, Math.min(innerWidth, r.x + r.width) - Math.max(0, r.x)),
    height: Math.max(1, Math.min(innerHeight, r.y + r.height) - Math.max(0, r.y)),
  });

  function under(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot && el.shadowRoot.elementFromPoint) {
      const next = el.shadowRoot.elementFromPoint(x, y);
      if (!next || next === el) break;
      el = next;
    }
    return el && el !== host ? el : null;
  }

  function selector(el) {
    if (!el || el.getRootNode() !== document) return "";
    for (const attr of ["data-testid", "data-test", "id"]) {
      const value = el.getAttribute(attr);
      if (value) {
        const s = "[" + attr + "=" + JSON.stringify(value) + "]";
        try {
          if (document.querySelectorAll(s).length === 1) return s;
        } catch {}
      }
    }
    const parts = [];
    for (let p = el; p && parts.length < 8; p = p.parentElement) {
      let s = p.tagName.toLowerCase();
      if (p.parentElement) {
        const siblings = [...p.parentElement.children].filter((n) => n.tagName === p.tagName);
        if (siblings.length > 1) s += ":nth-of-type(" + (siblings.indexOf(p) + 1) + ")";
      }
      parts.unshift(s);
      try {
        if (document.querySelectorAll(parts.join(" > ")).length === 1) break;
      } catch {}
    }
    return parts.join(" > ");
  }

  function show(r, label) {
    Object.assign(box.style, {
      display: "block",
      left: r.x + "px",
      top: r.y + "px",
      width: r.width + "px",
      height: r.height + "px",
    });
    const dims =
      r.width > 3 && r.height > 3
        ? " · " + Math.round(r.width) + "×" + Math.round(r.height) + "px"
        : "";
    caption.textContent = label + dims;
    caption.style.bottom = r.y < 32 ? "auto" : "calc(100% + 6px)";
    caption.style.top = r.y < 32 ? "calc(100% + 6px)" : "auto";
  }

  function componentInfo(el) {
    const components = [];
    let source = null;
    try {
      let fiber = null;
      for (let p = el; p && !fiber; p = p.parentElement) {
        const key = Object.keys(p).find((k) => k.startsWith("__reactFiber$"));
        if (key) fiber = p[key];
      }
      for (let i = 0; fiber && i < 40; i++, fiber = fiber.return) {
        const t = fiber.type;
        const name = typeof t === "function" ? t.displayName || t.name : t && t.displayName;
        if (name && components.length < 12 && !components.includes(name))
          components.push(trim(name, 120));
        const s = fiber._debugSource;
        if (!source && s && s.fileName) source = trim(s.fileName + ":" + (s.lineNumber || 1), 1000);
      }
      const ng = window.ng;
      if (ng) {
        for (let p = el; p && components.length < 12; p = p.parentElement) {
          const c =
            (ng.getComponent && ng.getComponent(p)) ||
            (ng.getOwningComponent && ng.getOwningComponent(p));
          const name = c && c.constructor && c.constructor.name;
          if (name && !components.includes(name)) components.push(trim(name, 120));
        }
      }
    } catch {}
    return { components, source };
  }

  function evidence(el, rect, kind) {
    const attributes = {},
      styles = {};
    if (el) {
      for (const key of [
        "id",
        "class",
        "name",
        "type",
        "role",
        "aria-label",
        "aria-expanded",
        "aria-selected",
        "data-testid",
      ]) {
        const v = el.getAttribute(key);
        if (v) attributes[key] = trim(v);
      }
      const s = getComputedStyle(el);
      for (const key of [
        "color",
        "background-color",
        "font-size",
        "font-weight",
        "padding",
        "margin",
        "display",
        "gap",
        "border-radius",
      ]) {
        styles[key] = trim(s.getPropertyValue(key), 120);
      }
    }
    const dialog = el && el.closest('[role="dialog"],dialog');
    const info = componentInfo(el);
    return {
      kind,
      url: location.href,
      title: trim(document.title),
      capturedAt: Date.now(),
      viewport: {
        width: innerWidth,
        height: innerHeight,
        scale: devicePixelRatio,
        scrollX,
        scrollY,
      },
      rect: bounds(rect),
      selector: kind === "element" ? selector(el) : "",
      tag: el ? el.tagName.toLowerCase() : "",
      text: trim(el && el.innerText, 1500),
      label: trim(
        el && (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText),
        160,
      ),
      role: trim(el && el.getAttribute("role"), 100),
      attributes,
      styles,
      ...info,
      headings: [...document.querySelectorAll('h1,h2,[role="heading"]')]
        .filter((n) => n.getClientRects().length)
        .slice(0, 8)
        .map((n) => trim(n.textContent, 200)),
      dialog: trim(
        dialog &&
          (dialog.getAttribute("aria-label") || dialog.querySelector("h1,h2,h3")?.textContent),
        300,
      ),
      selectedTab: trim(
        document.querySelector('[role="tab"][aria-selected="true"]')?.textContent,
        200,
      ),
    };
  }

  function placePopoverNear(r, popH = 250) {
    const popW = Math.min(356, innerWidth - 24);
    let posX = Math.max(12, Math.min(innerWidth - popW - 12, r.x));
    let posY = r.y + r.height + 10;
    if (posY + popH > innerHeight - 12) {
      if (r.y - popH - 10 > 12) posY = r.y - popH - 10;
      else posY = Math.max(12, innerHeight - popH - 12);
    }
    popover.style.left = posX + "px";
    popover.style.top = posY + "px";
    popover.style.display = "block";
  }

  function drawMultiBoxes() {
    shadow.querySelectorAll(".dr-multi-box").forEach((n) => n.remove());
    multiSelected.forEach((el, idx) => {
      if (!el || !el.isConnected) return;
      const r = rectOf(el);
      if (r.width <= 0 && r.height <= 0) return;
      const node = document.createElement("div");
      node.className = "dr-multi-box";
      Object.assign(node.style, {
        left: r.x + "px",
        top: r.y + "px",
        width: r.width + "px",
        height: r.height + "px",
      });
      const badge = document.createElement("span");
      badge.className = "dr-multi-badge";
      badge.textContent = String(idx + 1);
      node.append(badge);
      shadow.append(node);
    });
  }

  function clearMultiSelection() {
    multiSelected = [];
    shadow.querySelectorAll(".dr-multi-box").forEach((n) => n.remove());
  }

  function toggleMultiElement(el) {
    if (!el || el === host) return;
    const idx = multiSelected.indexOf(el);
    if (idx >= 0) multiSelected.splice(idx, 1);
    else multiSelected.push(el);
    drawMultiBoxes();
    const count = multiSelected.length;
    show(
      rectOf(el),
      count
        ? count + " selected · Shift+Click/↑↓ more · Release Shift to confirm"
        : "Selection cleared · Click to select",
    );
  }

  function openCommentPopover(el, r, kind, extraEls = null) {
    const elements =
      Array.isArray(extraEls) && extraEls.length > 0 ? extraEls : el ? [el] : [];
    const items = elements.length
      ? elements.map((node) => {
          const rect = rectOf(node);
          return { el: node, r: rect, data: evidence(node, rect, kind) };
        })
      : [{ el: null, r, data: evidence(null, r, kind) }];
    const primary = items[0];
    pendingTarget = {
      el: primary.el,
      r: primary.r,
      kind,
      data: primary.data,
      items,
    };
    composeView.hidden = false;
    pTag.className = "dr-tag";
    if (items.length > 1) {
      pTag.textContent = items.length + " ELEMENTS";
      pTag.dataset.tip = "Click to copy " + items.length + " elements";
      pTag.title = pTag.dataset.tip;
      pDesc.textContent = items
        .map((item) => item.data.label || item.data.tag || "element")
        .join(", ");
    } else {
      pTag.textContent = kind.toUpperCase();
      pTag.dataset.tip = "Click to copy element info";
      pTag.title = pTag.dataset.tip;
      pDesc.textContent =
        kind === "region"
          ? Math.round(r.width) + " × " + Math.round(r.height) + " px"
          : primary.data.label || primary.data.selector || primary.data.tag || "Element";
    }

    promoteTopLayer();
    renderFolderUI();
    placePopoverNear(items[items.length - 1].r || r, 240);
    if (items.length > 1) {
      box.style.display = "none";
      drawMultiBoxes();
    } else {
      show(primary.r, "Selected");
    }
    pText.value = "";
    updateSendDisabled();
    pText.focus({ preventScroll: true });
    requestAnimationFrame(() => pText.focus({ preventScroll: true }));
  }

  function closeCommentPopover() {
    popover.style.display = "none";
    box.style.display = "none";
    pendingTarget = null;
    clearMultiSelection();
  }

  function formatSingleTargetLine(data) {
    const targetText = (data.label || data.text || "").replace(/\s+/g, " ").trim().slice(0, 140);
    const parts = [
      data.tag ? "<" + data.tag + ">" : data.kind,
      targetText ? JSON.stringify(targetText) : "",
      data.selector ? "(" + data.selector + ")" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const comps = Array.isArray(data.components) ? data.components.slice(0, 4) : [];
    const extras = [
      comps.length ? "Component: " + comps.join(" > ") : "",
      data.source ? "Source: " + data.source : "",
    ].filter(Boolean);
    return extras.length ? parts + " | " + extras.join(" | ") : parts;
  }

  function sendCurrentComment() {
    if (!pendingTarget) return;
    const comment = pText.value.trim();
    if (!comment) {
      pText.focus();
      return;
    }
    if (!appState.selectedRoot) {
      showToast("Choose a project folder first.", "Browse…", () => {
        window.dispatchEvent(new CustomEvent("deck:web-review-pick-root"));
      });
      return;
    }
    const extraItems = (pendingTarget.items || []).slice(1);
    const steps = extraItems.length
      ? "Additional selected elements:\n" +
        extraItems
          .map((item, i) => i + 2 + ". " + formatSingleTargetLine(item.data))
          .join("\n")
      : "";
    const payload = {
      ...pendingTarget.data,
      comment,
      steps,
      root: appState.selectedRoot,
    };

    popover.style.display = "none";
    box.style.display = "none";
    pendingTarget = null;
    clearMultiSelection();
    setMode("browse");

    window.dispatchEvent(
      new CustomEvent("deck:web-review-send-request", {
        detail: JSON.stringify(payload),
      }),
    );
  }

  function formatElementCopy(target, note) {
    const items = target.items || [{ data: target.data }];
    if (items.length <= 1) {
      const data = target.data;
      const targetText = (data.label || data.text || "").replace(/\s+/g, " ").trim().slice(0, 160);
      const targetParts = [
        data.tag ? "<" + data.tag + ">" : data.kind,
        targetText ? JSON.stringify(targetText) : "",
        data.selector ? "(" + data.selector + ")" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const components = Array.isArray(data.components) ? data.components.slice(0, 6) : [];
      const lines = [
        "Page: " + data.url,
        "Target: " + targetParts,
        components.length ? "Component: " + components.join(" > ") : "",
        data.source ? "Source: " + data.source : "",
        note ? "Note: " + note : "",
      ].filter(Boolean);
      return lines.join("\n");
    }
    const lines = [
      "Page: " + target.data.url,
      ...items.map((item, i) => "Target " + (i + 1) + ": " + formatSingleTargetLine(item.data)),
      note ? "Note: " + note : "",
    ].filter(Boolean);
    return lines.join("\n");
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }

  pTag.onclick = (e) => {
    if (!e.isTrusted || !pendingTarget) return;
    e.preventDefault();
    e.stopPropagation();
    const target = pendingTarget;
    const data = target.data;
    const count = (target.items || []).length;
    const infoText = formatElementCopy(target, pText.value.trim());
    const preview =
      count > 1
        ? count + " elements"
        : trim(
            (data.tag ? "<" + data.tag + "> " : "") +
              (data.label || data.text || data.selector || data.kind || "element").replace(
                /\s+/g,
                " ",
              ),
            72,
          );
    void copyText(infoText).then((ok) => {
      closeCommentPopover();
      setMode("browse");
      showToast(ok ? "Copied: " + preview : "Could not copy element info", null, null, 2500);
    });
  };

  pClose.onclick = closeCommentPopover;
  pCancel.onclick = closeCommentPopover;
  pSend.onclick = (e) => {
    if (!e.isTrusted) return;
    sendCurrentComment();
  };
  pText.oninput = updateSendDisabled;
  pText.onkeydown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      sendCurrentComment();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeCommentPopover();
    }
  };

  folderBtn.onclick = (e) => {
    e.stopPropagation();
    sessionMenu.hidden = true;
    renderFolderUI();
    folderMenu.hidden = !folderMenu.hidden;
  };
  sessionBtn.onclick = (e) => {
    e.stopPropagation();
    folderMenu.hidden = true;
    renderSessionUI();
    sessionMenu.hidden = !sessionMenu.hidden;
  };

  function setMode(value) {
    mode = value;
    start = null;
    chosen = null;
    if (value !== "element") clearMultiSelection();
    host.style.visibility = "visible";
    if (!pendingTarget) box.style.display = "none";

    toolbar.querySelectorAll(".dr-btn[data-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
    });

    if (mode === "element" && lastPoint) {
      hovered = under(lastPoint.x, lastPoint.y);
      if (hovered) show(rectOf(hovered), "Click to inspect");
    }
  }

  function toggleToolbar() {
    toolbarVisible = !toolbarVisible;
    folderMenu.hidden = true;
    sessionMenu.hidden = true;
    window.dispatchEvent(
      new CustomEvent("deck:web-review-ready", { detail: toolbarVisible ? "open" : "closed" }),
    );
    toolbar.style.display = toolbarVisible ? "flex" : "none";
    if (toolbarVisible) {
      promoteTopLayer();
      host.style.visibility = "visible";
      setMode("browse");
    } else {
      setMode("browse");
      closeCommentPopover();
    }
  }

  let toolbarDrag = null;
  function placeToolbar(x, y) {
    const r = toolbar.getBoundingClientRect();
    toolbar.style.transform = "none";
    toolbar.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x)) + "px";
    toolbar.style.top = Math.max(8, Math.min(innerHeight - r.height - 8, y)) + "px";
  }
  toolbar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.target.closest(".dr-brand")) return;
    const r = toolbar.getBoundingClientRect();
    toolbarDrag = { id: e.pointerId, dx: e.clientX - r.x, dy: e.clientY - r.y };
    toolbar.setPointerCapture(e.pointerId);
    toolbar.style.cursor = "grabbing";
    e.preventDefault();
  });
  toolbar.addEventListener("pointermove", (e) => {
    if (!toolbarDrag || toolbarDrag.id !== e.pointerId) return;
    placeToolbar(e.clientX - toolbarDrag.dx, e.clientY - toolbarDrag.dy);
  });
  const endToolbarDrag = () => {
    toolbarDrag = null;
    toolbar.style.cursor = "";
  };
  toolbar.addEventListener("lostpointercapture", endToolbarDrag);
  toolbar.addEventListener("pointercancel", endToolbarDrag);
  toolbar.addEventListener("pointerup", (e) => {
    if (!toolbarDrag || toolbarDrag.id !== e.pointerId) return;
    toolbar.releasePointerCapture(e.pointerId);
    endToolbarDrag();
  });
  addEventListener("resize", () => {
    if (!toolbarVisible || !toolbar.style.left) return;
    const r = toolbar.getBoundingClientRect();
    placeToolbar(r.x, r.y);
  });

  toolbar.querySelectorAll(".dr-btn[data-mode]").forEach((btn) => {
    btn.onclick = () => setMode(btn.dataset.mode);
  });
  toolbar.querySelector(".dr-btn-close").onclick = () => toggleToolbar();

  function isReviewControl(e) {
    return e.composedPath().includes(host);
  }

  function move(e) {
    if (isReviewControl(e)) return;
    if (mode === "browse" || popover.style.display === "block") return;
    lastPoint = { x: e.clientX, y: e.clientY };
    if (mode === "region" && start) {
      show(
        {
          x: Math.min(start.x, e.clientX),
          y: Math.min(start.y, e.clientY),
          width: Math.abs(start.x - e.clientX),
          height: Math.abs(start.y - e.clientY),
        },
        "Select region",
      );
      return;
    }
    if (mode === "element") {
      hovered = under(e.clientX, e.clientY);
      chosen = null;
      if (hovered)
        show(
          rectOf(hovered),
          trim(hovered.getAttribute("aria-label") || hovered.tagName.toLowerCase()) +
            " · Click to request change",
        );
    }
  }

  function down(e) {
    if (!isReviewControl(e)) {
      folderMenu.hidden = true;
      sessionMenu.hidden = true;
    }
    if (isReviewControl(e)) return;
    if (mode === "browse" || popover.style.display === "block" || e.button !== 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (mode === "region") {
      start = { x: e.clientX, y: e.clientY };
    }
  }

  function up(e) {
    if (isReviewControl(e)) return;
    if (mode !== "region" || !start || popover.style.display === "block") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const r = {
      x: Math.min(start.x, e.clientX),
      y: Math.min(start.y, e.clientY),
      width: Math.abs(start.x - e.clientX),
      height: Math.abs(start.y - e.clientY),
    };
    start = null;
    if (r.width < 4 || r.height < 4) return;
    openCommentPopover(under(r.x + r.width / 2, r.y + r.height / 2), r, "region");
  }

  let suppressClick = false;
  function click(e) {
    if (isReviewControl(e)) {
      suppressClick = false;
      return;
    }
    if (suppressClick) {
      e.preventDefault();
      e.stopImmediatePropagation();
      suppressClick = false;
      return;
    }
    if (mode === "browse" || popover.style.display === "block") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (mode === "region") {
      if (!chosen) {
        chosen = { x: e.clientX, y: e.clientY };
        show({ x: e.clientX, y: e.clientY, width: 2, height: 2 }, "Click the opposite corner");
      } else {
        const r = {
          x: Math.min(chosen.x, e.clientX),
          y: Math.min(chosen.y, e.clientY),
          width: Math.abs(chosen.x - e.clientX),
          height: Math.abs(chosen.y - e.clientY),
        };
        chosen = null;
        if (r.width > 3 && r.height > 3) {
          openCommentPopover(under(r.x + r.width / 2, r.y + r.height / 2), r, "region");
        }
      }
      return;
    }
    const el = chosen || under(e.clientX, e.clientY);
    if (!el) return;
    if (e.shiftKey) {
      toggleMultiElement(el);
      return;
    }
    if (multiSelected.length > 0) {
      if (!multiSelected.includes(el)) multiSelected.push(el);
      const list = multiSelected.slice();
      openCommentPopover(list[0], rectOf(list[0]), "element", list);
      return;
    }
    openCommentPopover(el, rectOf(el), "element");
  }

  function key(e) {
    if (e.altKey && (e.key === "x" || e.key === "X")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleToolbar();
      return;
    }
    if (e.key === "Escape") {
      if (!folderMenu.hidden || !sessionMenu.hidden) {
        folderMenu.hidden = true;
        sessionMenu.hidden = true;
        return;
      }
      if (popover.style.display === "block") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeCommentPopover();
        return;
      }
      if (multiSelected.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        clearMultiSelection();
        return;
      }
      if (mode !== "browse") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setMode("browse");
        return;
      }
      if (toolbarVisible) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleToolbar();
        return;
      }
    }
    if (
      mode === "element" &&
      ["ArrowUp", "ArrowDown", "Enter"].includes(e.key) &&
      popover.style.display !== "block"
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Enter") {
        const el = chosen || hovered;
        if (e.shiftKey) {
          if (el) toggleMultiElement(el);
          return;
        }
        if (multiSelected.length > 0) {
          const list = multiSelected.slice();
          openCommentPopover(list[0], rectOf(list[0]), "element", list);
          return;
        }
        if (el && el !== host) openCommentPopover(el, rectOf(el), "element");
        return;
      }
      let el = chosen || hovered || multiSelected[multiSelected.length - 1] || document.activeElement;
      if (e.key === "ArrowUp") el = el && el.parentElement;
      if (e.key === "ArrowDown") el = el && el.firstElementChild;
      if (!el || el === host) return;
      chosen = el;
      const hint = e.shiftKey
        ? (multiSelected.length ? multiSelected.length + " selected · " : "") +
          "Shift+Click/Enter to toggle"
        : multiSelected.length
          ? multiSelected.length + " selected · Enter to confirm"
          : "Enter to request change";
      show(rectOf(el), el.tagName.toLowerCase() + " · " + hint);
    }
  }

  function keyUp(e) {
    if (
      e.key === "Shift" &&
      mode === "element" &&
      popover.style.display !== "block" &&
      multiSelected.length > 0
    ) {
      const list = multiSelected.slice();
      openCommentPopover(list[0], rectOf(list[0]), "element", list);
    }
  }

  document.addEventListener("pointermove", move, true);
  document.addEventListener("pointerdown", down, true);
  document.addEventListener(
    "pointerup",
    (e) => {
      if (isReviewControl(e)) return;
      const selected =
        mode === "region" && start && Math.hypot(start.x - e.clientX, start.y - e.clientY) > 5;
      up(e);
      if (selected) suppressClick = true;
    },
    true,
  );
  document.addEventListener("click", click, true);
  document.addEventListener("keydown", key, true);
  document.addEventListener("keyup", keyUp, true);

  function resolvePinRect(p) {
    let r = null;
    if (p.selector) {
      try {
        const els = document.querySelectorAll(p.selector);
        if (els.length === 1) r = rectOf(els[0]);
      } catch {}
    }
    if (!r && p.rect && p.viewport) {
      r = {
        ...p.rect,
        x: p.rect.x + (p.viewport.scrollX || 0) - scrollX,
        y: p.rect.y + (p.viewport.scrollY || 0) - scrollY,
      };
    } else if (!r && p.rect) {
      r = p.rect;
    }
    return r;
  }

  function drawPins() {
    shadow.querySelectorAll(".dr-pin").forEach((n) => n.remove());
    for (const p of pins) {
      const r = resolvePinRect(p);
      if (!r || r.y + r.height < 0 || r.y > innerHeight) continue;
      const isWorking = ["spawning", "queued", "dispatching", "working"].includes(p.status);
      const isDone = p.status === "completed" || p.status === "sent";
      const isError = !isWorking && !isDone && Boolean(p.status);

      const pin = document.createElement("button");
      pin.type = "button";
      pin.className =
        "dr-pin" +
        (isWorking ? " is-loading" : isDone ? " is-done" : isError ? " is-error" : "");
      pin.dataset.pin = p.id;
      pin.setAttribute("aria-busy", String(isWorking));
      pin.setAttribute("aria-label", "Review request " + p.number + " (" + (p.status || "saved") + ")");
      pin.textContent = isDone ? "✓" : isError ? "!" : String(p.number);
      pin.style.left = Math.max(4, Math.min(innerWidth - 30, r.x)) + "px";
      pin.style.top = Math.max(4, Math.min(innerHeight - 30, r.y)) + "px";
      pin.title = isWorking
        ? p.message || "Codex is working…"
        : isDone
          ? "Completed"
          : p.message || "Request failed";

      pin.onclick = (e) => {
        e.stopPropagation();
        if (isDone) {
          window.dispatchEvent(
            new CustomEvent("deck:web-review-dismiss-request", {
              detail: JSON.stringify({ id: p.id }),
            }),
          );
        } else if (isError && p.canRetry) {
          window.dispatchEvent(
            new CustomEvent("deck:web-review-retry-request", {
              detail: JSON.stringify({ id: p.id }),
            }),
          );
        } else if (isWorking && (p.paneId || p.root)) {
          window.dispatchEvent(
            new CustomEvent("deck:web-review-focus-session", {
              detail: JSON.stringify({
                paneId: p.paneId || undefined,
                root: p.root || appState.selectedRoot,
              }),
            }),
          );
        }
      };

      shadow.append(pin);
    }
  }

  let scheduled = false;
  const redraw = () => {
    if ((!pins.length && !multiSelected.length) || scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      drawPins();
      if (multiSelected.length) drawMultiBoxes();
    });
  };
  addEventListener("scroll", redraw, true);
  addEventListener("resize", redraw);

  window.addEventListener("deck:web-review-toggle-toolbar", () => {
    toggleToolbar();
  });

  window.addEventListener("deck:web-review-state", (e) => {
    try {
      const next = JSON.parse(e.detail);
      if (next.error) {
        if (toolbarVisible) showToast(next.error, null, null, 6000);
        return;
      }
      appState = {
        connected: Boolean(next.connected),
        roots: Array.isArray(next.roots) ? next.roots : [],
        selectedRoot: next.selectedRoot || "",
        currentSession: next.currentSession || null,
      };
      if (Array.isArray(next.requests)) {
        const ordered = next.requests.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        if (next.initialSync === true) {
          for (const req of ordered) {
            if (req.status === "completed" || req.status === "sent") {
              hiddenCompletedIds.add(req.id);
            }
          }
        }
        pins = ordered
          .filter((req) => !hiddenCompletedIds.has(req.id))
          .map((req, idx) => {
            const cap = req.annotation?.capture || req.capture || {};
            return {
              id: req.id,
              number: idx + 1,
              status: req.status,
              message: req.message,
              result: req.result,
              comment: req.comment || req.annotation?.comment || "",
              root: req.root,
              paneId: req.paneId,
              screenLabel: req.screenLabel,
              canRetry: Boolean(req.canRetry),
              selector: cap.selector,
              rect: cap.rect,
              kind: cap.kind,
              viewport: cap.viewport,
              url: cap.url,
              text: cap.text,
            };
          });
        host.style.visibility = "visible";
        drawPins();
      }
      renderFolderUI();
      renderSessionUI();
      if (next.notice && toolbarVisible) {
        showToast(next.notice, null, null, 4000);
      }
    } catch {}
  });

  window.__deckReview = {
    setMode(value) {
      if (value !== "browse" && !toolbarVisible) {
        toolbarVisible = true;
        toolbar.style.display = "flex";
      }
      setMode(value);
    },
    toggleToolbar,
    setPins(value) {
      pins = value;
      host.style.visibility = "visible";
      drawPins();
    },
    reveal(p) {
      if (p.url !== location.href) return false;
      let el = null;
      try {
        const matches = p.selector ? document.querySelectorAll(p.selector) : [];
        if (matches.length === 1) el = matches[0];
      } catch {}
      if (el && (!p.text || trim(el.innerText, 1500) === p.text)) {
        el.scrollIntoView({ block: "center" });
        show(rectOf(el), "Selected comment");
        setTimeout(() => (box.style.display = "none"), 1600);
        return true;
      }
      if (!p.selector && innerWidth === p.viewport.width) {
        scrollTo(p.viewport.scrollX, p.viewport.scrollY);
        show(p.rect, "Captured region");
        setTimeout(() => (box.style.display = "none"), 1600);
        return true;
      }
      return false;
    },
  };
  window.dispatchEvent(new CustomEvent("deck:web-review-ready"));
`,
);
