/** Portable review records. Page evidence never authorizes terminal input. */
export interface ReviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const REVIEW_CODEX_LAUNCH_COMMAND = `cli-codex -m gpt-6.2-sol -c 'model_reasoning_effort="low"' -c 'service_tier="fast"' -c tui.animations=false`;

export interface ReviewCapture {
  kind: "element" | "region";
  url: string;
  title: string;
  capturedAt: number;
  viewport: { width: number; height: number; scale: number; scrollX: number; scrollY: number };
  rect: ReviewRect;
  selector: string;
  tag: string;
  text: string;
  label: string;
  role: string;
  attributes: Record<string, string>;
  styles: Record<string, string>;
  components: string[];
  source: string | null;
  headings: string[];
  dialog: string;
  selectedTab: string;
}

export interface ReviewAnnotation {
  id: string;
  capture: ReviewCapture;
  comment: string;
  steps: string;
  screenshot: string;
  crop: string;
  git: { branch: string; commit: string; dirty: boolean } | null;
  reviewed: boolean;
}

export interface ReviewTarget {
  clientId: string;
  paneId: number;
  tabKey: number;
  root: string;
  agent: "codex" | "agy";
  sessionId: string;
  processId: number;
  terminalRef: string | null;
  startedAt: number;
  label: string;
}

export interface ReviewCandidate extends ReviewTarget {
  phase: string;
  confidence: string;
  attention: string;
  hasRun: boolean;
  changedAt: number;
  revision: number;
  inputPending: boolean;
}

export interface ReviewProjectSession {
  id: string;
  root: string;
  target: ReviewTarget;
  createdAt: number;
  lastUsedAt: number;
}

export type ReviewDelivery = "sent" | "waiting" | "target-changed" | "staged" | "uncertain";

export type ReviewBatchStatus =
  | "spawning"
  | "queued"
  | "dispatching"
  | "working"
  | "completed"
  | "failed"
  | "sent"
  | "staged"
  | "uncertain"
  | "cancelled";

export interface ReviewBatch {
  id: string;
  createdAt: number;
  target: ReviewTarget;
  annotations: ReviewAnnotation[];
  status: ReviewBatchStatus;
  message: string;
  attemptId: string | null;
  deliveredAt: number | null;
  screenKey?: string;
  screenLabel?: string;
  turnId?: string | null;
  previousTurnId?: string | null;
  result?: string | null;
  completedAt?: number | null;
  dismissed?: boolean;
}

export interface ReviewProject {
  id: string;
  root: string;
  url: string;
  selectedTarget: ReviewTarget | null;
  annotations: ReviewAnnotation[];
  batches: ReviewBatch[];
}

export interface ReviewSnapshot {
  project: ReviewProject;
  targets: ReviewCandidate[];
  page: { url: string; title: string; loading: boolean; error: string | null; mode: string };
  theme: Record<string, string>;
}

export interface ReviewCommandRequest {
  commandId: string;
  action: "spawn" | "close" | "focus";
  root?: string;
  screenLabel?: string;
  paneId?: number;
  clientId?: string;
}

export function normalizeReviewScreen(rawUrl: string): {
  origin: string;
  screenKey: string;
  screenLabel: string;
} {
  const parsed = new URL(rawUrl);
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("Review HTTP or HTTPS pages only.");
  }
  const pathname =
    parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname || "/";
  let hashRoute = "";
  if (parsed.hash.startsWith("#/") || parsed.hash.startsWith("#!/")) {
    const rawHash = parsed.hash.replace(/^#!?/, "").split("?")[0].trim();
    if (rawHash) {
      hashRoute = rawHash.length > 1 ? rawHash.replace(/\/+$/, "") : rawHash;
    }
  }
  const screenKey = `${parsed.origin}${pathname}${hashRoute ? `#${hashRoute}` : ""}`;
  const rawLabel = hashRoute || pathname || "/";
  const screenLabel = rawLabel.length > 48 ? `…${rawLabel.slice(-47)}` : rawLabel;
  return { origin: parsed.origin, screenKey, screenLabel };
}

export function sameReviewProcess(a: ReviewTarget, b: ReviewTarget): boolean {
  return (
    a.clientId === b.clientId &&
    a.paneId === b.paneId &&
    a.tabKey === b.tabKey &&
    a.agent === b.agent &&
    a.processId === b.processId &&
    a.terminalRef === b.terminalRef
  );
}

export function sameReviewTarget(a: ReviewTarget, b: ReviewTarget): boolean {
  return (
    sameReviewProcess(a, b) &&
    a.startedAt === b.startedAt &&
    (a.sessionId === b.sessionId ||
      (a.sessionId.startsWith("process-") && !b.sessionId.startsWith("process-")) ||
      (b.sessionId.startsWith("process-") && !a.sessionId.startsWith("process-")))
  );
}

export function reviewReady(candidate: ReviewCandidate): boolean {
  return (
    candidate.phase !== "exited" &&
    !candidate.inputPending &&
    (candidate.attention === "none" || candidate.attention === "completed")
  );
}

export const WEB_REVIEW_CHANNELS: ReadonlySet<string> = new Set([
  "web_review_state",
  "web_review_pairing",
  "web_review_revoke",
]);
