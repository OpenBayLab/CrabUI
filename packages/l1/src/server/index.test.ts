import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { bootstrapL1, type L1RuntimeInstance } from "../index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const activeRuntimes: L1RuntimeInstance[] = [];

afterEach(async () => {
  while (activeRuntimes.length > 0) {
    const rt = activeRuntimes.pop();
    if (rt) {
      await rt.close();
    }
  }
});

function httpGet(options: {
  port: number;
  path: string;
  hostHeader: string;
  originHeader?: string;
}): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      Host: options.hostHeader,
    };
    if (options.originHeader) {
      headers.Origin = options.originHeader;
    }

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: "GET",
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function attemptWsUpgrade(options: {
  port: number;
  token?: string;
  hostHeader?: string;
  originHeader?: string;
}): Promise<
  | { connected: true; ws: WebSocket }
  | { connected: false; statusCode?: number }
> {
  return new Promise((resolve) => {
    const query =
      options.token !== undefined
        ? `?token=${encodeURIComponent(options.token)}`
        : "";
    const ws = new WebSocket(
      `ws://127.0.0.1:${options.port}/ws/bridge${query}`,
      {
        headers: {
          Host: options.hostHeader ?? `127.0.0.1:${options.port}`,
          ...(options.originHeader ? { Origin: options.originHeader } : {}),
        },
      }
    );

    let settled = false;
    ws.on("open", () => {
      if (settled) return;
      settled = true;
      resolve({ connected: true, ws });
    });
    ws.on("unexpected-response", (_req, res) => {
      if (settled) return;
      settled = true;
      res.resume();
      resolve({ connected: false, statusCode: res.statusCode });
    });
    ws.on("error", () => {
      if (settled) return;
      settled = true;
      resolve({ connected: false });
    });
  });
}

describe("L1 loopback server security and ShellBridge handshake", () => {
  it("rejects forged Host/Origin headers and missing/invalid SHELL_BOOT_TOKEN, while accepting valid handshake", async () => {
    const dataRoot = path.join(
      MAIN_ROOT,
      ".tmp",
      "vitest-server",
      crypto.randomUUID()
    );
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      explicitPort: true,
    });
    activeRuntimes.push(runtime);

    const badHostRes = await httpGet({
      port: runtime.port,
      path: "/",
      hostHeader: `localhost:${runtime.port}`,
    });
    expect(badHostRes.statusCode).toBe(403);

    const badOriginRes = await httpGet({
      port: runtime.port,
      path: "/",
      hostHeader: `127.0.0.1:${runtime.port}`,
      originHeader: "http://evil.example",
    });
    expect(badOriginRes.statusCode).toBe(403);

    const indexRes = await httpGet({
      port: runtime.port,
      path: "/",
      hostHeader: `127.0.0.1:${runtime.port}`,
    });
    expect(indexRes.statusCode).toBe(200);
    const tokenMatch = /window\.__CRABUI_BOOT_TOKEN__="([^"]+)"/.exec(
      indexRes.body
    );
    expect(tokenMatch).not.toBeNull();
    const bootToken = tokenMatch![1];

    const missingTokenWs = await attemptWsUpgrade({
      port: runtime.port,
      originHeader: `http://127.0.0.1:${runtime.port}`,
    });
    expect(missingTokenWs.connected).toBe(false);
    if (!missingTokenWs.connected) {
      expect(missingTokenWs.statusCode).toBe(403);
    }

    const wrongTokenWs = await attemptWsUpgrade({
      port: runtime.port,
      token: "forged-boot-token",
      originHeader: `http://127.0.0.1:${runtime.port}`,
    });
    expect(wrongTokenWs.connected).toBe(false);
    if (!wrongTokenWs.connected) {
      expect(wrongTokenWs.statusCode).toBe(403);
    }

    const wrongOriginWs = await attemptWsUpgrade({
      port: runtime.port,
      token: bootToken,
      originHeader: "http://evil.example",
    });
    expect(wrongOriginWs.connected).toBe(false);
    if (!wrongOriginWs.connected) {
      expect(wrongOriginWs.statusCode).toBe(403);
    }

    const wrongHostWs = await attemptWsUpgrade({
      port: runtime.port,
      token: bootToken,
      hostHeader: `localhost:${runtime.port}`,
      originHeader: `http://127.0.0.1:${runtime.port}`,
    });
    expect(wrongHostWs.connected).toBe(false);
    if (!wrongHostWs.connected) {
      expect(wrongHostWs.statusCode).toBe(403);
    }

    const validWs = await attemptWsUpgrade({
      port: runtime.port,
      token: bootToken,
      hostHeader: `127.0.0.1:${runtime.port}`,
      originHeader: `http://127.0.0.1:${runtime.port}`,
    });
    expect(validWs.connected).toBe(true);
    if (!validWs.connected) return;

    const replyPromise = new Promise<Record<string, unknown>>((resolve) => {
      const onMessage = (raw: Buffer | ArrayBuffer | Buffer[]) => {
        const frame = JSON.parse(
          Buffer.isBuffer(raw)
            ? raw.toString("utf8")
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString("utf8")
              : Buffer.from(raw).toString("utf8")
        ) as Record<string, unknown>;
        if (frame.id === "rpc_boot_1") {
          validWs.ws.off("message", onMessage);
          resolve(frame);
        }
      };
      validWs.ws.on("message", onMessage);
    });

    validWs.ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: "rpc_boot_1",
        dir: "l2ToL1",
        method: "system.getBootstrapSnapshot",
      })
    );

    const reply = await replyPromise;
    expect(reply.ok).toBe(true);
    expect(reply.id).toBe("rpc_boot_1");
    expect((reply.result as { dataRoot: string }).dataRoot).toBe(dataRoot);

    validWs.ws.close();
  });
});
