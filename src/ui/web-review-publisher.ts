import { activeReviewTarget, reviewCandidates } from "./web-review-active";
import { effect } from "@preact/signals";
import { webReviewHost } from "../host/web-review-host";
import { tabViews } from "../terminal/tabs-store";
import { settings } from "../settings/settings-store";
import { resolveTheme } from "../settings/themes";
import { workspacesData } from "../open-board/workspaces-store";
import type { TabManager } from "../terminal/tab-manager-types";

export let refreshWebReviewSessions: (() => Promise<void>) | undefined;

export function installWebReviewPublisher(manager: () => TabManager | null): () => void {
  if (!webReviewHost.available) return () => {};
  const clientId = crypto.randomUUID();
  let stopped = false,
    publishing: Promise<void> | null = null,
    again = false,
    unlisten: (() => void) | undefined,
    unlistenCommand: (() => void) | undefined,
    unlistenActive: (() => void) | undefined;
  const knownRoots = (): string[] => {
    const set = new Set<string>();
    for (const tab of tabViews.value) {
      if (tab.workspacePath) set.add(tab.workspacePath);
    }
    for (const recent of workspacesData.value?.recents ?? []) {
      if (recent.path) set.add(recent.path);
    }
    return [...set];
  };
  const publish = (): Promise<void> => {
    again = true;
    if (publishing) return publishing;
    publishing = (async () => {
      while (again && !stopped) {
        again = false;
        try {
          const rows = manager()?.webReviewTargets?.(clientId) ?? [];
          reviewCandidates.value = rows;
          await webReviewHost.publish(clientId, rows, resolveTheme(settings.value), knownRoots());
        } catch (error) {
          console.warn("Web Review session update failed", error);
        }
      }
    })().finally(() => {
      publishing = null;
    });
    return publishing;
  };
  void webReviewHost
    .onActive((target) => {
      if (!stopped) activeReviewTarget.value = target;
    })
    .then((stop) => {
      if (stopped) stop();
      else unlistenActive = stop;
    })
    .catch(console.warn);
  void webReviewHost
    .active()
    .then((target) => {
      if (!stopped) activeReviewTarget.value = target;
    })
    .catch(console.warn);
  void webReviewHost
    .onDelivery((request) => {
      if (stopped) return;
      void (async () => {
        await manager()?.refreshWebReviewTargets?.();
        await publish();
        const outcome =
          (await manager()?.deliverWebReview?.(request.target, request.attemptId, clientId)) ??
          "target-changed";
        await webReviewHost.result(request.attemptId, outcome);
        void publish();
      })().catch((error) => console.warn("Web Review delivery could not be confirmed", error));
    })
    .then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    })
    .catch(console.warn);
  void webReviewHost
    .onCommand?.((cmd) => {
      if (stopped) return;
      void (async () => {
        try {
          if (cmd.action === "spawn") {
            if (!cmd.root) throw new Error("Project folder is required.");
            const target = await manager()?.spawnWebReviewSession?.(
              cmd.root,
              cmd.screenLabel || "/",
              clientId,
            );
            if (!target) throw new Error("Could not start a Codex session in this folder.");
            await publish();
            await webReviewHost.commandResult(cmd.commandId, true, target, null);
          } else if (cmd.action === "close") {
            const ok =
              typeof cmd.paneId === "number"
                ? ((await manager()?.closeWebReviewSession?.(cmd.paneId)) ?? false)
                : false;
            await publish();
            await webReviewHost.commandResult(cmd.commandId, ok, null, null);
          } else if (cmd.action === "focus") {
            const ok =
              typeof cmd.paneId === "number"
                ? (manager()?.focusWebReviewSession?.(cmd.paneId) ?? false)
                : false;
            await webReviewHost.commandResult(cmd.commandId, ok, null, null);
          } else {
            await webReviewHost.commandResult(cmd.commandId, false, null, "Unknown command.");
          }
        } catch (error) {
          await webReviewHost.commandResult(
            cmd.commandId,
            false,
            null,
            error instanceof Error ? error.message : "Web Review command failed.",
          );
        }
      })().catch((error) => console.warn("Web Review command failed", error));
    })
    .then((stop) => {
      if (stopped) stop();
      else unlistenCommand = stop;
    })
    .catch(console.warn);
  const stopEffect = effect(() => {
    void tabViews.value;
    void settings.value;
    void workspacesData.value;
    void publish();
  });
  refreshWebReviewSessions = async () => {
    await manager()?.refreshWebReviewTargets?.();
    await publish();
  };
  const timer = setInterval(() => void publish(), 2500);
  return () => {
    stopped = true;
    refreshWebReviewSessions = undefined;
    stopEffect();
    clearInterval(timer);
    unlisten?.();
    unlistenCommand?.();
    unlistenActive?.();
    reviewCandidates.value = [];
    void webReviewHost.forget(clientId).catch(() => {});
  };
}
