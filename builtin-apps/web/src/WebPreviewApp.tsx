import type { DomHit, DomRow } from "./domInspector";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowClockwise,
  ArrowsClockwise,
  ShieldWarning,
  Play,
  Pause,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  getLaunchContext,
  invoke,
  onOpenTarget,
  onSystemEnvChange,
  onVibeModeChange,
  onVibeSelectionClear,
  registerTools,
  type CrabSystemEnv,
  type InvokeError,
  type VibeAnchorRect,
} from "@crabui/sdk";
import {
  ArtifactFrame,
  ArtifactSidebar,
  SidebarToggleButton,
  stopWheelIfScrollable,
  SidebarTreeRow,
  ArtifactStatusBar,
  ArtifactToolbar,
  ArtifactWelcomeView,
  Button,
  CircleButton,
  SurfaceBox,
  Switch,
  THEME_MAP,
  ThemeContext,
  VibeMarqueeOverlays,
  beginPercentMarqueeDrag,
  type ArtifactWelcomeRecord,
  type VibeMarqueeRect,
} from "@crabui/ui";
import {
  buildSandboxedSrcDoc,
  extractParentDirectory,
  isSupportedHtmlPath,
  type WebCanvasSummary,
  type WebInspectSnapshot,
  type WebInteractAction,
  type WebInteractResult,
  type WebScreenshotPayload,
  type WebTelemetryHeartbeat,
} from "./sandboxBridge";

interface StatPathResult {
  path: string;
  name: string;
  is_directory: boolean;
  size: number;
  mtime_ms: number;
}

interface ReadFileResult {
  content: string;
  encoding: "utf8" | "base64";
  size: number;
}

interface StreamUrlResult {
  url: string;
  token: string;
  is_directory: boolean;
}

interface ActiveWebVibeSelection {
  node?: DomHit;
  path: string;
  overlayRect: VibeMarqueeRect;
  rect: {
    x: number;
    y: number;
    w: number;
    h: number;
  };
  viewport: {
    width: number;
    height: number;
  };
}

interface BridgeReadyPayload {
  ready: boolean;
  title: string;
  viewport: { width: number; height: number };
  canvas: WebCanvasSummary;
  fps: number;
  error_count: number;
}

interface PendingBridgeReady {
  nonce: string;
  resolve: (payload: BridgeReadyPayload) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingBridgeCommand {
  nonce: string;
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function roundPct(val: number): number {
  return Math.round(Math.max(0, Math.min(100, val)) * 10) / 10;
}

function computeClampedAnchorRect(
  screenRect: VibeMarqueeRect,
  boxRect: DOMRect,
  stageEl: HTMLElement | null
): VibeAnchorRect {
  const vw =
    typeof window !== "undefined" ? Math.max(120, window.innerWidth) : 800;
  const vh =
    typeof window !== "undefined" ? Math.max(120, window.innerHeight) : 600;

  const rawLeft = boxRect.left + (screenRect.left / 100) * boxRect.width;
  const rawTop = boxRect.top + (screenRect.top / 100) * boxRect.height;
  const rawRight =
    rawLeft + Math.max(16, (screenRect.width / 100) * boxRect.width);
  const rawBottom =
    rawTop + Math.max(16, (screenRect.height / 100) * boxRect.height);

  const stageRect = stageEl?.getBoundingClientRect();
  const minX = stageRect ? Math.max(4, stageRect.left) : 4;
  const minY = stageRect ? Math.max(4, stageRect.top) : 4;
  const maxX = stageRect ? Math.min(vw - 4, stageRect.right) : vw - 4;
  const maxY = stageRect ? Math.min(vh - 4, stageRect.bottom) : vh - 4;

  const left = Math.max(minX, Math.min(maxX - 18, rawLeft));
  const top = Math.max(minY, Math.min(maxY - 18, rawTop));
  const right = Math.max(left + 18, Math.min(maxX, rawRight));
  const bottom = Math.max(top + 18, Math.min(maxY, rawBottom));

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  };
}

function formatEngineBadge(telemetry: WebTelemetryHeartbeat | null): string {
  if (!telemetry) return "HTML Sandbox";
  const ctx = telemetry.contextType?.toLowerCase() ?? "";
  if (ctx === "webgl2") return "WebGL2";
  if (ctx === "webgl" || ctx === "experimental-webgl") return "WebGL";
  if (ctx === "webgpu") return "WebGPU";
  if (ctx === "2d") return "Canvas 2D";
  return telemetry.canvasCount > 0 ? "Canvas" : "DOM";
}

function makeRandomNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `nonce-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function WebPreviewApp() {
  const initialCtx = useMemo(() => getLaunchContext(), []);
  const [env, setEnv] = useState<CrabSystemEnv>(initialCtx.env);
  const [activePath, setActivePath] = useState<string | null>(
    initialCtx.target?.path ?? null
  );
  const [activeFileName, setActiveFileName] = useState<string>(() => {
    const p = initialCtx.target?.path;
    return p ? p.split("/").pop() ?? p : "";
  });
  const [recentRecords, setRecentRecords] = useState<ArtifactWelcomeRecord[]>(
    []
  );

  const [loading, setLoading] = useState<boolean>(
    Boolean(initialCtx.target?.path)
  );
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [sandboxRunKey, setSandboxRunKey] = useState(0);
  const [muted, setMuted] = useState(false);
  const [telemetry, setTelemetry] = useState<WebTelemetryHeartbeat | null>(
    null
  );

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [manualPause, setManualPause] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const [mode, setMode] = useState<"dom" | "region">("dom");
  const [domRows, setDomRows] = useState<DomRow[]>([]);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [selectedDom, setSelectedDom] = useState<DomHit | null>(null);
  const [hoverDom, setHoverDom] = useState<DomHit | null>(null);
  const [domVersion, refreshDom] = useState(0);
  const pickSeq = useRef(0);
  const hoverSeq = useRef(0);
  const manualRef = useRef(false);
  const frozen = manualPause || vibeMode;
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveWebVibeSelection | null>(null);
  const [drawingRect, setDrawingRect] = useState<VibeMarqueeRect | null>(null);

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const sandboxIframeRef = useRef<HTMLIFrameElement | null>(null);
  const freezeOverlayRef = useRef<HTMLDivElement | null>(null);

  const loadSeqRef = useRef(0);
  const cmdSeqRef = useRef(0);
  const currentNonceRef = useRef<string>("");
  const activeLoadPromiseRef = useRef<Promise<unknown> | null>(null);
  const pendingReadyRef = useRef<PendingBridgeReady | null>(null);
  const pendingCommandsRef = useRef<Map<string, PendingBridgeCommand>>(
    new Map()
  );
  const windowStateChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const activeWaitPollRef = useRef<Promise<{ changed: boolean }> | null>(null);
  const latestKnownMtimeRef = useRef(0);
  const latestKnownSizeRef = useRef(0);

  const envRef = useRef(env);
  envRef.current = env;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const rejectAllPendingForPreviousFrame = useCallback((reason: string) => {
    if (pendingReadyRef.current) {
      const pr = pendingReadyRef.current;
      pendingReadyRef.current = null;
      clearTimeout(pr.timer);
      pr.reject(new Error(reason));
    }
    for (const [reqId, cmd] of Array.from(pendingCommandsRef.current.entries())) {
      pendingCommandsRef.current.delete(reqId);
      clearTimeout(cmd.timer);
      cmd.reject(new Error(reason));
    }
  }, []);

  const postToSandbox = useCallback((payload: Record<string, unknown>) => {
    const win = sandboxIframeRef.current?.contentWindow;
    const nonce = currentNonceRef.current;
    if (!win || !nonce) return false;
    // 子帧为不含 allow-same-origin 的不透明 null 源，targetOrigin 必须传 "*" 才能送达，由帧引用与一次性随机 nonce 双重鉴权
    win.postMessage(
      {
        __crabui_web_cmd__: true,
        nonce,
        ...payload,
      },
      "*"
    );
    return true;
  }, []);

  const sendBridgeCommand = useCallback(
    <T,>(
      cmd: string,
      extra: Record<string, unknown> = {},
      timeoutMs = 20000
    ): Promise<T> => {
      const nonce = currentNonceRef.current;
      const win = sandboxIframeRef.current?.contentWindow;
      if (!win || !nonce) {
        return Promise.reject(
          new Error("No active HTML page is currently loaded in Web sandbox")
        );
      }
      const reqId = `cmd-${++cmdSeqRef.current}`;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingCommandsRef.current.delete(reqId);
          reject(new Error(`Web sandbox command "${cmd}" timed out`));
        }, timeoutMs);
        pendingCommandsRef.current.set(reqId, {
          nonce,
          resolve: (v) => resolve(v as T),
          reject,
          timer,
        });
        win.postMessage(
          {
            __crabui_web_cmd__: true,
            nonce,
            reqId,
            cmd,
            ...extra,
          },
          "*"
        );
      });
    },
    []
  );

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const frameWin = sandboxIframeRef.current?.contentWindow;
      if (!frameWin || ev.source !== frameWin) return;
      const d = ev.data as
        | {
            __crabui_web_bridge__?: boolean;
            nonce?: string;
            kind?: string;
            reqId?: string | null;
            payload?: unknown;
          }
        | undefined;
      if (
        !d ||
        d.__crabui_web_bridge__ !== true ||
        !d.nonce ||
        d.nonce !== currentNonceRef.current
      ) {
        return;
      }

      if (d.kind === "dom-changed" || d.kind === "ready") refreshDom(v => v + 1);
      if (d.kind === "ready") {
        const readyPayload = d.payload as BridgeReadyPayload;
        setLoading(false);
        if (pendingReadyRef.current?.nonce === d.nonce) {
          const pr = pendingReadyRef.current;
          pendingReadyRef.current = null;
          clearTimeout(pr.timer);
          pr.resolve(readyPayload);
        }
        return;
      }

      if (d.kind === "heartbeat") {
        setTelemetry(d.payload as WebTelemetryHeartbeat);
        return;
      }

      if (
        (d.kind === "cmd-ok" || d.kind === "cmd-err") &&
        typeof d.reqId === "string"
      ) {
        const pending = pendingCommandsRef.current.get(d.reqId);
        if (!pending || pending.nonce !== d.nonce) return;
        pendingCommandsRef.current.delete(d.reqId);
        clearTimeout(pending.timer);
        if (d.kind === "cmd-ok") {
          pending.resolve(d.payload);
        } else {
          const errObj = (d.payload ?? {}) as {
            message?: string;
            stack?: string;
          };
          const err = new Error(errObj.message || "Web sandbox command failed");
          if (errObj.stack) {
            err.stack = errObj.stack;
          }
          pending.reject(err);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      rejectAllPendingForPreviousFrame("WebPreviewApp unmounted");
    };
  }, [rejectAllPendingForPreviousFrame]);

  const clearLocalVibeSelection = useCallback((notifyShell: boolean) => {
    pickSeq.current++;
    hoverSeq.current++;
    setHoverDom(null);
    setSelectedDom(null);
    const had = activeVibeSelectionRef.current !== null;
    activeVibeSelectionRef.current = null;
    setActiveVibeSelection(null);
    setDrawingRect(null);
    if (notifyShell && had) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  const syncFreezeToChild = useCallback(
    (frozen: boolean) => {
      if (frozen) {
        if (
          typeof document !== "undefined" &&
          document.activeElement === sandboxIframeRef.current
        ) {
          sandboxIframeRef.current?.blur();
        }
        queueMicrotask(() => {
          freezeOverlayRef.current?.focus();
        });
      }
      postToSandbox({ cmd: "set-frozen", frozen });
    },
    [postToSandbox]
  );

  const syncAudioToChild = useCallback(
    (nextMuted: boolean, nextVolume: number) => {
      postToSandbox({
        cmd: "set-audio",
        muted: nextMuted,
        volume: nextVolume,
      });
    },
    [postToSandbox]
  );

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      envRef.current = nextEnv;
      setEnv(nextEnv);
      syncAudioToChild(mutedRef.current, nextEnv.volume);
    });
    const offVibe = onVibeModeChange((enabled) => {
      vibeModeRef.current = enabled;
      setVibeMode(enabled);
      syncFreezeToChild(enabled || manualRef.current);
      if (!enabled) clearLocalVibeSelection(false);
    });
    const offClear = onVibeSelectionClear(() => clearLocalVibeSelection(false));
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, [syncAudioToChild, syncFreezeToChild, clearLocalVibeSelection]);

  const refreshRecentList = useCallback(async () => {
    try {
      const res = await invoke<{ records: ArtifactWelcomeRecord[] }>(
        "ListRecentRecords"
      );
      if (Array.isArray(res?.records)) {
        setRecentRecords(res.records);
      }
    } catch {
      setRecentRecords([]);
    }
  }, []);

  const loadHtmlDocument = useCallback(
    async (
      targetPath: string,
      options?: {
        backgroundReload?: boolean;
        fromTool?: boolean;
      }
    ): Promise<{
      path: string;
      title: string;
      ready: true;
      viewport: { width: number; height: number };
      canvas: WebCanvasSummary;
      error_count: number;
    }> => {
      const cleanPath = targetPath.trim();
      const seq = ++loadSeqRef.current;
      const isBackground = Boolean(options?.backgroundReload);

      clearLocalVibeSelection(true);
      rejectAllPendingForPreviousFrame("Reloading HTML sandbox");

      manualRef.current = false;
      setManualPause(false);
      setExpanded([]);
      setDomRows([]);
      activePathRef.current = cleanPath;
      setActivePath(cleanPath);
      setActiveFileName(cleanPath.split("/").pop() ?? cleanPath);
      setPermissionBlocked(false);
      setErrorMessage(null);
      if (!isBackground) {
        setTelemetry(null);
        setLoading(true);
      }

      const runLoad = async () => {
        if (!isSupportedHtmlPath(cleanPath)) {
          const msg = isEnRef.current
            ? "Unsupported webpage format. Supported extensions: .html, .htm."
            : "不支持的网页格式，仅支持 .html 与 .htm 文件。";
          setLoading(false);
          setSrcDoc(null);
          setErrorMessage(msg);
          throw new Error(msg);
        }

        const parentDir = extractParentDirectory(cleanPath);
        const [statRes, htmlRes, dirStreamRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: cleanPath }),
          invoke<ReadFileResult>("ReadFile", {
            path: cleanPath,
            encoding: "utf8",
          }),
          invoke<StreamUrlResult>("GetFileStreamUrl", { path: parentDir }),
        ]);

        if (statRes.is_directory) {
          const msg = isEnRef.current
            ? "Target path is a directory, not an HTML file."
            : "目标路径是目录而非 HTML 网页文件。";
          setLoading(false);
          setSrcDoc(null);
          setErrorMessage(msg);
          throw new Error(msg);
        }

        const rawBaseUrl = new URL(
          dirStreamRes.url,
          window.location.origin
        ).toString();
        const baseHref = rawBaseUrl.endsWith("/")
          ? rawBaseUrl
          : `${rawBaseUrl}/`;
        const nonce = makeRandomNonce();

        if (seq !== loadSeqRef.current) {
          throw new Error("Superseded by a newer open_html load");
        }

        latestKnownMtimeRef.current = statRes.mtime_ms;
        latestKnownSizeRef.current = statRes.size;
        currentNonceRef.current = nonce;
        setActiveFileName(statRes.name);

        const readyPromise = new Promise<BridgeReadyPayload>(
          (resolve, reject) => {
            const timer = setTimeout(() => {
              if (pendingReadyRef.current?.nonce === nonce) {
                pendingReadyRef.current = null;
              }
              setLoading(false);
              reject(
                new Error(
                  `Timed out waiting for sandboxed HTML "${statRes.name}" to become ready`
                )
              );
            }, 15000);
            pendingReadyRef.current = {
              nonce,
              resolve,
              reject,
              timer,
            };
          }
        );

        const injectedDoc = buildSandboxedSrcDoc({
          rawHtml: htmlRes.content,
          baseHref,
          nonce,
          parentOrigin: window.location.origin,
          initialMuted: mutedRef.current,
          initialVolume: envRef.current.volume,
          initialFrozen: vibeModeRef.current,
        });

        setSrcDoc(injectedDoc);
        setSandboxRunKey((prev) => prev + 1);

        windowStateChainRef.current = windowStateChainRef.current
          .catch(() => undefined)
          .then(() => {
            if (seq !== loadSeqRef.current) return undefined;
            return invoke("SetAppWindowState", {
              title: statRes.name,
              target: { path: statRes.path },
              close_guard: false,
            });
          })
          .catch(() => undefined);

        const readyInfo = await readyPromise;
        return {
          path: statRes.path,
          title: readyInfo.title || statRes.name,
          ready: true as const,
          viewport: readyInfo.viewport,
          canvas: readyInfo.canvas,
          error_count: readyInfo.error_count,
        };
      };

      const taskPromise = runLoad();
      activeLoadPromiseRef.current = taskPromise;

      try {
        return await taskPromise;
      } catch (err) {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setSrcDoc(null);
          if (isPermissionDeniedError(err)) {
            setPermissionBlocked(true);
          } else {
            const fallback = isEnRef.current
              ? "Unable to open this HTML file."
              : "无法加载该 HTML 网页文件。";
            const detail = err instanceof Error ? err.message : "";
            setErrorMessage(
              detail && detail !== fallback ? detail : fallback
            );
          }
        }
        throw err;
      } finally {
        if (activeLoadPromiseRef.current === taskPromise) {
          activeLoadPromiseRef.current = null;
        }
      }
    },
    [clearLocalVibeSelection, rejectAllPendingForPreviousFrame]
  );

  useEffect(() => {
    const unregister = registerTools({
      open_html: async (args) => {
        const rawPath = typeof args.path === "string" ? args.path.trim() : "";
        if (!rawPath) {
          throw new Error("open_html requires a non-empty 'path' string");
        }
        const reload =
          typeof args.reload === "boolean" ? args.reload : undefined;
        if (
          reload === false &&
          activePathRef.current === rawPath &&
          currentNonceRef.current
        ) {
          if (activeLoadPromiseRef.current) {
            await activeLoadPromiseRef.current;
          }
          const snap = await sendBridgeCommand<WebInspectSnapshot>("inspect", {
            clear_logs: false,
          });
          return {
            path: rawPath,
            title: snap.title || rawPath.split("/").pop() || rawPath,
            ready: snap.ready,
            viewport: snap.viewport,
            canvas: snap.canvas,
            error_count: snap.error_count,
          };
        }
        return loadHtmlDocument(rawPath, { fromTool: true });
      },

      inspect_runtime: async (args) => {
        if (activeLoadPromiseRef.current) {
          await activeLoadPromiseRef.current;
        }
        if (!activePathRef.current || !currentNonceRef.current) {
          return {
            ready: false,
            path: null,
            title: "",
            viewport: { width: 0, height: 0 },
            canvas: {
              count: 0,
              width: 0,
              height: 0,
              context_type: null,
            },
            fps: 0,
            logs: [],
            error_count: 0,
            errors: [],
            csp_violations: [],
          };
        }
        const clearLogs = Boolean(args.clear_logs);
        const snap = await sendBridgeCommand<WebInspectSnapshot>("inspect", {
          clear_logs: clearLogs,
        });
        return {
          ...snap,
          path: activePathRef.current,
        };
      },

      interact_page: async (args) => {
        if (activeLoadPromiseRef.current) {
          await activeLoadPromiseRef.current;
        }
        if (!Array.isArray(args.actions)) {
          throw new Error("interact_page requires an 'actions' array");
        }
        const actions = args.actions as WebInteractAction[];
        return sendBridgeCommand<WebInteractResult>(
          "interact",
          { actions },
          35000
        );
      },

      capture_screenshot: async (args) => {
        if (activeLoadPromiseRef.current) {
          await activeLoadPromiseRef.current;
        }
        const outputPath =
          typeof args.output_path === "string" ? args.output_path.trim() : "";
        if (!outputPath) {
          throw new Error(
            "capture_screenshot requires a non-empty 'output_path' string"
          );
        }
        const shot = await sendBridgeCommand<WebScreenshotPayload>(
          "screenshot",
          {},
          25000
        );
        await invoke("WriteFile", {
          path: outputPath,
          content: shot.base64,
          encoding: "base64",
          create_parents: true,
        });
        return {
          output_path: outputPath,
          width: shot.width,
          height: shot.height,
          error_count: shot.error_count,
        };
      },
    });
    return unregister;
  }, [loadHtmlDocument, sendBridgeCommand]);

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadHtmlDocument(initialCtx.target.path).catch(() => undefined);
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target?.path, loadHtmlDocument, refreshRecentList]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        void loadHtmlDocument(target.path).catch(() => undefined);
      } else {
        clearLocalVibeSelection(true);
        rejectAllPendingForPreviousFrame("Returned to welcome view");
        currentNonceRef.current = "";
        activePathRef.current = null;
        setActivePath(null);
        setActiveFileName("");
        setSrcDoc(null);
        setTelemetry(null);
        setErrorMessage(null);
        setPermissionBlocked(false);
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [
    clearLocalVibeSelection,
    loadHtmlDocument,
    refreshRecentList,
    rejectAllPendingForPreviousFrame,
  ]);

  useEffect(() => {
    if (!activePath || permissionBlocked || errorMessage) return;
    const watchTarget = activePath;
    let cancelled = false;

    void (async () => {
      while (!cancelled) {
        try {
          if (activeWaitPollRef.current) {
            await activeWaitPollRef.current.catch(() => undefined);
            if (cancelled) return;
          }
          const pollPromise = invoke<{ changed: boolean }>("WaitPathChange", {
            path: watchTarget,
            recursive: false,
            timeout_seconds: 2,
          });
          activeWaitPollRef.current = pollPromise;
          await pollPromise;
          if (activeWaitPollRef.current === pollPromise) {
            activeWaitPollRef.current = null;
          }
          if (cancelled || activePathRef.current !== watchTarget) continue;

          const statNow = await invoke<StatPathResult>("StatPath", {
            path: watchTarget,
          });
          if (cancelled || activePathRef.current !== watchTarget) continue;

          const fileChanged =
            Math.abs(statNow.mtime_ms - latestKnownMtimeRef.current) > 1 ||
            statNow.size !== latestKnownSizeRef.current;

          if (fileChanged) {
            await loadHtmlDocument(watchTarget, {
              backgroundReload: true,
            }).catch(() => undefined);
          }
        } catch {
          activeWaitPollRef.current = null;
          if (cancelled) return;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePath, errorMessage, loadHtmlDocument, permissionBlocked]);

  const handleReload = useCallback(() => {
    const cur = activePathRef.current;
    if (!cur) return;
    void loadHtmlDocument(cur).catch(() => undefined);
  }, [loadHtmlDocument]);

  const handleToggleMute = useCallback(
    (nextMuted: boolean) => {
      mutedRef.current = nextMuted;
      setMuted(nextMuted);
      syncAudioToChild(nextMuted, envRef.current.volume);
    },
    [syncAudioToChild]
  );

  const handleVibeMarqueePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!vibeModeRef.current || e.button !== 0) return;
      const stageEl = stageRef.current;
      if (!stageEl) return;

      beginPercentMarqueeDrag({
        e,
        boxEl: stageEl,
        enabled: true,
        onStart: () => {
          setDrawingRect({ left: 0, top: 0, width: 0, height: 0 });
        },
        onDraftChange: setDrawingRect,
        onFinish: ({ latest, boxRect }) => {
          setDrawingRect(null);
          if (!vibeModeRef.current) return;
          if (latest.width < 2.5 || latest.height < 2.5) {
            clearLocalVibeSelection(true);
            return;
          }
          const currentPath = activePathRef.current;
          if (!currentPath) return;

          const normRect = {
            x: roundPct(latest.left),
            y: roundPct(latest.top),
            w: roundPct(latest.width),
            h: roundPct(latest.height),
          };
          const viewportMeta = {
            width: Math.max(1, Math.round(boxRect.width)),
            height: Math.max(1, Math.round(boxRect.height)),
          };

          const nextSel: ActiveWebVibeSelection = {
            path: currentPath,
            overlayRect: latest,
            rect: normRect,
            viewport: viewportMeta,
          };
          activeVibeSelectionRef.current = nextSel;
          setActiveVibeSelection(nextSel);

          const rx = Math.round(normRect.x);
          const ry = Math.round(normRect.y);
          const rw = Math.round(normRect.w);
          const rh = Math.round(normRect.h);
          const summary = isEnRef.current
            ? `Stage Region (${rx}%, ${ry}% · ${rw}% × ${rh}%)`
            : `交互画面区域 (${rx}%, ${ry}% · ${rw}% × ${rh}%)`;

          const anchorRect = computeClampedAnchorRect(
            latest,
            boxRect,
            stageRef.current
          );

          void invoke("OpenVibeComment", {
            kind: "image-region",
            source_path: currentPath,
            target_summary: summary,
            anchor_rect: anchorRect,
            metadata: {
              rect: normRect,
              viewport: viewportMeta,
            },
          }).catch(() => undefined);
        },
      });
    },
    [clearLocalVibeSelection]
  );

  useEffect(() => {
    if (!srcDoc || loading) return;
    syncFreezeToChild(frozen);
  }, [frozen, loading, srcDoc, syncFreezeToChild]);

  useEffect(() => {
    if (!srcDoc) return;
    postToSandbox({ cmd: "watch-dom", enabled: sidebar || (vibeMode && mode === "dom") });
  }, [sidebar, mode, vibeMode, srcDoc, domVersion, postToSandbox]);

  useEffect(() => {
    if (!sidebar || !srcDoc) return;
    let active = true;
    void sendBridgeCommand<DomRow[]>("dom-tree", { open: expanded }).then(rows => {
      if (active && Array.isArray(rows)) setDomRows(rows);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [domVersion, expanded, sidebar, srcDoc, sendBridgeCommand]);

  useEffect(() => {
    if (!selectedDom || !sidebar) return;
    document.querySelector(`[data-web-node="${selectedDom.id}"]`)?.scrollIntoView({ block: "nearest", inline: "end" });
  }, [selectedDom, sidebar, domRows]);

  useEffect(() => {
    const id = activeVibeSelectionRef.current?.node?.id;
    if (!id) return;
    void sendBridgeCommand<DomHit | null>("dom-pick", { id }).then(hit => {
      const active = activeVibeSelectionRef.current;
      if (active?.node?.id !== id) return;
      if (!hit) return clearLocalVibeSelection(true);
      const { x, y, w, h } = hit.rect;
      const next = { ...active, node: hit, rect: hit.rect, viewport: hit.viewport,
        overlayRect: { left: x, top: y, width: w, height: h } };
      activeVibeSelectionRef.current = next;
      setActiveVibeSelection(next);
    }).catch(() => undefined);
  }, [domVersion, clearLocalVibeSelection, sendBridgeCommand]);

  const pickDom = async (params: Record<string, number | boolean>, preview = false) => {
    const seq = preview ? ++hoverSeq.current : ++pickSeq.current;
    const path = activePathRef.current;
    const stage = stageRef.current;
    if (!path || !stage) return;
    const hit = await sendBridgeCommand<DomHit | null>("dom-pick", { ...params, preview }).catch(() => null);
    if (path !== activePathRef.current || seq !== (preview ? hoverSeq.current : pickSeq.current)) return;
    if (preview) return setHoverDom(hit);
    hoverSeq.current++;
    setHoverDom(null);
    if (!hit) return clearLocalVibeSelection(true);
    setSelectedDom(hit);
    if (sidebar) setExpanded(prev => Array.from(new Set([...prev, ...hit.ancestors])));
    if (!vibeModeRef.current) return;
    setMode("dom");
    const { rect, viewport, selector, tag, text, role } = hit;
    const overlayRect = { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
    const next = { path, node: hit, overlayRect, rect, viewport };
    activeVibeSelectionRef.current = next;
    setActiveVibeSelection(next);
    await invoke("OpenVibeComment", {
      kind: "dom-element", source_path: path,
      target_summary: hit.label + (text ? " · " + text.slice(0, 40) : ""),
      anchor_rect: computeClampedAnchorRect(overlayRect, stage.getBoundingClientRect(), stage),
      metadata: { selector, tag, role, text, rect, viewport },
    }).catch(() => undefined);
  };

  const pointInStage = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };
  const stopHover = () => {
    hoverSeq.current++;
    setHoverDom(null);
  };

  const committedOverlayRect =
    activeVibeSelection && activeVibeSelection.path === activePath
      ? activeVibeSelection.overlayRect
      : null;

  const engineBadge = formatEngineBadge(telemetry);
  const fpsDisplay = telemetry ? telemetry.fps : 60;
  const errCount = telemetry ? telemetry.errorCount : 0;

  return (
    <ThemeContext.Provider value={theme}>
      <div
        style={{
          width: "100vw",
          height: "100vh",
          overflow: "hidden",
          background: theme.windowInnerSheet.fill,
          color: theme.textPrimary,
          fontFamily: "var(--crabui-font-sans)",
        }}
      >
        {!activePath ? (
          <ArtifactWelcomeView
            appId="web"
            records={recentRecords}
            locale={env.locale}
            embedded
            onOpenRecord={(nextPath) => {
              void loadHtmlDocument(nextPath).catch(() => undefined);
            }}
          />
        ) : permissionBlocked ? (
          <ArtifactFrame embedded>
            <div
              role="alert"
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 24,
              }}
            >
              <SurfaceBox
                token={theme.inputWell}
                radius={18}
                style={{ width: "100%", maxWidth: 400 }}
                innerStyle={{
                  padding: "22px 24px 20px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  textAlign: "center",
                  gap: 12,
                }}
              >
                <ShieldWarning
                  size={30}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.accentCoral}
                />
                <div
                  style={{
                    fontSize: 13.8,
                    fontWeight: 770,
                    color: theme.textPrimary,
                  }}
                >
                  {t("目录访问权限未开启", "Directory Access Denied")}
                </div>
                <div
                  style={{
                    fontSize: 12.2,
                    lineHeight: 1.56,
                    color: theme.textSecondary,
                    wordBreak: "break-all",
                  }}
                >
                  {t(
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 网页」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Web and retry.`
                  )}
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  icon={
                    <ArrowsClockwise
                      size={12.5}
                      weight="bold"
                      aria-hidden="true"
                    />
                  }
                  onClick={() => {
                    void loadHtmlDocument(activePath).catch(() => undefined);
                  }}
                >
                  {t("重试读取", "Retry")}
                </Button>
              </SurfaceBox>
            </div>
          </ArtifactFrame>
        ) : errorMessage ? (
          <ArtifactFrame embedded>
            <div
              role="alert"
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 24,
              }}
            >
              <SurfaceBox
                token={theme.inputWell}
                radius={18}
                style={{ width: "100%", maxWidth: 440 }}
                innerStyle={{
                  padding: "22px 24px 20px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  textAlign: "center",
                  gap: 12,
                }}
              >
                <WarningCircle
                  size={30}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.accentCoral}
                />
                <div
                  style={{
                    fontSize: 13.8,
                    fontWeight: 770,
                    color: theme.textPrimary,
                  }}
                >
                  {t("网页加载失败", "Failed to Load Webpage")}
                </div>
                <div
                  style={{
                    fontSize: 12.2,
                    lineHeight: 1.55,
                    color: theme.textSecondary,
                    wordBreak: "break-word",
                  }}
                >
                  {errorMessage}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={
                    <ArrowsClockwise
                      size={12.5}
                      weight="bold"
                      aria-hidden="true"
                    />
                  }
                  onClick={() => {
                    void loadHtmlDocument(activePath).catch(() => undefined);
                  }}
                >
                  {t("重新加载", "Reload")}
                </Button>
              </SurfaceBox>
            </div>
          </ArtifactFrame>
        ) : (
          <ArtifactFrame embedded>
            <ArtifactToolbar
              left={
                <>
                <SidebarToggleButton
                  collapsed={!sidebar}
                  label={sidebar ? t("收起 DOM 节点树", "Collapse DOM tree") : t("展开 DOM 节点树", "Expand DOM tree")}
                  onToggle={() => {
                    if (!sidebar && selectedDom) setExpanded(selectedDom.ancestors);
                    setSidebar(v => !v);
                  }}
                />
                <CircleButton size={26} fill={theme.pillControl.fill}
                  borderColor={theme.pillControl.rimStops.mid}
                  aria-label={frozen ? t("继续网页", "Resume page") : t("暂停网页", "Pause page")}
                  title={vibeMode ? t("退出 Vibe 模式后可继续", "Exit Vibe to resume") :
                    frozen ? t("继续网页", "Resume page") : t("暂停网页", "Pause page")}
                  disabled={vibeMode} style={{ color: frozen ? theme.accentCoral : theme.textPrimary }}
                  onClick={() => {
                    manualRef.current = !manualPause;
                    setManualPause(!manualPause);
                    syncFreezeToChild(!manualPause);
                  }}>
                  {frozen ? <Play weight="fill" size={14} /> : <Pause weight="fill" size={14} />}
                </CircleButton>
                <div role="group" aria-label={t("批注方式", "Annotation mode")} style={{ display: "flex", gap: 3 }}>
                  {(["dom", "region"] as const).map(value => (
                    <Button key={value} size="sm" aria-pressed={mode === value}
                      variant={mode === value ? "primary" : "secondary"}
                      onClick={() => {
                        if (mode === value) return;
                        stopHover();
                        clearLocalVibeSelection(true);
                        setMode(value);
                      }}>{value === "dom" ? t("选择 DOM", "DOM") : t("框选区域", "Region")}</Button>
                  ))}
                </div>
                {vibeMode && selectedDom && selectedDom.ancestors.length > 1 &&
                  <Button size="sm" variant="secondary" onClick={() => void pickDom({ id: selectedDom.ancestors[0] })}>
                    {t("父级", "Parent")}
                  </Button>}
                <CircleButton
                  size={25}
                  fill={theme.pillControl.fill}
                  borderColor={theme.pillControl.rimStops.mid}
                  title={t("重新加载网页", "Reload Page")}
                  aria-label={t("重新加载网页", "Reload Page")}
                  onClick={handleReload}
                  style={{ color: theme.textPrimary, flexShrink: 0 }}
                >
                  <ArrowClockwise
                    size={12.5}
                    weight="bold"
                    aria-hidden="true"
                  />
                </CircleButton>
                </>
              }
              right={
                <Switch
                  size="sm"
                  label={t("静音", "Mute")}
                  checked={muted}
                  onChange={handleToggleMute}
                />
              }
            />

            <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
              <ArtifactSidebar collapsed={!sidebar} embedded width={190} gap={2} scrollableX
                onWheel={stopWheelIfScrollable}
                navLabel={t("网页结构", "Document structure")} treeLabel={t("DOM 节点树", "DOM tree")}>
                {domRows.map(row => {
                  const open = row.depth === 0 || expanded.includes(row.id);
                  const toggle = () => setExpanded(prev => open ? prev.filter(id => id !== row.id) : [...prev, row.id]);
                  return <SidebarTreeRow key={row.id} label={row.label} depth={row.depth}
                    dataAttrs={{ "data-web-node": row.id }} selected={row.id === selectedDom?.id}
                    hasChildren={row.depth > 0 && row.hasChildren} expanded={open}
                    onToggleExpand={toggle} onClick={() => {
                      if (!row.depth) return;
                      if (row.hasChildren && !open) toggle();
                      void pickDom({ id: row.id, reveal: true });
                    }} />;
                })}
              </ArtifactSidebar>
            <div
              ref={stageRef}
              role="region"
              aria-label={t("网页交互舞台", "Web Interactive Stage")}
              data-web-stage="true"
              style={{
                flex: 1,
                minHeight: 0,
                position: "relative",
                minWidth: 0,
                height: "100%",
                background:
                  "radial-gradient(circle at 50% 24%, #1E293B 0%, #0F172A 62%, #090D16 100%)",
                overflow: "hidden",
                userSelect: vibeMode ? "none" : "auto",
              }}
            >
              {srcDoc !== null && (
                <iframe
                  key={sandboxRunKey}
                  ref={sandboxIframeRef}
                  title={t(
                    `网页沙箱 · ${activeFileName}`,
                    `Web Sandbox · ${activeFileName}`
                  )}
                  srcDoc={srcDoc}
                  sandbox="allow-scripts"
                  style={{
                    width: "100%",
                    height: "100%",
                    border: "none",
                    display: "block",
                    pointerEvents: frozen ? "none" : "auto",
                    background: "transparent",
                  }}
                />
              )}

              {loading && (
                <div
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 12.5,
                    color: "#94A3B8",
                    pointerEvents: "none",
                  }}
                >
                  {t("正在装载网页沙箱...", "Loading sandboxed webpage...")}
                </div>
              )}

              {vibeMode && (
                <>
                  <div
                    ref={freezeOverlayRef}
                    role="region"
                    aria-label={mode === "dom" ? t("Vibe DOM 选择层", "Vibe DOM picker") : t("Vibe 冻结框选遮罩", "Vibe Frozen Marquee Layer")}
                    tabIndex={0}
                    onPointerDown={e => {
                      if (mode === "region") return handleVibeMarqueePointerDown(e);
                      if (e.button === 0) void pickDom(pointInStage(e));
                    }}
                    onPointerMove={e => {
                      if (mode === "dom" && !e.buttons) void pickDom(pointInStage(e), true);
                    }}
                    onPointerLeave={stopHover}
                    onWheel={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onKeyDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onKeyUp={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    style={{
                      position: "absolute",
                      inset: 0,
                      zIndex: 10,
                      cursor: "crosshair",
                      outline: "none",
                      background: "transparent",
                    }}
                  />

                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      top: 12,
                      right: 12,
                      zIndex: 12,
                      padding: "4px 10px",
                      borderRadius: 999,
                      background: "rgba(255, 77, 45, 0.9)",
                      color: "#FFFFFF",
                      fontSize: 11.2,
                      fontWeight: 760,
                      pointerEvents: "none",
                    }}
                  >
                    {mode === "dom" ? t("已暂停 · 点击选择元素", "Paused · Select an element") : t(
                      "交互已冻结 · 拖拽框选区域",
                      "Stage Frozen · Drag to Select"
                    )}
                  </div>
                </>
              )}

              {vibeMode && hoverDom && mode === "dom" && (
                <div aria-hidden style={{ position: "absolute", zIndex: 11, pointerEvents: "none",
                  left: hoverDom.rect.x + "%", top: hoverDom.rect.y + "%", width: hoverDom.rect.w + "%",
                  height: hoverDom.rect.h + "%", outline: "2px solid #2484fa", background: "#2484fa20" }}>
                  <span style={{ color: "white", background: "#135bbc", font: "12px monospace",
                    padding: "3px 6px", whiteSpace: "nowrap" }}>{hoverDom.label}</span>
                </div>
              )}
              {committedOverlayRect && activeVibeSelection && (
                <div
                  role="status"
                  aria-label={t("当前网页选区区域", "Selected Web Stage Region")}
                  style={{
                    position: "absolute",
                    width: 1,
                    height: 1,
                    overflow: "hidden",
                    clipPath: "inset(50%)",
                    whiteSpace: "nowrap",
                    pointerEvents: "none",
                  }}
                >
                  {`${activeVibeSelection.rect.x}%, ${activeVibeSelection.rect.y}%, ${activeVibeSelection.rect.w}% × ${activeVibeSelection.rect.h}%`}
                </div>
              )}

              <VibeMarqueeOverlays
                committedRect={committedOverlayRect}
                drawingRect={drawingRect}
                committedLabel={
                  committedOverlayRect
                    ? `${Math.round(committedOverlayRect.width)}% × ${Math.round(
                        committedOverlayRect.height
                      )}%`
                    : undefined
                }
                committedDataAttr="data-web-vibe-region"
              />
            </div>
            </div>

            <div
              role="status"
              aria-label={t("网页运行状态栏", "Web Runtime Status Bar")}
              style={{ flexShrink: 0 }}
            >
              <ArtifactStatusBar
                left={
                  <>
                    {`${engineBadge} · ${frozen ? t("已暂停", "Paused") : fpsDisplay + " FPS"} · `}
                    {errCount > 0 ? (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 700 }}
                      >
                        {t(
                          `控制台 ${errCount} 报错`,
                          `${errCount} Console Errors`
                        )}
                      </span>
                    ) : (
                      t("控制台 0 报错", "0 Console Errors")
                    )}
                    {muted && (
                      <span>
                        {" · "}
                        {t("已静音", "Muted")}
                      </span>
                    )}
                    {committedOverlayRect && activeVibeSelection && (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 680 }}
                      >
                        {" · "}
                        {activeVibeSelection.node ? activeVibeSelection.node.label : t(
                          `Vibe 已框选区域 (${activeVibeSelection.rect.x}%, ${activeVibeSelection.rect.y}%, ${activeVibeSelection.rect.w}%×${activeVibeSelection.rect.h}%)`,
                          `Vibe region selected (${activeVibeSelection.rect.x}%, ${activeVibeSelection.rect.y}%, ${activeVibeSelection.rect.w}%×${activeVibeSelection.rect.h}%)`
                        )}
                      </span>
                    )}
                    {!committedOverlayRect && vibeMode && (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 640 }}
                      >
                        {" · "}
                        {t("Vibe 模式已开启", "Vibe Mode Active")}
                      </span>
                    )}
                  </>
                }
                right={t(
                  "4 项键鼠模拟与截屏工具已就绪 · 沙箱禁网运行",
                  "4 input & screenshot tools ready · Network-locked sandbox"
                )}
              />
            </div>
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
