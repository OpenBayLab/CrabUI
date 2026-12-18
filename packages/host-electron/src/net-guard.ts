import type { AppConsoleLogEntry } from "@crabui/l1";

const APP_SUBDOMAIN_HOST_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.localhost$/;
const RESERVED_L2_SUBDOMAINS = new Set(["agent-chat", "files", "settings"]);

function isAllowedHttpOrWsUrl(rawUrl: string, port: number): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "ws:" &&
    parsed.protocol !== "wss:"
  ) {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  const effectivePort = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:" || parsed.protocol === "wss:"
      ? 443
      : 80;
  if (effectivePort !== port) {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "127.0.0.1") {
    return true;
  }

  return APP_SUBDOMAIN_HOST_RE.test(host);
}

export function isAllowedElectronRequestUrl(
  rawUrl: string,
  port: number
): boolean {
  if (
    typeof rawUrl !== "string" ||
    !rawUrl ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65535
  ) {
    return false;
  }

  if (rawUrl === "about:blank" || rawUrl === "about:srcdoc") {
    return true;
  }

  if (rawUrl.startsWith("data:") || rawUrl.startsWith("devtools://")) {
    return true;
  }

  if (rawUrl.startsWith("blob:")) {
    // 禁网沙箱 <iframe srcdoc sandbox="allow-scripts"> 内创建的 Blob URL 源为不透明 "null"
    const inner = rawUrl.slice("blob:".length);
    if (inner === "null" || inner.startsWith("null/")) {
      return true;
    }
    return isAllowedHttpOrWsUrl(inner, port);
  }

  return isAllowedHttpOrWsUrl(rawUrl, port);
}

export function extractCrabAppContextFromUrl(
  rawUrl: string,
  port: number
): { appId: string; runId?: string } | null {
  if (
    typeof rawUrl !== "string" ||
    !rawUrl ||
    !Number.isInteger(port) ||
    port <= 0 ||
    port > 65535
  ) {
    return null;
  }

  const candidate = rawUrl.startsWith("blob:")
    ? rawUrl.slice("blob:".length)
    : rawUrl;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== "http:" &&
    parsed.protocol !== "https:" &&
    parsed.protocol !== "ws:" &&
    parsed.protocol !== "wss:"
  ) {
    return null;
  }

  const effectivePort = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === "https:" || parsed.protocol === "wss:"
      ? 443
      : 80;
  if (effectivePort !== port) {
    return null;
  }

  const match = APP_SUBDOMAIN_HOST_RE.exec(parsed.hostname.toLowerCase());
  if (!match) {
    return null;
  }

  const appId = match[1];
  if (RESERVED_L2_SUBDOMAINS.has(appId)) {
    return null;
  }

  const rawRun = parsed.searchParams.get("run")?.trim();
  return {
    appId,
    ...(rawRun ? { runId: rawRun } : {}),
  };
}

export interface GuardableSession {
  webRequest: {
    onBeforeRequest(
      listener: (
        details: { url: string },
        callback: (response: { cancel?: boolean }) => void
      ) => void
    ): void;
  };
}

export interface GuardableDebugger {
  isAttached(): boolean;
  attach(protocolVersion?: string): void;
  detach(): void;
  sendCommand(
    method: string,
    commandParams?: Record<string, unknown>,
    sessionId?: string
  ): Promise<unknown>;
  on(
    event: "message",
    listener: (
      event: unknown,
      method: string,
      params: Record<string, unknown>,
      sessionId: string
    ) => void
  ): unknown;
  removeListener?(
    event: "message",
    listener: (
      event: unknown,
      method: string,
      params: Record<string, unknown>,
      sessionId: string
    ) => void
  ): unknown;
}

export interface GuardableWebContents {
  readonly debugger: GuardableDebugger;
  isDestroyed?(): boolean;
}

interface CdpRemoteObject {
  type?: string;
  value?: unknown;
  description?: string;
}

interface CdpCallFrame {
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
  functionName?: string;
}

function formatCdpRemoteArg(arg: CdpRemoteObject): string {
  if (typeof arg.value === "string") return arg.value;
  if (
    typeof arg.value === "number" ||
    typeof arg.value === "boolean" ||
    arg.value === null
  ) {
    return String(arg.value);
  }
  if (typeof arg.description === "string" && arg.description) {
    return arg.description;
  }
  if (arg.value !== undefined) {
    try {
      return JSON.stringify(arg.value);
    } catch {
      return String(arg.value);
    }
  }
  return arg.type ?? "undefined";
}

function findAppContextInFrames(
  frames: CdpCallFrame[] | undefined,
  port: number
): { appId: string; runId?: string } | null {
  if (!Array.isArray(frames)) return null;
  for (const frame of frames) {
    if (typeof frame.url === "string" && frame.url) {
      const ctx = extractCrabAppContextFromUrl(frame.url, port);
      if (ctx) return ctx;
    }
  }
  return null;
}

function toIsoTimestamp(cdpTimestampMsOrSec: unknown): string {
  if (typeof cdpTimestampMsOrSec === "number" && Number.isFinite(cdpTimestampMsOrSec)) {
    const ms =
      cdpTimestampMsOrSec < 1e11
        ? Math.round(cdpTimestampMsOrSec * 1000)
        : Math.round(cdpTimestampMsOrSec);
    if (ms > 0) {
      return new Date(ms).toISOString();
    }
  }
  return new Date().toISOString();
}

export function installElectronNetGuard(
  session: GuardableSession,
  webContents: GuardableWebContents | null | undefined,
  port: number,
  onAppConsoleLog?: (entry: AppConsoleLogEntry) => void | Promise<void>
): () => void {
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedElectronRequestUrl(details.url, port) });
  });

  if (!webContents || !onAppConsoleLog) {
    return () => undefined;
  }

  const dbg = webContents.debugger;
  const workerTargetsBySession = new Map<
    string,
    { appId: string; runId?: string }
  >();

  const onCdpMessage = (
    _event: unknown,
    method: string,
    params: Record<string, unknown>,
    sessionId: string
  ) => {
    if (method === "Target.attachedToTarget") {
      const attachedSessionId =
        typeof params.sessionId === "string" ? params.sessionId : "";
      const targetInfo =
        params.targetInfo && typeof params.targetInfo === "object"
          ? (params.targetInfo as { type?: string; url?: string })
          : {};
      const targetType = targetInfo.type ?? "";
      const isWorkerTarget =
        targetType === "worker" ||
        targetType === "shared_worker" ||
        targetType === "service_worker";
      if (attachedSessionId && isWorkerTarget) {
        const ctx =
          typeof targetInfo.url === "string"
            ? extractCrabAppContextFromUrl(targetInfo.url, port)
            : null;
        if (ctx) {
          workerTargetsBySession.set(attachedSessionId, ctx);
        }
        void dbg
          .sendCommand("Runtime.enable", {}, attachedSessionId)
          .catch(() => undefined);
        void dbg
          .sendCommand("Log.enable", {}, attachedSessionId)
          .catch(() => undefined);
      }
      return;
    }

    if (method === "Target.detachedFromTarget") {
      const detachedSessionId =
        typeof params.sessionId === "string" ? params.sessionId : "";
      if (detachedSessionId) {
        workerTargetsBySession.delete(detachedSessionId);
      }
      return;
    }

    if (method === "Runtime.consoleAPICalled") {
      // 主文档 iframe 的 console.* 已由页面内 @crabui/sdk 上报，CDP 仅补充采集独立 Worker 会话输出以避免双写重复
      const workerCtx = sessionId
        ? workerTargetsBySession.get(sessionId) ??
          findAppContextInFrames(
            (params.stackTrace as { callFrames?: CdpCallFrame[] } | undefined)
              ?.callFrames,
            port
          )
        : null;
      if (!workerCtx) return;

      const rawArgs = Array.isArray(params.args)
        ? (params.args as CdpRemoteObject[])
        : [];
      const text = rawArgs.map(formatCdpRemoteArg).join(" ").trim();
      if (!text) return;

      const level =
        typeof params.type === "string" && params.type ? params.type : "log";
      void Promise.resolve(
        onAppConsoleLog({
          appId: workerCtx.appId,
          runId: workerCtx.runId,
          level,
          text: `[worker] ${text}`,
          timestamp: toIsoTimestamp(params.timestamp),
        })
      ).catch(() => undefined);
      return;
    }

    if (method === "Runtime.exceptionThrown") {
      const details =
        params.exceptionDetails && typeof params.exceptionDetails === "object"
          ? (params.exceptionDetails as {
              text?: string;
              url?: string;
              lineNumber?: number;
              columnNumber?: number;
              exception?: CdpRemoteObject;
              stackTrace?: { callFrames?: CdpCallFrame[] };
            })
          : {};
      const workerCtx = sessionId
        ? workerTargetsBySession.get(sessionId) ?? null
        : null;
      const urlCtx =
        workerCtx ??
        (typeof details.url === "string"
          ? extractCrabAppContextFromUrl(details.url, port)
          : null) ??
        findAppContextInFrames(details.stackTrace?.callFrames, port);
      if (!urlCtx) return;

      const desc =
        (details.exception && formatCdpRemoteArg(details.exception)) ||
        details.text ||
        "Uncaught exception";
      const prefix = workerCtx ? "[worker-exception] " : "[cdp-exception] ";
      void Promise.resolve(
        onAppConsoleLog({
          appId: urlCtx.appId,
          runId: urlCtx.runId,
          level: "error",
          text: `${prefix}${desc}`,
          timestamp: toIsoTimestamp(params.timestamp),
        })
      ).catch(() => undefined);
      return;
    }

    if (method === "Log.entryAdded") {
      const entry =
        params.entry && typeof params.entry === "object"
          ? (params.entry as {
              source?: string;
              level?: string;
              text?: string;
              url?: string;
              timestamp?: number;
            })
          : {};
      const workerCtx = sessionId
        ? workerTargetsBySession.get(sessionId) ?? null
        : null;
      const appCtx =
        workerCtx ??
        (typeof entry.url === "string"
          ? extractCrabAppContextFromUrl(entry.url, port)
          : null);
      if (!appCtx) return;

      const text = typeof entry.text === "string" ? entry.text.trim() : "";
      if (!text) return;
      const sourceTag =
        typeof entry.source === "string" && entry.source
          ? `[cdp-${entry.source}] `
          : "[cdp-log] ";
      void Promise.resolve(
        onAppConsoleLog({
          appId: appCtx.appId,
          runId: appCtx.runId,
          level:
            typeof entry.level === "string" && entry.level
              ? entry.level
              : "error",
          text: `${sourceTag}${text}`,
          timestamp: toIsoTimestamp(entry.timestamp),
        })
      ).catch(() => undefined);
    }
  };

  try {
    if (!dbg.isAttached()) {
      dbg.attach("1.3");
    }
    dbg.on("message", onCdpMessage);
    void dbg.sendCommand("Runtime.enable").catch(() => undefined);
    void dbg.sendCommand("Log.enable").catch(() => undefined);
    void dbg
      .sendCommand("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      })
      .catch(() => undefined);
  } catch {
    return () => undefined;
  }

  return () => {
    workerTargetsBySession.clear();
    dbg.removeListener?.("message", onCdpMessage);
    try {
      if (!webContents.isDestroyed?.() && dbg.isAttached()) {
        dbg.detach();
      }
    } catch {
      // debugger already detached
    }
  };
}
