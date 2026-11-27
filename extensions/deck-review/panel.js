const $ = (id) => document.getElementById(id);

const tell = (text) => {
  $("status").textContent = text;
  $("status").classList.toggle("quiet", text === "Connected to Deck");
};

async function request(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (reply?.error) throw new Error(reply.error);
  return reply?.value;
}

const option = (value, text) => {
  const node = document.createElement("option");
  node.value = value;
  node.textContent = text;
  return node;
};

async function refresh() {
  try {
    const snapshot = await request({ type: "state" });
    const connLabel = $("connection").querySelector(".status-label");
    if (connLabel) connLabel.textContent = "Connected";
    $("connection").classList.add("online");

    const stored = await chrome.storage.local.get("lastRoot");
    const selected = stored.lastRoot || snapshot.lastRoot || snapshot.roots?.[0] || "";
    $("source").replaceChildren(option("", "Select project folder"));
    for (const root of snapshot.roots || []) {
      $("source").append(option(root, root));
    }
    $("source").value = selected;

    const list = snapshot.requests || [];
    $("queue").replaceChildren();
    for (const req of list) {
      const article = document.createElement("article");
      article.className = "delivery-item";

      const header = document.createElement("div");
      header.className = "delivery-header";

      const title = document.createElement("span");
      title.className = "delivery-title";
      title.textContent = req.screenLabel || "/";

      const badge = document.createElement("span");
      badge.className = "delivery-state";
      badge.dataset.status = req.status;
      badge.textContent =
        {
          spawning: "Starting session",
          queued: "Queued",
          dispatching: "Sending",
          working: "Working…",
          completed: "Completed",
          failed: "Failed",
          sent: "Completed",
        }[req.status] || req.status;

      header.append(title, badge);

      const promptP = document.createElement("p");
      promptP.className = "delivery-target";
      promptP.textContent = req.comment || "";

      const detail = document.createElement("p");
      detail.className = "delivery-message";
      detail.textContent = req.result || req.message || "";

      article.append(header, promptP, detail);
      $("queue").append(article);
    }
    $("delivery-count").textContent = String(list.length);
    $("queue-empty").hidden = list.length > 0;
    tell("Connected to Deck");
  } catch (e) {
    const connLabel = $("connection").querySelector(".status-label");
    if (connLabel) connLabel.textContent = "Offline";
    $("connection").classList.remove("online");
    tell("Deck unavailable. Open Deck and try again. " + e.message);
  }
}

$("source").onchange = async () => {
  if (!$("source").value) return;
  try {
    await request({ type: "set_root", root: $("source").value });
    await refresh();
  } catch (e) {
    tell(e.message);
  }
};

$("browse-folder").onclick = async () => {
  try {
    await request({ type: "pick_root" });
    await refresh();
  } catch (e) {
    tell(e.message);
  }
};

void refresh();
setInterval(refresh, 4000);
