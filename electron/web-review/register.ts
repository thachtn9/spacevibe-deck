/* oxlint-disable eslint/no-await-in-loop -- Screen session lifecycle and ordered turn delivery must run sequentially. */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { readFile, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  reviewReady,
  sameReviewProcess,
  sameReviewTarget,
  type ReviewCandidate,
  type ReviewCommandRequest,
  type ReviewDelivery,
  type ReviewProjectSession,
  type ReviewTarget,
} from "../../src/lib/web-review";
import type { HookEventPayload } from "../agent-hooks/hook-server";
import { ReviewStorage, localReviewUrl, reviewText } from "./storage";
import { ReviewQueue } from "./queue";
import { ReviewWindow } from "./window";
import { createReviewExtensionServer } from "./extension-server";
import { readCompletedCodexTurn, readLatestCodexTurnId } from "./rollout-reply";

interface Owner {
  label: string;
  rows: ReviewCandidate[];
  roots: string[];
  at: number;
}

interface Pending {
  target: ReviewTarget;
  label: string;
  prompt: string;
  pasted: boolean;
  submitted: boolean;
  writing: boolean;
  resolve(result: ReviewDelivery): void;
}

interface PendingCommand {
  label: string;
  resolve(result: { ok: boolean; target: ReviewTarget | null; error: string | null }): void;
}

function validateCandidate(raw: unknown, clientId: string): ReviewCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as ReviewCandidate;
  if (
    c.clientId !== clientId ||
    !Number.isSafeInteger(c.paneId) ||
    c.paneId < 1 ||
    !Number.isSafeInteger(c.tabKey) ||
    !Number.isSafeInteger(c.processId) ||
    c.processId < 1 ||
    !["codex", "agy"].includes(c.agent) ||
    typeof c.sessionId !== "string" ||
    !/^[a-zA-Z0-9._-]{1,160}$/.test(c.sessionId) ||
    typeof c.root !== "string" ||
    !path.isAbsolute(c.root) ||
    typeof c.label !== "string" ||
    c.label.length > 300 ||
    !Number.isFinite(c.startedAt) ||
    !Number.isFinite(c.changedAt) ||
    !Number.isSafeInteger(c.revision) ||
    (c.terminalRef !== null && (typeof c.terminalRef !== "string" || c.terminalRef.length > 100))
  )
    return null;
  return {
    ...c,
    root: c.root.slice(0, 4096),
    phase: String(c.phase).slice(0, 30),
    confidence: String(c.confidence).slice(0, 30),
    attention: String(c.attention).slice(0, 30),
    hasRun: c.hasRun === true,
    inputPending: c.inputPending !== false,
  };
}

export function registerWebReview(deps: {
  userData: string;
  extensionPort?: number;
  preload: string;
  pagePreload: string;
  rendererUrl: string;
  labelOf(event: IpcMainInvokeEvent): string;
  assertOwner(paneId: number, label: string): void;
  verify(target: ReviewTarget, label: string): Promise<boolean>;
  write(label: string, paneId: number, data: string): Promise<unknown> | void;
  emit(label: string, event: string, payload: unknown): boolean;
  focusWindow?(label: string): void;
  pickDirectory?(label?: string): Promise<string | null>;
}) {
  const storage = new ReviewStorage(path.join(deps.userData, "web-review"));
  const owners = new Map<string, Owner>(),
    pending = new Map<string, Pending>(),
    pendingCommands = new Map<string, PendingCommand>(),
    screenLocks = new Set<string>();
  let activeTarget: ReviewTarget | null = null;
  let stopped = false;

  function broadcastActive(): void {
    for (const label of new Set([...owners.values()].map((o) => o.label)))
      deps.emit(label, "web-review:active", activeTarget);
  }

  const canonical = new Map<string, string>();
  let theme: Record<string, string> = {};

  const liveOwners = () => [...owners.values()].filter((o) => Date.now() - o.at < 8000);
  const candidates = () => liveOwners().flatMap((o) => o.rows);
  const workspaceRoots = () => [...new Set(liveOwners().flatMap((o) => o.roots))];

  const ownerFor = (target: ReviewTarget) => {
    const owner = owners.get(target.clientId);
    return owner &&
      Date.now() - owner.at < 8000 &&
      owner.rows.some((c) => sameReviewTarget(c, target))
      ? owner
      : null;
  };

  const pickLiveOwner = (): { clientId: string; owner: Owner } | null => {
    let best: { clientId: string; owner: Owner } | null = null;
    for (const [clientId, owner] of owners) {
      if (Date.now() - owner.at >= 8000) continue;
      if (!best || owner.at > best.owner.at) best = { clientId, owner };
    }
    return best;
  };

  async function verify(target: ReviewTarget): Promise<boolean> {
    const owner = ownerFor(target);
    if (!owner) return false;
    try {
      deps.assertOwner(target.paneId, owner.label);
      return await deps.verify(target, owner.label);
    } catch {
      return false;
    }
  }

  function sendCommand(
    label: string,
    payload: Omit<ReviewCommandRequest, "commandId">,
    timeoutMs = 20_000,
  ): Promise<{ ok: boolean; target: ReviewTarget | null; error: string | null }> {
    return new Promise((resolve) => {
      const commandId = randomUUID();
      const timer = setTimeout(() => {
        pendingCommands.delete(commandId);
        resolve({ ok: false, target: null, error: "Deck renderer timed out." });
      }, timeoutMs);
      pendingCommands.set(commandId, {
        label,
        resolve: (result) => {
          clearTimeout(timer);
          pendingCommands.delete(commandId);
          resolve(result);
        },
      });
      if (!deps.emit(label, "web-review:command", { commandId, ...payload })) {
        clearTimeout(timer);
        pendingCommands.delete(commandId);
        resolve({ ok: false, target: null, error: "Deck window is unavailable." });
      }
    });
  }

  const window = new ReviewWindow({
    ...deps,
    storage,
    snapshot: (project) => ({
      targets: candidates().filter((c) => c.root === project.root),
      theme,
    }),
  });

  const dispatch = (
    target: ReviewTarget,
    attemptId: string,
    prompt: string,
  ): Promise<ReviewDelivery> =>
    new Promise<ReviewDelivery>((resolve) => {
      const owner = ownerFor(target);
      if (!owner) {
        resolve("target-changed");
        return;
      }
      const timer = setTimeout(() => finish("uncertain"), 25_000);
      const finish = (result: ReviewDelivery) => {
        clearTimeout(timer);
        pending.delete(attemptId);
        resolve(result);
      };
      pending.set(attemptId, {
        target,
        label: owner.label,
        prompt: reviewText(prompt, 16000),
        pasted: false,
        submitted: false,
        writing: false,
        resolve: finish,
      });
      if (!deps.emit(owner.label, "web-review:deliver", { target, attemptId })) finish("waiting");
    });

  const queue = new ReviewQueue({
    storage,
    candidates,
    verify,
    changed: () => window.changed(),
    dispatch,
  });

  function hasBusyTurnOnSession(session: ReviewProjectSession): boolean {
    return storage
      .projects()
      .some(
        (p) =>
          p.root === session.root &&
          p.batches.some((b) => ["dispatching", "working"].includes(b.status)),
      );
  }

  async function closeManagedSession(session: ReviewProjectSession): Promise<void> {
    await storage.removeProjectSession(session.root);
    const owner = owners.get(session.target.clientId);
    if (owner && Date.now() - owner.at < 8000) {
      await sendCommand(owner.label, { action: "close", paneId: session.target.paneId }, 10_000);
    }
  }

  async function upgradeConfirmedSessionIds(rows: readonly ReviewCandidate[]): Promise<void> {
    const confirmed = rows.filter((r) => !r.sessionId.startsWith("process-"));
    if (!confirmed.length) return;
    await storage.change((state) => {
      for (const s of state.projectSessions ?? []) {
        if (!s.target.sessionId.startsWith("process-")) continue;
        const match = confirmed.find((c) => sameReviewProcess(c, s.target));
        if (match) s.target.sessionId = match.sessionId;
      }
      for (const p of state.projects) {
        for (const b of p.batches) {
          if (!b.target.sessionId.startsWith("process-")) continue;
          const match = confirmed.find((c) => sameReviewProcess(c, b.target));
          if (match) b.target.sessionId = match.sessionId;
        }
      }
    });
  }

  let screenTicking = false;
  let screenQueued = false;

  async function checkWorkingBatches(): Promise<boolean> {
    let anyChanged = false;
    for (const project of storage.projects()) {
      for (const batch of project.batches) {
        if (batch.status !== "working") continue;
        const outcome = await readCompletedCodexTurn({
          processId: batch.target.processId,
          sessionId: batch.target.sessionId,
          previousTurnId: batch.previousTurnId ?? null,
          deliveredAt: batch.deliveredAt ?? batch.createdAt,
        });
        if (outcome) {
          await storage.edit(project.id, (p) => {
            const current = p.batches.find((item) => item.id === batch.id);
            if (!current || current.status !== "working") return;
            current.turnId = outcome.turnId;
            current.completedAt = Date.now();
            if (outcome.kind === "completed") {
              current.status = "completed";
              current.message = "Completed by Codex.";
              current.result = outcome.reply || "Completed the requested changes.";
            } else {
              current.status = "failed";
              current.message = "The agent turn was interrupted.";
              current.result = outcome.reply || null;
            }
          });
          anyChanged = true;
          continue;
        }
        const age = Date.now() - (batch.deliveredAt ?? batch.createdAt);
        if (age > 6000 && !ownerFor(batch.target) && !(await verify(batch.target))) {
          await storage.edit(project.id, (p) => {
            const current = p.batches.find((item) => item.id === batch.id);
            if (!current || current.status !== "working") return;
            current.status = "failed";
            current.completedAt = Date.now();
            current.message = "The Codex session closed before completing this request.";
          });
          anyChanged = true;
        }
      }
    }
    return anyChanged;
  }

  async function processProjectGroup(projectRoot: string): Promise<void> {
    if (screenLocks.has(projectRoot) || stopped) return;
    screenLocks.add(projectRoot);
    try {
      await storage.load();
      const project = storage.projects().find((p) => p.root === projectRoot);
      if (!project) return;
      const busy = project.batches.some(
        (b) => b.screenKey && ["dispatching", "working"].includes(b.status),
      );
      if (busy) return;
      const head = project.batches.find(
        (b) => b.screenKey && ["spawning", "queued"].includes(b.status),
      );
      if (!head) return;

      let session = storage.projectSession(projectRoot);
      if (session) {
        const alive = Boolean(ownerFor(session.target)) && (await verify(session.target));
        if (!alive) {
          await storage.removeProjectSession(projectRoot);
          session = undefined;
        }
      }

      if (!session) {
        const picked = pickLiveOwner();
        if (!picked) {
          await storage.edit(project.id, (p) => {
            const current = p.batches.find((b) => b.id === head.id);
            if (current && ["spawning", "queued"].includes(current.status)) {
              current.status = "queued";
              current.message = "Keep a Deck window open to start the project session…";
            }
          });
          return;
        }
        await storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === head.id);
          if (current && ["spawning", "queued"].includes(current.status)) {
            current.status = "spawning";
            current.message = "Starting GPT-6.2-Sol (low · fast) session…";
          }
        });
        const spawned = await sendCommand(
          picked.owner.label,
          {
            action: "spawn",
            root: projectRoot,
            clientId: picked.clientId,
          },
          95_000,
        );
        if (!spawned.ok || !spawned.target) {
          await storage.edit(project.id, (p) => {
            const current = p.batches.find((b) => b.id === head.id);
            if (current && ["spawning", "queued"].includes(current.status)) {
              current.status = "failed";
              current.completedAt = Date.now();
              current.message = spawned.error || "Could not start Codex session for this project.";
            }
          });
          return;
        }
        const createdAt = Date.now();
        const canonicalTarget: ReviewTarget = { ...spawned.target, root: projectRoot };
        session = {
          id: randomUUID(),
          root: projectRoot,
          target: canonicalTarget,
          createdAt,
          lastUsedAt: createdAt,
        };
        await storage.upsertProjectSession(session);
      }

      const candidate = candidates().find((c) => sameReviewTarget(c, session!.target));
      if (!candidate || !reviewReady(candidate) || !(await verify(candidate))) {
        await storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === head.id);
          if (current && ["spawning", "queued"].includes(current.status)) {
            current.status = "queued";
            current.message = "Waiting for Codex session prompt…";
          }
        });
        return;
      }

      if (
        session.target.sessionId.startsWith("process-") &&
        !candidate.sessionId.startsWith("process-")
      ) {
        session = { ...session, target: { ...session.target, sessionId: candidate.sessionId } };
        await storage.upsertProjectSession(session);
      }

      const previousTurnId = await readLatestCodexTurnId(candidate.processId, candidate.sessionId);
      const attemptId = randomUUID();
      const targetSnapshot: ReviewTarget = { ...candidate, root: projectRoot };
      const prompt = await storage.prepare(project, { ...head, target: targetSnapshot });

      const reserved = await storage.edit(project.id, (p) => {
        const current = p.batches.find((b) => b.id === head.id);
        if (!current || !["spawning", "queued"].includes(current.status)) return false;
        current.status = "dispatching";
        current.attemptId = attemptId;
        current.target = targetSnapshot;
        current.previousTurnId = previousTurnId;
        current.message = "Sending request to Codex…";
        return true;
      });
      if (!reserved) return;

      let outcome: ReviewDelivery = "uncertain";
      try {
        outcome = stopped ? "waiting" : await dispatch(candidate, attemptId, prompt);
      } catch {
        outcome = "uncertain";
      }

      if (outcome === "sent") {
        const usedAt = Date.now();
        await storage.upsertProjectSession({ ...session, lastUsedAt: usedAt });
        await storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === head.id);
          if (!current) return;
          current.status = "working";
          current.deliveredAt = usedAt;
          current.message = "Codex is implementing your request…";
        });
      } else if (outcome === "waiting") {
        await storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === head.id);
          if (!current) return;
          current.status = "queued";
          current.attemptId = null;
          current.deliveredAt = null;
          current.message = "Waiting for Codex composer to clear…";
        });
      } else if (outcome === "target-changed") {
        await storage.removeProjectSession(projectRoot);
        await storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === head.id);
          if (!current) return;
          current.status = "queued";
          current.attemptId = null;
          current.deliveredAt = null;
          current.message = "Session changed; opening a fresh project session…";
        });
      } else {
        await storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === head.id);
          if (!current) return;
          current.status = outcome;
          current.deliveredAt = Date.now();
          current.message =
            outcome === "staged"
              ? "Inserted into Codex composer but not submitted. Check Deck before retrying."
              : "Delivery could not be confirmed. Check Deck before retrying.";
        });
      }
    } finally {
      screenLocks.delete(projectRoot);
    }
  }

  async function tickScreenRequests(): Promise<void> {
    if (stopped) return;
    if (screenTicking) {
      screenQueued = true;
      return;
    }
    screenTicking = true;
    try {
      do {
        screenQueued = false;
        await storage.load();
        const completedAny = await checkWorkingBatches();
        const roots = new Set<string>();
        for (const p of storage.projects()) {
          if (p.batches.some((b) => b.screenKey && ["spawning", "queued"].includes(b.status))) {
            roots.add(p.root);
          }
        }
        for (const projectRoot of roots) {
          await processProjectGroup(projectRoot);
        }
        if (completedAny) window.changed();
      } while (screenQueued && !stopped);
    } catch (error) {
      console.warn("Web Review project coordinator error:", error);
    } finally {
      screenTicking = false;
      syncTimers();
    }
  }

  function noteHook(paneId: number, payload: HookEventPayload): void {
    if (stopped || payload.agent !== "codex") return;
    void (async () => {
      await storage.load();
      if (payload.sessionId && !payload.sessionId.startsWith("process-")) {
        await storage.change((state) => {
          for (const s of state.projectSessions ?? []) {
            if (s.target.paneId === paneId && s.target.sessionId.startsWith("process-")) {
              s.target.sessionId = payload.sessionId;
            }
          }
          for (const p of state.projects) {
            for (const b of p.batches) {
              if (b.target.paneId === paneId && b.target.sessionId.startsWith("process-")) {
                b.target.sessionId = payload.sessionId;
              }
            }
          }
        });
      }
      let touched = false;
      for (const project of storage.projects()) {
        for (const batch of project.batches) {
          if (batch.status !== "working") continue;
          const matchesPane =
            batch.target.paneId === paneId &&
            (batch.target.sessionId === payload.sessionId ||
              batch.target.sessionId.startsWith("process-"));
          if (!matchesPane) continue;
          if (payload.event === "UserPromptSubmit" && payload.turnId) {
            await storage.edit(project.id, (p) => {
              const current = p.batches.find((item) => item.id === batch.id);
              if (current && current.status === "working") current.turnId = payload.turnId ?? null;
            });
          } else if (payload.event === "Stop" || payload.event === "Interrupt") {
            if (payload.turnId && batch.previousTurnId && payload.turnId === batch.previousTurnId) {
              continue;
            }
            let reply = payload.fullMessage ?? payload.message ?? null;
            if (!reply) {
              const fromRollout = await readCompletedCodexTurn({
                processId: batch.target.processId,
                sessionId: payload.sessionId || batch.target.sessionId,
                previousTurnId: batch.previousTurnId ?? null,
                deliveredAt: batch.deliveredAt ?? batch.createdAt,
              });
              reply = fromRollout?.reply ?? null;
            }
            await storage.edit(project.id, (p) => {
              const current = p.batches.find((item) => item.id === batch.id);
              if (!current || current.status !== "working") return;
              current.turnId = payload.turnId ?? current.turnId ?? null;
              current.completedAt = Date.now();
              if (payload.event === "Stop") {
                current.status = "completed";
                current.message = "Completed by Codex.";
                current.result = reply || "Completed the requested changes.";
              } else {
                current.status = "failed";
                current.message = "The agent turn was interrupted.";
                current.result = reply;
              }
            });
            touched = true;
          }
        }
      }
      if (touched) {
        changed();
        void tickScreenRequests();
      }
    })().catch((error) => console.warn("Web Review hook handling failed:", error));
  }

  const extension = createReviewExtensionServer({
    port: deps.extensionPort,
    storage,
    candidates,
    workspaceRoots,
    verify,
    changed: () => {
      changed();
      void tickScreenRequests();
    },
    active: () => activeTarget,
    dispatch: (target, attemptId, prompt) =>
      activeTarget && sameReviewTarget(activeTarget, target)
        ? dispatch(target, attemptId, prompt)
        : Promise.resolve("target-changed"),
    pickDirectory: async () => {
      const picked = pickLiveOwner();
      return (await deps.pickDirectory?.(picked?.owner.label)) ?? null;
    },
    resetProjectSession: async (root) => {
      const canonicalRoot = await realpath(root);
      const existing = storage.projectSession(canonicalRoot);
      if (!existing) return false;
      if (hasBusyTurnOnSession(existing)) {
        throw new Error("Wait for the active request in this project to finish before resetting.");
      }
      await closeManagedSession(existing);
      return true;
    },
    focusSession: async ({ root, paneId }) => {
      await storage.load();
      let targetPaneId = typeof paneId === "number" && paneId > 0 ? paneId : null;
      let targetClientId: string | null = null;
      if (!targetPaneId && root) {
        const canonicalRoot = await realpath(root).catch(() => root);
        const existing = storage.projectSession(canonicalRoot);
        if (existing) {
          targetPaneId = existing.target.paneId;
          targetClientId = existing.target.clientId;
        }
      }
      if (!targetPaneId) return false;
      const owner =
        (targetClientId ? owners.get(targetClientId) : undefined) ??
        liveOwners().find((o) => o.rows.some((r) => r.paneId === targetPaneId));
      if (!owner) return false;
      const res = await sendCommand(owner.label, { action: "focus", paneId: targetPaneId }, 8000);
      if (res.ok) deps.focusWindow?.(owner.label);
      return res.ok;
    },
  });

  ipcMain.handle("web_review_active", (event) => {
    deps.labelOf(event);
    return activeTarget && ownerFor(activeTarget) ? activeTarget : null;
  });

  ipcMain.handle("web_review_activate", async (event, { paneId }) => {
    const label = deps.labelOf(event);
    if (paneId === null) {
      if (activeTarget && ownerFor(activeTarget)?.label !== label)
        throw new Error("The active conversation belongs to another window.");
      activeTarget = null;
    } else {
      const target = [...owners.values()]
        .filter((o) => o.label === label)
        .flatMap((o) => o.rows)
        .find((c) => c.paneId === paneId);
      if (!target || !(await verify(target)))
        throw new Error("Select a live Codex or AGY session.");
      activeTarget = { ...target };
    }
    broadcastActive();
    return activeTarget;
  });

  ipcMain.handle("web_review_command_result", (event, { commandId, ok, target, error }) => {
    const label = deps.labelOf(event);
    const pendingCmd = pendingCommands.get(String(commandId));
    if (!pendingCmd || pendingCmd.label !== label) return;
    pendingCmd.resolve({
      ok: ok === true,
      target: target && typeof target === "object" ? (target as ReviewTarget) : null,
      error: typeof error === "string" ? error : null,
    });
  });

  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let screenTimer: ReturnType<typeof setInterval> | undefined;

  function syncTimers(): void {
    const hasLegacyQueued = storage
      .projects()
      .some((p) => p.batches.some((b) => !b.screenKey && b.status === "queued"));
    if (hasLegacyQueued && !tickTimer)
      tickTimer = setInterval(() => void queue.tick().catch((e) => window.fail(e)), 2000);
    if (!hasLegacyQueued && tickTimer) {
      clearInterval(tickTimer);
      tickTimer = undefined;
    }

    const hasActiveScreenWork = storage
      .projects()
      .some((p) =>
        p.batches.some((b) => ["spawning", "queued", "dispatching", "working"].includes(b.status)),
      );
    if (hasActiveScreenWork && !screenTimer) {
      screenTimer = setInterval(() => void tickScreenRequests(), 1500);
    }
    if (!hasActiveScreenWork && screenTimer) {
      clearInterval(screenTimer);
      screenTimer = undefined;
    }
  }

  function changed(): void {
    window.changed();
    syncTimers();
    const hasLegacyQueued = storage
      .projects()
      .some((p) => p.batches.some((b) => !b.screenKey && b.status === "queued"));
    if (hasLegacyQueued) void queue.tick().catch((e) => window.fail(e));
  }

  void storage
    .load()
    .then(async () => {
      changed();
      void tickScreenRequests();
    })
    .catch((error) => console.warn("Browser review storage unavailable", error));

  void extension
    .start()
    .catch((error) => console.warn("Browser extension bridge unavailable", error));

  ipcMain.handle("web_review_pairing", (event) => {
    projectFor(event);
    return extension.pairing();
  });
  ipcMain.handle("web_review_revoke", (event) => {
    projectFor(event);
    return extension.revoke();
  });

  function projectFor(event: IpcMainInvokeEvent, id?: unknown) {
    const project = window.assert(event);
    if (id !== undefined && id !== project.id)
      throw new Error("The open source changed. Retry in the correct project.");
    return project;
  }

  function targetFor(projectRoot: string, key: unknown): ReviewTarget {
    const selected = candidates().find(
      (c) => `${c.clientId}:${c.paneId}` === key && c.root === projectRoot,
    );
    if (!selected)
      throw new Error("Select a live, identifiable Codex or AGY conversation in this checkout.");
    return selected;
  }

  ipcMain.handle("web_review_open", async (event, { root, configure }) => {
    deps.labelOf(event);
    if (typeof root !== "string" || !path.isAbsolute(root))
      throw new Error("Choose a local source folder.");
    const project = await storage.open(root);
    await window.open(project, configure === true);
    changed();
  });

  ipcMain.handle("web_review_publish", async (event, { clientId, rows, colors, roots }) => {
    const label = deps.labelOf(event);
    if (
      typeof clientId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(clientId) ||
      !Array.isArray(rows) ||
      rows.length > 256
    )
      throw new Error("Invalid review session list.");
    const valid: ReviewCandidate[] = [];
    for (const row of rows) {
      const c = validateCandidate(row, clientId);
      if (!c) continue;
      try {
        deps.assertOwner(c.paneId, label);
        if (!canonical.has(c.root)) {
          if (canonical.size > 512) canonical.clear();
          canonical.set(c.root, await realpath(c.root));
        }
        valid.push({ ...c, root: canonical.get(c.root)! });
      } catch {
        /* A closing or transferred pane is not a target. */
      }
    }
    const validRoots: string[] = [];
    if (Array.isArray(roots)) {
      for (const rawRoot of roots.slice(0, 128)) {
        if (typeof rawRoot !== "string" || !path.isAbsolute(rawRoot)) continue;
        try {
          if (!canonical.has(rawRoot)) {
            if (canonical.size > 512) canonical.clear();
            canonical.set(rawRoot, await realpath(rawRoot));
          }
          validRoots.push(canonical.get(rawRoot)!);
        } catch {
          /* Ignore missing recent directories */
        }
      }
    }
    for (const [id, owner] of owners)
      if (owner.label === label && id !== clientId) owners.delete(id);
    owners.set(clientId, { label, rows: valid, roots: validRoots, at: Date.now() });
    await upgradeConfirmedSessionIds(valid);
    if (activeTarget && !ownerFor(activeTarget)) {
      activeTarget = null;
      broadcastActive();
    }
    if (colors && typeof colors === "object")
      theme = Object.fromEntries(
        Object.entries(colors).filter(
          ([key, value]) =>
            [
              "background",
              "foreground",
              "blue",
              "green",
              "red",
              "yellow",
              "magenta",
              "cyan",
            ].includes(key) &&
            typeof value === "string" &&
            /^#[a-f0-9]{6}$/i.test(value),
        ),
      ) as Record<string, string>;
    changed();
    void tickScreenRequests();
  });

  ipcMain.handle("web_review_forget", (event, { clientId }) => {
    const label = deps.labelOf(event);
    if (owners.get(clientId)?.label === label) owners.delete(clientId);
    window.changed();
  });

  ipcMain.handle("web_review_write", async (event, { attemptId, stage }) => {
    const label = deps.labelOf(event),
      p = pending.get(attemptId);
    if (!p || p.label !== label || p.writing || !["paste", "submit"].includes(stage)) return false;
    if (stage === "paste" ? p.pasted : !p.pasted || p.submitted) return false;
    p.writing = true;
    try {
      if (!(await verify(p.target)) || pending.get(attemptId) !== p) return false;
      const current = ownerFor(p.target)?.rows.find((c) => sameReviewTarget(c, p.target));
      if (!current || !reviewReady(current)) return false;
      deps.assertOwner(p.target.paneId, label);
      // Reserve the individual write before touching the PTY; retries cannot duplicate it.
      if (stage === "paste") p.pasted = true;
      else p.submitted = true;
      await deps.write(
        label,
        p.target.paneId,
        stage === "paste" ? `\x1b[200~${p.prompt}\x1b[201~` : "\r",
      );
      return true;
    } finally {
      p.writing = false;
    }
  });

  ipcMain.handle("web_review_result", (event, { attemptId, outcome }) => {
    const label = deps.labelOf(event),
      p = pending.get(attemptId);
    if (!p || p.label !== label) return;
    const allowed = ["sent", "waiting", "target-changed", "staged", "uncertain"].includes(outcome)
      ? (outcome as ReviewDelivery)
      : "uncertain";
    p.resolve(
      p.submitted
        ? allowed === "sent"
          ? "sent"
          : "uncertain"
        : p.pasted
          ? allowed === "staged"
            ? "staged"
            : "uncertain"
          : allowed === "sent" || allowed === "staged"
            ? "uncertain"
            : allowed,
    );
  });

  ipcMain.handle("web_review_state", (event) => {
    projectFor(event);
    return window.state();
  });
  ipcMain.handle("web_review_bounds", (event, { bounds }) => {
    projectFor(event);
    window.setBounds(bounds);
  });
  ipcMain.handle("web_review_configure", async (event, { projectId, url }) => {
    const project = projectFor(event, projectId),
      normalized = localReviewUrl(url);
    await storage.edit(project.id, (p) => {
      p.url = normalized;
    });
    await window.navigate(normalized);
    changed();
  });
  ipcMain.handle("web_review_navigate", async (event, { url, action }) => {
    const project = projectFor(event);
    if (url && new URL(localReviewUrl(url)).origin !== new URL(project.url).origin)
      throw new Error("Use Web Preview Settings to change this project's origin.");
    await window.navigate(url ? localReviewUrl(url) : undefined, action);
  });
  ipcMain.handle("web_review_mode", (event, { mode }) => {
    projectFor(event);
    return window.mode(mode);
  });
  ipcMain.handle("web_review_comment", async (event, { projectId, id, comment, steps }) => {
    const project = projectFor(event, projectId),
      text = reviewText(comment),
      details = reviewText(steps, 4000);
    await storage.edit(project.id, (p) => {
      const annotation = p.annotations.find((a) => a.id === id);
      if (!annotation) throw new Error("Comment missing.");
      if (
        p.batches.some(
          (b) =>
            !["queued", "cancelled"].includes(b.status) && b.annotations.some((a) => a.id === id),
        )
      )
        throw new Error(
          "This comment has already been sent. Add a new comment for follow-up changes.",
        );
      annotation.comment = text;
      annotation.steps = details;
      for (const batch of p.batches)
        if (batch.status === "queued")
          for (const a of batch.annotations)
            if (a.id === id) {
              a.comment = text;
              a.steps = details;
            }
    });
    changed();
  });
  ipcMain.handle("web_review_remove", async (event, { projectId, id }) => {
    const project = projectFor(event, projectId);
    await storage.edit(project.id, (p) => {
      if (
        p.batches.some(
          (b) =>
            ["queued", "dispatching"].includes(b.status) && b.annotations.some((a) => a.id === id),
        )
      )
        throw new Error("Cancel the queued batch before removing its comment.");
      p.annotations = p.annotations.filter((a) => a.id !== id);
    });
    changed();
    window.pins();
  });
  ipcMain.handle("web_review_target", async (event, { projectId, key }) => {
    const project = projectFor(event, projectId),
      target = targetFor(project.root, key);
    if (!(await verify(target)))
      throw new Error("The conversation changed. Refresh the session selection.");
    await storage.edit(project.id, (p) => {
      p.selectedTarget = target;
    });
    changed();
  });
  ipcMain.handle("web_review_enqueue", async (event, { projectId, ids }) => {
    const project = projectFor(event, projectId),
      target = project.selectedTarget;
    if (!target || !(await verify(target)))
      throw new Error("Select a live conversation before sending comments.");
    if (!Array.isArray(ids) || !ids.length || ids.length > 100)
      throw new Error("Select between 1 and 100 comments.");
    await storage.edit(project.id, (p) => {
      if (p.batches.filter((b) => ["queued", "dispatching"].includes(b.status)).length >= 30)
        throw new Error("There are already 30 waiting batches.");
      const annotations = p.annotations.filter((a) => ids.includes(a.id));
      if (annotations.length !== new Set(ids).size || annotations.some((a) => !a.comment.trim()))
        throw new Error("Write a request for every selected comment.");
      if (
        p.batches.some(
          (b) => b.status !== "cancelled" && b.annotations.some((a) => ids.includes(a.id)),
        )
      )
        throw new Error("A selected comment is already in a batch.");
      p.batches.push({
        id: randomUUID(),
        createdAt: Date.now(),
        target,
        annotations: structuredClone(annotations),
        status: "queued",
        message: "Waiting for the selected conversation to finish its current turn.",
        attemptId: null,
        deliveredAt: null,
      });
    });
    changed();
  });
  ipcMain.handle("web_review_cancel", async (event, { projectId, id }) => {
    const project = projectFor(event, projectId);
    await storage.edit(project.id, (p) => {
      const b = p.batches.find((item) => item.id === id);
      if (!b || !["queued", "staged", "uncertain"].includes(b.status))
        throw new Error("This batch can no longer be cancelled.");
      b.status = "cancelled";
      b.message = b.deliveredAt
        ? "Dismissed after checking the conversation. Delivery history has been kept."
        : "Cancelled before delivery.";
    });
    changed();
  });
  ipcMain.handle("web_review_retarget", async (event, { projectId, id, key }) => {
    const project = projectFor(event, projectId),
      target = targetFor(project.root, key);
    if (!(await verify(target))) throw new Error("The replacement conversation is unavailable.");
    await storage.edit(project.id, (p) => {
      const b = p.batches.find((item) => item.id === id);
      if (!b || b.status !== "queued") throw new Error("Only a waiting batch can change session.");
      b.target = target;
      b.message = "Waiting for the newly selected session.";
    });
    changed();
  });
  ipcMain.handle("web_review_reviewed", async (event, { projectId, id, reviewed }) => {
    const project = projectFor(event, projectId);
    await storage.edit(project.id, (p) => {
      const a = p.annotations.find((item) => item.id === id);
      if (a) a.reviewed = reviewed === true;
    });
    changed();
    window.pins();
  });
  ipcMain.handle("web_review_reveal", async (event, { id }) => {
    const annotation = projectFor(event).annotations.find((a) => a.id === id);
    if (annotation) await window.reveal(annotation);
  });
  ipcMain.handle("web_review_image", async (event, { id, kind }) => {
    const project = projectFor(event);
    if (!project.annotations.some((a) => a.id === id)) throw new Error("Image missing.");
    const image = await readFile(
      storage.imagePath(project.id, id, kind === "screen" ? "screen" : "crop"),
    );
    return `data:image/png;base64,${image.toString("base64")}`;
  });
  return {
    noteHook,
    hasWindow: () => window.hasWindow(),
    closeForQuit: () => window.closeForQuit(),
    flush: () => storage.flush(),
    dispose() {
      stopped = true;
      extension.stop();
      queue.stop();
      if (tickTimer) clearInterval(tickTimer);
      if (screenTimer) clearInterval(screenTimer);
      for (const p of pending.values()) p.resolve("uncertain");
      for (const cmd of pendingCommands.values())
        cmd.resolve({ ok: false, target: null, error: "Deck is closing." });
      window.dispose();
    },
    forgetWindow(label: string) {
      for (const [id, o] of owners) if (o.label === label) owners.delete(id);
      for (const [, cmd] of pendingCommands) {
        if (cmd.label === label) cmd.resolve({ ok: false, target: null, error: "Window closed." });
      }
      window.changed();
    },
  };
}
