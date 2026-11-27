import { createServer, type IncomingMessage } from "node:http";
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { nativeImage } from "electron";
import {
  normalizeReviewScreen,
  reviewReady,
  sameReviewTarget,
  type ReviewBatch,
  type ReviewDelivery,
  type ReviewAnnotation,
  type ReviewCandidate,
  type ReviewTarget,
} from "../../src/lib/web-review";
import { ReviewStorage, reviewText } from "./storage";
import { validateReviewCapture } from "./capture";
import { REVIEW_EXTENSION_ID } from "./extension-identity";

const PORT = 43129;
interface Credential {
  extension: string;
  token: string;
}

function equal(a: unknown, b: string): boolean {
  return (
    typeof a === "string" &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 12_000_000) throw new Error("Review request is too large.");
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid request.");
  return value;
}

function serializeBatchSummary(root: string, b: ReviewBatch) {
  const first = b.annotations[0];
  return {
    id: b.id,
    root,
    screenKey: b.screenKey ?? null,
    screenLabel: b.screenLabel ?? null,
    status: b.status,
    message: b.message,
    result: b.result ?? null,
    count: b.annotations.length,
    target: b.target.label,
    paneId: b.target.paneId,
    createdAt: b.createdAt,
    deliveredAt: b.deliveredAt,
    completedAt: b.completedAt ?? null,
    dismissed: b.dismissed === true,
    comment: first?.comment ?? "",
    annotation: first
      ? {
          id: first.id,
          comment: first.comment,
          steps: first.steps,
          capture: first.capture,
        }
      : null,
  };
}

/** Extension transport has no arbitrary terminal-write or filesystem-read endpoint. */
export function createReviewExtensionServer(deps: {
  storage: ReviewStorage;
  port?: number;
  candidates(): ReviewCandidate[];
  workspaceRoots?(): string[];
  verify(target: ReviewTarget): Promise<boolean>;
  changed(): void;
  active(): ReviewTarget | null;
  dispatch(target: ReviewTarget, attemptId: string, prompt: string): Promise<ReviewDelivery>;
  pickDirectory?(): Promise<string | null>;
  resetProjectSession?(root: string): Promise<boolean>;
  focusSession?(args: { root?: string; paneId?: number }): Promise<boolean>;
}) {
  const credentialPath = path.join(deps.storage.directory, "extension.json");
  let credential: Credential | null = null;
  let code = "",
    expires = 0,
    failures = 0;
  let listening: Promise<void> | null = null;
  const ready = readFile(credentialPath, "utf8")
    .then((text) => {
      const value = JSON.parse(text) as Credential;
      if (!/^[a-p]{32}$/.test(value.extension) || !/^[a-f0-9]{64}$/.test(value.token))
        throw new Error("Extension credentials could not be read.");
      credential = value;
    })
    .catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  // Handle a stored-file failure only when the bridge is actually used.
  void ready.catch(() => {});

  function collectRoots(targets: readonly ReviewCandidate[]): string[] {
    const set = new Set<string>();
    for (const r of deps.workspaceRoots?.() ?? []) set.add(r);
    for (const t of targets) set.add(t.root);
    for (const p of deps.storage.projects()) set.add(p.root);
    for (const r of Object.values(deps.storage.savedOrigins())) set.add(r);
    const last = deps.storage.lastRoot();
    if (last) set.add(last);
    return [...set];
  }

  async function saveAnnotationImages(
    projectId: string,
    raw: Record<string, unknown>,
    requireImage = true,
  ): Promise<ReviewAnnotation> {
    const capture = validateReviewCapture(
      raw.capture,
      String((raw.capture as { url?: unknown } | undefined)?.url ?? ""),
    );
    const url = new URL(capture.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("Review HTTP or HTTPS pages only.");
    const comment = reviewText(raw.comment),
      steps = reviewText(raw.steps ?? "", 4000);
    if (!comment) throw new Error("Write a request before sending.");
    const noteId =
      typeof raw.id === "string" && /^[a-f0-9-]{36}$/.test(raw.id) ? raw.id : randomUUID();
    let screenshot = "";
    let crop = "";
    const hasImage = typeof raw.image === "string" && raw.image.length > 0;
    if (requireImage || hasImage) {
      if (
        typeof raw.image !== "string" ||
        !/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(raw.image)
      )
        throw new Error("Screenshot missing.");
      const screen = nativeImage.createFromDataURL(raw.image),
        size = screen.getSize();
      if (screen.isEmpty() || size.width > 16000 || size.height > 16000)
        throw new Error("Invalid screenshot.");
      screenshot = deps.storage.imagePath(projectId, noteId, "screen");
      crop = deps.storage.imagePath(projectId, noteId, "crop");
      const sx = size.width / capture.viewport.width,
        sy = size.height / capture.viewport.height;
      const x = Math.floor(capture.rect.x * sx),
        y = Math.floor(capture.rect.y * sy);
      const clipped = screen.crop({
        x,
        y,
        width: Math.max(1, Math.min(size.width - x, Math.ceil(capture.rect.width * sx))),
        height: Math.max(1, Math.min(size.height - y, Math.ceil(capture.rect.height * sy))),
      });
      await deps.storage.atomic(screenshot, screen.toPNG());
      await deps.storage.atomic(crop, clipped.toPNG());
    }
    return {
      id: noteId,
      capture,
      comment,
      steps,
      screenshot,
      crop,
      git: null,
      reviewed: false,
    };
  }

  const server = createServer(async (request, response) => {
    const send = (status: number, value: unknown) => {
      response.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      response.end(JSON.stringify(value));
    };
    try {
      if (
        request.headers.host !==
          `127.0.0.1:${(server.address() as { port: number } | null)?.port}` ||
        request.method === "OPTIONS"
      ) {
        send(403, { error: "Extension requests only." });
        return;
      }
      const extension = request.headers["x-deck-extension"];
      if (
        typeof extension !== "string" ||
        !/^[a-p]{32}$/.test(extension) ||
        (request.headers.origin !== undefined &&
          request.headers.origin !== `chrome-extension://${extension}`)
      ) {
        send(403, { error: "Extension origin required." });
        return;
      }
      await ready;
      const parsedUrl = new URL(request.url || "/", "http://127.0.0.1");
      const pathname = parsedUrl.pathname;

      if (pathname === "/connect" && request.method === "POST") {
        if (
          extension !== REVIEW_EXTENSION_ID ||
          request.headers.origin !== `chrome-extension://${REVIEW_EXTENSION_ID}`
        ) {
          send(403, {
            error: "Use the Deck Review extension distributed with this Deck installation.",
          });
          return;
        }
        if (credential && credential.extension !== extension) {
          credential = null;
        }
        if (!credential) {
          const next = { extension, token: randomBytes(32).toString("hex") };
          await deps.storage.atomic(credentialPath, JSON.stringify(next));
          credential = next;
        }
        send(200, { token: credential.token });
        return;
      }
      if (pathname === "/pair" && request.method === "POST") {
        const input = await body(request);
        if (!code || Date.now() > expires || failures >= 5 || !equal(input.code, code)) {
          failures++;
          send(403, { error: "Pairing code expired or incorrect. Generate a new code in Deck." });
          return;
        }
        const next = { extension, token: randomBytes(32).toString("hex") };
        await deps.storage.atomic(credentialPath, JSON.stringify(next));
        credential = next;
        code = "";
        send(200, { token: next.token });
        return;
      }
      if (
        !credential ||
        credential.extension !== extension ||
        !equal(request.headers.authorization, `Bearer ${credential.token}`)
      ) {
        send(401, { error: "Pair this extension with Deck first." });
        return;
      }
      await deps.storage.load();

      if (request.method === "GET" && pathname === "/state") {
        const targets = deps.candidates();
        const roots = collectRoots(targets);
        const savedOrigins = deps.storage.savedOrigins();
        const lastRoot = deps.storage.lastRoot();
        const pageUrl = parsedUrl.searchParams.get("url") || "";
        let filterScreenKey: string | null = null;
        let filterOrigin: string | null = null;
        if (pageUrl) {
          try {
            const norm = normalizeReviewScreen(pageUrl);
            filterScreenKey = norm.screenKey;
            filterOrigin = norm.origin;
          } catch {
            /* Non-HTTP URL */
          }
        }
        const resolvedRoot =
          (filterOrigin && savedOrigins[filterOrigin]) || lastRoot || roots[0] || "";
        const projectSessions = deps.storage
          .projectSessions()
          .filter((s) => targets.some((t) => sameReviewTarget(t, s.target)))
          .map((s) => {
            const live = targets.find((t) => sameReviewTarget(t, s.target));
            return {
              id: s.id,
              root: s.root,
              sessionId: live?.sessionId ?? s.target.sessionId,
              paneId: s.target.paneId,
              phase: live?.phase ?? "idle",
              createdAt: s.createdAt,
            };
          });
        const currentSession = resolvedRoot
          ? (projectSessions.find((s) => s.root === resolvedRoot) ?? null)
          : null;
        const allRequests = deps.storage
          .projects()
          .flatMap((p) => p.batches.map((b) => serializeBatchSummary(p.root, b)))
          .filter((r) => !r.dismissed && r.status !== "cancelled")
          .sort((a, b) => b.createdAt - a.createdAt);
        const requests = filterScreenKey
          ? allRequests.filter((r) => r.screenKey === filterScreenKey).slice(0, 30)
          : allRequests.slice(0, 40);
        const projects = deps.storage.projects().map((p) => ({
          id: p.id,
          root: p.root,
          batches: p.batches.map((b) => serializeBatchSummary(p.root, b)),
        }));
        const selected = deps.active();
        const active = (selected && targets.find((t) => sameReviewTarget(t, selected))) || null;
        send(200, {
          roots,
          savedOrigins,
          lastRoot,
          resolvedRoot,
          projectSessions,
          currentSession,
          requests,
          targets,
          projects,
          active,
          ready: !!active && reviewReady(active),
        });
        return;
      }

      if (request.method === "POST" && pathname === "/set-root") {
        const input = await body(request);
        if (typeof input.root !== "string" || !path.isAbsolute(input.root)) {
          throw new Error("Choose an existing local project folder.");
        }
        const origin = typeof input.origin === "string" ? input.origin : null;
        const canonical = await deps.storage.rememberOriginRoot(origin, input.root);
        deps.changed();
        send(200, {
          root: canonical,
          savedOrigins: deps.storage.savedOrigins(),
          lastRoot: deps.storage.lastRoot(),
          roots: collectRoots(deps.candidates()),
        });
        return;
      }

      if (request.method === "POST" && pathname === "/pick-root") {
        const input = await body(request);
        const origin = typeof input.origin === "string" ? input.origin : null;
        const chosen = await deps.pickDirectory?.();
        if (!chosen) {
          send(200, {
            canceled: true,
            root: null,
            savedOrigins: deps.storage.savedOrigins(),
            lastRoot: deps.storage.lastRoot(),
            roots: collectRoots(deps.candidates()),
          });
          return;
        }
        const canonical = await deps.storage.rememberOriginRoot(origin, chosen);
        deps.changed();
        send(200, {
          canceled: false,
          root: canonical,
          savedOrigins: deps.storage.savedOrigins(),
          lastRoot: deps.storage.lastRoot(),
          roots: collectRoots(deps.candidates()),
        });
        return;
      }

      if (request.method === "POST" && pathname === "/reset-session") {
        const input = await body(request);
        if (typeof input.root !== "string" || !path.isAbsolute(input.root)) {
          throw new Error("Project folder is required.");
        }
        const closed = (await deps.resetProjectSession?.(input.root)) ?? false;
        deps.changed();
        send(200, { closed });
        return;
      }

      if (request.method === "POST" && pathname === "/focus-session") {
        const input = await body(request);
        const focused =
          (await deps.focusSession?.({
            root: typeof input.root === "string" ? input.root : undefined,
            paneId: typeof input.paneId === "number" ? input.paneId : undefined,
          })) ?? false;
        send(200, { focused });
        return;
      }

      if (request.method === "POST" && pathname === "/request") {
        const input = await body(request);
        const id = String(input.id || "");
        if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid request identity.");
        for (const p of deps.storage.projects()) {
          const existing = p.batches.find((b) => b.id === id);
          if (existing) {
            send(200, serializeBatchSummary(p.root, existing));
            return;
          }
        }
        if (typeof input.root !== "string" || !path.isAbsolute(input.root.trim())) {
          throw new Error("Select a project folder before sending.");
        }
        if (!input.annotation || typeof input.annotation !== "object") {
          throw new Error("Capture an element or region first.");
        }
        const rawAnnotation = input.annotation as Record<string, unknown>;
        const rawUrl = String((rawAnnotation.capture as { url?: unknown } | undefined)?.url || "");
        const { origin, screenKey, screenLabel } = normalizeReviewScreen(rawUrl);
        const canonicalRoot = await deps.storage.rememberOriginRoot(origin, input.root.trim());
        const project = await deps.storage.open(canonicalRoot);
        const annotation = await saveAnnotationImages(project.id, rawAnnotation, false);

        const now = Date.now();
        const targets = deps.candidates();
        const existingSession = deps.storage.projectSession(canonicalRoot);
        const hasLiveSession = Boolean(
          existingSession && targets.some((t) => sameReviewTarget(t, existingSession.target)),
        );

        const initialTarget: ReviewTarget = hasLiveSession
          ? existingSession!.target
          : {
              clientId: "",
              paneId: 0,
              tabKey: 0,
              root: canonicalRoot,
              agent: "codex",
              sessionId: "pending",
              processId: 0,
              terminalRef: null,
              startedAt: 0,
              label: "Review",
            };

        const batch: ReviewBatch = {
          id,
          createdAt: now,
          target: initialTarget,
          annotations: [annotation],
          status: hasLiveSession ? "queued" : "spawning",
          message: hasLiveSession
            ? "Queued for the project session…"
            : "Starting GPT-6.2-Sol (low · fast) session…",
          attemptId: null,
          deliveredAt: null,
          screenKey,
          screenLabel,
          turnId: null,
          previousTurnId: null,
          result: null,
          completedAt: null,
          dismissed: false,
        };

        await deps.storage.edit(project.id, (p) => {
          if (p.batches.some((b) => b.id === id)) return;
          p.batches.push(batch);
        });
        void deps.storage.pruneOldAssets();
        deps.changed();
        const saved = deps.storage.project(project.id).batches.find((b) => b.id === id)!;
        send(200, serializeBatchSummary(canonicalRoot, saved));
        return;
      }

      if (request.method === "POST" && pathname === "/dismiss-request") {
        const input = await body(request);
        const id = String(input.id || "");
        const project = deps.storage.projects().find((p) => p.batches.some((b) => b.id === id));
        if (project) {
          await deps.storage.edit(project.id, (p) => {
            const b = p.batches.find((item) => item.id === id);
            if (!b) return;
            b.dismissed = true;
            if (["spawning", "queued"].includes(b.status)) {
              b.status = "cancelled";
              b.message = "Cancelled from the browser extension.";
            }
          });
          deps.changed();
        }
        send(200, { ok: true });
        return;
      }

      if (request.method === "POST" && pathname === "/batch") {
        const input = await body(request);
        const id = String(input.id);
        if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid batch identity.");
        if (deps.storage.projects().some((p) => p.batches.some((b) => b.id === id))) {
          const existing = deps.storage
            .projects()
            .flatMap((p) => p.batches)
            .find((b) => b.id === id)!;
          send(200, { id, status: existing.status, message: existing.message });
          return;
        }
        const selected = deps.active();
        const target = selected && deps.candidates().find((t) => sameReviewTarget(t, selected));
        if (
          !target ||
          target.clientId !== input.clientId ||
          target.paneId !== input.paneId ||
          target.sessionId !== input.sessionId ||
          target.root !== input.root ||
          !(await deps.verify(target))
        )
          throw new Error("Select an active Browser Review session in Deck.");
        if (
          deps.storage
            .projects()
            .some((p) =>
              p.batches.some(
                (b) =>
                  sameReviewTarget(b.target, target) &&
                  ["dispatching", "staged", "uncertain", "queued"].includes(b.status),
              ),
            )
        )
          throw new Error("Check the previous delivery in Deck before sending another request.");
        const project = await deps.storage.open(target.root);
        if (project.batches.some((b) => b.id === id)) {
          send(200, { id });
          return;
        }
        if (
          !Array.isArray(input.annotations) ||
          !input.annotations.length ||
          input.annotations.length > 20
        )
          throw new Error("Send between 1 and 20 comments per batch.");
        const annotations: ReviewAnnotation[] = [];
        for (const raw of input.annotations) {
          annotations.push(await saveAnnotationImages(project.id, raw as Record<string, unknown>));
        }
        const attemptId = randomUUID();
        const batch: ReviewBatch = {
          id,
          createdAt: Date.now(),
          target,
          annotations,
          status: "dispatching",
          message: "Sending to the active conversation…",
          attemptId,
          deliveredAt: null,
        };
        const prompt = await deps.storage.prepare(project, batch);
        const reserved = await deps.storage.edit(project.id, (p) => {
          if (p.batches.some((b) => b.id === id)) return false;
          if (
            p.batches.some(
              (b) =>
                sameReviewTarget(b.target, target) &&
                ["dispatching", "staged", "uncertain", "queued"].includes(b.status),
            )
          )
            throw new Error(
              "Another delivery is already in progress. Check the agent before sending again.",
            );
          p.batches.push(batch);
          return true;
        });
        if (!reserved) {
          const existing = deps.storage.project(project.id).batches.find((b) => b.id === id)!;
          send(200, { id, status: existing.status, message: existing.message });
          return;
        }
        let outcome: ReviewDelivery = "uncertain";
        try {
          const fresh = deps.candidates().find((c) => sameReviewTarget(c, target));
          outcome =
            fresh && (await deps.verify(target))
              ? await deps.dispatch(target, attemptId, prompt)
              : "waiting";
        } catch {
          /* A lost reply cannot authorize replay. */
        }
        const status =
          outcome === "waiting" || outcome === "target-changed" ? "cancelled" : outcome;
        const message = {
          sent: "Sent to the active agent.",
          cancelled:
            outcome === "target-changed"
              ? "The active session changed. Select Active again in Deck. Your comments are saved."
              : "The active terminal has unsent input, an approval prompt, or another operation in progress. Your comments are saved.",
          staged: "Inserted but not submitted. Check the agent composer before continuing.",
          uncertain: "Delivery could not be confirmed. Check the conversation before continuing.",
        }[status];
        await deps.storage.edit(project.id, (p) => {
          const current = p.batches.find((b) => b.id === id)!;
          current.status = status;
          current.message = message;
          current.deliveredAt = Date.now();
        });
        deps.changed();
        send(200, { id, status, message });
        return;
      }

      if (request.method === "POST" && pathname === "/cancel") {
        const input = await body(request);
        const project = deps.storage
          .projects()
          .find((p) => p.batches.some((b) => b.id === input.id));
        if (!project) {
          send(200, {});
          return;
        }
        await deps.storage.edit(project.id, (p) => {
          const b = p.batches.find((item) => item.id === input.id)!;
          if (!["queued", "staged", "uncertain", "spawning"].includes(b.status))
            throw new Error("This batch cannot be cancelled.");
          b.status = "cancelled";
          b.message = "Cancelled from the browser extension.";
        });
        deps.changed();
        send(200, {});
        return;
      }

      send(404, { error: "Unknown extension action." });
    } catch (error) {
      send(400, { error: error instanceof Error ? error.message : "Extension request failed." });
    }
  });
  server.requestTimeout = 35_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 8;
  function start(): Promise<void> {
    return (listening ??= ready
      .then(
        () =>
          new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(deps.port ?? PORT, "127.0.0.1", () => {
              server.removeListener("error", reject);
              resolve();
            });
          }),
      )
      .catch((error) => {
        listening = null;
        throw error;
      }));
  }
  return {
    get port(): number {
      return (server.address() as { port: number } | null)?.port ?? deps.port ?? PORT;
    },
    async pairing() {
      await start();
      code = String(randomInt(100000, 1000000));
      expires = Date.now() + 120000;
      failures = 0;
      return { code, expires, port: PORT, connected: credential !== null };
    },
    async revoke() {
      credential = null;
      code = "";
      await unlink(credentialPath).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    },
    start,
    stop() {
      server.close();
      server.closeAllConnections();
    },
  };
}
