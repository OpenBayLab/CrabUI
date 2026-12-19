import { describe, expect, it } from "vitest";
import { createHarnessStreamDecoder } from "./stream-decoder";
import { publicDiagnostic } from "./diagnostics";

describe("CLI failure details", () => {
  it("preserves unknown messages and removes credentials and control codes", () => {
    const token = "private-turn-credential";
    expect(publicDiagnostic("\x1b[31m错误 Ω\x1b[0m\n<warning>  409\nBearer " + token, token))
      .toBe("错误 Ω\n<warning>  409\nBearer [redacted]");
    expect(publicDiagnostic('{"type":"tool_use","input":"HIDDEN"}')).toBe("");
  });

  it("retains unrecognized provider JSON on stderr and stdout", () => {
    const raw = '{"type":"gateway_fatal","info":{"reason":"实例异常"},"code":582}';
    expect(publicDiagnostic(raw)).toBe(raw);
    const decoder = createHarnessStreamDecoder(() => {}, true);
    decoder.push(raw);
    decoder.flush();
    expect(publicDiagnostic(decoder.diagnostic)).toBe(raw);
  });

  it("recognizes a split UTF-8 error event without promoting it to the answer", () => {
    const decoder = createHarnessStreamDecoder(() => { throw Error("unexpected text"); }, true);
    for (const byte of Buffer.from(JSON.stringify({ type: "error", error: { data: { message: "失败\nΩ" } } }))) {
      decoder.push(Buffer.from([byte]));
    }
    decoder.flush();
    expect(decoder.diagnostic).toBe("失败\nΩ");
    expect(decoder.finalText).toBeUndefined();
    expect(decoder.failed).toBe(true);
  });

  it("keeps length-limited OpenCode steps out of final answers", () => {
    const events: string[] = [];
    const decoder = createHarnessStreamDecoder(() => {}, true, kind => events.push(kind));
    for (const [type, part] of [["step_start", {}], ["reasoning", { text: "private" }],
      ["step_finish", { reason: "length", tokens: { reasoning: 8192, output: 0 } }]]) {
      decoder.push(JSON.stringify({ type, sessionID: "native", part }) + "\n");
    }
    decoder.flush();
    expect(decoder.sessionId).toBe("native");
    expect(decoder.truncated).toBe(true);
    expect(decoder.failed).toBe(true);
    expect(events).toEqual(["thinking"]);
    expect(decoder.diagnostic).toBe("");
  });
});
