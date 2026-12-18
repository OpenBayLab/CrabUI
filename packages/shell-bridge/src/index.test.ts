import { describe, expect, it } from "vitest";
import {
  ShellBridgeServerHub,
  computeReconnectDelayMs,
  isBridgeRequestFrame,
  isBridgeResponseFrame,
  parseBridgeFrame,
} from "./index";

describe("shell-bridge protocol and hub", () => {
  it("computes exponential backoff capped at 3000ms", () => {
    expect(computeReconnectDelayMs(0)).toBe(200);
    expect(computeReconnectDelayMs(1)).toBe(500);
    expect(computeReconnectDelayMs(2)).toBe(1000);
    expect(computeReconnectDelayMs(3)).toBe(3000);
    expect(computeReconnectDelayMs(10)).toBe(3000);
  });

  it("parses symmetric JSON-RPC 2.0 request and response frames", () => {
    const req = parseBridgeFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        id: "req_1",
        dir: "l2ToL1",
        method: "system.getBootstrapSnapshot",
      })
    );
    expect(isBridgeRequestFrame(req)).toBe(true);

    const res = parseBridgeFrame(
      JSON.stringify({
        jsonrpc: "2.0",
        id: "req_1",
        ok: true,
        result: { ok: 1 },
      })
    );
    expect(isBridgeResponseFrame(res)).toBe(true);
    expect(parseBridgeFrame("not-json")).toBeNull();
  });

  it("dispatches registered l2ToL1 RPC and returns structured error for unknown method", async () => {
    const hub = new ShellBridgeServerHub();
    hub.register("echo", (params) => ({ echoed: params }));

    const sent: string[] = [];
    const attached = hub.attachPeer({
      isOpen: true,
      send(data) {
        sent.push(data);
      },
      close() {},
    });

    attached.onMessage(
      JSON.stringify({
        jsonrpc: "2.0",
        id: "c_1",
        dir: "l2ToL1",
        method: "echo",
        params: { hello: "crabui" },
      })
    );

    attached.onMessage(
      JSON.stringify({
        jsonrpc: "2.0",
        id: "c_2",
        dir: "l2ToL1",
        method: "missing.method",
      })
    );

    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(2);
    const parsedFrames = sent.map((item) => JSON.parse(item));
    const echoFrame = parsedFrames.find((f) => f.id === "c_1");
    const errFrame = parsedFrames.find((f) => f.id === "c_2");
    expect(echoFrame).toEqual({
      jsonrpc: "2.0",
      id: "c_1",
      ok: true,
      result: { echoed: { hello: "crabui" } },
    });
    expect(errFrame?.ok).toBe(false);
    expect(errFrame?.error.code).toBe("MethodNotFound");
  });
});
