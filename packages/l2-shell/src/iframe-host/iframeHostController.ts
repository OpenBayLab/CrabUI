import type { WindowTarget } from "@crabui/shell-bridge";
import { getStagePortalRoot, getUiScaleFactor } from "@crabui/ui";

export interface SystemEnvPayload {
  theme: "light" | "dark";
  locale: "zh-CN" | "en-US";
  font_family: string;
  volume: number;
}

interface FatalAppErrorSnapshot {
  message: string;
  stack: string;
  consoleTail: string[];
}

interface ToolsReadyWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingToolInvocation {
  callId: string;
  winId: string;
  runId: string;
  resolve: (value: { result: unknown }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface FrameRuntimeRecord {
  winId: string;
  appId: string;
  runId: string;
  iframe: HTMLIFrameElement | null;
  sdkReady: boolean;
  toolsReady: boolean;
  fatalError: FatalAppErrorSnapshot | null;
  pendingOpenTarget: WindowTarget | null;
  pendingVibeMode: boolean | null;
  readyWaiters: Set<ToolsReadyWaiter>;
}

function makeCodedError(code: string, message: string): Error {
  const err = new Error(message);
  err.name = code;
  return err;
}

function formatFatalDiagnostic(fatal: FatalAppErrorSnapshot): string {
  const base = fatal.stack || fatal.message || "Crab App fatal runtime error";
  if (fatal.consoleTail.length === 0) return base;
  return `${base}\n--- Console Tail ---\n${fatal.consoleTail.join("\n")}`;
}

export function getCrabAppOrigin(appId: string): string {
  const port =
    typeof window !== "undefined" && window.location.port
      ? window.location.port
      : "19720";
  const proto =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "https:"
      : "http:";
  return `${proto}//${appId}.localhost:${port}`;
}

export interface IframeHostController {
  setCallbacks(callbacks: {
    onToolsReadyChange?: (winId: string, ready: boolean) => void;
    onFocusRequested?: (winId: string) => void;
  }): void;
  prepareWindow(winId: string, appId: string, runId: string): void;
  registerFrame(
    winId: string,
    appId: string,
    runId: string,
    iframe: HTMLIFrameElement | null
  ): void;
  pingFrameToolsReady(winId: string): void;
  resetForReload(winId: string, appId: string, nextRunId: string): void;
  destroyWindow(winId: string): void;
  sendOpenTarget(winId: string, target: WindowTarget): void;
  sendVibeMode(winId: string, enabled: boolean): void;
  sendVibeSelectionClear(winId: string): void;
  getFrameStageRect(
    winId: string
  ): { x: number; y: number; width: number; height: number } | null;
  broadcastSystemEnv(env: SystemEnvPayload): void;
  handleWindowMessage(event: MessageEvent): void;
  findWinIdByFrameElement(el: Element | null): string | null;
  callTool(params: {
    winId: string;
    appId: string;
    runId: string;
    toolName: string;
    args: Record<string, unknown>;
    timeoutMs: number;
  }): Promise<{ result: unknown }>;
}

export function createIframeHostController(): IframeHostController {
  const frames = new Map<string, FrameRuntimeRecord>();
  const pendingCalls = new Map<string, PendingToolInvocation>();
  let latestEnv: SystemEnvPayload | null = null;
  let callSeq = 1;
  let onToolsReadyChange: ((winId: string, ready: boolean) => void) | undefined;
  let onFocusRequested: ((winId: string) => void) | undefined;

  function ensureRecord(
    winId: string,
    appId: string,
    runId: string
  ): FrameRuntimeRecord {
    const existing = frames.get(winId);
    if (existing) {
      if (existing.runId !== runId) {
        abortWaitersAndCallsForWindow(
          winId,
          makeCodedError(
            "AppExecutionError",
            `Window "${winId}" reloaded while waiting for tool execution`
          )
        );
        existing.appId = appId;
        existing.runId = runId;
        existing.sdkReady = false;
        existing.toolsReady = false;
        existing.fatalError = null;
      }
      return existing;
    }
    const created: FrameRuntimeRecord = {
      winId,
      appId,
      runId,
      iframe: null,
      sdkReady: false,
      toolsReady: false,
      fatalError: null,
      pendingOpenTarget: null,
      pendingVibeMode: null,
      readyWaiters: new Set(),
    };
    frames.set(winId, created);
    return created;
  }

  function postToRecord(
    rec: FrameRuntimeRecord,
    payload: Record<string, unknown>
  ): boolean {
    const targetWin = rec.iframe?.contentWindow;
    if (!targetWin) return false;
    try {
      targetWin.postMessage(payload, getCrabAppOrigin(rec.appId));
      return true;
    } catch {
      return false;
    }
  }

  function resolveReadyWaitersIfPossible(rec: FrameRuntimeRecord): void {
    if (!rec.toolsReady || !rec.iframe?.contentWindow) return;
    if (rec.readyWaiters.size === 0) return;
    const waiters = Array.from(rec.readyWaiters);
    rec.readyWaiters.clear();
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve();
    }
  }

  function abortWaitersAndCallsForWindow(winId: string, err: Error): void {
    const rec = frames.get(winId);
    if (rec && rec.readyWaiters.size > 0) {
      const waiters = Array.from(rec.readyWaiters);
      rec.readyWaiters.clear();
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.reject(err);
      }
    }
    for (const [callId, pending] of Array.from(pendingCalls.entries())) {
      if (pending.winId === winId) {
        pendingCalls.delete(callId);
        clearTimeout(pending.timer);
        pending.reject(err);
      }
    }
  }

  return {
    setCallbacks(callbacks) {
      onToolsReadyChange = callbacks.onToolsReadyChange;
      onFocusRequested = callbacks.onFocusRequested;
    },

    prepareWindow(winId, appId, runId) {
      ensureRecord(winId, appId, runId);
    },

    registerFrame(winId, appId, runId, iframe) {
      const rec = ensureRecord(winId, appId, runId);
      rec.iframe = iframe;
      if (iframe) {
        resolveReadyWaitersIfPossible(rec);
      }
    },

    pingFrameToolsReady(winId) {
      const rec = frames.get(winId);
      if (!rec) return;
      if (latestEnv) {
        postToRecord(rec, {
          type: "crabui:env-change",
          env: latestEnv,
        });
      }
      if (rec.pendingOpenTarget) {
        const target = rec.pendingOpenTarget;
        rec.pendingOpenTarget = null;
        postToRecord(rec, {
          type: "crabui:open-target",
          target,
        });
      }
      if (rec.pendingVibeMode !== null) {
        const enabled = rec.pendingVibeMode;
        rec.pendingVibeMode = null;
        postToRecord(rec, {
          type: "crabui:vibe-mode",
          enabled,
        });
      }
      if (!rec.toolsReady) {
        postToRecord(rec, {
          type: "crabui:ping-tools-ready",
        });
      }
    },

    resetForReload(winId, appId, nextRunId) {
      ensureRecord(winId, appId, nextRunId);
      onToolsReadyChange?.(winId, false);
    },

    destroyWindow(winId) {
      abortWaitersAndCallsForWindow(
        winId,
        makeCodedError(
          "AppExecutionError",
          `Window "${winId}" was closed during tool execution`
        )
      );
      frames.delete(winId);
    },

    sendOpenTarget(winId, target) {
      const rec = frames.get(winId);
      if (!rec) return;
      if (rec.sdkReady && postToRecord(rec, { type: "crabui:open-target", target })) {
        return;
      }
      rec.pendingOpenTarget = target;
    },

    sendVibeMode(winId, enabled) {
      const rec = frames.get(winId);
      if (!rec) return;
      if (
        rec.sdkReady &&
        postToRecord(rec, { type: "crabui:vibe-mode", enabled })
      ) {
        rec.pendingVibeMode = null;
        return;
      }
      rec.pendingVibeMode = enabled;
    },

    sendVibeSelectionClear(winId) {
      const rec = frames.get(winId);
      if (!rec) return;
      postToRecord(rec, { type: "crabui:vibe-clear" });
    },

    getFrameStageRect(winId) {
      const rec = frames.get(winId);
      if (!rec?.iframe || typeof document === "undefined") return null;
      const stage = getStagePortalRoot();
      if (!stage) return null;
      const scale = getUiScaleFactor();
      const sr = stage.getBoundingClientRect();
      const r = rec.iframe.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return {
        x: (r.left - sr.left) / scale,
        y: (r.top - sr.top) / scale,
        width: r.width / scale,
        height: r.height / scale,
      };
    },

    broadcastSystemEnv(env) {
      latestEnv = env;
      for (const rec of frames.values()) {
        postToRecord(rec, {
          type: "crabui:env-change",
          env,
        });
      }
    },

    findWinIdByFrameElement(el) {
      if (!el) return null;
      for (const rec of frames.values()) {
        if (rec.iframe && rec.iframe === el) {
          return rec.winId;
        }
      }
      return null;
    },

    handleWindowMessage(event: MessageEvent) {
      if (!event.data || typeof event.data !== "object") return;
      const msg = event.data as Record<string, unknown>;
      const msgType = typeof msg.type === "string" ? msg.type : "";
      if (!msgType.startsWith("crabui:")) return;

      const winId = typeof msg.window_id === "string" ? msg.window_id : "";
      if (!winId) return;
      const rec = frames.get(winId);
      if (!rec) return;

      const expectedOrigin = getCrabAppOrigin(rec.appId);
      if (event.origin !== expectedOrigin) return;
      if (rec.iframe?.contentWindow && event.source !== rec.iframe.contentWindow) {
        return;
      }
      if (typeof msg.run_id === "string" && msg.run_id !== rec.runId) {
        return;
      }

      if (msgType === "crabui:window-focus") {
        onFocusRequested?.(rec.winId);
        return;
      }

      if (msgType === "crabui:sdk-handshake") {
        rec.sdkReady = true;
        if (latestEnv) {
          postToRecord(rec, {
            type: "crabui:env-change",
            env: latestEnv,
          });
        }
        if (rec.pendingOpenTarget) {
          const target = rec.pendingOpenTarget;
          rec.pendingOpenTarget = null;
          postToRecord(rec, {
            type: "crabui:open-target",
            target,
          });
        }
        if (rec.pendingVibeMode !== null) {
          const enabled = rec.pendingVibeMode;
          rec.pendingVibeMode = null;
          postToRecord(rec, {
            type: "crabui:vibe-mode",
            enabled,
          });
        }
        return;
      }

      if (msgType === "crabui:tools-ready") {
        rec.sdkReady = true;
        rec.toolsReady = true;
        rec.fatalError = null;
        onToolsReadyChange?.(rec.winId, true);
        resolveReadyWaitersIfPossible(rec);
        return;
      }

      if (msgType === "crabui:app-fatal-error") {
        const fatal: FatalAppErrorSnapshot = {
          message:
            typeof msg.message === "string"
              ? msg.message
              : "Crab App runtime error",
          stack: typeof msg.stack === "string" ? msg.stack : "",
          consoleTail: Array.isArray(msg.console_tail)
            ? msg.console_tail.map((item) => String(item))
            : [],
        };
        rec.fatalError = fatal;
        abortWaitersAndCallsForWindow(
          rec.winId,
          makeCodedError("AppExecutionError", formatFatalDiagnostic(fatal))
        );
        return;
      }

      if (msgType === "crabui:tool-result") {
        const callId = typeof msg.call_id === "string" ? msg.call_id : "";
        const pending = callId ? pendingCalls.get(callId) : undefined;
        if (!pending || pending.winId !== rec.winId) return;
        pendingCalls.delete(callId);
        clearTimeout(pending.timer);

        if (msg.ok === true) {
          pending.resolve({ result: msg.result ?? null });
          return;
        }

        const rawErr =
          msg.error && typeof msg.error === "object"
            ? (msg.error as { code?: unknown; message?: unknown })
            : undefined;
        const code =
          typeof rawErr?.code === "string" && rawErr.code
            ? rawErr.code
            : "AppExecutionError";
        const message =
          typeof rawErr?.message === "string" && rawErr.message
            ? rawErr.message
            : `Tool call failed inside "${rec.appId}"`;
        pending.reject(makeCodedError(code, message));
      }
    },

    async callTool(params) {
      const { winId, appId, runId, toolName, args, timeoutMs } = params;
      const rec = ensureRecord(winId, appId, runId);

      if (rec.fatalError && !rec.toolsReady) {
        throw makeCodedError(
          "AppExecutionError",
          formatFatalDiagnostic(rec.fatalError)
        );
      }

      const startedAt = Date.now();
      if (!rec.toolsReady || !rec.iframe?.contentWindow) {
        const readyWaitMs = Math.max(500, Math.min(timeoutMs, 20_000));
        await new Promise<void>((resolve, reject) => {
          const waiter: ToolsReadyWaiter = {
            resolve,
            reject,
            timer: setTimeout(() => {
              rec.readyWaiters.delete(waiter);
              if (rec.fatalError) {
                reject(
                  makeCodedError(
                    "AppExecutionError",
                    formatFatalDiagnostic(rec.fatalError)
                  )
                );
                return;
              }
              reject(
                makeCodedError(
                  "Timeout",
                  `Timed out waiting for app "${appId}" window "${winId}" to register tools`
                )
              );
            }, readyWaitMs),
          };
          rec.readyWaiters.add(waiter);
          postToRecord(rec, { type: "crabui:ping-tools-ready" });
        });
      }

      const elapsed = Date.now() - startedAt;
      const remainingMs = Math.max(500, timeoutMs - elapsed);
      const callId = `call-${Date.now()}-${callSeq++}`;

      return new Promise<{ result: unknown }>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingCalls.delete(callId);
          reject(
            makeCodedError(
              "Timeout",
              `Tool "${toolName}" in app "${appId}" timed out after ${Math.round(timeoutMs / 1000)}s`
            )
          );
        }, remainingMs);

        pendingCalls.set(callId, {
          callId,
          winId,
          runId,
          resolve,
          reject,
          timer,
        });

        const sent = postToRecord(rec, {
          type: "crabui:call-tool",
          call_id: callId,
          tool_name: toolName,
          args,
        });
        if (!sent) {
          pendingCalls.delete(callId);
          clearTimeout(timer);
          reject(
            makeCodedError(
              "AppExecutionError",
              `Unable to post tool call to iframe for window "${winId}"`
            )
          );
        }
      });
    },
  };
}
