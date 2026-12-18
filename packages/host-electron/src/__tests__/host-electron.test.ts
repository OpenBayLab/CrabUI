import type { AppConsoleLogEntry } from "@crabui/l1";
import { describe, expect, it } from "vitest";
import {
  extractCrabAppContextFromUrl,
  installElectronNetGuard,
  isAllowedElectronRequestUrl,
  type GuardableDebugger,
  type GuardableSession,
} from "../net-guard";
import { buildTrayMenuLabels, resolveTrayIconVariant } from "../tray";

describe("host-electron net-guard double network blockade & CDP console bridge", () => {
  const PORT = 19720;

  it("allows L2 loopback origin, Crab App *.localhost subdomains on exact port, and safe local non-network URIs", () => {
    const allowedUrls = [
      `http://127.0.0.1:${PORT}/`,
      `http://127.0.0.1:${PORT}/assets/index.js`,
      `https://127.0.0.1:${PORT}/`,
      `ws://127.0.0.1:${PORT}/ws/bridge?token=abc`,
      `wss://127.0.0.1:${PORT}/ws/bridge`,
      `http://editor.localhost:${PORT}/index.html?win=win-1&run=run-1`,
      `http://model-3d.localhost:${PORT}/invoke`,
      `http://pdf.localhost:${PORT}/stream/tok-123`,
      `http://web.localhost:${PORT}/stream/tok-dir/scene.mjs`,
      `ws://custom-tool-1.localhost:${PORT}/live`,
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "data:text/plain;charset=utf-8,hello",
      `blob:http://127.0.0.1:${PORT}/550e8400-e29b-41d4-a716-446655440000`,
      `blob:http://pdf.localhost:${PORT}/550e8400-e29b-41d4-a716-446655440000`,
      "blob:null/550e8400-e29b-41d4-a716-446655440000",
      "about:blank",
      "about:srcdoc",
      "devtools://devtools/bundled/inspector.html",
    ];

    for (const url of allowedUrls) {
      expect(isAllowedElectronRequestUrl(url, PORT), `Expected allowed: ${url}`).toBe(true);
    }
  });

  it("blocks public domains, public/LAN IPs, other local ports, bare localhost, file://, and spoofed URLs", () => {
    const blockedUrls = [
      "",
      "not-a-valid-url",
      "https://example.com/",
      "http://google.com/search",
      "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
      "wss://api.openai.com/v1/realtime",
      "http://8.8.8.8/",
      `http://8.8.8.8:${PORT}/`,
      `https://1.1.1.1:${PORT}/`,
      `http://192.168.1.10:${PORT}/`,
      `http://10.0.0.1:${PORT}/`,
      "http://127.0.0.1/",
      "http://127.0.0.1:80/",
      "http://127.0.0.1:3000/",
      `http://127.0.0.1:${PORT + 1}/`,
      `http://localhost:${PORT}/`,
      "http://localhost:3000/",
      `ws://localhost:${PORT}/ws/bridge`,
      `http://[::1]:${PORT}/`,
      `http://0.0.0.0:${PORT}/`,
      `http://editor.localhost:${PORT + 1}/index.html`,
      "http://editor.localhost:8080/index.html",
      "http://editor.localhost/index.html",
      `http://nested.editor.localhost:${PORT}/index.html`,
      `http://-invalid.localhost:${PORT}/index.html`,
      `http://editor-.localhost:${PORT}/index.html`,
      `http://editor.localhost.evil.com:${PORT}/`,
      `http://127.0.0.1:${PORT}@evil.com:${PORT}/`,
      "file:///etc/passwd",
      "file:///Users/demo/index.html",
      "ftp://127.0.0.1:19720/archive.zip",
      "javascript:alert(1)",
      "about:version",
      "blob:https://evil.com/550e8400-e29b-41d4-a716-446655440000",
      "blob:file:///etc/passwd",
      `blob:http://127.0.0.1:${PORT + 1}/550e8400`,
    ];

    for (const url of blockedUrls) {
      expect(isAllowedElectronRequestUrl(url, PORT), `Expected blocked: ${url}`).toBe(false);
    }

    expect(isAllowedElectronRequestUrl(`http://127.0.0.1:${PORT}/`, 0)).toBe(false);
    expect(isAllowedElectronRequestUrl(`http://127.0.0.1:${PORT}/`, -1)).toBe(false);
    expect(isAllowedElectronRequestUrl(`http://127.0.0.1:${PORT}/`, 70000)).toBe(false);
  });

  it("extracts Crab App identity and runId from subdomain and worker blob URLs while rejecting L2 origins", () => {
    expect(
      extractCrabAppContextFromUrl(
        `http://model-3d.localhost:${PORT}/index.html?win=win-9&run=run-abc`,
        PORT
      )
    ).toEqual({
      appId: "model-3d",
      runId: "run-abc",
    });

    expect(
      extractCrabAppContextFromUrl(
        `blob:http://pdf.localhost:${PORT}/1111-2222`,
        PORT
      )
    ).toEqual({
      appId: "pdf",
    });

    expect(
      extractCrabAppContextFromUrl(`http://127.0.0.1:${PORT}/index.html`, PORT)
    ).toBeNull();
    expect(
      extractCrabAppContextFromUrl(
        `http://settings.localhost:${PORT}/index.html`,
        PORT
      )
    ).toBeNull();
    expect(
      extractCrabAppContextFromUrl(
        `http://editor.localhost:${PORT + 1}/index.html`,
        PORT
      )
    ).toBeNull();
  });

  it("enforces webRequest.onBeforeRequest cancellation and forwards CDP Worker/Log events to app console logger", () => {
    let requestInterceptor:
      | ((
          details: { url: string },
          callback: (response: { cancel?: boolean }) => void
        ) => void)
      | null = null;

    const fakeSession: GuardableSession = {
      webRequest: {
        onBeforeRequest(listener) {
          requestInterceptor = listener;
        },
      },
    };

    let attached = false;
    const sentCommands: Array<{
      method: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    }> = [];
    let cdpListener:
      | ((
          event: unknown,
          method: string,
          params: Record<string, unknown>,
          sessionId: string
        ) => void)
      | null = null;

    const fakeDebugger: GuardableDebugger = {
      isAttached: () => attached,
      attach: () => {
        attached = true;
      },
      detach: () => {
        attached = false;
      },
      sendCommand: async (method, commandParams, sessionId) => {
        sentCommands.push({ method, params: commandParams, sessionId });
        return {};
      },
      on: (_event, listener) => {
        cdpListener = listener;
        return fakeDebugger;
      },
      removeListener: () => {
        cdpListener = null;
        return fakeDebugger;
      },
    };

    const capturedLogs: AppConsoleLogEntry[] = [];
    const dispose = installElectronNetGuard(
      fakeSession,
      { debugger: fakeDebugger },
      PORT,
      (entry) => {
        capturedLogs.push(entry);
      }
    );

    expect(requestInterceptor).not.toBeNull();
    expect(attached).toBe(true);
    expect(sentCommands.map((c) => c.method)).toEqual([
      "Runtime.enable",
      "Log.enable",
      "Target.setAutoAttach",
    ]);

    const checkUrl = (url: string): boolean => {
      let cancelled = true;
      requestInterceptor!({ url }, (res) => {
        cancelled = Boolean(res.cancel);
      });
      return !cancelled;
    };

    expect(checkUrl(`http://127.0.0.1:${PORT}/`)).toBe(true);
    expect(checkUrl(`http://vector.localhost:${PORT}/index.html`)).toBe(true);
    expect(checkUrl("https://evil.example.org/payload.js")).toBe(false);
    expect(checkUrl("file:///etc/hosts")).toBe(false);

    cdpListener!(
      {},
      "Target.attachedToTarget",
      {
        sessionId: "worker-session-1",
        targetInfo: {
          type: "worker",
          url: `blob:http://model-3d.localhost:${PORT}/bvh-worker`,
        },
      },
      ""
    );

    cdpListener!(
      {},
      "Runtime.consoleAPICalled",
      {
        type: "warn",
        args: [{ type: "string", value: "BVH skinning fallback triggered" }],
        timestamp: 1734150000000,
      },
      "worker-session-1"
    );

    // 主文档非 Worker sessionId 的 consoleAPICalled 不应被重复采集
    cdpListener!(
      {},
      "Runtime.consoleAPICalled",
      {
        type: "log",
        args: [{ type: "string", value: "Main frame console already reported by SDK" }],
      },
      ""
    );

    cdpListener!(
      {},
      "Runtime.exceptionThrown",
      {
        timestamp: 1734150001000,
        exceptionDetails: {
          text: "Uncaught ReferenceError",
          url: `http://pdf.localhost:${PORT}/pdf.worker.mjs?run=run-pdf-1`,
          exception: {
            type: "object",
            description: "ReferenceError: missingGlyphTable is not defined",
          },
        },
      },
      ""
    );

    cdpListener!(
      {},
      "Log.entryAdded",
      {
        entry: {
          source: "security",
          level: "error",
          text: "Refused to connect to https://telemetry.invalid/ because it violates CSP",
          url: `http://web.localhost:${PORT}/index.html`,
          timestamp: 1734150002000,
        },
      },
      ""
    );

    // L2 宿主页面日志不应混入 Crab App 控制台文件
    cdpListener!(
      {},
      "Log.entryAdded",
      {
        entry: {
          source: "network",
          level: "info",
          text: "Shell resource preloaded",
          url: `http://127.0.0.1:${PORT}/index.html`,
        },
      },
      ""
    );

    expect(capturedLogs).toHaveLength(3);
    expect(capturedLogs[0]).toMatchObject({
      appId: "model-3d",
      level: "warn",
      text: "[worker] BVH skinning fallback triggered",
    });
    expect(capturedLogs[1]).toMatchObject({
      appId: "pdf",
      runId: "run-pdf-1",
      level: "error",
      text: "[cdp-exception] ReferenceError: missingGlyphTable is not defined",
    });
    expect(capturedLogs[2]).toMatchObject({
      appId: "web",
      level: "error",
      text: "[cdp-security] Refused to connect to https://telemetry.invalid/ because it violates CSP",
    });

    dispose();
    expect(attached).toBe(false);
  });
});

describe("host-electron tray icon and menu localization helpers", () => {
  it("uses macOS Template icon on darwin and light/dark variants on Windows and Linux", () => {
    expect(resolveTrayIconVariant("darwin", "light")).toEqual({
      filename: "tray-templateTemplate.png",
      isTemplate: true,
    });
    expect(resolveTrayIconVariant("darwin", "dark")).toEqual({
      filename: "tray-templateTemplate.png",
      isTemplate: true,
    });
    expect(resolveTrayIconVariant("win32", "light")).toEqual({
      filename: "tray-light.png",
      isTemplate: false,
    });
    expect(resolveTrayIconVariant("win32", "dark")).toEqual({
      filename: "tray-dark.png",
      isTemplate: false,
    });
    expect(resolveTrayIconVariant("linux", "dark")).toEqual({
      filename: "tray-dark.png",
      isTemplate: false,
    });
  });

  it("localizes tray menu labels in zh-CN and en-US", () => {
    expect(buildTrayMenuLabels("zh-CN")).toEqual({
      tooltip: "CrabUI",
      showLabel: "显示 CrabUI",
      quitLabel: "退出 CrabUI",
    });
    expect(buildTrayMenuLabels("en-US")).toEqual({
      tooltip: "CrabUI",
      showLabel: "Show CrabUI",
      quitLabel: "Quit CrabUI",
    });
  });
});
