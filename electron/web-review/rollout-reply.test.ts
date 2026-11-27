import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readCompletedCodexTurn, readLatestCodexTurnId } from "./rollout-reply";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function createFakeCodexHome(sessionId: string, lines: unknown[]) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "deck-rollout-reply-"));
  dirs.push(home);
  const sessionsDir = path.join(home, ".codex", "sessions", "2026", "11", "26");
  await fs.mkdir(sessionsDir, { recursive: true });
  const rollout = path.join(sessionsDir, `rollout-2026-11-26T10-00-00-${sessionId}.jsonl`);
  await fs.writeFile(rollout, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
  return home;
}

describe("readCompletedCodexTurn", () => {
  const sessionId = "019abcde-1111-2222-3333-444455556666";

  it("ignores previous turns and extracts the completed turn's multi-line assistant reply", async () => {
    const t0 = Date.parse("2026-11-26T10:00:00.000Z");
    const home = await createFakeCodexHome(sessionId, [
      {
        timestamp: "2026-11-26T10:00:00.000Z",
        type: "session_meta",
        payload: { id: sessionId, cwd: "/repo", source: "cli" },
      },
      {
        timestamp: "2026-11-26T10:00:05.000Z",
        type: "event_msg",
        payload: { type: "task_started", turn_id: "turn-1" },
      },
      {
        timestamp: "2026-11-26T10:00:10.000Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "Old reply from turn 1." }],
        },
      },
      {
        timestamp: "2026-11-26T10:00:11.000Z",
        type: "event_msg",
        payload: { type: "task_complete", turn_id: "turn-1" },
      },
    ]);

    expect(await readLatestCodexTurnId(null, sessionId, home)).toBe("turn-1");

    // New request delivered after turn-1: must NOT return turn-1's old reply
    expect(
      await readCompletedCodexTurn({
        processId: null,
        sessionId,
        previousTurnId: "turn-1",
        deliveredAt: t0 + 20_000,
        home,
      }),
    ).toBeNull();

    // Append turn-2 completed
    const rollout = path.join(
      home,
      ".codex",
      "sessions",
      "2026",
      "11",
      "26",
      `rollout-2026-11-26T10-00-00-${sessionId}.jsonl`,
    );
    await fs.appendFile(
      rollout,
      [
        {
          timestamp: "2026-11-26T10:00:25.000Z",
          type: "event_msg",
          payload: { type: "task_started", turn_id: "turn-2" },
        },
        {
          timestamp: "2026-11-26T10:00:35.000Z",
          type: "response_item",
          payload: {
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "Updated button padding in `src/Header.tsx`.\n\n- Padding: 8px 16px\n- Aligned icon",
              },
            ],
          },
        },
        {
          timestamp: "2026-11-26T10:00:36.000Z",
          type: "event_msg",
          payload: { type: "task_complete", turn_id: "turn-2" },
        },
      ]
        .map((l) => JSON.stringify(l))
        .join("\n") + "\n",
    );

    const done = await readCompletedCodexTurn({
      processId: null,
      sessionId,
      previousTurnId: "turn-1",
      deliveredAt: t0 + 20_000,
      home,
    });
    expect(done).toEqual({
      kind: "completed",
      turnId: "turn-2",
      reply: "Updated button padding in `src/Header.tsx`.\n\n- Padding: 8px 16px\n- Aligned icon",
    });
  });
});
