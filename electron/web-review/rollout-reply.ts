/* oxlint-disable eslint/no-await-in-loop -- Bounded window steps only advance when a long turn exceeds the initial tail read. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listCodexFiles } from "../resume/codex";

const ROLLOUT_RE =
  /\/rollout-.*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const MAX_REPLY_CHARS = 12_000;
const WINDOW_STEPS = [128 * 1024, 512 * 1024, 2 * 1024 * 1024] as const;

async function readTailLines(
  filePath: string,
  maxBytes: number,
): Promise<{ lines: string[]; truncated: boolean } | null> {
  try {
    const handle = await fs.open(filePath, "r");
    try {
      const size = (await handle.stat()).size;
      if (size <= 0) return { lines: [], truncated: false };
      const length = Math.min(size, maxBytes);
      const offset = Math.max(0, size - length);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      const raw = buffer.toString("utf8", 0, bytesRead);
      const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
      const truncated = offset > 0;
      if (truncated && lines.length > 1) lines.shift();
      return { lines, truncated };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function findCodexRolloutPath(
  processId: number | null,
  sessionId: string | null,
  home = os.homedir(),
): Promise<string | null> {
  if (process.platform === "linux" && processId && processId > 0) {
    try {
      const fdDir = path.join("/proc", String(processId), "fd");
      for (const fd of await fs.readdir(fdDir)) {
        try {
          const target = await fs.readlink(path.join(fdDir, fd));
          const match = ROLLOUT_RE.exec(target);
          if (match && (!sessionId || sessionId.startsWith("process-") || match[1] === sessionId)) {
            return target;
          }
        } catch {
          /* Closed descriptor */
        }
      }
    } catch {
      /* Process exited or proc unavailable */
    }
  }
  if (!sessionId || sessionId.startsWith("process-")) return null;
  const suffix = `${sessionId}.jsonl`;
  const candidate = listCodexFiles(home, false).find((entry) => entry.filePath.endsWith(suffix));
  return candidate?.filePath ?? null;
}

export async function readLatestCodexTurnId(
  processId: number | null,
  sessionId: string | null,
  home = os.homedir(),
): Promise<string | null> {
  const filePath = await findCodexRolloutPath(processId, sessionId, home);
  if (!filePath) return null;
  const chunk = await readTailLines(filePath, 256 * 1024);
  if (!chunk) return null;
  const { lines } = chunk;
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const node = JSON.parse(lines[i]);
      if (node?.type !== "event_msg") continue;
      const payload = node.payload;
      if (
        (payload?.type === "task_started" ||
          payload?.type === "task_complete" ||
          payload?.type === "turn_aborted") &&
        typeof payload.turn_id === "string" &&
        payload.turn_id
      ) {
        return payload.turn_id;
      }
    } catch {
      /* Ignore partial line */
    }
  }
  return null;
}

function extractMessageText(payload: Record<string, unknown>): string | null {
  if (payload.type !== "message" || payload.role !== "assistant") return null;
  if (payload.channel === "analysis") return null;
  const content = payload.content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const part of content) {
    if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
      const text = ((part as { text: string }).text || "").trim();
      if (text) parts.push(text);
    }
  }
  return parts.length ? parts.join("\n\n") : null;
}

export interface CompletedTurnOutcome {
  kind: "completed" | "interrupted";
  turnId: string;
  reply: string | null;
}

export async function readCompletedCodexTurn(opts: {
  processId: number | null;
  sessionId: string | null;
  previousTurnId: string | null;
  deliveredAt: number;
  home?: string;
}): Promise<CompletedTurnOutcome | null> {
  const filePath = await findCodexRolloutPath(opts.processId, opts.sessionId, opts.home);
  if (!filePath) return null;
  for (const windowSize of WINDOW_STEPS) {
    const chunk = await readTailLines(filePath, windowSize);
    if (!chunk) return null;
    const { lines, truncated } = chunk;
    let endIdx = -1;
    let turnId = "";
    let kind: "completed" | "interrupted" | null = null;
    let eventAgentMsg: string | null = null;

    for (let i = lines.length - 1; i >= 0; i--) {
      if (!/"type"\s*:\s*"(?:task_started|task_complete|turn_aborted)"/.test(lines[i])) continue;
      try {
        const node = JSON.parse(lines[i]);
        if (node?.type !== "event_msg") continue;
        const payload = node.payload;
        if (payload?.type === "task_started") {
          return null;
        }
        if (payload?.type === "task_complete" || payload?.type === "turn_aborted") {
          const observedAt = Date.parse(node.timestamp);
          const id = typeof payload.turn_id === "string" ? payload.turn_id : "";
          if (
            !id ||
            (opts.previousTurnId && id === opts.previousTurnId) ||
            (Number.isFinite(observedAt) && observedAt < opts.deliveredAt - 1500)
          ) {
            return null;
          }
          endIdx = i;
          turnId = id;
          kind = payload.type === "task_complete" ? "completed" : "interrupted";
          if (typeof payload.last_agent_message === "string" && payload.last_agent_message.trim()) {
            eventAgentMsg = payload.last_agent_message.trim();
          }
          break;
        }
      } catch {
        /* Ignore partial JSON */
      }
    }

    if (!kind || endIdx < 0) return null;

    let startIdx = -1;
    for (let i = endIdx - 1; i >= 0; i--) {
      if (!lines[i].includes(turnId)) continue;
      try {
        const node = JSON.parse(lines[i]);
        if (node?.type === "event_msg" && node.payload?.type === "task_started") {
          startIdx = i;
          break;
        }
      } catch {
        /* Ignore */
      }
    }

    if (startIdx < 0 && truncated && windowSize < WINDOW_STEPS.at(-1)!) {
      continue;
    }

    let newestReply: string | null = eventAgentMsg;
    if (!newestReply) {
      const floor = Math.max(0, startIdx);
      for (let i = endIdx - 1; i >= floor; i--) {
        try {
          const node = JSON.parse(lines[i]);
          const payload = (node?.payload ?? node) as Record<string, unknown>;
          const text = extractMessageText(payload);
          if (text) {
            newestReply = text;
            break;
          }
        } catch {
          /* Ignore */
        }
      }
    }

    if (newestReply && newestReply.length > MAX_REPLY_CHARS) {
      newestReply = `${newestReply.slice(0, MAX_REPLY_CHARS - 1)}…`;
    }
    return { kind, turnId, reply: newestReply };
  }
  return null;
}
