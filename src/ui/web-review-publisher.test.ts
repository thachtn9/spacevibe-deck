import { signal } from "@preact/signals";
import { afterEach, expect, it, vi } from "vitest";
import type { TabManager } from "../terminal/tab-manager-types";
import { installWebReviewPublisher } from "./web-review-publisher";

const host = vi.hoisted(() => ({
  available: true,
  publish: vi.fn(),
  active: vi.fn(async () => null),
  onActive: vi.fn(async () => () => {}),
  onDelivery: vi.fn(async (_callback: (request: any) => void) => () => {}),
  onCommand: vi.fn(async (_callback: (request: any) => void) => () => {}),
  commandResult: vi.fn(async () => {}),
  result: vi.fn(async () => {}),
  forget: vi.fn(async () => {}),
}));
vi.mock("../host/web-review-host", () => ({ webReviewHost: host }));
vi.mock("../terminal/tabs-store", () => ({
  tabViews: signal([{ workspacePath: "/project/alpha" }]),
}));
vi.mock("../open-board/workspaces-store", () => ({
  workspacesData: signal({ version: 1, recents: [{ path: "/project/beta" }] }),
}));
vi.mock("../settings/settings-store", () => ({ settings: signal({}) }));
vi.mock("../settings/themes", () => ({ resolveTheme: () => ({}) }));
let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  vi.clearAllMocks();
});

it("waits for fresh publication behind an in-flight update before delivery", async () => {
  let releaseFirst!: () => void;
  let releaseFresh!: () => void;
  host.publish
    .mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          releaseFirst = r;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          releaseFresh = r;
        }),
    )
    .mockResolvedValue(undefined);
  const deliver = vi.fn(async () => "sent");
  const manager = {
    webReviewTargets: () => [],
    refreshWebReviewTargets: async () => {},
    deliverWebReview: deliver,
  } as unknown as TabManager;
  stop = installWebReviewPublisher(() => manager);
  await vi.waitFor(() => expect(host.publish).toHaveBeenCalledTimes(1));
  expect(host.publish.mock.calls[0][3]).toEqual(["/project/alpha", "/project/beta"]);
  host.onDelivery.mock.calls[0][0]({ target: {}, attemptId: "attempt" });
  await Promise.resolve();
  expect(deliver).not.toHaveBeenCalled();
  releaseFirst();
  await vi.waitFor(() => expect(host.publish).toHaveBeenCalledTimes(2));
  expect(deliver).not.toHaveBeenCalled();
  releaseFresh();
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
});

it("handles spawn and close screen session commands from main", async () => {
  host.publish.mockResolvedValue(undefined);
  const spawnedTarget = {
    clientId: "c1",
    paneId: 7,
    tabKey: 2,
    root: "/project/alpha",
    agent: "codex",
    sessionId: "session-7",
    processId: 999,
    terminalRef: "epoch:7",
    startedAt: 100,
    label: "Codex",
  };
  const spawn = vi.fn(async () => spawnedTarget);
  const close = vi.fn(async () => true);
  const manager = {
    webReviewTargets: () => [],
    refreshWebReviewTargets: async () => {},
    spawnWebReviewSession: spawn,
    closeWebReviewSession: close,
  } as unknown as TabManager;
  stop = installWebReviewPublisher(() => manager);
  await vi.waitFor(() => expect(host.onCommand).toHaveBeenCalledOnce());

  host.onCommand.mock.calls[0][0]({
    commandId: "cmd-1",
    action: "spawn",
    root: "/project/alpha",
    screenLabel: "/orders",
  });
  await vi.waitFor(() =>
    expect(host.commandResult).toHaveBeenCalledWith("cmd-1", true, spawnedTarget, null),
  );

  host.onCommand.mock.calls[0][0]({
    commandId: "cmd-2",
    action: "close",
    paneId: 7,
  });
  await vi.waitFor(() =>
    expect(host.commandResult).toHaveBeenCalledWith("cmd-2", true, null, null),
  );
  expect(close).toHaveBeenCalledWith(7);
});
