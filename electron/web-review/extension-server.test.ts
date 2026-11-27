import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createReviewExtensionServer } from "./extension-server";
import { REVIEW_EXTENSION_ID } from "./extension-identity";
import { ReviewStorage } from "./storage";
import {
  normalizeReviewScreen,
  REVIEW_CODEX_LAUNCH_COMMAND,
  type ReviewCandidate,
} from "../../src/lib/web-review";

vi.mock("electron", () => {
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
    toPNG: () => Buffer.from("test image"),
    crop: () => image,
  };
  return { nativeImage: { createFromDataURL: () => image } };
});
let server: ReturnType<typeof createReviewExtensionServer> | undefined;
let directory: string;
afterEach(async () => {
  server?.stop();
  if (directory) await rm(directory, { recursive: true, force: true });
});
async function fixture() {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "deck-review-send-")));
  const storage = new ReviewStorage(directory);
  const target: ReviewCandidate = {
    clientId: "client",
    paneId: 1,
    tabKey: 1,
    root: directory,
    agent: "codex",
    sessionId: "exact-session",
    processId: 123,
    terminalRef: "epoch:1",
    startedAt: 1,
    label: "Codex",
    phase: "idle",
    confidence: "explicit",
    attention: "completed",
    hasRun: true,
    changedAt: 10,
    revision: 1,
    inputPending: false,
  };
  const dispatch = vi.fn(async (): Promise<"sent" | "waiting"> => "sent");
  const pickDirectory = vi.fn(async (): Promise<string | null> => directory);
  let selected: ReviewCandidate | null = target;
  server = createReviewExtensionServer({
    port: 0,
    storage,
    candidates: () => [target],
    workspaceRoots: () => [directory],
    active: () => selected,
    verify: async () => true,
    changed: () => {},
    dispatch,
    pickDirectory,
  });
  await server.start();
  let token = "";
  const request = async (
    route: string,
    payload?: unknown,
    origin = `chrome-extension://${REVIEW_EXTENSION_ID}`,
  ) => {
    const response = await fetch(`http://127.0.0.1:${server!.port}${route}`, {
      method: payload === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Deck-Extension": REVIEW_EXTENSION_ID,
        Origin: origin,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    return { status: response.status, value: await response.json() };
  };
  const connect = async () => {
    const r = await request("/connect", {});
    token = r.value.token;
    return r;
  };
  const sampleAnnotation = (url = "http://localhost:3000/orders?tab=1") => ({
    id: randomUUID(),
    comment: "Fix padding",
    steps: "",
    image: "data:image/png;base64,dGVzdA==",
    capture: {
      kind: "element",
      url,
      title: "Orders",
      viewport: { width: 100, height: 100, scale: 1, scrollX: 0, scrollY: 0 },
      rect: { x: 0, y: 0, width: 50, height: 30 },
      selector: "#target",
      tag: "button",
      text: "Save",
      label: "Save",
      role: "",
      attributes: {},
      styles: {},
      components: ["OrderHeader"],
      source: "src/OrderHeader.tsx:42",
      headings: [],
      dialog: "",
      selectedTab: "",
    },
  });
  const batch = () => ({
    id: randomUUID(),
    root: target.root,
    clientId: target.clientId,
    paneId: 1,
    sessionId: target.sessionId,
    annotations: [sampleAnnotation("http://localhost:3000/")],
  });
  return {
    storage,
    target,
    dispatch,
    pickDirectory,
    request,
    connect,
    sampleAnnotation,
    batch,
    select: (v: ReviewCandidate | null) => {
      selected = v;
    },
  };
}

describe("Deck Review extension bridge", () => {
  it("pins GPT-6.2-Sol low fast launch command and route normalization", () => {
    expect(REVIEW_CODEX_LAUNCH_COMMAND).toContain("-m gpt-6.2-sol");
    expect(REVIEW_CODEX_LAUNCH_COMMAND).toContain('model_reasoning_effort="low"');
    expect(REVIEW_CODEX_LAUNCH_COMMAND).toContain('service_tier="fast"');
    expect(normalizeReviewScreen("http://localhost:4200/users/list/?page=2")).toEqual({
      origin: "http://localhost:4200",
      screenKey: "http://localhost:4200/users/list",
      screenLabel: "/users/list",
    });
    expect(normalizeReviewScreen("http://localhost:4200/#/dashboard/stats?filter=all")).toEqual({
      origin: "http://localhost:4200",
      screenKey: "http://localhost:4200/#/dashboard/stats",
      screenLabel: "/dashboard/stats",
    });
  });

  it("connects without a code only from the pinned extension origin", async () => {
    const f = await fixture();
    expect((await f.request("/connect", {}, "https://example.test")).status).toBe(403);
    expect((await f.connect()).status).toBe(200);
    expect((await f.request("/state")).value.active.sessionId).toBe("exact-session");
  });

  it("persists project folder per origin via /set-root and /pick-root", async () => {
    const f = await fixture();
    await f.connect();
    const setRes = await f.request("/set-root", {
      origin: "http://localhost:3000",
      root: directory,
    });
    expect(setRes.status).toBe(200);
    expect(setRes.value.savedOrigins["http://localhost:3000"]).toBe(directory);

    const pickRes = await f.request("/pick-root", { origin: "http://localhost:4200" });
    expect(pickRes.status).toBe(200);
    expect(pickRes.value.root).toBe(directory);
    expect(f.pickDirectory).toHaveBeenCalledOnce();

    const state = await f.request(
      "/state?url=" + encodeURIComponent("http://localhost:3000/orders"),
    );
    expect(state.value.resolvedRoot).toBe(directory);
  });

  it("handles direct single-request send, reuses one project session across screens, and returns completed reply", async () => {
    const f = await fixture();
    await f.connect();

    // First send without an existing project session -> spawning
    const req1Id = randomUUID();
    const res1 = await f.request("/request", {
      id: req1Id,
      root: directory,
      annotation: f.sampleAnnotation("http://localhost:3000/orders?tab=1"),
    });
    expect(res1.status).toBe(200);
    expect(res1.value.status).toBe("spawning");
    expect(res1.value.screenKey).toBe("http://localhost:3000/orders");

    // Idempotent retry of the same request ID
    const dup1 = await f.request("/request", {
      id: req1Id,
      root: directory,
      annotation: f.sampleAnnotation("http://localhost:3000/orders?tab=1"),
    });
    expect(dup1.value.id).toBe(req1Id);
    expect(f.storage.projects()[0].batches).toHaveLength(1);

    // Register one live project session and verify requests from a DIFFERENT screen reuse it
    const now = Date.now();
    await f.storage.upsertProjectSession({
      id: randomUUID(),
      root: directory,
      target: f.target,
      createdAt: now - 10 * 60 * 60 * 1000,
      lastUsedAt: now,
    });

    const req2 = await f.request("/request", {
      id: randomUUID(),
      root: directory,
      annotation: f.sampleAnnotation("http://localhost:3000/settings/profile"),
    });
    expect(req2.value.status).toBe("queued");

    // Mark req1 completed with agent reply and read it back via /state
    await f.storage.edit(f.storage.projects()[0].id, (p) => {
      const b = p.batches.find((item) => item.id === req1Id)!;
      b.status = "completed";
      b.result = "Updated button padding.";
      b.completedAt = Date.now();
    });

    const state = await f.request(
      "/state?url=" + encodeURIComponent("http://localhost:3000/orders"),
    );
    const found = state.value.requests.find((r: { id: string }) => r.id === req1Id);
    expect(found.status).toBe("completed");
    expect(found.result).toBe("Updated button padding.");
    expect(state.value.currentSession?.root).toBe(directory);
  });

  it("retains legacy /batch idempotency and uncertain guards", async () => {
    const f = await fixture();
    await f.connect();
    const b = f.batch();
    expect((await f.request("/batch", b)).value.status).toBe("sent");
    expect((await f.request("/batch", b)).value.status).toBe("sent");
    expect(f.dispatch).toHaveBeenCalledTimes(1);
  });
});
