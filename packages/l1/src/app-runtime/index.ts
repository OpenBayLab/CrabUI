import crypto from "node:crypto";
import type http from "node:http";
import path from "node:path";
import type {
  AppCatalogEntry,
  AppWindowLocation,
  PreferenceFontPresetId,
  RunningWindowInfo,
  SystemNotificationRecord,
  VibeCloseCommentPopupPayload,
  VibeOpenCommentPopupPayload,
  WindowTarget,
} from "@crabui/shell-bridge";
import {
  PathOutOfBoundsError,
  isValidCrabAppId,
  readStaticFileWithinRoot,
  type ObjectRuntime,
} from "../object-runtime/index";
import type { SshRuntime } from "../ssh-runtime/index";
import {
  ToolInvokeError,
  normalizeToToolError,
  type ToolRuntime,
} from "../tool-runtime/index";

const FONT_FAMILY_BY_PRESET: Record<PreferenceFontPresetId, string> = {
  "modern-sans": '"Inter", "Noto Sans SC", "Source Han Sans SC", sans-serif',
  "warm-rounded": '"Nunito", "M PLUS Rounded 1c", "Noto Sans SC", sans-serif',
  "humanist-serif":
    '"Source Serif 4", "Noto Serif SC", "Source Han Serif SC", serif',
  "classic-xiaowei": '"Lora", "ZCOOL XiaoWei", "Noto Serif SC", serif',
  "wenkai-calligraphy":
    '"LXGW WenKai", "LXGW WenKai TC", "LXGW WenKai Screen", "Lora", cursive, serif',
  "engineer-mono":
    '"JetBrains Mono", "Noto Sans Mono", "Sarasa UI SC", "Noto Sans Mono CJK SC", monospace',
};

const APP_MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".glsl": "text/plain; charset=utf-8",
  ".vert": "text/plain; charset=utf-8",
  ".frag": "text/plain; charset=utf-8",
  ".wgsl": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  // Chromium 原生 <video> 播放 H.264 .mov 容器时依赖 video/mp4 Content-Type 才能正常解码与 Range 寻道
  ".mov": "video/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
};

function resolveMimeType(filePathOrExt: string): string {
  const ext = filePathOrExt.startsWith(".")
    ? filePathOrExt.toLowerCase()
    : path.extname(filePathOrExt).toLowerCase();
  return APP_MIME_MAP[ext] ?? "application/octet-stream";
}

export function buildAppCspHeader(port: number, appId?: string): string {
  // Chromium 对 <iframe srcdoc sandbox="allow-scripts"> 赋予不透明 null 源，继承父帧 CSP 时 'self' 不匹配父子域，需显式限定放行同子域 /stream/ 目录流且保持 /invoke 与外网阻断
  const streamSrc = appId ? ` http://${appId}.localhost:${port}/stream/` : "";
  const fontSrc = appId
    ? `${streamSrc} http://${appId}.localhost:${port}/crabui-fonts/`
    : "";
  return (
    [
      `default-src 'self' data: blob:${streamSrc}`,
      `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:${streamSrc}`,
      `style-src 'self' 'unsafe-inline' blob:${streamSrc}`,
      `img-src 'self' data: blob:${streamSrc}`,
      `media-src 'self' data: blob:${streamSrc}`,
      `font-src 'self' data: blob:${fontSrc}`,
      `connect-src 'self' data: blob:${streamSrc}`,
      `worker-src 'self' blob:${streamSrc}`,
      `frame-ancestors http://127.0.0.1:${port}`,
      "object-src 'none'",
    ].join("; ") + ";"
  );
}

function injectLaunchContextIntoAppHtml(
  rawHtml: string,
  bootstrapPayload: Record<string, unknown>
): string {
  const safeJson = JSON.stringify(bootstrapPayload).replace(/</g, "\\u003c");
  const preloadScript = `<script>(function(){var ctx=${safeJson};ctx.early_logs=[];window.__CRABUI_LAUNCH_CONTEXT__=ctx;function reportFatal(msg,stack){ctx.early_logs.push({level:"error",text:stack||msg,timestamp:new Date().toISOString()});try{fetch("/console",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({window_id:ctx.window_id,run_id:ctx.run_id,lines:[{level:"error",text:stack||msg,timestamp:new Date().toISOString()}]})}).catch(function(){});}catch(e){}try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:"crabui:app-fatal-error",window_id:ctx.window_id,run_id:ctx.run_id,message:msg,stack:stack||msg,console_tail:[stack||msg]},ctx.shell_origin);}}catch(e){}}window.addEventListener("error",function(ev){if(window.__CRABUI_SDK_CORE__)return;var st=(ev.error&&ev.error.stack)?ev.error.stack:(ev.message+" ("+(ev.filename||"inline")+":"+(ev.lineno||0)+")");reportFatal(ev.message||"App script error",st);});window.addEventListener("unhandledrejection",function(ev){if(window.__CRABUI_SDK_CORE__)return;var r=ev.reason;var st=(r&&r.stack)?r.stack:String(r);reportFatal((r&&r.message)?r.message:String(r),st);});})();</script>`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head([^>]*)>/i, `<head$1>${preloadScript}`);
  }
  return `${preloadScript}${rawHtml}`;
}

interface StreamTokenEntry {
  token: string;
  appId: string;
  windowId: string;
  relPath: string;
  isDirectory: boolean;
  expiresAt: number;
}

function parseHttpByteRange(
  rangeHeader: string,
  totalSize: number
): { start: number; end: number } | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return "unsatisfiable";

  if (!rawStart) {
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0 || totalSize === 0) {
      return "unsatisfiable";
    }
    const start = Math.max(0, totalSize - suffixLen);
    return { start, end: totalSize - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd ? Number(rawEnd) : totalSize - 1;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= totalSize ||
    start > end
  ) {
    return "unsatisfiable";
  }
  return {
    start,
    end: Math.min(totalSize - 1, end),
  };
}

async function readJsonBodyWithLimit(
  req: http.IncomingMessage,
  maxBytes: number
): Promise<
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; code: string; message: string }
> {
  const chunks: Buffer[] = [];
  let total = 0;
  let exceeded = false;

  try {
    await new Promise<void>((resolve, reject) => {
      req.on("data", (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > maxBytes) {
          exceeded = true;
          req.resume();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => resolve());
      req.on("error", reject);
    });
  } catch {
    return {
      ok: false,
      status: 400,
      code: "InvalidArgs",
      message: "Failed to read HTTP request body",
    };
  }

  if (exceeded) {
    return {
      ok: false,
      status: 413,
      code: "InvalidArgs",
      message: "Request body exceeds maximum size",
    };
  }

  try {
    const text = Buffer.concat(chunks).toString("utf8");
    return {
      ok: true,
      data: text.trim() ? JSON.parse(text) : {},
    };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "InvalidArgs",
      message: "Malformed JSON body",
    };
  }
}

export interface ShellWindowController {
  listWindows(appId?: string): Promise<RunningWindowInfo[]>;
  openWindow(params: {
    window_id?: string;
    app_id: string;
    target?: WindowTarget | null;
    location: AppWindowLocation;
    new_window?: boolean;
    reload?: boolean;
    fallback_notice?: string;
  }): Promise<{
    window_id: string;
    app_id: string;
    location: AppWindowLocation;
  }>;
  closeWindow(params: {
    window_id: string;
    force?: boolean;
  }): Promise<{ closed: boolean }>;
  closeAllForApp(appId: string): Promise<void>;
  setWindowMeta(params: {
    window_id: string;
    app_id: string;
    title?: string;
    target?: WindowTarget | null;
    close_guard?: boolean;
  }): Promise<void>;
  callWindowTool(params: {
    window_id: string;
    tool_name: string;
    args: Record<string, unknown>;
    timeout_ms: number;
    harness_label: string;
  }): Promise<{ result: unknown }>;
  openVibeCommentPopup(payload: VibeOpenCommentPopupPayload): Promise<void>;
  closeVibeCommentPopup(payload: VibeCloseCommentPopupPayload): Promise<void>;
}

export interface AppRuntimeOptions {
  objectRuntime: ObjectRuntime;
  toolRuntime: ToolRuntime;
  sshRuntime?: SshRuntime;
  onAppsChanged?: (event: {
    installedApps: string[];
    appCatalog: AppCatalogEntry[];
  }) => void;
  onNotificationsPushed?: (event: {
    notification?: SystemNotificationRecord;
    notifications: SystemNotificationRecord[];
  }) => void;
}

export interface AppRuntime {
  init(): Promise<void>;
  attachShellController(controller: ShellWindowController): void;
  reloadCatalogNow(): Promise<void>;
  closeActiveStreams(): void;
  listCatalog(): AppCatalogEntry[];
  listInstalledAppIds(): string[];
  getCatalogEntry(appId: string): AppCatalogEntry | undefined;
  uninstallApp(appId: string): Promise<{
    installedApps: string[];
    appCatalog: AppCatalogEntry[];
  }>;
  reinstallApp(appId: string): Promise<{
    installedApps: string[];
    appCatalog: AppCatalogEntry[];
  }>;
  notifyWindowClosed(windowId: string): void;
  appendExternalConsoleLog(params: {
    appId: string;
    runId?: string;
    level: string;
    text: string;
    timestamp?: string;
  }): Promise<void>;

  handleSubdomainRequest(params: {
    appId: string;
    port: number;
    req: http.IncomingMessage;
    res: http.ServerResponse;
  }): Promise<void>;

  listAppsForHarness(rawArgs: Record<string, unknown>): unknown;
  listAppWindowsForHarness(rawArgs: Record<string, unknown>): Promise<unknown>;
  openAppWindowForHarness(rawArgs: Record<string, unknown>): Promise<unknown>;
  callAppToolForHarness(
    rawArgs: Record<string, unknown>,
    harnessLabel: string
  ): Promise<unknown>;
  closeAppWindowForHarness(rawArgs: Record<string, unknown>): Promise<unknown>;

  close(): Promise<void>;
}

const L2_SYSTEM_WINDOW_IDS = new Set(["agent-chat", "files", "settings"]);

export function createAppRuntime(options: AppRuntimeOptions): AppRuntime {
  const { objectRuntime, toolRuntime, sshRuntime } = options;
  const fontsDir = path.join(objectRuntime.assetsRoot, "fonts");

  let shellController: ShellWindowController | null = null;
  let unsubscribeAppsWatcher: (() => void) | null = null;
  let closed = false;

  const catalogMap = new Map<string, AppCatalogEntry>();
  let catalogCanonical = "";
  const streamTokens = new Map<string, StreamTokenEntry>();
  const activeStreamClosers = new Set<() => void>();
  const runConsoleFiles = new Map<string, string>();
  const pendingConsoleFiles = new Map<string, Promise<string | null>>();
  const latestRunIdByApp = new Map<string, string>();

  async function ensureConsoleFileForRun(
    appId: string,
    runId: string
  ): Promise<string | null> {
    const mapKey = `${appId}::${runId}`;
    const cached = runConsoleFiles.get(mapKey);
    if (cached) return cached;
    let pending = pendingConsoleFiles.get(mapKey);
    if (!pending) {
      pending = objectRuntime
        .createAppConsoleFile(appId, runId)
        .then((created) => {
          if (created) {
            runConsoleFiles.set(mapKey, created);
          }
          return created;
        })
        .finally(() => {
          pendingConsoleFiles.delete(mapKey);
        });
      pendingConsoleFiles.set(mapKey, pending);
    }
    return pending;
  }

  function closeAllActiveStreams(): void {
    for (const closeStream of Array.from(activeStreamClosers)) {
      closeStream();
    }
    activeStreamClosers.clear();
    runConsoleFiles.clear();
    pendingConsoleFiles.clear();
    latestRunIdByApp.clear();
  }

  function pipeTrackedStream(
    stream: NodeJS.ReadableStream,
    res: http.ServerResponse
  ): void {
    const closeNow = () => {
      activeStreamClosers.delete(closeNow);
      if ("destroy" in stream && typeof stream.destroy === "function") {
        stream.destroy();
      }
      if (!res.destroyed) {
        res.destroy();
      }
    };
    const untrackOnly = () => {
      activeStreamClosers.delete(closeNow);
    };
    activeStreamClosers.add(closeNow);
    stream.on("error", closeNow);
    stream.on("close", untrackOnly);
    stream.on("end", untrackOnly);
    res.on("close", () => {
      activeStreamClosers.delete(closeNow);
      if ("destroy" in stream && typeof stream.destroy === "function") {
        stream.destroy();
      }
    });
    stream.pipe(res);
  }

  async function reloadCatalog(emitChange: boolean): Promise<void> {
    const entries = await objectRuntime.scanAppCatalog();
    catalogMap.clear();
    for (const item of entries) {
      catalogMap.set(item.app_id, item);
    }
    const nextSnapshot = getCatalogSnapshot();
    const nextCanonical = JSON.stringify(nextSnapshot);
    if (nextCanonical === catalogCanonical) {
      return;
    }
    catalogCanonical = nextCanonical;
    if (emitChange && !closed) {
      options.onAppsChanged?.({
        installedApps: getInstalledAppIds(),
        appCatalog: nextSnapshot,
      });
    }
  }

  function getCatalogSnapshot(): AppCatalogEntry[] {
    return Array.from(catalogMap.values()).map((item) => ({
      ...item,
      title: { ...item.title },
      description: { ...item.description },
      file_extensions: [...item.file_extensions],
      tools: item.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { ...t.input_schema },
      })),
    }));
  }

  function getInstalledAppIds(): string[] {
    return Array.from(catalogMap.values())
      .filter((e) => e.installed)
      .map((e) => e.app_id)
      .sort();
  }

  function pickInstalledAppByExtension(ext: string): AppCatalogEntry | null {
    const cleanExt = ext.replace(/^\.+/, "").toLowerCase();
    if (!cleanExt) return null;
    const candidates = Array.from(catalogMap.values()).filter(
      (e) => e.installed && e.file_extensions.includes(cleanExt)
    );
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      if (a.is_official !== b.is_official) {
        return a.is_official ? -1 : 1;
      }
      const ta = a.installed_at_ms ?? Number.MAX_SAFE_INTEGER;
      const tb = b.installed_at_ms ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.app_id.localeCompare(b.app_id);
    });
    return candidates[0];
  }

  async function routeOpenWindowTarget(params: {
    requestedAppId?: string;
    target?: WindowTarget;
    requestedLocation?: AppWindowLocation;
    allowHeadless: boolean;
  }): Promise<{
    appId: string;
    target: WindowTarget | null;
    location: AppWindowLocation;
    fallbackNotice?: string;
  }> {
    const {
      requestedAppId,
      target,
      requestedLocation = "desktop",
      allowHeadless,
    } = params;

    let resolvedAppId = requestedAppId?.trim() || "";
    let resolvedTarget: WindowTarget | null = target ?? null;
    let fallbackNotice: string | undefined;

    if (target?.path) {
      const stat = await objectRuntime.toolStatPath(target.path);
      if (!resolvedAppId) {
        if (stat.is_directory) {
          resolvedAppId = "files";
        } else {
          const ext = path.extname(stat.name);
          const matched = pickInstalledAppByExtension(ext);
          if (matched) {
            resolvedAppId = matched.app_id;
          } else {
            const parentDir =
              stat.path.split("/").slice(0, -1).join("/") ||
              "workspaces/desktop";
            resolvedAppId = "files";
            resolvedTarget = {
              path: parentDir,
              params: {
                ...(target.params ?? {}),
                select_path: stat.path,
              },
            };
            fallbackNotice = "fallback_to_files";
          }
        }
      } else if (!L2_SYSTEM_WINDOW_IDS.has(resolvedAppId)) {
        const entry = catalogMap.get(resolvedAppId);
        if (!entry || !entry.installed) {
          const parentDir = stat.is_directory
            ? stat.path
            : stat.path.split("/").slice(0, -1).join("/") ||
              "workspaces/desktop";
          fallbackNotice = `uninstalled:${resolvedAppId}`;
          resolvedAppId = "files";
          resolvedTarget = {
            path: parentDir,
            params: {
              ...(target.params ?? {}),
              ...(stat.is_directory ? {} : { select_path: stat.path }),
            },
          };
        }
      }
    } else if (!resolvedAppId) {
      throw new ToolInvokeError(
        "InvalidArgs",
        "OpenAppWindow requires app_id or target.path"
      );
    }

    if (!L2_SYSTEM_WINDOW_IDS.has(resolvedAppId)) {
      const entry = catalogMap.get(resolvedAppId);
      if (!entry || !entry.installed) {
        throw new ToolInvokeError(
          "NotFound",
          `Crab App is not installed: ${resolvedAppId}`
        );
      }
    }

    let finalLocation: AppWindowLocation = requestedLocation;
    if (finalLocation === "headless") {
      if (!allowHeadless || L2_SYSTEM_WINDOW_IDS.has(resolvedAppId)) {
        finalLocation = "desktop";
      }
    } else if (finalLocation === "agent_right") {
      if (resolvedAppId === "agent-chat" || resolvedAppId === "settings") {
        finalLocation = "desktop";
      } else if (!L2_SYSTEM_WINDOW_IDS.has(resolvedAppId)) {
        const entry = catalogMap.get(resolvedAppId);
        if (entry && !entry.attachable) {
          finalLocation = "desktop";
        }
      }
    }

    return {
      appId: resolvedAppId,
      target: resolvedTarget,
      location: finalLocation,
      fallbackNotice,
    };
  }

  function createStreamUrl(params: {
    appId: string;
    windowId: string;
    relPath: string;
    isDirectory: boolean;
  }): { url: string; token: string; is_directory: boolean } {
    const now = Date.now();
    for (const [k, v] of streamTokens.entries()) {
      if (v.expiresAt <= now) {
        streamTokens.delete(k);
      }
    }

    const token = crypto.randomBytes(24).toString("base64url");
    streamTokens.set(token, {
      token,
      appId: params.appId,
      windowId: params.windowId,
      relPath: params.relPath,
      isDirectory: params.isDirectory,
      expiresAt: now + 2 * 60 * 60 * 1000,
    });
    const url = params.isDirectory ? `/stream/${token}/` : `/stream/${token}`;
    return {
      url,
      token,
      is_directory: params.isDirectory,
    };
  }

  toolRuntime.attachAppBridge({
    createStreamUrl,

    async setAppWindowState(params) {
      if (shellController) {
        await shellController.setWindowMeta({
          window_id: params.windowId,
          app_id: params.appId,
          title: params.title,
          target: params.target,
          close_guard: params.closeGuard,
        });
      }
      return { ok: true };
    },

    async openWindowFromApp(params) {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }
      const routed = await routeOpenWindowTarget({
        requestedAppId: params.appId,
        target: params.target,
        requestedLocation: params.location ?? "desktop",
        allowHeadless: false,
      });

      if (
        routed.target?.path &&
        !L2_SYSTEM_WINDOW_IDS.has(routed.appId)
      ) {
        await objectRuntime
          .recordRecentOpen(routed.appId, routed.target.path)
          .catch(() => undefined);
      }

      return shellController.openWindow({
        app_id: routed.appId,
        target: routed.target,
        location: routed.location,
        new_window: params.newWindow,
        fallback_notice: routed.fallbackNotice,
      });
    },

    async closeWindowFromApp(params) {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }
      return shellController.closeWindow({
        window_id: params.callerWindowId,
        force: params.force,
      });
    },

    async openVibeComment(params) {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }
      const running = await shellController.listWindows(params.appId);
      if (
        !running.some(
          (w) => w.window_id === params.windowId && w.app_id === params.appId
        )
      ) {
        throw new ToolInvokeError(
          "PermissionDenied",
          `Window "${params.windowId}" does not belong to app "${params.appId}"`
        );
      }
      await shellController.openVibeCommentPopup({
        window_id: params.windowId,
        app_id: params.appId,
        kind: params.kind,
        ...(params.sourcePath ? { source_path: params.sourcePath } : {}),
        target_summary: params.targetSummary,
        anchor_rect: params.anchorRect,
        ...(params.metadata ? { metadata: params.metadata } : {}),
      });
      return { ok: true };
    },

    async closeVibeComment(params) {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }
      const running = await shellController.listWindows(params.appId);
      if (
        !running.some(
          (w) => w.window_id === params.windowId && w.app_id === params.appId
        )
      ) {
        throw new ToolInvokeError(
          "PermissionDenied",
          `Window "${params.windowId}" does not belong to app "${params.appId}"`
        );
      }
      await shellController.closeVibeCommentPopup({
        window_id: params.windowId,
        app_id: params.appId,
      });
      return { ok: true };
    },
  });

  async function handleStreamHttpRequest(params: {
    appId: string;
    cspHeader: string;
    pathname: string;
    req: http.IncomingMessage;
    res: http.ServerResponse;
  }): Promise<void> {
    const { appId, cspHeader, pathname, req, res } = params;

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range, Content-Type",
        "Access-Control-Expose-Headers":
          "Accept-Ranges, Content-Range, Content-Length",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end();
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Method Not Allowed");
      return;
    }

    const tail = pathname.slice("/stream/".length);
    const slashIdx = tail.indexOf("/");
    const token = slashIdx >= 0 ? tail.slice(0, slashIdx) : tail;
    const subPath = slashIdx >= 0 ? tail.slice(slashIdx + 1) : undefined;

    const entry = token ? streamTokens.get(token) : undefined;
    if (!entry || entry.expiresAt <= Date.now() || entry.appId !== appId) {
      if (entry && entry.expiresAt <= Date.now()) {
        streamTokens.delete(token);
      }
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Forbidden: invalid or expired stream token");
      return;
    }

    if (!entry.isDirectory && subPath !== undefined && subPath !== "") {
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Not Found");
      return;
    }

    if (entry.isDirectory && (!subPath || subPath.endsWith("/"))) {
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Not Found");
      return;
    }

    let prepared;
    try {
      prepared = await objectRuntime.prepareStreamTarget(
        entry.relPath,
        entry.isDirectory ? subPath : undefined
      );
    } catch (err) {
      const isFenceErr =
        err instanceof PathOutOfBoundsError ||
        (err instanceof Error && err.name === "PathOutOfBounds");
      res.writeHead(isFenceErr ? 403 : 404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end(isFenceErr ? "Forbidden: stream path out of bounds" : "Not Found");
      return;
    }

    const mimeType = resolveMimeType(prepared.ext);
    const commonHeaders: Record<string, string | number> = {
      "Content-Type": mimeType,
      "Accept-Ranges": "bytes",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers":
        "Accept-Ranges, Content-Range, Content-Length",
      "Cache-Control": "no-store",
      "Content-Security-Policy": cspHeader,
      "X-Content-Type-Options": "nosniff",
    };

    const rangeHeader =
      typeof req.headers.range === "string" ? req.headers.range : "";
    if (rangeHeader) {
      const parsedRange = parseHttpByteRange(rangeHeader, prepared.size);
      if (parsedRange === "unsatisfiable") {
        res.writeHead(416, {
          ...commonHeaders,
          "Content-Range": `bytes */${prepared.size}`,
        });
        res.end();
        return;
      }
      if (parsedRange) {
        const chunkLen = parsedRange.end - parsedRange.start + 1;
        res.writeHead(206, {
          ...commonHeaders,
          "Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${prepared.size}`,
          "Content-Length": chunkLen,
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        const stream = prepared.createStream(parsedRange);
        pipeTrackedStream(stream, res);
        return;
      }
    }

    res.writeHead(200, {
      ...commonHeaders,
      "Content-Length": prepared.size,
    });
    if (req.method === "HEAD" || prepared.size === 0) {
      res.end();
      return;
    }
    const stream = prepared.createStream();
    pipeTrackedStream(stream, res);
  }

  return {
    async init(): Promise<void> {
      await reloadCatalog(false);
      unsubscribeAppsWatcher = objectRuntime.onAppsDirChanged(() => {
        void reloadCatalog(true);
      });
    },

    attachShellController(controller: ShellWindowController): void {
      shellController = controller;
    },

    async reloadCatalogNow(): Promise<void> {
      await reloadCatalog(false);
    },

    closeActiveStreams(): void {
      closeAllActiveStreams();
    },

    listCatalog(): AppCatalogEntry[] {
      return getCatalogSnapshot();
    },

    listInstalledAppIds(): string[] {
      return getInstalledAppIds();
    },

    getCatalogEntry(appId: string): AppCatalogEntry | undefined {
      const hit = catalogMap.get(appId);
      return hit
        ? {
            ...hit,
            title: { ...hit.title },
            description: { ...hit.description },
            file_extensions: [...hit.file_extensions],
            tools: hit.tools.map((t) => ({ ...t })),
          }
        : undefined;
    },

    async uninstallApp(appId: string) {
      if (!isValidCrabAppId(appId)) {
        throw new ToolInvokeError(
          "InvalidArgs",
          `Cannot uninstall system built-in window: ${appId}`
        );
      }
      const existing = catalogMap.get(appId);
      const locale = objectRuntime.getPreference().locale;
      const appTitle = existing
        ? existing.title[locale]
        : appId;

      if (shellController) {
        await shellController.closeAllForApp(appId).catch(() => undefined);
      }
      sshRuntime?.closeByApp(appId);

      for (const [tok, entry] of Array.from(streamTokens.entries())) {
        if (entry.appId === appId) {
          streamTokens.delete(tok);
        }
      }

      await objectRuntime.uninstallApp(appId);
      await reloadCatalog(true);

      const notif = await objectRuntime.createNotification({
        sender_app_id: "settings",
        target_app_id: "settings",
        title:
          locale === "en-US"
            ? `Uninstalled "${appTitle}"`
            : `已卸载「${appTitle}」`,
        detail:
          locale === "en-US"
            ? "App windows, permissions, and shortcuts were cleaned up."
            : "已关闭关联运行实例并清理权限记录与桌面快捷方式。",
        target: {
          params: {
            section: "apps",
            app_id: appId,
          },
        },
      });
      const notifications = await objectRuntime.listNotifications();
      options.onNotificationsPushed?.({ notification: notif, notifications });

      return {
        installedApps: getInstalledAppIds(),
        appCatalog: getCatalogSnapshot(),
      };
    },

    async reinstallApp(appId: string) {
      await objectRuntime.reinstallOfficialApp(appId);
      await reloadCatalog(true);

      const entry = catalogMap.get(appId);
      const locale = objectRuntime.getPreference().locale;
      const appTitle = entry ? entry.title[locale] : appId;

      const notif = await objectRuntime.createNotification({
        sender_app_id: "settings",
        target_app_id: "settings",
        title:
          locale === "en-US"
            ? `Reinstalled "${appTitle}"`
            : `已重新安装「${appTitle}」`,
        detail:
          locale === "en-US"
            ? "Default desktop workspace permission has been restored."
            : "已从内置资源恢复应用包与默认桌面目录权限。",
        target: {
          params: {
            section: "apps",
            app_id: appId,
          },
        },
      });
      const notifications = await objectRuntime.listNotifications();
      options.onNotificationsPushed?.({ notification: notif, notifications });

      return {
        installedApps: getInstalledAppIds(),
        appCatalog: getCatalogSnapshot(),
      };
    },

    notifyWindowClosed(windowId: string): void {
      toolRuntime.clearWindowSessionGrants(windowId);
      sshRuntime?.closeByWindow(windowId);
      for (const [tok, entry] of Array.from(streamTokens.entries())) {
        if (entry.windowId === windowId) {
          streamTokens.delete(tok);
        }
      }
    },

    async handleSubdomainRequest(params): Promise<void> {
      const { appId, port, req, res } = params;
      const cspHeader = buildAppCspHeader(port, appId);
      const expectedOrigin = `http://${appId}.localhost:${port}`;

      const appEntry = catalogMap.get(appId);
      if (!appEntry || !appEntry.installed) {
        res.writeHead(404, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Not Found: app is not installed");
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(req.url ?? "/", expectedOrigin);
      } catch {
        res.writeHead(400, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Bad Request");
        return;
      }

      let pathname: string;
      try {
        pathname = decodeURIComponent(parsedUrl.pathname);
      } catch {
        res.writeHead(400, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Bad Request");
        return;
      }

      if (pathname.startsWith("/stream/")) {
        await handleStreamHttpRequest({
          appId,
          cspHeader,
          pathname,
          req,
          res,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/invoke") {
        if (req.headers.origin !== expectedOrigin) {
          const out = Buffer.from(
            JSON.stringify({
              ok: false,
              error: {
                code: "PermissionDenied",
                message: "Forbidden: cross-origin /invoke rejected",
              },
            }),
            "utf8"
          );
          res.writeHead(403, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": out.byteLength,
            "Cache-Control": "no-store",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end(out);
          return;
        }

        const bodyRes = await readJsonBodyWithLimit(req, 32 * 1024 * 1024);
        if (!bodyRes.ok) {
          const out = Buffer.from(
            JSON.stringify({
              ok: false,
              error: { code: bodyRes.code, message: bodyRes.message },
            }),
            "utf8"
          );
          res.writeHead(bodyRes.status, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": out.byteLength,
            "Cache-Control": "no-store",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end(out);
          return;
        }

        const rawPayload =
          bodyRes.data && typeof bodyRes.data === "object"
            ? (bodyRes.data as { tool_name?: unknown; args?: unknown })
            : {};
        const toolName =
          typeof rawPayload.tool_name === "string" ? rawPayload.tool_name : "";
        const windowIdHeader = req.headers["x-crabui-window-id"];
        const windowId =
          typeof windowIdHeader === "string" && windowIdHeader.trim()
            ? windowIdHeader.trim()
            : "win-standalone";
        const runIdHeader = req.headers["x-crabui-run-id"];
        const runId =
          typeof runIdHeader === "string" && runIdHeader.trim()
            ? runIdHeader.trim()
            : undefined;

        if (!toolName) {
          const out = Buffer.from(
            JSON.stringify({
              ok: false,
              error: {
                code: "InvalidArgs",
                message: "tool_name must be a non-empty string",
              },
            }),
            "utf8"
          );
          res.writeHead(400, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": out.byteLength,
            "Cache-Control": "no-store",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end(out);
          return;
        }

        try {
          const result = await toolRuntime.invokeFromApp({
            appId,
            windowId,
            runId,
            toolName,
            args: rawPayload.args ?? {},
          });
          const out = Buffer.from(
            JSON.stringify({ ok: true, result }),
            "utf8"
          );
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": out.byteLength,
            "Cache-Control": "no-store",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end(out);
        } catch (err) {
          const toolErr = normalizeToToolError(err);
          const status =
            toolErr.code === "PermissionDenied" ||
            toolErr.code === "PathOutOfBounds"
              ? 403
              : toolErr.code === "NotFound" || toolErr.code === "UnknownTool"
                ? 404
                : toolErr.code === "Timeout"
                  ? 504
                  : 400;
          const out = Buffer.from(
            JSON.stringify({
              ok: false,
              error: {
                code: toolErr.code,
                message: toolErr.message,
              },
            }),
            "utf8"
          );
          res.writeHead(status, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": out.byteLength,
            "Cache-Control": "no-store",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end(out);
        }
        return;
      }

      if (req.method === "POST" && pathname === "/console") {
        if (req.headers.origin !== expectedOrigin) {
          res.writeHead(403, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Forbidden: Origin mismatch");
          return;
        }

        const bodyRes = await readJsonBodyWithLimit(req, 512 * 1024);
        if (!bodyRes.ok) {
          res.writeHead(bodyRes.status, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end(bodyRes.message);
          return;
        }

        const payload =
          bodyRes.data && typeof bodyRes.data === "object"
            ? (bodyRes.data as {
                run_id?: unknown;
                lines?: Array<{
                  level?: unknown;
                  text?: unknown;
                  timestamp?: unknown;
                }>;
              })
            : {};
        const runId =
          typeof payload.run_id === "string" && payload.run_id.trim()
            ? payload.run_id.trim()
            : "run-default";
        const lines = Array.isArray(payload.lines) ? payload.lines : [];

        if (lines.length > 0) {
          latestRunIdByApp.set(appId, runId);
          const consoleFile = await ensureConsoleFileForRun(appId, runId);
          if (consoleFile) {
            const formatted = lines
              .map((line) => {
                const ts =
                  typeof line.timestamp === "string" && line.timestamp
                    ? line.timestamp
                    : new Date().toISOString();
                const lvl =
                  typeof line.level === "string"
                    ? line.level.toUpperCase()
                    : "LOG";
                const txt =
                  typeof line.text === "string"
                    ? line.text
                    : String(line.text ?? "");
                return `[${ts}] [${lvl}] ${txt}\n`;
              })
              .join("");
            await objectRuntime
              .appendAppConsoleLines(appId, consoleFile, formatted)
              .catch(() => undefined);
          }
        }

        const out = Buffer.from(JSON.stringify({ ok: true }), "utf8");
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": out.byteLength,
          "Cache-Control": "no-store",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(out);
        return;
      }

      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Method Not Allowed");
        return;
      }

      if (
        req.headers.origin &&
        req.headers.origin !== expectedOrigin &&
        req.headers.origin !== "null"
      ) {
        res.writeHead(403, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Forbidden: cross-origin asset request rejected");
        return;
      }

      if (pathname === "/crabui-sdk.js") {
        const sdkJs = await objectRuntime.readBundledSdkJs();
        if (!sdkJs) {
          res.writeHead(404, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end("SDK bundle not found");
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Content-Length": sdkJs.byteLength,
          "Cache-Control": "no-store",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : sdkJs);
        return;
      }

      if (pathname.startsWith("/crabui-fonts/")) {
        const fontRel = pathname.slice("/crabui-fonts/".length);
        const hit = await readStaticFileWithinRoot(fontsDir, fontRel);
        if (!hit) {
          if (fontRel === "fonts.css") {
            res.writeHead(200, {
              "Content-Type": "text/css; charset=utf-8",
              "Access-Control-Allow-Origin": "*",
              "Content-Security-Policy": cspHeader,
              "X-Content-Type-Options": "nosniff",
            });
            res.end("");
            return;
          }
          res.writeHead(404, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Security-Policy": cspHeader,
            "X-Content-Type-Options": "nosniff",
          });
          res.end("Not Found");
          return;
        }
        res.writeHead(200, {
          "Content-Type": resolveMimeType(fontRel),
          "Content-Length": hit.content.byteLength,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=31536000, immutable",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : hit.content);
        return;
      }

      const isIndexHtml = pathname === "/" || pathname === "/index.html";
      const distRel = isIndexHtml ? "index.html" : pathname;
      const distHit = await objectRuntime.readAppDistFile(appId, distRel);

      if (!distHit) {
        res.writeHead(404, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Not Found");
        return;
      }

      if (!isIndexHtml) {
        res.writeHead(200, {
          "Content-Type": resolveMimeType(distRel),
          "Content-Length": distHit.content.byteLength,
          "Cache-Control": "no-cache",
          "Content-Security-Policy": cspHeader,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : distHit.content);
        return;
      }

      const windowId = parsedUrl.searchParams.get("win") || "win-standalone";
      const requestedRunId = parsedUrl.searchParams.get("run")?.trim() || "";
      const runId =
        requestedRunId && /^[a-zA-Z0-9_-]{3,80}$/.test(requestedRunId)
          ? requestedRunId
          : `run-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
      sshRuntime?.notifyWindowRun(appId, windowId, runId);
      latestRunIdByApp.set(appId, runId);
      await ensureConsoleFileForRun(appId, runId);

      let initialTarget: WindowTarget | null = null;
      const rawTarget = parsedUrl.searchParams.get("target");
      if (rawTarget) {
        try {
          const candidate: unknown = JSON.parse(rawTarget);
          if (candidate && typeof candidate === "object") {
            initialTarget = candidate as WindowTarget;
          }
        } catch {
          initialTarget = { path: rawTarget };
        }
      }

      const pref = objectRuntime.getPreference();
      const rawVibe = parsedUrl.searchParams.get("vibe");
      const vibeMode =
        rawVibe !== null
          ? rawVibe === "1" || rawVibe === "true"
          : Boolean(
              initialTarget?.path &&
                appEntry.vibe?.supported &&
                pref.default_vibe_apps[appId]
            );

      const injectedHtml = injectLaunchContextIntoAppHtml(
        distHit.content.toString("utf8"),
        {
          app_id: appId,
          window_id: windowId,
          run_id: runId,
          shell_origin: `http://127.0.0.1:${port}`,
          app_data_dir: `apps/${appId}/data`,
          target: initialTarget,
          vibe_mode: vibeMode,
          env: {
            theme: pref.theme,
            locale: pref.locale,
            font_family:
              FONT_FAMILY_BY_PRESET[pref.font_preset_id] ??
              FONT_FAMILY_BY_PRESET["modern-sans"],
            volume: pref.volume,
          },
        }
      );

      const outBuf = Buffer.from(injectedHtml, "utf8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": outBuf.byteLength,
        "Cache-Control": "no-store",
        "Content-Security-Policy": cspHeader,
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : outBuf);
    },

    listAppsForHarness(rawArgs: Record<string, unknown>): unknown {
      const requestedAppId =
        typeof rawArgs.app_id === "string" && rawArgs.app_id.trim()
          ? rawArgs.app_id.trim()
          : undefined;

      if (requestedAppId) {
        const entry = catalogMap.get(requestedAppId);
        if (!entry || !entry.installed) {
          throw new ToolInvokeError(
            "NotFound",
            `Installed Crab App not found: ${requestedAppId}`
          );
        }
        return {
          app: {
            app_id: entry.app_id,
            is_official: entry.is_official,
            version: entry.version,
            title: entry.title,
            description: entry.description,
            attachable: entry.attachable,
            multi_window: entry.multi_window,
            file_extensions: entry.file_extensions,
            vibe: entry.vibe,
            help: entry.help,
            tools: entry.tools,
          },
        };
      }

      const apps = Array.from(catalogMap.values())
        .filter((e) => e.installed)
        .map((e) => ({
          app_id: e.app_id,
          is_official: e.is_official,
          version: e.version,
          title: e.title,
          description: e.description,
          attachable: e.attachable,
          multi_window: e.multi_window,
          file_extensions: e.file_extensions,
          vibe_supported: Boolean(e.vibe?.supported),
          tool_names: e.tools.map((t) => t.name),
        }));

      return { apps };
    },

    async listAppWindowsForHarness(
      rawArgs: Record<string, unknown>
    ): Promise<unknown> {
      if (!shellController) {
        return { windows: [] };
      }
      const filterAppId =
        typeof rawArgs.app_id === "string" && rawArgs.app_id.trim()
          ? rawArgs.app_id.trim()
          : undefined;
      const windows = await shellController.listWindows(filterAppId);
      return { windows };
    },

    async openAppWindowForHarness(
      rawArgs: Record<string, unknown>
    ): Promise<unknown> {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }

      const windowId =
        typeof rawArgs.window_id === "string" && rawArgs.window_id.trim()
          ? rawArgs.window_id.trim()
          : undefined;
      const appId =
        typeof rawArgs.app_id === "string" && rawArgs.app_id.trim()
          ? rawArgs.app_id.trim()
          : undefined;
      const rawLocation = rawArgs.location;
      if (
        rawLocation !== undefined &&
        rawLocation !== "desktop" &&
        rawLocation !== "agent_right" &&
        rawLocation !== "headless"
      ) {
        throw new ToolInvokeError(
          "InvalidArgs",
          "location must be 'desktop', 'agent_right', or 'headless'"
        );
      }
      const requestedLocation: AppWindowLocation =
        (rawLocation as AppWindowLocation | undefined) ?? "desktop";
      const newWindow =
        typeof rawArgs.new_window === "boolean"
          ? rawArgs.new_window
          : undefined;
      const reload =
        typeof rawArgs.reload === "boolean" ? rawArgs.reload : undefined;

      let normalizedTarget: WindowTarget | undefined;
      if (rawArgs.target !== undefined && rawArgs.target !== null) {
        if (typeof rawArgs.target !== "object" || Array.isArray(rawArgs.target)) {
          throw new ToolInvokeError("InvalidArgs", "target must be an object");
        }
        const tObj = rawArgs.target as {
          path?: unknown;
          params?: unknown;
        };
        let relPath: string | undefined;
        if (tObj.path !== undefined) {
          if (typeof tObj.path !== "string" || !tObj.path) {
            throw new ToolInvokeError(
              "PathOutOfBounds",
              "Harness target.path must be an existing host absolute path"
            );
          }
          const resolved =
            await objectRuntime.resolveHostPathToWorkspaceRelPath(tObj.path);
          relPath = resolved.relPath;
        }
        const paramsObj =
          tObj.params &&
          typeof tObj.params === "object" &&
          !Array.isArray(tObj.params)
            ? (tObj.params as Record<string, unknown>)
            : undefined;
        if (relPath || paramsObj) {
          normalizedTarget = {
            ...(relPath ? { path: relPath } : {}),
            ...(paramsObj ? { params: paramsObj } : {}),
          };
        }
      }

      if (windowId && !appId && !normalizedTarget?.path) {
        const running = await shellController.listWindows();
        const hit = running.find((w) => w.window_id === windowId);
        if (!hit) {
          throw new ToolInvokeError(
            "NotFound",
            `Running window not found: ${windowId}`
          );
        }
        return shellController.openWindow({
          window_id: windowId,
          app_id: hit.app_id,
          target: normalizedTarget,
          location: rawLocation ? requestedLocation : hit.location,
          reload,
        });
      }

      const routed = await routeOpenWindowTarget({
        requestedAppId: appId,
        target: normalizedTarget,
        requestedLocation,
        allowHeadless: true,
      });

      if (
        routed.target?.path &&
        !L2_SYSTEM_WINDOW_IDS.has(routed.appId)
      ) {
        await objectRuntime
          .recordRecentOpen(routed.appId, routed.target.path)
          .catch(() => undefined);
      }

      return shellController.openWindow({
        window_id: windowId,
        app_id: routed.appId,
        target: routed.target,
        location: routed.location,
        new_window: newWindow,
        reload,
        fallback_notice: routed.fallbackNotice,
      });
    },

    async callAppToolForHarness(
      rawArgs: Record<string, unknown>,
      harnessLabel: string
    ): Promise<unknown> {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }
      const windowId =
        typeof rawArgs.window_id === "string" ? rawArgs.window_id.trim() : "";
      const toolName =
        typeof rawArgs.tool_name === "string" ? rawArgs.tool_name.trim() : "";
      if (!windowId || !toolName) {
        throw new ToolInvokeError(
          "InvalidArgs",
          "CallAppTool requires non-empty window_id and tool_name"
        );
      }

      let timeoutMs = 60_000;
      if (rawArgs.timeout_seconds !== undefined) {
        if (
          typeof rawArgs.timeout_seconds !== "number" ||
          !Number.isFinite(rawArgs.timeout_seconds) ||
          rawArgs.timeout_seconds <= 0 ||
          rawArgs.timeout_seconds > 600
        ) {
          throw new ToolInvokeError(
            "InvalidArgs",
            "timeout_seconds must be between 0 (exclusive) and 600"
          );
        }
        timeoutMs = Math.round(rawArgs.timeout_seconds * 1000);
      }

      const toolArgs =
        rawArgs.args &&
        typeof rawArgs.args === "object" &&
        !Array.isArray(rawArgs.args)
          ? (rawArgs.args as Record<string, unknown>)
          : {};

      const response = await shellController.callWindowTool({
        window_id: windowId,
        tool_name: toolName,
        args: toolArgs,
        timeout_ms: timeoutMs,
        harness_label: harnessLabel,
      });
      return response;
    },

    async closeAppWindowForHarness(
      rawArgs: Record<string, unknown>
    ): Promise<unknown> {
      if (!shellController) {
        throw new ToolInvokeError("RemoteError", "L2 Shell is not connected");
      }
      const windowId =
        typeof rawArgs.window_id === "string" ? rawArgs.window_id.trim() : "";
      if (!windowId) {
        throw new ToolInvokeError(
          "InvalidArgs",
          "CloseAppWindow requires a non-empty window_id"
        );
      }
      const force = Boolean(rawArgs.force);
      return shellController.closeWindow({
        window_id: windowId,
        force,
      });
    },

    async appendExternalConsoleLog(params): Promise<void> {
      if (closed || !isValidCrabAppId(params.appId)) return;
      const entry = catalogMap.get(params.appId);
      if (!entry || !entry.installed) return;

      const resolvedRunId =
        (typeof params.runId === "string" && params.runId.trim()) ||
        latestRunIdByApp.get(params.appId) ||
        "cdp-runtime";
      const consoleFile = await ensureConsoleFileForRun(
        params.appId,
        resolvedRunId
      );
      if (!consoleFile) return;

      const ts =
        typeof params.timestamp === "string" && params.timestamp
          ? params.timestamp
          : new Date().toISOString();
      const lvl = (params.level || "LOG").toUpperCase();
      const formatted = `[${ts}] [${lvl}] ${params.text}\n`;
      await objectRuntime
        .appendAppConsoleLines(params.appId, consoleFile, formatted)
        .catch(() => undefined);
    },

    async close(): Promise<void> {
      closed = true;
      if (unsubscribeAppsWatcher) {
        unsubscribeAppsWatcher();
        unsubscribeAppsWatcher = null;
      }
      closeAllActiveStreams();
      streamTokens.clear();
    },
  };
}
