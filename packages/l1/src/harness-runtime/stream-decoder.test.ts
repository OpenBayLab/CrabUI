import { describe, expect, it } from "vitest";
import { createHarnessStreamDecoder, extractExternalSessionId } from "./stream-decoder";

function decode(events: unknown[]) {
  const chunks: string[] = [];
  const reader = createHarnessStreamDecoder(s => chunks.push(s), true);
  const bytes = Buffer.from(events.map(row => JSON.stringify(row)).join("\r\n"));
  for (const byte of bytes) reader.push(Buffer.from([byte]));
  reader.flush();
  return { chunks, id: reader.sessionId, text: reader.finalText, failed: reader.failed, mismatch: reader.invalidSession };
}

describe("native session output", () => {
  it("rejects diagnostics masquerading as an ID", () => {
    for (const text of ['{"ok":true}', "login required", "id1\nid2", "--resume", ""]) {
      expect(extractExternalSessionId(text)).toBe("");
    }
    expect(extractExternalSessionId('{"session_id":"abc-123"}')).toBe("abc-123");
  });

  it("keeps only DSH final text, even across UTF-8 boundaries", () => {
    const start = { type: "session", sessionId: "dsh-1" };
    const final = { type: "final", sessionId: "dsh-1", reason: { kind: "completed" }, text: "成功🦀" };
    const steps = [start, { type: "thinking", text: "private" }, { type: "text", text: "step" },
      { type: "tool_result", text: "logs" }, { type: "unknown", content: "unknown" }];
    expect(decode([...steps, final, final])).toEqual({ chunks: [], id: "dsh-1", text: "成功🦀", failed: false, mismatch: false });
    expect(decode(steps).failed).toBe(true);
    expect(decode([start, { ...final, sessionId: "other" }]).mismatch).toBe(true);
    expect(decode([start, { ...final, reason: { kind: "failed" } }]).failed).toBe(true);
  });

  it("waits for Pi to settle after a retry and ignores tool and thinking blocks", () => {
    const end = (text: string) => ({ type: "message_end", message: { role: "assistant", stopReason: "stop",
      content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text }] } });
    const steps = [{ type: "session", id: "pi-1" }, end("superseded"), { type: "agent_end", willRetry: true },
      { type: "agent_start" }, { type: "tool_execution_end", result: "tool log" }, end("actual")];
    expect(decode(steps).failed).toBe(true);
    expect(decode([...steps, { type: "agent_settled", aborted: true }]).failed).toBe(true);
    expect(decode([...steps, { type: "agent_settled", aborted: false }]))
      .toMatchObject({ id: "pi-1", chunks: [], text: "actual", failed: false });
  });

  it("discards OpenCode tool steps and never turns length truncation into a reply", () => {
    const frame = (type: string, messageID: string, extra = {}) =>
      ({ type, sessionID: "ses_01", part: { messageID, sessionID: "ses_01", ...extra } });
    const steps = [frame("step_start", "1"), frame("text", "1", { text: "pending" }),
      frame("tool_use", "1", { state: { output: "log" } }), frame("step_finish", "1", { reason: "tool-calls" }),
      frame("step_start", "2")];
    expect(decode([...steps, frame("step_finish", "2", { reason: "length" })]))
      .toMatchObject({ failed: true, text: undefined, chunks: [] });
    const reply = frame("text", "2", { id: "part1", text: "回答" });
    expect(decode([...steps, reply, reply, frame("step_finish", "2", { reason: "stop" })]))
      .toMatchObject({ failed: false, text: "回答", chunks: [], id: "ses_01" });
  });
});
