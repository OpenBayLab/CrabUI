export type InvokeErrorCode =
  | "UnknownTool"
  | "InvalidArgs"
  | "PermissionDenied"
  | "PathOutOfBounds"
  | "NotFound"
  | "AlreadyExists"
  | "Timeout"
  | "RemoteError"
  | "AppExecutionError"
  | "InvokeNetworkError";

export interface InvokeError extends Error {
  code: InvokeErrorCode;
}

export interface CrabSystemEnv {
  theme: "light" | "dark";
  locale: "zh-CN" | "en-US";
  font_family: string;
  volume: number;
}

export interface WindowTarget {
  path?: string;
  params?: Record<string, unknown>;
}

export interface VibeAnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VibeCommentPayload {
  kind:
    | "text"
    | "pdf-text"
    | "image-region"
    | "dom-element"
    | "doc-block"
    | "slide-element"
    | "sheet-cell"
    | "canvas-node"
    | "mesh-part"
    | "rig-joint"
    | "anim-range"
    | "video-frame"
    | "video-range"
    | "audio-range"
    | (string & {});
  source_path?: string;
  target_summary: string;
  anchor_rect: VibeAnchorRect;
  metadata?: Record<string, unknown>;
}

export interface CrabLaunchContext {
  window_id: string;
  app_data_dir: string;
  target: WindowTarget | null;
  vibe_mode: boolean;
  env: CrabSystemEnv;
}

export type AppToolHandler = (
  args: Record<string, unknown>
) => Promise<unknown> | unknown;

interface InjectedBootstrapPayload {
  app_id?: string;
  window_id?: string;
  run_id?: string;
  shell_origin?: string;
  app_data_dir?: string;
  target?: WindowTarget | null;
  vibe_mode?: boolean;
  env?: Partial<CrabSystemEnv>;
  early_logs?: Array<{ level: string; text: string; timestamp: string }>;
}

interface ConsoleLineEntry {
  level: string;
  text: string;
  timestamp: string;
}

interface SdkSingletonCore {
  appId: string;
  windowId: string;
  runId: string;
  shellOrigin: string;
  context: CrabLaunchContext;
  invoke<T = unknown>(
    toolName: string,
    args?: Record<string, unknown>
  ): Promise<T>;
  registerTools(handlers: Record<string, AppToolHandler>): () => void;
  onOpenTarget(handler: (target: WindowTarget) => void): () => void;
  onVibeModeChange(handler: (enabled: boolean) => void): () => void;
  onVibeSelectionClear(handler: () => void): () => void;
  onSystemEnvChange(handler: (env: CrabSystemEnv) => void): () => void;
}

declare global {
  interface Window {
    __CRABUI_LAUNCH_CONTEXT__?: InjectedBootstrapPayload;
    __CRABUI_SDK_CORE__?: SdkSingletonCore;
    CrabUI?: {
      invoke: typeof invoke;
      getAppId: typeof getAppId;
      getLaunchContext: typeof getLaunchContext;
      registerTools: typeof registerTools;
      onOpenTarget: typeof onOpenTarget;
      onVibeModeChange: typeof onVibeModeChange;
      onVibeSelectionClear: typeof onVibeSelectionClear;
      onSystemEnvChange: typeof onSystemEnvChange;
    };
  }
}

const VALID_ERROR_CODES = new Set<InvokeErrorCode>([
  "UnknownTool",
  "InvalidArgs",
  "PermissionDenied",
  "PathOutOfBounds",
  "NotFound",
  "AlreadyExists",
  "Timeout",
  "RemoteError",
  "AppExecutionError",
  "InvokeNetworkError",
]);

function createInvokeError(code: InvokeErrorCode, message: string): InvokeError {
  const err = new Error(message) as InvokeError;
  err.name = code;
  err.code = code;
  return err;
}

function safeFormatArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) {
    return arg.stack || `${arg.name}: ${arg.message}`;
  }
  if (
    arg === null ||
    arg === undefined ||
    typeof arg === "number" ||
    typeof arg === "boolean" ||
    typeof arg === "bigint"
  ) {
    return String(arg);
  }
  try {
    const seen = new WeakSet<object>();
    return JSON.stringify(arg, (_key, val: unknown) => {
      if (val && typeof val === "object") {
        if (seen.has(val)) return "[Circular]";
        seen.add(val);
      }
      return val;
    });
  } catch {
    return Object.prototype.toString.call(arg);
  }
}

function applyEnvToDocument(env: CrabSystemEnv): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!root) return;
  root.setAttribute("data-theme", env.theme);
  root.lang = env.locale;
  if (env.font_family) {
    root.style.setProperty("--crabui-font-sans", env.font_family);
  }
}

function parseInitialBootstrap(): {
  appId: string;
  windowId: string;
  runId: string;
  shellOrigin: string;
  context: CrabLaunchContext;
  earlyLogs: ConsoleLineEntry[];
} {
  const injected: InjectedBootstrapPayload =
    (typeof window !== "undefined" ? window.__CRABUI_LAUNCH_CONTEXT__ : undefined) ?? {};

  const host =
    typeof window !== "undefined" && window.location
      ? window.location.hostname
      : "";
  const port =
    typeof window !== "undefined" && window.location ? window.location.port : "";
  const derivedAppId = host.toLowerCase().endsWith(".localhost")
    ? host.slice(0, -".localhost".length)
    : "unknown-app";
  const appId = injected.app_id || derivedAppId;

  const params =
    typeof window !== "undefined" && window.location
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();

  const windowId = injected.window_id || params.get("win") || "win-standalone";
  const runId =
    injected.run_id ||
    params.get("run") ||
    `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const shellOrigin =
    injected.shell_origin ||
    (port ? `http://127.0.0.1:${port}` : "http://127.0.0.1:19720");

  let parsedTarget: WindowTarget | null = injected.target ?? null;
  if (parsedTarget === null) {
    const rawTarget = params.get("target");
    if (rawTarget) {
      try {
        const candidate: unknown = JSON.parse(rawTarget);
        if (candidate && typeof candidate === "object") {
          parsedTarget = candidate as WindowTarget;
        }
      } catch {
        parsedTarget = { path: rawTarget };
      }
    }
  }

  const theme: "light" | "dark" =
    injected.env?.theme === "dark" || params.get("theme") === "dark"
      ? "dark"
      : "light";
  const locale: "zh-CN" | "en-US" =
    injected.env?.locale === "en-US" || params.get("locale") === "en-US"
      ? "en-US"
      : "zh-CN";
  const fontFamily =
    injected.env?.font_family ||
    params.get("font") ||
    '"Inter", "Noto Sans SC", "Source Han Sans SC", sans-serif';
  const rawVol =
    typeof injected.env?.volume === "number"
      ? injected.env.volume
      : Number(params.get("vol") ?? "76");
  const volume = Number.isFinite(rawVol)
    ? Math.max(0, Math.min(100, Math.round(rawVol)))
    : 76;

  const vibeMode =
    typeof injected.vibe_mode === "boolean"
      ? injected.vibe_mode
      : params.get("vibe") === "1" || params.get("vibe") === "true";

  const env: CrabSystemEnv = {
    theme,
    locale,
    font_family: fontFamily,
    volume,
  };

  return {
    appId,
    windowId,
    runId,
    shellOrigin,
    context: {
      window_id: windowId,
      app_data_dir: injected.app_data_dir || `apps/${appId}/data`,
      target: parsedTarget,
      vibe_mode: vibeMode,
      env,
    },
    earlyLogs: Array.isArray(injected.early_logs) ? [...injected.early_logs] : [],
  };
}

function initSdkCore(): SdkSingletonCore {
  if (typeof window !== "undefined" && window.__CRABUI_SDK_CORE__) {
    return window.__CRABUI_SDK_CORE__;
  }

  const boot = parseInitialBootstrap();
  applyEnvToDocument(boot.context.env);

  const openTargetListeners = new Set<(target: WindowTarget) => void>();
  const vibeModeListeners = new Set<(enabled: boolean) => void>();
  const vibeClearListeners = new Set<() => void>();
  const envChangeListeners = new Set<(env: CrabSystemEnv) => void>();

  let toolHandlers: Record<string, AppToolHandler> = {};
  let toolsReady = false;

  const pendingConsoleLines: ConsoleLineEntry[] = [...boot.earlyLogs];
  let consoleFlushTimer: ReturnType<typeof setTimeout> | null = null;
  let diagnosticSeq = 0;
  const recentDiagnostics: Array<{ seq: number; line: string }> = [];

  for (const early of boot.earlyLogs) {
    if (early.level === "warn" || early.level === "error") {
      recentDiagnostics.push({
        seq: ++diagnosticSeq,
        line: `[${early.level}] ${early.text}`,
      });
    }
  }

  function flushConsoleLines(useKeepalive = false): void {
    if (consoleFlushTimer !== null) {
      clearTimeout(consoleFlushTimer);
      consoleFlushTimer = null;
    }
    if (pendingConsoleLines.length === 0 || typeof fetch !== "function") {
      return;
    }
    const batch = pendingConsoleLines.splice(0, 64);
    void fetch("/console", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CrabUI-Window-Id": boot.windowId,
        "X-CrabUI-Run-Id": boot.runId,
      },
      body: JSON.stringify({
        window_id: boot.windowId,
        run_id: boot.runId,
        lines: batch,
      }),
      keepalive: useKeepalive,
    }).catch(() => undefined);

    if (pendingConsoleLines.length > 0 && !useKeepalive) {
      consoleFlushTimer = setTimeout(() => flushConsoleLines(false), 45);
    }
  }

  function enqueueConsoleLine(level: string, text: string): void {
    const entry: ConsoleLineEntry = {
      level,
      text,
      timestamp: new Date().toISOString(),
    };
    pendingConsoleLines.push(entry);
    if (level === "warn" || level === "error") {
      recentDiagnostics.push({
        seq: ++diagnosticSeq,
        line: `[${level}] ${text}`,
      });
      if (recentDiagnostics.length > 80) {
        recentDiagnostics.splice(0, recentDiagnostics.length - 80);
      }
    }
    if (pendingConsoleLines.length >= 20) {
      flushConsoleLines(false);
    } else if (consoleFlushTimer === null) {
      consoleFlushTimer = setTimeout(() => flushConsoleLines(false), 35);
    }
  }

  function postToShell(payload: Record<string, unknown>): void {
    if (typeof window === "undefined" || !window.parent || window.parent === window) {
      return;
    }
    try {
      window.parent.postMessage(
        {
          ...payload,
          window_id: boot.windowId,
          run_id: boot.runId,
        },
        boot.shellOrigin
      );
    } catch {
      // Standalone open outside L2 host frame
    }
  }

  if (typeof window !== "undefined") {
    if (pendingConsoleLines.length > 0) {
      flushConsoleLines(false);
    }

    const levels = ["log", "info", "warn", "error", "debug"] as const;
    const rawConsole = window.console;
    for (const level of levels) {
      const orig = rawConsole[level]?.bind(rawConsole);
      if (typeof orig === "function") {
        rawConsole[level] = (...args: unknown[]) => {
          orig(...args);
          const formatted = args.map(safeFormatArg).join(" ");
          enqueueConsoleLine(level, formatted);
        };
      }
    }

    window.addEventListener("error", (event: ErrorEvent) => {
      const stack =
        event.error instanceof Error && event.error.stack
          ? event.error.stack
          : `${event.message} (${event.filename || "inline"}:${event.lineno || 0}:${event.colno || 0})`;
      enqueueConsoleLine("error", `[uncaught] ${stack}`);
      flushConsoleLines(false);
      postToShell({
        type: "crabui:app-fatal-error",
        message: event.message || "Uncaught script error",
        stack,
        console_tail: recentDiagnostics.slice(-12).map((d) => d.line),
      });
    });

    window.addEventListener(
      "unhandledrejection",
      (event: PromiseRejectionEvent) => {
        const reason = event.reason;
        const stack =
          reason instanceof Error && reason.stack
            ? reason.stack
            : safeFormatArg(reason);
        enqueueConsoleLine("error", `[unhandledrejection] ${stack}`);
        flushConsoleLines(false);
        postToShell({
          type: "crabui:app-fatal-error",
          message:
            reason instanceof Error
              ? reason.message
              : `Unhandled rejection: ${safeFormatArg(reason)}`,
          stack,
          console_tail: recentDiagnostics.slice(-12).map((d) => d.line),
        });
      }
    );

    window.addEventListener("pagehide", () => {
      flushConsoleLines(true);
    });

    window.addEventListener(
      "pointerdown",
      () => {
        postToShell({ type: "crabui:window-focus" });
      },
      { capture: true, passive: true }
    );

    window.addEventListener("message", (event: MessageEvent) => {
      if (event.origin !== boot.shellOrigin) return;
      if (window.parent && event.source !== window.parent) return;
      if (!event.data || typeof event.data !== "object") return;

      const msg = event.data as Record<string, unknown>;
      const msgType = typeof msg.type === "string" ? msg.type : "";

      if (msgType === "crabui:open-target") {
        const nextTarget =
          msg.target && typeof msg.target === "object"
            ? (msg.target as WindowTarget)
            : null;
        boot.context = {
          ...boot.context,
          target: nextTarget,
        };
        if (nextTarget) {
          for (const fn of openTargetListeners) {
            fn(nextTarget);
          }
        }
        return;
      }

      if (msgType === "crabui:vibe-mode") {
        const enabled = Boolean(msg.enabled);
        boot.context = {
          ...boot.context,
          vibe_mode: enabled,
        };
        for (const fn of vibeModeListeners) {
          fn(enabled);
        }
        return;
      }

      if (msgType === "crabui:vibe-clear") {
        for (const fn of vibeClearListeners) {
          fn();
        }
        return;
      }

      if (msgType === "crabui:env-change") {
        if (msg.env && typeof msg.env === "object") {
          const incoming = msg.env as Partial<CrabSystemEnv>;
          const nextEnv: CrabSystemEnv = {
            theme: incoming.theme === "dark" ? "dark" : "light",
            locale: incoming.locale === "en-US" ? "en-US" : "zh-CN",
            font_family:
              typeof incoming.font_family === "string" && incoming.font_family
                ? incoming.font_family
                : boot.context.env.font_family,
            volume:
              typeof incoming.volume === "number" &&
              Number.isFinite(incoming.volume)
                ? Math.max(0, Math.min(100, Math.round(incoming.volume)))
                : boot.context.env.volume,
          };
          boot.context = {
            ...boot.context,
            env: nextEnv,
          };
          applyEnvToDocument(nextEnv);
          for (const fn of envChangeListeners) {
            fn(nextEnv);
          }
        }
        return;
      }

      if (msgType === "crabui:ping-tools-ready") {
        if (toolsReady) {
          postToShell({
            type: "crabui:tools-ready",
            tool_names: Object.keys(toolHandlers),
          });
        }
        return;
      }

      if (msgType === "crabui:call-tool") {
        const callId = typeof msg.call_id === "string" ? msg.call_id : "";
        const toolName = typeof msg.tool_name === "string" ? msg.tool_name : "";
        const rawArgs =
          msg.args && typeof msg.args === "object" && !Array.isArray(msg.args)
            ? (msg.args as Record<string, unknown>)
            : {};
        if (!callId) return;

        const handler = toolHandlers[toolName];
        if (!handler) {
          postToShell({
            type: "crabui:tool-result",
            call_id: callId,
            ok: false,
            error: {
              code: "UnknownTool",
              message: `Tool "${toolName}" is not registered by app "${boot.appId}"`,
            },
          });
          return;
        }

        const seqBefore = diagnosticSeq;
        void Promise.resolve()
          .then(() => handler(rawArgs))
          .then((result) => {
            flushConsoleLines(false);
            postToShell({
              type: "crabui:tool-result",
              call_id: callId,
              ok: true,
              result: result ?? null,
            });
          })
          .catch((err: unknown) => {
            const stack =
              err instanceof Error && err.stack
                ? err.stack
                : err instanceof Error
                  ? `${err.name}: ${err.message}`
                  : safeFormatArg(err);
            enqueueConsoleLine(
              "error",
              `[tool:${toolName}] ${stack}`
            );
            flushConsoleLines(false);
            const tail = recentDiagnostics
              .filter((d) => d.seq > seqBefore)
              .slice(-16)
              .map((d) => d.line);
            const tailBlock =
              tail.length > 0
                ? `\n--- Console Tail ---\n${tail.join("\n")}`
                : "";
            postToShell({
              type: "crabui:tool-result",
              call_id: callId,
              ok: false,
              error: {
                code: "AppExecutionError",
                message: `${stack}${tailBlock}`,
                stack,
                console_tail: tail,
              },
            });
          });
      }
    });
  }

  const core: SdkSingletonCore = {
    appId: boot.appId,
    windowId: boot.windowId,
    runId: boot.runId,
    shellOrigin: boot.shellOrigin,
    context: boot.context,

    async invoke<T = unknown>(
      toolName: string,
      args?: Record<string, unknown>
    ): Promise<T> {
      let response: Response;
      try {
        response = await fetch("/invoke", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CrabUI-Window-Id": boot.windowId,
            "X-CrabUI-Run-Id": boot.runId,
          },
          body: JSON.stringify({
            tool_name: toolName,
            args: args ?? {},
          }),
        });
      } catch (err) {
        throw createInvokeError(
          "InvokeNetworkError",
          err instanceof Error
            ? `Failed to reach CrabUI L1 /invoke: ${err.message}`
            : "Failed to reach CrabUI L1 /invoke"
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw createInvokeError(
          "InvokeNetworkError",
          `Malformed response from /invoke (HTTP ${response.status})`
        );
      }

      if (
        payload &&
        typeof payload === "object" &&
        (payload as { ok?: unknown }).ok === true
      ) {
        return (payload as { result: T }).result;
      }

      const rawErr =
        payload && typeof payload === "object"
          ? (payload as { error?: { code?: unknown; message?: unknown } }).error
          : undefined;
      const rawCode =
        typeof rawErr?.code === "string" &&
        VALID_ERROR_CODES.has(rawErr.code as InvokeErrorCode)
          ? (rawErr.code as InvokeErrorCode)
          : "InvokeNetworkError";
      const rawMsg =
        typeof rawErr?.message === "string" && rawErr.message
          ? rawErr.message
          : `Tool "${toolName}" failed with ${rawCode}`;
      throw createInvokeError(rawCode, rawMsg);
    },

    registerTools(handlers: Record<string, AppToolHandler>): () => void {
      toolHandlers = { ...handlers };
      toolsReady = true;
      postToShell({
        type: "crabui:tools-ready",
        tool_names: Object.keys(toolHandlers),
      });
      return () => {
        toolHandlers = {};
        toolsReady = false;
      };
    },

    onOpenTarget(handler: (target: WindowTarget) => void): () => void {
      openTargetListeners.add(handler);
      return () => {
        openTargetListeners.delete(handler);
      };
    },

    onVibeModeChange(handler: (enabled: boolean) => void): () => void {
      vibeModeListeners.add(handler);
      return () => {
        vibeModeListeners.delete(handler);
      };
    },

    onVibeSelectionClear(handler: () => void): () => void {
      vibeClearListeners.add(handler);
      return () => {
        vibeClearListeners.delete(handler);
      };
    },

    onSystemEnvChange(handler: (env: CrabSystemEnv) => void): () => void {
      envChangeListeners.add(handler);
      return () => {
        envChangeListeners.delete(handler);
      };
    },
  };

  if (typeof window !== "undefined") {
    window.__CRABUI_SDK_CORE__ = core;
    postToShell({
      type: "crabui:sdk-handshake",
    });
  }

  return core;
}

export function invoke<T = unknown>(
  toolName: string,
  args?: Record<string, unknown>
): Promise<T> {
  return initSdkCore().invoke<T>(toolName, args);
}

export function getAppId(): string {
  return initSdkCore().appId;
}

export function getLaunchContext(): CrabLaunchContext {
  const ctx = initSdkCore().context;
  return {
    window_id: ctx.window_id,
    app_data_dir: ctx.app_data_dir,
    target: ctx.target
      ? {
          ...(ctx.target.path !== undefined ? { path: ctx.target.path } : {}),
          ...(ctx.target.params
            ? { params: { ...ctx.target.params } }
            : {}),
        }
      : null,
    vibe_mode: ctx.vibe_mode,
    env: { ...ctx.env },
  };
}

export function registerTools(
  handlers: Record<string, AppToolHandler>
): () => void {
  return initSdkCore().registerTools(handlers);
}

export function onOpenTarget(
  handler: (target: WindowTarget) => void
): () => void {
  return initSdkCore().onOpenTarget(handler);
}

export function onVibeModeChange(
  handler: (enabled: boolean) => void
): () => void {
  return initSdkCore().onVibeModeChange(handler);
}

export function onVibeSelectionClear(handler: () => void): () => void {
  return initSdkCore().onVibeSelectionClear(handler);
}

export function onSystemEnvChange(
  handler: (env: CrabSystemEnv) => void
): () => void {
  return initSdkCore().onSystemEnvChange(handler);
}

if (typeof window !== "undefined") {
  initSdkCore();
  window.CrabUI = {
    invoke,
    getAppId,
    getLaunchContext,
    registerTools,
    onOpenTarget,
    onVibeModeChange,
    onVibeSelectionClear,
    onSystemEnvChange,
  };
}
