import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { bootstrapL1, type L1RuntimeInstance } from "../bootstrap";
import { createObjectRuntime } from "../object-runtime/index";
import { createSshRuntime } from "../ssh-runtime/index";
import { createToolRuntime } from "../tool-runtime/index";
import { createAppRuntime } from "./index";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const TMP_BASE = path.join(MAIN_ROOT, ".tmp", "vitest-app-runtime");
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const runningInstances: L1RuntimeInstance[] = [];

interface RawHttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
}

function sendLocalSubdomainHttp(params: {
  port: number;
  method?: string;
  requestPath: string;
  hostHeader: string;
  headers?: Record<string, string>;
  jsonBody?: unknown;
}): Promise<RawHttpResult> {
  return new Promise<RawHttpResult>((resolve, reject) => {
    const payload =
      params.jsonBody !== undefined
        ? Buffer.from(JSON.stringify(params.jsonBody), "utf8")
        : undefined;

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: params.port,
        method: params.method ?? "GET",
        path: params.requestPath,
        headers: {
          Host: params.hostHeader,
          ...(payload
            ? {
                "Content-Type": "application/json",
                "Content-Length": String(payload.byteLength),
              }
            : {}),
          ...(params.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            text: body.toString("utf8"),
          });
        });
      }
    );

    req.on("error", reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

afterEach(async () => {
  while (runningInstances.length > 0) {
    const inst = runningInstances.pop();
    if (inst) {
      await inst.close();
    }
  }
});

describe("app-runtime <app>.localhost routing, CSP lock, Origin anti-forgery & HTTP 206 streaming", () => {
  it("serves preinstalled editor with network-lock CSP, /crabui-sdk.js, /crabui-fonts/*, and blocks non-dist files", async () => {
    const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      onPermissionPromptOverride: () => "always_allow",
    });
    runningInstances.push(runtime);

    const host = `editor.localhost:${runtime.port}`;

    const htmlRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/index.html?win=win-editor-1",
      hostHeader: host,
    });
    expect(htmlRes.status).toBe(200);
    const csp = String(htmlRes.headers["content-security-policy"] ?? "");
    expect(csp).toContain("default-src 'self' data: blob:");
    expect(csp).toContain("connect-src 'self' data: blob:");
    expect(csp).toContain(`frame-ancestors http://127.0.0.1:${runtime.port}`);
    expect(htmlRes.text).toContain("__CRABUI_LAUNCH_CONTEXT__");

    const sdkRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/crabui-sdk.js",
      hostHeader: host,
    });
    expect(sdkRes.status).toBe(200);
    expect(String(sdkRes.headers["content-type"])).toContain("text/javascript");
    expect(sdkRes.text).toContain("registerTools");

    const fontRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/crabui-fonts/fonts.css",
      hostHeader: host,
    });
    expect(fontRes.status).toBe(200);

    const manifestLeak = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/manifest.yaml",
      hostHeader: host,
    });
    expect(manifestLeak.status).toBe(404);

    const reservedSubdomain = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/index.html",
      hostHeader: `settings.localhost:${runtime.port}`,
    });
    expect(reservedSubdomain.status).toBe(403);
  });

  it("rejects cross-app forged or missing Origin on POST /invoke and POST /console", async () => {
    const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      onPermissionPromptOverride: () => "always_allow",
    });
    runningInstances.push(runtime);

    const editorHost = `editor.localhost:${runtime.port}`;
    const validOrigin = `http://editor.localhost:${runtime.port}`;

    const missingOrigin = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      jsonBody: { tool_name: "ListWorkspaces", args: {} },
    });
    expect(missingOrigin.status).toBe(403);

    const forgedCrossAppOrigin = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: {
        Origin: `http://malicious-third-party.localhost:${runtime.port}`,
      },
      jsonBody: {
        tool_name: "ReadFile",
        args: { path: "workspaces/desktop/CrabUI 快速上手指南.md" },
      },
    });
    expect(forgedCrossAppOrigin.status).toBe(403);

    const forgedShellOrigin = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/console",
      hostHeader: editorHost,
      headers: {
        Origin: `http://127.0.0.1:${runtime.port}`,
      },
      jsonBody: { lines: [{ level: "log", text: "forged" }] },
    });
    expect(forgedShellOrigin.status).toBe(403);

    const legitInvoke = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: {
        Origin: validOrigin,
        "X-CrabUI-Window-Id": "win-editor-1",
      },
      jsonBody: {
        tool_name: "StatPath",
        args: { path: "workspaces/desktop/CrabUI 快速上手指南.md" },
      },
    });
    expect(legitInvoke.status).toBe(200);
    const parsed = JSON.parse(legitInvoke.text) as {
      ok: boolean;
      result: { name: string; is_directory: boolean };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.result.name).toBe("CrabUI 快速上手指南.md");
    expect(parsed.result.is_directory).toBe(false);
  });

  it("streams files via HTTP 206 Partial Content Range, maps .mov to video/mp4, and fences directory streams", async () => {
    const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      onPermissionPromptOverride: () => "always_allow",
    });
    runningInstances.push(runtime);

    const editorHost = `editor.localhost:${runtime.port}`;
    const validOrigin = `http://editor.localhost:${runtime.port}`;

    await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: { Origin: validOrigin, "X-CrabUI-Window-Id": "win-stream-1" },
      jsonBody: {
        tool_name: "WriteFile",
        args: {
          path: "workspaces/desktop/clip.mov",
          content: "0123456789ABCDEF",
        },
      },
    });

    await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: { Origin: validOrigin, "X-CrabUI-Window-Id": "win-stream-1" },
      jsonBody: {
        tool_name: "WriteFile",
        args: {
          path: "workspaces/desktop/web-bundle/assets/hello.txt",
          content: "HelloBundleAsset",
          create_parents: true,
        },
      },
    });

    const fileStreamInvoke = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: { Origin: validOrigin, "X-CrabUI-Window-Id": "win-stream-1" },
      jsonBody: {
        tool_name: "GetFileStreamUrl",
        args: { path: "workspaces/desktop/clip.mov" },
      },
    });
    const fileStreamData = JSON.parse(fileStreamInvoke.text) as {
      ok: boolean;
      result: { url: string; is_directory: boolean };
    };
    expect(fileStreamData.ok).toBe(true);
    expect(fileStreamData.result.is_directory).toBe(false);

    const rangeRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: fileStreamData.result.url,
      hostHeader: editorHost,
      headers: { Range: "bytes=4-9" },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers["content-type"]).toBe("video/mp4");
    expect(rangeRes.headers["access-control-allow-origin"]).toBe("*");
    expect(rangeRes.headers["content-range"]).toBe("bytes 4-9/16");
    expect(rangeRes.text).toBe("456789");

    for (const fileSpec of [
      {
        path: "apps/other-app/manifest.yaml",
        content: [
          'version: "1.0.0"',
          "title:",
          '  zh-CN: "测试其他应用"',
          '  en-US: "Other App"',
          "description:",
          '  zh-CN: "跨应用流隔离验证夹具"',
          '  en-US: "Cross-app stream isolation fixture"',
          "icons:",
          '  light: "icons/light.svg"',
          '  dark: "icons/dark.svg"',
          "attachable: false",
          "multi_window: false",
          "file_extensions: []",
          "tools: []",
        ].join("\n"),
      },
      {
        path: "apps/other-app/icons/light.svg",
        content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>',
      },
      {
        path: "apps/other-app/icons/dark.svg",
        content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>',
      },
      {
        path: "apps/other-app/dist/index.html",
        content: "<!doctype html><html><body>other</body></html>",
      },
    ]) {
      await sendLocalSubdomainHttp({
        port: runtime.port,
        method: "POST",
        requestPath: "/invoke",
        hostHeader: editorHost,
        headers: { Origin: validOrigin, "X-CrabUI-Window-Id": "win-stream-1" },
        jsonBody: {
          tool_name: "WriteFile",
          args: {
            path: fileSpec.path,
            content: fileSpec.content,
            create_parents: true,
          },
        },
      });
    }

    for (let attempt = 0; attempt < 25; attempt++) {
      const probe = await sendLocalSubdomainHttp({
        port: runtime.port,
        requestPath: "/",
        hostHeader: `other-app.localhost:${runtime.port}`,
      });
      if (probe.status === 200) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const crossAppTheft = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: fileStreamData.result.url,
      hostHeader: `other-app.localhost:${runtime.port}`,
    });
    expect(crossAppTheft.status).toBe(403);

    const dirStreamInvoke = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: { Origin: validOrigin, "X-CrabUI-Window-Id": "win-stream-1" },
      jsonBody: {
        tool_name: "GetFileStreamUrl",
        args: { path: "workspaces/desktop/web-bundle" },
      },
    });
    const dirStreamData = JSON.parse(dirStreamInvoke.text) as {
      ok: boolean;
      result: { url: string; is_directory: boolean };
    };
    expect(dirStreamData.ok).toBe(true);
    expect(dirStreamData.result.is_directory).toBe(true);

    const subAssetRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: `${dirStreamData.result.url}assets/hello.txt`,
      hostHeader: editorHost,
    });
    expect(subAssetRes.status).toBe(200);
    expect(subAssetRes.text).toBe("HelloBundleAsset");

    const traversalRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: `${dirStreamData.result.url}..%2Fclip.mov`,
      hostHeader: editorHost,
    });
    expect(traversalRes.status).toBe(403);
  });

  it("enforces source_path fence and window_id ownership on OpenVibeComment and CloseVibeComment", async () => {
    const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      onPermissionPromptOverride: () => "always_allow",
    });
    runningInstances.push(runtime);

    const shellHome = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/",
      hostHeader: `127.0.0.1:${runtime.port}`,
    });
    const bootToken = /window\.__CRABUI_BOOT_TOKEN__="([^"]+)"/.exec(
      shellHome.text
    )![1];

    const WebSocketMod = await import("ws");
    const ws = new WebSocketMod.default(
      `ws://127.0.0.1:${runtime.port}/ws/bridge?token=${encodeURIComponent(bootToken)}`,
      {
        headers: {
          Host: `127.0.0.1:${runtime.port}`,
          Origin: `http://127.0.0.1:${runtime.port}`,
        },
      }
    );
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    const receivedOpenPopups: Array<Record<string, unknown>> = [];
    const receivedClosePopups: Array<Record<string, unknown>> = [];
    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      if (frame.dir === "l1ToL2" && typeof frame.id === "string") {
        if (frame.method === "vibe.openCommentPopup") {
          receivedOpenPopups.push(frame.params as Record<string, unknown>);
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: frame.id,
              dir: "l1ToL2",
              ok: true,
              result: { ok: true },
            })
          );
        } else if (frame.method === "vibe.closeCommentPopup") {
          receivedClosePopups.push(frame.params as Record<string, unknown>);
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: frame.id,
              dir: "l1ToL2",
              ok: true,
              result: { ok: true },
            })
          );
        } else if (frame.method === "window.list") {
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: frame.id,
              dir: "l1ToL2",
              ok: true,
              result: {
                windows: [
                  {
                    window_id: "win-editor-vibe-1",
                    app_id: "editor",
                    title: "文本 · CrabUI 快速上手指南.md",
                    location: "agent_right",
                    target: {
                      path: "workspaces/desktop/CrabUI 快速上手指南.md",
                    },
                    tools_ready: false,
                  },
                ],
              },
            })
          );
        }
      }
    });

    const editorHost = `editor.localhost:${runtime.port}`;
    const editorOrigin = `http://editor.localhost:${runtime.port}`;

    await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/index.html?win=win-editor-vibe-1",
      hostHeader: editorHost,
    });

    const okOpen = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: {
        Origin: editorOrigin,
        "X-CrabUI-Window-Id": "win-editor-vibe-1",
      },
      jsonBody: {
        tool_name: "OpenVibeComment",
        args: {
          kind: "text",
          source_path: "workspaces/desktop/CrabUI 快速上手指南.md",
          target_summary: "L1 「CrabUI 快速上手指南」",
          anchor_rect: { x: 40, y: 80, width: 160, height: 24 },
          metadata: { line_start: 1, line_end: 1 },
        },
      },
    });
    expect(okOpen.status).toBe(200);
    expect((JSON.parse(okOpen.text) as { ok: boolean }).ok).toBe(true);
    expect(receivedOpenPopups).toHaveLength(1);
    expect(receivedOpenPopups[0]?.window_id).toBe("win-editor-vibe-1");
    expect(receivedOpenPopups[0]?.app_id).toBe("editor");
    expect(receivedOpenPopups[0]?.source_path).toBe(
      "workspaces/desktop/CrabUI 快速上手指南.md"
    );

    const oobOpen = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: {
        Origin: editorOrigin,
        "X-CrabUI-Window-Id": "win-editor-vibe-1",
      },
      jsonBody: {
        tool_name: "OpenVibeComment",
        args: {
          kind: "text",
          source_path: "workspaces/../../etc/passwd",
          target_summary: "escape",
          anchor_rect: { x: 10, y: 10, width: 20, height: 20 },
        },
      },
    });
    const oobParsed = JSON.parse(oobOpen.text) as {
      ok: boolean;
      error?: { code: string };
    };
    expect(oobParsed.ok).toBe(false);
    expect(oobParsed.error?.code).toBe("PathOutOfBounds");

    for (const fileSpec of [
      {
        path: "apps/spoof-app/manifest.yaml",
        content: [
          'version: "1.0.0"',
          "title:",
          '  zh-CN: "伪造窗口测试"',
          '  en-US: "Spoof App"',
          "description:",
          '  zh-CN: "窗口归属校验夹具"',
          '  en-US: "Window ownership fixture"',
          "icons:",
          '  light: "icons/light.svg"',
          '  dark: "icons/dark.svg"',
          "attachable: true",
          "multi_window: false",
          "file_extensions: []",
          "vibe:",
          "  supported: true",
          "tools: []",
        ].join("\n"),
      },
      {
        path: "apps/spoof-app/icons/light.svg",
        content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>',
      },
      {
        path: "apps/spoof-app/icons/dark.svg",
        content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"></svg>',
      },
      {
        path: "apps/spoof-app/dist/index.html",
        content: "<!doctype html><html><body>spoof</body></html>",
      },
    ]) {
      await sendLocalSubdomainHttp({
        port: runtime.port,
        method: "POST",
        requestPath: "/invoke",
        hostHeader: editorHost,
        headers: {
          Origin: editorOrigin,
          "X-CrabUI-Window-Id": "win-editor-vibe-1",
        },
        jsonBody: {
          tool_name: "WriteFile",
          args: {
            path: fileSpec.path,
            content: fileSpec.content,
            create_parents: true,
          },
        },
      });
    }

    const spoofHost = `spoof-app.localhost:${runtime.port}`;
    const spoofOrigin = `http://spoof-app.localhost:${runtime.port}`;
    for (let attempt = 0; attempt < 25; attempt++) {
      const probe = await sendLocalSubdomainHttp({
        port: runtime.port,
        requestPath: "/",
        hostHeader: spoofHost,
      });
      if (probe.status === 200) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const spoofInvoke = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: spoofHost,
      headers: {
        Origin: spoofOrigin,
        "X-CrabUI-Window-Id": "win-editor-vibe-1",
      },
      jsonBody: {
        tool_name: "OpenVibeComment",
        args: {
          kind: "custom-widget",
          target_summary: "forged target",
          anchor_rect: { x: 0, y: 0, width: 50, height: 20 },
        },
      },
    });
    const spoofParsed = JSON.parse(spoofInvoke.text) as {
      ok: boolean;
      error?: { code: string };
    };
    expect(spoofParsed.ok).toBe(false);
    expect(spoofParsed.error?.code).toBe("PermissionDenied");

    const okClose = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: editorHost,
      headers: {
        Origin: editorOrigin,
        "X-CrabUI-Window-Id": "win-editor-vibe-1",
      },
      jsonBody: {
        tool_name: "CloseVibeComment",
        args: {},
      },
    });
    expect((JSON.parse(okClose.text) as { ok: boolean }).ok).toBe(true);
    expect(receivedClosePopups).toHaveLength(1);
    expect(receivedClosePopups[0]?.window_id).toBe("win-editor-vibe-1");

    ws.close();
  });

  it("registers preinstalled model-3d with 5 JSON-Schema diagnostic tools and serves offline draco decoder under CSP lock", async () => {
    const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      onPermissionPromptOverride: () => "always_allow",
    });
    runningInstances.push(runtime);

    const objectRuntime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
    });
    await objectRuntime.init();
    const sshRuntime = createSshRuntime({ objectRuntime });
    const toolRuntime = createToolRuntime({
      objectRuntime,
      sshRuntime,
      onPromptPermission: () => undefined,
      onPermissionBlocked: () => undefined,
      onNotifyShellExternalUrl: () => undefined,
    });
    const appRuntime = createAppRuntime({
      objectRuntime,
      toolRuntime,
      sshRuntime,
      onAppsChanged: () => undefined,
      onNotificationsPushed: () => undefined,
    });
    await appRuntime.init();

    try {
      const listAll = appRuntime.listAppsForHarness({}) as {
        apps: Array<{
          app_id: string;
          tool_names: string[];
          file_extensions: string[];
        }>;
      };
      const summary = listAll.apps.find((a) => a.app_id === "model-3d");
      expect(summary).toBeDefined();
      expect(summary?.file_extensions).toEqual(["glb"]);
      expect(summary?.tool_names).toEqual([
        "open_glb",
        "inspect_glb",
        "measure_spatial",
        "audit_animation",
        "render_views",
      ]);

      const detail = appRuntime.listAppsForHarness({
        app_id: "model-3d",
      }) as {
        app: {
          tools: Array<{ name: string; input_schema: Record<string, unknown> }>;
        };
      };
      expect(detail.app.tools).toHaveLength(5);
      expect(
        detail.app.tools.every((t) => t.input_schema.type === "object")
      ).toBe(true);
    } finally {
      await sshRuntime.closeAll();
      toolRuntime.close();
      await appRuntime.close();
      await objectRuntime.close();
    }

    const host = `model-3d.localhost:${runtime.port}`;
    const dracoWasmRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/draco/draco_decoder.wasm",
      hostHeader: host,
    });
    expect(dracoWasmRes.status).toBe(200);
    expect(dracoWasmRes.headers["content-type"]).toBe("application/wasm");
    expect(dracoWasmRes.body.subarray(0, 4)).toEqual(
      Buffer.from([0x00, 0x61, 0x73, 0x6d])
    );
  });

  it("registers preinstalled web with 4 JSON-Schema tools, scopes CSP /stream/ for opaque srcdoc, serves CORS directory assets, and rejects null-origin /invoke", async () => {
    const dataRoot = path.join(TMP_BASE, crypto.randomUUID());
    const runtime = await bootstrapL1({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
      port: 0,
      onPermissionPromptOverride: () => "always_allow",
    });
    runningInstances.push(runtime);

    const webHost = `web.localhost:${runtime.port}`;
    const webOrigin = `http://web.localhost:${runtime.port}`;

    const indexRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: "/index.html?win=win-web-1",
      hostHeader: webHost,
    });
    expect(indexRes.status).toBe(200);
    const csp = String(indexRes.headers["content-security-policy"] ?? "");
    expect(csp).toContain(
      `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: http://web.localhost:${runtime.port}/stream/`
    );
    expect(csp).toContain(
      `connect-src 'self' data: blob: http://web.localhost:${runtime.port}/stream/`
    );
    expect(csp).not.toContain(`http://web.localhost:${runtime.port}/invoke`);

    // 模拟不透明源 srcdoc 子帧 (Origin: null) 尝试越权调用 /invoke，必须被 403 拒绝
    const nullOriginInvoke = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: webHost,
      headers: {
        Origin: "null",
        "X-CrabUI-Window-Id": "win-web-1",
      },
      jsonBody: {
        tool_name: "ListWorkspaces",
        args: {},
      },
    });
    expect(nullOriginInvoke.status).toBe(403);

    for (const asset of [
      {
        path: "workspaces/desktop/sim-test/scene.mjs",
        content: "export const ok = true;\n",
      },
      {
        path: "workspaces/desktop/sim-test/model.glb",
        content: "glTF-binary-stub",
      },
      {
        path: "workspaces/desktop/sim-test/kernel.wasm",
        content: "\0asm\x01\0\0\0",
      },
    ]) {
      await sendLocalSubdomainHttp({
        port: runtime.port,
        method: "POST",
        requestPath: "/invoke",
        hostHeader: webHost,
        headers: {
          Origin: webOrigin,
          "X-CrabUI-Window-Id": "win-web-1",
        },
        jsonBody: {
          tool_name: "WriteFile",
          args: {
            path: asset.path,
            content: asset.content,
            create_parents: true,
          },
        },
      });
    }

    const dirStreamRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "POST",
      requestPath: "/invoke",
      hostHeader: webHost,
      headers: {
        Origin: webOrigin,
        "X-CrabUI-Window-Id": "win-web-1",
      },
      jsonBody: {
        tool_name: "GetFileStreamUrl",
        args: { path: "workspaces/desktop/sim-test" },
      },
    });
    expect(dirStreamRes.status).toBe(200);
    const dirStreamParsed = JSON.parse(dirStreamRes.text) as {
      ok: boolean;
      result: { url: string; is_directory: boolean };
    };
    expect(dirStreamParsed.ok).toBe(true);
    expect(dirStreamParsed.result.is_directory).toBe(true);

    const preflightRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      method: "OPTIONS",
      requestPath: `${dirStreamParsed.result.url}model.glb`,
      hostHeader: webHost,
      headers: {
        Origin: "null",
        "Access-Control-Request-Method": "GET",
      },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers["access-control-allow-origin"]).toBe("*");

    const mjsRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: `${dirStreamParsed.result.url}scene.mjs`,
      hostHeader: webHost,
      headers: { Origin: "null" },
    });
    expect(mjsRes.status).toBe(200);
    expect(mjsRes.headers["access-control-allow-origin"]).toBe("*");
    expect(String(mjsRes.headers["content-type"])).toContain("text/javascript");

    const glbRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: `${dirStreamParsed.result.url}model.glb`,
      hostHeader: webHost,
      headers: { Origin: "null" },
    });
    expect(glbRes.status).toBe(200);
    expect(glbRes.headers["access-control-allow-origin"]).toBe("*");
    expect(glbRes.headers["content-type"]).toBe("model/gltf-binary");

    const wasmRes = await sendLocalSubdomainHttp({
      port: runtime.port,
      requestPath: `${dirStreamParsed.result.url}kernel.wasm`,
      hostHeader: webHost,
      headers: { Origin: "null" },
    });
    expect(wasmRes.status).toBe(200);
    expect(wasmRes.headers["access-control-allow-origin"]).toBe("*");
    expect(wasmRes.headers["content-type"]).toBe("application/wasm");

    const objectRuntime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
    });
    await objectRuntime.init();
    const sshRuntime = createSshRuntime({ objectRuntime });
    const toolRuntime = createToolRuntime({
      objectRuntime,
      sshRuntime,
      onPromptPermission: () => undefined,
      onPermissionBlocked: () => undefined,
      onNotifyShellExternalUrl: () => undefined,
    });
    const appRuntime = createAppRuntime({
      objectRuntime,
      toolRuntime,
      sshRuntime,
      onAppsChanged: () => undefined,
      onNotificationsPushed: () => undefined,
    });
    await appRuntime.init();

    try {
      const listAll = appRuntime.listAppsForHarness({}) as {
        apps: Array<{
          app_id: string;
          tool_names: string[];
          file_extensions: string[];
        }>;
      };
      expect(listAll.apps.map((a) => a.app_id).sort()).toEqual([
        "audio",
        "docs",
        "editor",
        "images",
        "model-3d",
        "pdf",
        "sheets",
        "slides",
        "vector",
        "videos",
        "web",
      ]);

      const webSummary = listAll.apps.find((a) => a.app_id === "web");
      expect(webSummary).toBeDefined();
      expect(webSummary?.file_extensions).toEqual(["html", "htm"]);
      expect(webSummary?.tool_names).toEqual([
        "open_html",
        "inspect_runtime",
        "interact_page",
        "capture_screenshot",
      ]);

      const detail = appRuntime.listAppsForHarness({ app_id: "web" }) as {
        app: {
          tools: Array<{ name: string; input_schema: Record<string, unknown> }>;
        };
      };
      expect(detail.app.tools).toHaveLength(4);
      expect(
        detail.app.tools.every((t) => t.input_schema.type === "object")
      ).toBe(true);
    } finally {
      await sshRuntime.closeAll();
      toolRuntime.close();
      await appRuntime.close();
      await objectRuntime.close();
    }
  });
});
