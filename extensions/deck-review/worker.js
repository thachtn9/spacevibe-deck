chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(console.error);
const API = "http://127.0.0.1:43129";
const locks = new Set();

async function api(route, payload, reconnect = true) {
  const { token } = await chrome.storage.local.get("token");
  const response = await fetch(API + route, {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Deck-Extension": chrome.runtime.id,
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(35000),
  });
  const value = await response.json();
  if (response.status === 401 && reconnect && route !== "/connect") {
    const connected = await api("/connect", {}, false);
    await chrome.storage.local.set({ token: connected.token });
    return api(route, payload, false);
  }
  if (!response.ok) {
    throw new Error(value.error || "Deck request failed.");
  }
  return value;
}

function normalizeScreenKey(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname || "/";
    let hashRoute = "";
    if (parsed.hash.startsWith("#/") || parsed.hash.startsWith("#!/")) {
      const rawHash = parsed.hash.replace(/^#!?/, "").split("?")[0].trim();
      if (rawHash) hashRoute = rawHash.length > 1 ? rawHash.replace(/\/+$/, "") : rawHash;
    }
    return `${parsed.origin}${pathname}${hashRoute ? `#${hashRoute}` : ""}`;
  } catch {
    return rawUrl || "";
  }
}

async function rememberLocalRoot(origin, root) {
  if (!root) return;
  const stored = await chrome.storage.local.get(["originRoots"]);
  const originRoots = { ...(stored.originRoots || {}) };
  if (origin && /^https?:\/\//i.test(origin)) {
    originRoots[new URL(origin).origin] = root;
  }
  await chrome.storage.local.set({ originRoots, lastRoot: root });
}

async function buildPageState(pageUrl) {
  const local = await chrome.storage.local.get(["originRoots", "lastRoot", "failedRequests"]);
  const localOrigins = local.originRoots || {};
  const failedList = Array.isArray(local.failedRequests) ? local.failedRequests : [];
  let origin = "";
  const screenKey = normalizeScreenKey(pageUrl);
  try {
    origin = new URL(pageUrl).origin;
  } catch {}

  try {
    const remote = await api("/state?url=" + encodeURIComponent(pageUrl || ""));
    const mergedOrigins = { ...(remote.savedOrigins || {}), ...localOrigins };
    const selectedRoot =
      (origin && mergedOrigins[origin]) ||
      local.lastRoot ||
      remote.resolvedRoot ||
      remote.lastRoot ||
      remote.roots?.[0] ||
      "";
    const roots = [
      ...new Set([
        ...(selectedRoot ? [selectedRoot] : []),
        ...(remote.roots || []),
        ...Object.values(mergedOrigins),
      ]),
    ];

    const remoteIds = new Set((remote.requests || []).map((r) => r.id));
    const localFailedForScreen = failedList
      .filter((f) => f.screenKey === screenKey && !remoteIds.has(f.id))
      .map((f) => ({
        id: f.id,
        root: f.root,
        screenKey: f.screenKey,
        status: "failed",
        message: f.error || "Could not reach Deck. Click Retry.",
        result: null,
        createdAt: f.createdAt,
        comment: f.annotation.comment,
        annotation: {
          id: f.annotation.id,
          comment: f.annotation.comment,
          steps: f.annotation.steps,
          capture: f.annotation.capture,
        },
        canRetry: true,
      }));

    const currentSession =
      (remote.projectSessions || []).find((s) => s.root === selectedRoot) ||
      remote.currentSession ||
      null;

    return {
      connected: true,
      roots,
      selectedRoot,
      currentSession,
      requests: [...(remote.requests || []), ...localFailedForScreen],
    };
  } catch (error) {
    const selectedRoot = (origin && localOrigins[origin]) || local.lastRoot || "";
    const roots = [
      ...new Set([...(selectedRoot ? [selectedRoot] : []), ...Object.values(localOrigins)]),
    ];
    const localFailedForScreen = failedList
      .filter((f) => f.screenKey === screenKey)
      .map((f) => ({
        id: f.id,
        root: f.root,
        screenKey: f.screenKey,
        status: "failed",
        message: f.error || "Deck is offline. Open Deck and click Retry.",
        result: null,
        createdAt: f.createdAt,
        comment: f.annotation.comment,
        annotation: {
          id: f.annotation.id,
          comment: f.annotation.comment,
          steps: f.annotation.steps,
          capture: f.annotation.capture,
        },
        canRetry: true,
      }));
    return {
      connected: false,
      roots,
      selectedRoot,
      currentSession: null,
      requests: localFailedForScreen,
      error: error.message,
    };
  }
}

async function captureAndSend(tabId, rawPayload) {
  if (locks.has(tabId)) throw new Error("Capture already in progress.");
  locks.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active || !/^https?:\/\//.test(tab.url || ""))
      throw new Error("Keep the web app tab active while sending.");
    const parsed = JSON.parse(rawPayload);
    const root = String(parsed.root || "").trim();
    if (!root) throw new Error("Select a project folder first.");
    const comment = String(parsed.comment || "")
      .trim()
      .slice(0, 8000);
    if (!comment) throw new Error("Write a request before sending.");
    const steps = typeof parsed.steps === "string" ? parsed.steps.slice(0, 4000) : "";
    const capture = { ...parsed };
    delete capture.comment;
    delete capture.steps;
    delete capture.root;

    if (capture.url !== tab.url) throw new Error("The page changed. Select again.");

    await rememberLocalRoot(new URL(capture.url).origin, root);

    const requestId = crypto.randomUUID();
    const annotation = {
      id: crypto.randomUUID(),
      capture,
      image: "",
      comment,
      steps,
    };
    const screenKey = normalizeScreenKey(capture.url);

    try {
      const response = await api("/request", { id: requestId, root, annotation });
      return response;
    } catch (err) {
      const { failedRequests = [] } = await chrome.storage.local.get("failedRequests");
      const trimmed = failedRequests.slice(-9);
      trimmed.push({
        id: requestId,
        root,
        screenKey,
        createdAt: Date.now(),
        error: err.message,
        annotation,
      });
      await chrome.storage.local.set({ failedRequests: trimmed });
      throw err;
    }
  } finally {
    locks.delete(tabId);
  }
}

async function retryFailedRequest(id) {
  const { failedRequests = [] } = await chrome.storage.local.get("failedRequests");
  const entry = failedRequests.find((f) => f.id === id);
  if (!entry) throw new Error("Request is no longer stored for retry.");
  const response = await api("/request", {
    id: entry.id,
    root: entry.root,
    annotation: entry.annotation,
  });
  await chrome.storage.local.set({
    failedRequests: failedRequests.filter((f) => f.id !== id),
  });
  return response;
}

async function dismissRequest(id) {
  const { failedRequests = [] } = await chrome.storage.local.get("failedRequests");
  if (failedRequests.some((f) => f.id === id)) {
    await chrome.storage.local.set({
      failedRequests: failedRequests.filter((f) => f.id !== id),
    });
  }
  await api("/dismiss-request", { id }).catch(() => {});
  return { ok: true };
}

async function active() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//.test(tab.url || ""))
    throw new Error("Open an HTTP or HTTPS web app and click the extension icon on that tab.");
  return tab;
}

async function handle(message, sender) {
  const ownPage = sender.url?.startsWith(chrome.runtime.getURL(""));
  if (!ownPage && sender.tab) {
    if (sender.frameId !== 0) throw new Error("Top frame required.");

    if (message.type === "page_state") {
      return buildPageState(message.url || sender.url || "");
    }
    if (message.type === "send_request") {
      return captureAndSend(sender.tab.id, message.raw);
    }
    if (message.type === "retry_request") {
      return retryFailedRequest(message.id);
    }
    if (message.type === "dismiss_request") {
      return dismissRequest(message.id);
    }
    if (message.type === "set_root") {
      const res = await api("/set-root", { origin: message.origin, root: message.root });
      await rememberLocalRoot(message.origin, res.root);
      return res;
    }
    if (message.type === "pick_root") {
      const res = await api("/pick-root", { origin: message.origin });
      if (res?.root) await rememberLocalRoot(message.origin, res.root);
      return res;
    }
    if (message.type === "reset_session") {
      return api("/reset-session", { root: message.root });
    }
    if (message.type === "focus_session") {
      return api("/focus-session", {
        paneId: message.paneId,
        root: message.root,
      });
    }
    throw new Error("Unknown content action.");
  }

  if (!ownPage) throw new Error("Extension page required.");
  if (message.type === "pair") {
    const { token } = await api("/pair", { code: message.code });
    await chrome.storage.local.set({ token });
    return {};
  }
  if (message.type === "state") return api("/state");
  if (message.type === "set_root") {
    const res = await api("/set-root", { origin: message.origin, root: message.root });
    await rememberLocalRoot(message.origin, res.root);
    return res;
  }
  if (message.type === "pick_root") {
    const res = await api("/pick-root", { origin: message.origin });
    if (res?.root) await rememberLocalRoot(message.origin, res.root);
    return res;
  }
  if (message.type === "dismiss_request") return dismissRequest(message.id);
  if (message.type === "mode") {
    const tab = await active();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"] });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["capture.js"],
      world: "MAIN",
    });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: (mode) => window.__deckReview.setMode(mode),
      args: [message.mode],
    });
    return {};
  }
  throw new Error("Unknown extension action.");
}

let operations = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const task = operations.then(() => handle(message, sender));
  operations = task.catch(() => {});
  task.then(
    (value) => reply({ value }),
    (error) => reply({ error: error.message }),
  );
  return true;
});

async function toggleReview() {
  const tab = await active();
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["bridge.js"] });
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["capture.js"],
    world: "MAIN",
  });
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: "MAIN",
    func: () => window.__deckReview?.toggleToolbar?.(),
  });
}
chrome.commands.onCommand.addListener((command) => {
  if (command === "toggle-review")
    void toggleReview().catch((error) => console.warn("Deck Review:", error));
});

chrome.action.onClicked.addListener(() => {
  void toggleReview().catch((error) => console.warn("Deck Review:", error));
});
