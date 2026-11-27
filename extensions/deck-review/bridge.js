(() => {
  if (globalThis.__deckReviewBridge) return;
  globalThis.__deckReviewBridge = true;

  let _gesture = 0;
  for (const type of ["pointerup", "pointerdown", "keydown", "click"]) {
    window.addEventListener(
      type,
      (e) => {
        if (
          e.isTrusted &&
          e.target instanceof Element &&
          e.target.matches('[data-deck-review="overlay"]')
        )
          _gesture = Date.now();
      },
      true,
    );
  }

  function hasRecentGesture() {
    return Date.now() - _gesture <= 2500;
  }

  async function request(message) {
    const reply = await chrome.runtime.sendMessage(message);
    if (reply?.error) throw new Error(reply.error);
    return reply?.value;
  }

  let initialSync = true;
  let toolbarOpen = false;
  let pollTimer = null;
  let hasActiveWork = false;

  function emitState(value) {
    window.dispatchEvent(
      new CustomEvent("deck:web-review-state", { detail: JSON.stringify(value) }),
    );
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (!toolbarOpen && !hasActiveWork) return;
    const interval = hasActiveWork ? 1500 : 5000;
    pollTimer = setTimeout(() => {
      void syncState();
    }, interval);
  }

  async function syncState(notice) {
    try {
      const state = await request({ type: "page_state", url: location.href });
      const requests = Array.isArray(state?.requests) ? state.requests : [];
      hasActiveWork = requests.some((r) =>
        ["spawning", "queued", "dispatching", "working"].includes(r.status),
      );
      emitState({
        ...state,
        initialSync,
        ...(notice ? { notice } : {}),
      });
      initialSync = false;
    } catch (error) {
      emitState({ error: error.message });
    } finally {
      schedulePoll();
    }
  }

  window.addEventListener("deck:web-review-ready", (e) => {
    if (e.detail === "open") toolbarOpen = true;
    else if (e.detail === "closed") toolbarOpen = false;
    void syncState();
  });

  window.addEventListener("deck:web-review-send-request", (e) => {
    if (!hasRecentGesture()) return;
    if (typeof e.detail !== "string" || e.detail.length > 28000) return;
    request({ type: "send_request", raw: e.detail })
      .then(() => syncState("Sent request to Codex"))
      .catch((error) => {
        void syncState();
        emitState({ error: error.message });
      });
  });

  window.addEventListener("deck:web-review-retry-request", (e) => {
    if (!hasRecentGesture()) return;
    try {
      const { id } = JSON.parse(e.detail);
      if (!id) return;
      request({ type: "retry_request", id })
        .then(() => syncState("Retrying request…"))
        .catch((error) => emitState({ error: error.message }));
    } catch {}
  });

  window.addEventListener("deck:web-review-dismiss-request", (e) => {
    if (!hasRecentGesture()) return;
    try {
      const { id } = JSON.parse(e.detail);
      if (!id) return;
      request({ type: "dismiss_request", id })
        .then(() => syncState())
        .catch((error) => emitState({ error: error.message }));
    } catch {}
  });

  window.addEventListener("deck:web-review-set-root", (e) => {
    if (!hasRecentGesture()) return;
    try {
      const { root } = JSON.parse(e.detail);
      if (!root) return;
      request({ type: "set_root", origin: location.origin, root })
        .then(() => syncState("Project folder saved"))
        .catch((error) => emitState({ error: error.message }));
    } catch {}
  });

  window.addEventListener("deck:web-review-pick-root", () => {
    if (!hasRecentGesture()) return;
    request({ type: "pick_root", origin: location.origin })
      .then((res) => {
        if (!res?.canceled) void syncState("Project folder saved");
      })
      .catch((error) => emitState({ error: error.message }));
  });

  window.addEventListener("deck:web-review-reset-session", (e) => {
    if (!hasRecentGesture()) return;
    try {
      const { root } = JSON.parse(e.detail || "{}");
      request({ type: "reset_session", root, url: location.href })
        .then(() => syncState("Session closed — next send starts a fresh session"))
        .catch((error) => emitState({ error: error.message }));
    } catch {}
  });

  window.addEventListener("deck:web-review-focus-session", (e) => {
    if (!hasRecentGesture()) return;
    try {
      const data = JSON.parse(e.detail || "{}");
      request({
        type: "focus_session",
        paneId: data.paneId,
        root: data.root,
        url: location.href,
      }).catch((error) => emitState({ error: error.message }));
    } catch {}
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (
      area === "local" &&
      ["originRoots", "lastRoot", "failedRequests"].some((k) => k in changes)
    ) {
      void syncState();
    }
  });

  void syncState();

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey && (e.key === "x" || e.key === "X")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.dispatchEvent(new CustomEvent("deck:web-review-toggle-toolbar"));
      }
    },
    true,
  );
})();
