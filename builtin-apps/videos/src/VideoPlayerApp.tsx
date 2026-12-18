import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowsClockwise,
  ShieldWarning,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  getLaunchContext,
  invoke,
  onOpenTarget,
  onSystemEnvChange,
  onVibeModeChange,
  onVibeSelectionClear,
  type CrabSystemEnv,
  type InvokeError,
} from "@crabui/sdk";
import {
  ArtifactFrame,
  ArtifactStatusBar,
  ArtifactWelcomeView,
  Button,
  MediaEnvelopeTrack,
  MediaTransportToolbar,
  SurfaceBox,
  THEME_MAP,
  ThemeContext,
  ToolbarZoom,
  VibeMarqueeOverlays,
  beginWindowPointerDrag,
  formatBytesLabel,
  formatMediaTime,
  useAutoFitZoom,
  type ArtifactWelcomeRecord,
  type VibeMarqueeRect,
  type VibeTimeRange,
} from "@crabui/ui";
import {
  PLAYBACK_SPEEDS,
  clientDragToPercentRect,
  computeFittedVideoBox,
  computeFrameAnchorRect,
  computeRenderedVideoContentRect,
  computeTimelineRangeAnchorRect,
  describeVideoMediaError,
  finalizeVideoFrameSelection,
  formatPlaybackSpeed,
  isSupportedVideoPath,
  roundMediaSec,
  systemVolumeToMediaState,
  type VideoNormalizedRect,
} from "./videoPlayerHelpers";

interface StatPathResult {
  path: string;
  name: string;
  is_directory: boolean;
  size: number;
  mtime_ms: number;
}

interface StreamUrlResult {
  url: string;
  token: string;
  is_directory: boolean;
}

interface LoadedVideoMetadata {
  width: number;
  height: number;
  duration: number;
}

type ActiveVideoVibeSelection =
  | {
      kind: "video-frame";
      path: string;
      time: number;
      rect: VideoNormalizedRect;
      overlayRect: VibeMarqueeRect;
      isFullFrame: boolean;
    }
  | {
      kind: "video-range";
      path: string;
      range: VibeTimeRange;
    };

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function parseOptionalSeekParam(
  params: Record<string, unknown> | undefined
): number | null {
  const raw = params?.time;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  return null;
}

export function VideoPlayerApp() {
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

  const [activeStreamUrl, setActiveStreamUrl] = useState<string | null>(null);
  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [videoMeta, setVideoMeta] = useState<LoadedVideoMetadata | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [loop, setLoopState] = useState(false);
  const [appliedVolumePct, setAppliedVolumePct] = useState<number>(
    () => systemVolumeToMediaState(initialCtx.env.volume).percent
  );

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveVideoVibeSelection | null>(null);
  const [drawingFrameRect, setDrawingFrameRect] =
    useState<VibeMarqueeRect | null>(null);
  const [drawingRange, setDrawingRange] = useState<VibeTimeRange | null>(null);

  const [stageViewport, setStageViewport] = useState<{
    width: number;
    height: number;
  }>({ width: 680, height: 420 });

  const {
    fitWidth,
    zoom,
    min: zoomMin,
    max: zoomMax,
    contentWidth,
    zoomIn,
    zoomOut,
    toggleFitWidth,
    resetZoom,
  } = useAutoFitZoom({
    availableWidth: Math.max(160, stageViewport.width - 44),
    baseWidth: 668,
    min: 50,
    max: 220,
    step: 10,
    defaultFitWidth: true,
  });

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const currentSpeed = PLAYBACK_SPEEDS[speedIdx] ?? 1.0;
  const speedLabel = formatPlaybackSpeed(currentSpeed);
  const durationSec = videoMeta?.duration ?? 0;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const frameBoxRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadSeqRef = useRef(0);
  const pendingInitialSeekRef = useRef<number | null>(
    parseOptionalSeekParam(initialCtx.target?.params)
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
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const currentSpeedRef = useRef<number>(currentSpeed);
  currentSpeedRef.current = currentSpeed;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const durationSecRef = useRef(durationSec);
  durationSecRef.current = durationSec;
  const videoMetaRef = useRef(videoMeta);
  videoMetaRef.current = videoMeta;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const applyVolumeToVideoElement = useCallback((sysVolume: number) => {
    const volState = systemVolumeToMediaState(sysVolume);
    const el = videoRef.current;
    if (el) {
      el.volume = volState.volume;
      el.muted = volState.muted;
      setAppliedVolumePct(el.muted ? 0 : Math.round(el.volume * 100));
    } else {
      setAppliedVolumePct(volState.percent);
    }
  }, []);

  const clearLocalVibeSelection = useCallback((notifyShell: boolean) => {
    const hadSelection = activeVibeSelectionRef.current !== null;
    activeVibeSelectionRef.current = null;
    setActiveVibeSelection(null);
    setDrawingFrameRect(null);
    setDrawingRange(null);
    if (notifyShell && hadSelection) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  const pauseVideoNow = useCallback(() => {
    const el = videoRef.current;
    if (el && !el.paused) {
      el.pause();
    }
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    applyVolumeToVideoElement(env.volume);
  }, [applyVolumeToVideoElement, env.volume]);

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      envRef.current = nextEnv;
      setEnv(nextEnv);
      applyVolumeToVideoElement(nextEnv.volume);
    });
    const offVibe = onVibeModeChange((enabled) => {
      vibeModeRef.current = enabled;
      setVibeMode(enabled);
      if (enabled) {
        pauseVideoNow();
      } else {
        activeVibeSelectionRef.current = null;
        setActiveVibeSelection(null);
        setDrawingFrameRect(null);
        setDrawingRange(null);
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      setDrawingFrameRect(null);
      setDrawingRange(null);
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, [applyVolumeToVideoElement, pauseVideoNow]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const syncPlayhead = () => {
      const el = videoRef.current;
      if (el && !el.paused) {
        const nextT = Number.isFinite(el.currentTime) ? el.currentTime : 0;
        currentTimeRef.current = nextT;
        setCurrentTime(nextT);
        rafId = requestAnimationFrame(syncPlayhead);
      }
    };
    rafId = requestAnimationFrame(syncPlayhead);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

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

  const loadTargetFile = useCallback(
    async (
      targetPath: string,
      options?: {
        backgroundReload?: boolean;
        initialSeekSec?: number | null;
      }
    ) => {
      const isBackground = Boolean(options?.backgroundReload);
      const seq = ++loadSeqRef.current;

      clearLocalVibeSelection(true);
      pauseVideoNow();

      activePathRef.current = targetPath;
      setActivePath(targetPath);
      setActiveFileName(targetPath.split("/").pop() ?? targetPath);
      setPermissionBlocked(false);
      setErrorMessage(null);

      if (options?.initialSeekSec !== undefined) {
        pendingInitialSeekRef.current = options.initialSeekSec;
      } else if (isBackground) {
        pendingInitialSeekRef.current = currentTimeRef.current;
      }

      if (!isBackground) {
        setVideoMeta(null);
        setCurrentTime(0);
        currentTimeRef.current = 0;
        setLoading(true);
      }

      if (!isSupportedVideoPath(targetPath)) {
        setLoading(false);
        setActiveStreamUrl(null);
        setErrorMessage(
          isEnRef.current
            ? "Unsupported video format. Supported formats: MP4, WebM, MOV."
            : "不支持的视频格式，仅支持 MP4、WebM 与 MOV 视频文件。"
        );
        return;
      }

      try {
        const [statRes, streamRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: targetPath }),
          invoke<StreamUrlResult>("GetFileStreamUrl", { path: targetPath }),
        ]);
        if (seq !== loadSeqRef.current) return;

        if (statRes.is_directory) {
          setLoading(false);
          setActiveStreamUrl(null);
          setErrorMessage(
            isEnRef.current
              ? "Target path is a directory, not a video file."
              : "目标路径是目录而非视频文件。"
          );
          return;
        }

        const resolvedUrl = new URL(
          streamRes.url,
          window.location.origin
        ).toString();

        latestKnownMtimeRef.current = statRes.mtime_ms;
        latestKnownSizeRef.current = statRes.size;
        setActiveFileName(statRes.name);
        setFileSizeBytes(statRes.size);
        setActiveStreamUrl(resolvedUrl);

        // 串行化 SetAppWindowState 并跳过过期加载序号，防止快速切换目标时多连接乱序覆盖标题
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
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        setActiveStreamUrl(null);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          const fallback = isEnRef.current
            ? "Unable to open this video file."
            : "无法读取该视频文件，文件可能不存在或已损坏。";
          const detail = err instanceof Error ? err.message : "";
          setErrorMessage(detail ? `${fallback} (${detail})` : fallback);
        }
      }
    },
    [clearLocalVibeSelection, pauseVideoNow]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadTargetFile(initialCtx.target.path, {
        initialSeekSec: parseOptionalSeekParam(initialCtx.target.params),
      });
    } else {
      void refreshRecentList();
    }
  }, [
    initialCtx.target?.params,
    initialCtx.target?.path,
    loadTargetFile,
    refreshRecentList,
  ]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        void loadTargetFile(target.path, {
          initialSeekSec: parseOptionalSeekParam(target.params),
        });
      } else {
        clearLocalVibeSelection(true);
        pauseVideoNow();
        activePathRef.current = null;
        setActivePath(null);
        setActiveFileName("");
        setActiveStreamUrl(null);
        setVideoMeta(null);
        setCurrentTime(0);
        currentTimeRef.current = 0;
        setErrorMessage(null);
        setPermissionBlocked(false);
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [clearLocalVibeSelection, loadTargetFile, pauseVideoNow, refreshRecentList]);

  useEffect(() => {
    if (!activePath || permissionBlocked || errorMessage) return;
    const watchTarget = activePath;
    let cancelled = false;

    // Chromium 同源 HTTP/1.1 连接池上限为 6：严格单飞复用单条 WaitPathChange，避免与 /stream Range 分片请求争抢连接配额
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
            timeout_seconds: 15,
          });
          activeWaitPollRef.current = pollPromise;
          const res = await pollPromise;
          if (activeWaitPollRef.current === pollPromise) {
            activeWaitPollRef.current = null;
          }
          if (cancelled || !res?.changed) continue;
          if (activePathRef.current !== watchTarget) continue;

          const statNow = await invoke<StatPathResult>("StatPath", {
            path: watchTarget,
          });
          if (cancelled || activePathRef.current !== watchTarget) continue;

          const fileChanged =
            Math.abs(statNow.mtime_ms - latestKnownMtimeRef.current) > 1 ||
            statNow.size !== latestKnownSizeRef.current;

          if (fileChanged) {
            await loadTargetFile(watchTarget, { backgroundReload: true });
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
  }, [activePath, errorMessage, loadTargetFile, permissionBlocked]);

  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const measure = () => {
      const nextW = stageEl.clientWidth;
      const nextH = stageEl.clientHeight;
      if (nextW > 20 && nextH > 20) {
        setStageViewport((prev) =>
          Math.abs(prev.width - nextW) < 1 &&
          Math.abs(prev.height - nextH) < 1
            ? prev
            : { width: nextW, height: nextH }
        );
      }
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [activePath, errorMessage, loading, permissionBlocked]);

  const seekTo = useCallback((nextSec: number) => {
    const dur = durationSecRef.current;
    const clamped =
      dur > 0 ? Math.max(0, Math.min(dur, nextSec)) : Math.max(0, nextSec);
    const el = videoRef.current;
    if (el) {
      try {
        el.currentTime = clamped;
      } catch {
        // Ignore seek before media element reaches HAVE_METADATA
      }
    }
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
  }, []);

  const handleTogglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || !videoMetaRef.current) return;
    if (el.paused) {
      const dur = durationSecRef.current;
      if (dur > 0 && el.currentTime >= dur - 0.05) {
        el.currentTime = 0;
        currentTimeRef.current = 0;
        setCurrentTime(0);
      }
      el.playbackRate = currentSpeedRef.current;
      void el.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      el.pause();
    }
  }, []);

  const handleCycleSpeed = useCallback(() => {
    setSpeedIdx((prevIdx) => {
      const nextIdx = (prevIdx + 1) % PLAYBACK_SPEEDS.length;
      const nextSpeed = PLAYBACK_SPEEDS[nextIdx] ?? 1.0;
      currentSpeedRef.current = nextSpeed;
      if (videoRef.current) {
        videoRef.current.playbackRate = nextSpeed;
      }
      return nextIdx;
    });
  }, []);

  const handleToggleLoop = useCallback((nextLoop: boolean) => {
    loopRef.current = nextLoop;
    setLoopState(nextLoop);
    if (videoRef.current) {
      videoRef.current.loop = nextLoop;
    }
  }, []);

  const handleFramePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!vibeModeRef.current || e.button !== 0) return;
      const frameEl = frameBoxRef.current;
      const meta = videoMetaRef.current;
      if (!frameEl || !meta) return;

      const boxRect = frameEl.getBoundingClientRect();
      if (boxRect.width <= 0 || boxRect.height <= 0) return;
      const contentRect = computeRenderedVideoContentRect(
        boxRect,
        meta.width,
        meta.height
      );

      e.preventDefault();
      pauseVideoNow();
      const capturedTime = roundMediaSec(
        videoRef.current ? videoRef.current.currentTime : currentTimeRef.current
      );
      const startX = e.clientX;
      const startY = e.clientY;

      beginWindowPointerDrag(e, {
        onStart: () => {
          setDrawingRange(null);
          setDrawingFrameRect(
            clientDragToPercentRect(startX, startY, startX, startY, contentRect)
          );
        },
        onMove: (ev) => {
          setDrawingFrameRect(
            clientDragToPercentRect(
              startX,
              startY,
              ev.clientX,
              ev.clientY,
              contentRect
            )
          );
        },
        onEnd: (ev) => {
          setDrawingFrameRect(null);
          if (!vibeModeRef.current) return;
          const currentPath = activePathRef.current;
          if (!currentPath) return;

          const resolved = finalizeVideoFrameSelection({
            startClientX: startX,
            startClientY: startY,
            endClientX: ev.clientX,
            endClientY: ev.clientY,
            contentRect,
          });

          const nextSel: ActiveVideoVibeSelection = {
            kind: "video-frame",
            path: currentPath,
            time: capturedTime,
            rect: resolved.metaRect,
            overlayRect: resolved.overlayRect,
            isFullFrame: resolved.isFullFrame,
          };
          activeVibeSelectionRef.current = nextSel;
          setActiveVibeSelection(nextSel);

          const tc = formatMediaTime(capturedTime);
          const { x, y, w, h } = resolved.metaRect;
          const summary = resolved.isFullFrame
            ? isEnRef.current
              ? `Full Frame (${tc})`
              : `整帧画面 (${tc})`
            : isEnRef.current
              ? `Frame Region (${Math.round(x)}%, ${Math.round(y)}% · ${Math.round(w)}% × ${Math.round(h)}%) @ ${tc}`
              : `画面区域 (${Math.round(x)}%, ${Math.round(y)}% · ${Math.round(w)}% × ${Math.round(h)}%) @ ${tc}`;

          const anchorRect = computeFrameAnchorRect(
            resolved.overlayRect,
            contentRect,
            stageRef.current
          );

          void invoke("OpenVibeComment", {
            kind: "video-frame",
            source_path: currentPath,
            target_summary: summary,
            anchor_rect: anchorRect,
            metadata: {
              time: capturedTime,
              rect: resolved.metaRect,
            },
          }).catch(() => undefined);
        },
      });
    },
    [pauseVideoNow]
  );

  const handleTimelinePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const trackEl = timelineRef.current;
      const dur = durationSecRef.current;
      if (e.button !== 0 || !trackEl || dur <= 0) return;

      const trackRect = trackEl.getBoundingClientRect();
      if (trackRect.width <= 0) return;
      e.preventDefault();

      const clientXToSec = (clientX: number) => {
        const ratio = Math.max(
          0,
          Math.min(1, (clientX - trackRect.left) / trackRect.width)
        );
        return roundMediaSec(ratio * dur);
      };

      const startX = e.clientX;
      const startSec = clientXToSec(startX);

      if (!vibeModeRef.current) {
        beginWindowPointerDrag(e, {
          onStart: () => seekTo(startSec),
          onMove: (ev) => seekTo(clientXToSec(ev.clientX)),
        });
        return;
      }

      const minSpanSec = Math.min(0.25, Math.max(0.05, dur * 0.02));
      let latestRange: VibeTimeRange = {
        startSec,
        endSec: startSec,
      };

      beginWindowPointerDrag(e, {
        onStart: () => {
          pauseVideoNow();
          setDrawingFrameRect(null);
          setDrawingRange(latestRange);
        },
        onMove: (ev) => {
          const curSec = clientXToSec(ev.clientX);
          latestRange = {
            startSec: Math.min(startSec, curSec),
            endSec: Math.max(startSec, curSec),
          };
          setDrawingRange(latestRange);
        },
        onEnd: (ev) => {
          setDrawingRange(null);
          if (!vibeModeRef.current) return;
          const dxPx = Math.abs(ev.clientX - startX);
          if (
            dxPx < 6 ||
            latestRange.endSec - latestRange.startSec < minSpanSec
          ) {
            clearLocalVibeSelection(true);
            seekTo(startSec);
            return;
          }

          const currentPath = activePathRef.current;
          if (!currentPath) return;

          const startVal = roundMediaSec(latestRange.startSec);
          const endVal = roundMediaSec(latestRange.endSec);
          const committedRange: VibeTimeRange = {
            startSec: startVal,
            endSec: endVal,
          };

          seekTo(startVal);
          const nextSel: ActiveVideoVibeSelection = {
            kind: "video-range",
            path: currentPath,
            range: committedRange,
          };
          activeVibeSelectionRef.current = nextSel;
          setActiveVibeSelection(nextSel);

          const sLabel = formatMediaTime(startVal);
          const eLabel = formatMediaTime(endVal);
          const spanLabel = (endVal - startVal).toFixed(1);
          const summary = isEnRef.current
            ? `Time Range ${sLabel} ~ ${eLabel} (${spanLabel}s)`
            : `时间段 ${sLabel} ~ ${eLabel}（共 ${spanLabel}s）`;

          const anchorRect = computeTimelineRangeAnchorRect(
            committedRange,
            dur,
            trackRect
          );

          void invoke("OpenVibeComment", {
            kind: "video-range",
            source_path: currentPath,
            target_summary: summary,
            anchor_rect: anchorRect,
            metadata: {
              start: startVal,
              end: endVal,
            },
          }).catch(() => undefined);
        },
      });
    },
    [clearLocalVibeSelection, pauseVideoNow, seekTo]
  );

  const handleTimelineKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const dur = durationSecRef.current;
      if (dur <= 0) return;
      const step = e.shiftKey ? 5 : Math.min(1, Math.max(0.2, dur * 0.05));
      switch (e.key) {
        case "ArrowRight":
        case "ArrowUp":
          e.preventDefault();
          seekTo(currentTimeRef.current + step);
          break;
        case "ArrowLeft":
        case "ArrowDown":
          e.preventDefault();
          seekTo(currentTimeRef.current - step);
          break;
        case "Home":
          e.preventDefault();
          seekTo(0);
          break;
        case "End":
          e.preventDefault();
          seekTo(dur);
          break;
        default:
          break;
      }
    },
    [seekTo]
  );

  const fittedBox = useMemo(
    () =>
      computeFittedVideoBox({
        targetWidth: contentWidth,
        videoWidth: videoMeta?.width ?? 16,
        videoHeight: videoMeta?.height ?? 9,
      }),
    [contentWidth, videoMeta?.height, videoMeta?.width]
  );

  const committedFrameSelection =
    activeVibeSelection &&
    activeVibeSelection.path === activePath &&
    activeVibeSelection.kind === "video-frame"
      ? activeVibeSelection
      : null;

  const activeTimeRange: VibeTimeRange | null =
    drawingRange ??
    (activeVibeSelection &&
    activeVibeSelection.path === activePath &&
    activeVibeSelection.kind === "video-range"
      ? activeVibeSelection.range
      : null);

  const resolutionLabel = videoMeta
    ? `${videoMeta.width} × ${videoMeta.height}`
    : "—";
  const sizeLabel = formatBytesLabel(fileSizeBytes);
  const volumeLabel =
    appliedVolumePct <= 0
      ? t("静音 0%", "Muted 0%")
      : t(`音量 ${appliedVolumePct}%`, `Vol ${appliedVolumePct}%`);

  const stageBg = theme.isDarkText ? "#ECEFF5" : "#11141C";

  return (
    <ThemeContext.Provider value={theme}>
      <div
        style={{
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: theme.windowInnerSheet.fill,
          fontFamily: env.font_family || "var(--crabui-font-sans)",
        }}
      >
        {activePath === null ? (
          <ArtifactWelcomeView
            appId="videos"
            embedded
            records={recentRecords}
            locale={env.locale}
            onOpenRecord={(nextPath) => {
              void loadTargetFile(nextPath);
            }}
          />
        ) : permissionBlocked ? (
          <ArtifactFrame embedded>
            <div
              role="region"
              aria-label={t("目录访问受限", "Directory Access Restricted")}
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 视频」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Videos and retry.`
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
                  onClick={() => void loadTargetFile(activePath)}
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
                style={{ width: "100%", maxWidth: 460 }}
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
                  {t("视频无法播放", "Unable to Play Video")}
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
                  onClick={() => void loadTargetFile(activePath)}
                >
                  {t("重新加载", "Reload")}
                </Button>
              </SurfaceBox>
            </div>
          </ArtifactFrame>
        ) : (
          <ArtifactFrame embedded>
            <MediaTransportToolbar
              dataPrefix="video"
              currentTime={currentTime}
              durationSec={durationSec}
              isPlaying={isPlaying}
              speedLabel={speedLabel}
              loop={loop}
              locale={env.locale}
              onTogglePlay={handleTogglePlay}
              onStepBackward={() => seekTo(currentTimeRef.current - 5)}
              onStepForward={() => seekTo(currentTimeRef.current + 5)}
              onCycleSpeed={handleCycleSpeed}
              onToggleLoop={handleToggleLoop}
              rightExtra={
                <ToolbarZoom
                  zoom={zoom}
                  min={zoomMin}
                  max={zoomMax}
                  fitWidth={fitWidth}
                  onToggleFitWidth={toggleFitWidth}
                  locale={env.locale}
                  onZoomOut={zoomOut}
                  onZoomIn={zoomIn}
                  onReset={resetZoom}
                />
              }
            />

            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                background: stageBg,
              }}
            >
              <div
                ref={stageRef}
                style={{
                  position: "relative",
                  flex: 1,
                  minHeight: 0,
                  padding: "16px 22px",
                  display: "flex",
                  overflow: "auto",
                }}
              >
                {activeStreamUrl && (
                  <div
                    ref={frameBoxRef}
                    role="region"
                    aria-label={t("视频画面舞台", "Video Frame Stage")}
                    data-video-frame-stage="true"
                    onPointerDown={handleFramePointerDown}
                    onClick={() => {
                      if (!vibeModeRef.current) {
                        handleTogglePlay();
                      }
                    }}
                    style={{
                      position: "relative",
                      width: fittedBox.width,
                      height: fittedBox.height,
                      margin: "auto",
                      background: "#0B0D12",
                      border: `1.2px solid ${
                        committedFrameSelection || vibeMode
                          ? theme.accentCoral
                          : theme.divider
                      }`,
                      boxShadow: theme.isDarkText
                        ? "0 10px 26px rgba(15, 23, 42, 0.14)"
                        : "0 14px 32px rgba(0, 0, 0, 0.48)",
                      overflow: "hidden",
                      cursor: vibeMode ? "crosshair" : "pointer",
                      userSelect: "none",
                      flexShrink: 0,
                      opacity: loading && !videoMeta ? 0.04 : 1,
                      transition: "opacity 120ms ease",
                    }}
                  >
                    <video
                      ref={videoRef}
                      src={activeStreamUrl}
                      aria-label={activeFileName}
                      preload="metadata"
                      playsInline
                      loop={loop}
                      onLoadedMetadata={(ev) => {
                        const el = ev.currentTarget;
                        if (el.videoWidth <= 0 || el.videoHeight <= 0) {
                          el.pause();
                          setIsPlaying(false);
                          setLoading(false);
                          setErrorMessage(
                            describeVideoMediaError(
                              0,
                              undefined,
                              isEnRef.current
                            )
                          );
                          return;
                        }
                        const dur =
                          Number.isFinite(el.duration) && el.duration > 0
                            ? el.duration
                            : 0;
                        el.playbackRate = currentSpeedRef.current;
                        el.loop = loopRef.current;
                        const volState = systemVolumeToMediaState(
                          envRef.current.volume
                        );
                        el.volume = volState.volume;
                        el.muted = volState.muted;
                        setAppliedVolumePct(
                          el.muted ? 0 : Math.round(el.volume * 100)
                        );
                        setVideoMeta({
                          width: el.videoWidth,
                          height: el.videoHeight,
                          duration: dur,
                        });
                        if (pendingInitialSeekRef.current !== null && dur > 0) {
                          const targetSec = Math.max(
                            0,
                            Math.min(dur, pendingInitialSeekRef.current)
                          );
                          pendingInitialSeekRef.current = null;
                          el.currentTime = targetSec;
                          currentTimeRef.current = targetSec;
                          setCurrentTime(targetSec);
                        } else {
                          pendingInitialSeekRef.current = null;
                          const cur = Number.isFinite(el.currentTime)
                            ? el.currentTime
                            : 0;
                          currentTimeRef.current = cur;
                          setCurrentTime(cur);
                        }
                        setLoading(false);
                      }}
                      onDurationChange={(ev) => {
                        const dur = ev.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) {
                          setVideoMeta((prev) =>
                            prev ? { ...prev, duration: dur } : prev
                          );
                        }
                      }}
                      onTimeUpdate={(ev) => {
                        const cur = ev.currentTarget.currentTime;
                        if (Number.isFinite(cur)) {
                          currentTimeRef.current = cur;
                          setCurrentTime(cur);
                        }
                      }}
                      onSeeked={(ev) => {
                        const cur = ev.currentTarget.currentTime;
                        if (Number.isFinite(cur)) {
                          currentTimeRef.current = cur;
                          setCurrentTime(cur);
                        }
                      }}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={(ev) => {
                        if (!ev.currentTarget.loop) {
                          setIsPlaying(false);
                        }
                      }}
                      onVolumeChange={(ev) => {
                        const el = ev.currentTarget;
                        setAppliedVolumePct(
                          el.muted ? 0 : Math.round(el.volume * 100)
                        );
                      }}
                      onError={(ev) => {
                        const mediaErr = ev.currentTarget.error;
                        setIsPlaying(false);
                        setLoading(false);
                        setErrorMessage(
                          describeVideoMediaError(
                            mediaErr?.code,
                            mediaErr?.message,
                            isEnRef.current
                          )
                        );
                      }}
                      style={{
                        width: "100%",
                        height: "100%",
                        display: "block",
                        objectFit: "fill",
                        pointerEvents: "none",
                      }}
                    />

                    <VibeMarqueeOverlays
                      committedRect={
                        committedFrameSelection?.overlayRect ?? null
                      }
                      drawingRect={drawingFrameRect}
                      committedDataAttr="data-video-frame-selection"
                      committedLabel={
                        committedFrameSelection
                          ? `@${formatMediaTime(committedFrameSelection.time)} · ${Math.round(committedFrameSelection.rect.w)}% × ${Math.round(committedFrameSelection.rect.h)}%`
                          : undefined
                      }
                    />
                  </div>
                )}

                {loading && !videoMeta && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      fontSize: 12.5,
                      color: theme.textMuted,
                      pointerEvents: "none",
                    }}
                  >
                    {t("正在加载视频流...", "Loading video stream...")}
                  </div>
                )}
              </div>

              <div
                onKeyDown={handleTimelineKeyDown}
                style={{
                  padding: "10px 16px 9px",
                  borderTop: `1px solid ${theme.divider}`,
                  background: theme.windowInnerSheet.fill,
                  flexShrink: 0,
                }}
              >
                <MediaEnvelopeTrack
                  trackRef={timelineRef}
                  durationSec={durationSec}
                  currentTime={currentTime}
                  activeTimeRange={activeTimeRange}
                  vibeActive={vibeMode}
                  height={32}
                  rulerSteps={4}
                  playheadColor="#E11D48"
                  playedBarColor={theme.isDarkText ? "#475569" : "#94A3B8"}
                  highlightBorderWhenVibe
                  showSpanInBadge
                  trackDataAttr="data-video-timeline"
                  selectionDataAttr="data-video-timeline-selection"
                  badgeDataAttr="data-video-range-badge"
                  ariaLabel={t("视频时间轴", "Video Timeline")}
                  onPointerDown={handleTimelinePointerDown}
                />
              </div>
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {`${activeFileName} · ${resolutionLabel} · ${formatMediaTime(durationSec, false)} · ${sizeLabel} · ${volumeLabel}`}
                  {committedFrameSelection && (
                    <span
                      style={{ color: theme.accentCoral, fontWeight: 680 }}
                    >
                      {" · "}
                      {committedFrameSelection.isFullFrame
                        ? t(
                            `Vibe 已选整帧 @ ${formatMediaTime(committedFrameSelection.time)}`,
                            `Vibe full frame @ ${formatMediaTime(committedFrameSelection.time)}`
                          )
                        : t(
                            `Vibe 已选画面 (${committedFrameSelection.rect.x}%, ${committedFrameSelection.rect.y}%, ${committedFrameSelection.rect.w}%×${committedFrameSelection.rect.h}%) @ ${formatMediaTime(committedFrameSelection.time)}`,
                            `Vibe frame region (${committedFrameSelection.rect.x}%, ${committedFrameSelection.rect.y}%, ${committedFrameSelection.rect.w}%×${committedFrameSelection.rect.h}%) @ ${formatMediaTime(committedFrameSelection.time)}`
                          )}
                    </span>
                  )}
                  {activeVibeSelection &&
                    activeVibeSelection.path === activePath &&
                    activeVibeSelection.kind === "video-range" && (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 680 }}
                      >
                        {" · "}
                        {t(
                          `Vibe 已选区间 ${formatMediaTime(activeVibeSelection.range.startSec)} ~ ${formatMediaTime(activeVibeSelection.range.endSec)}`,
                          `Vibe range ${formatMediaTime(activeVibeSelection.range.startSec)} ~ ${formatMediaTime(activeVibeSelection.range.endSec)}`
                        )}
                      </span>
                    )}
                  {(!activeVibeSelection ||
                    activeVibeSelection.path !== activePath) &&
                    vibeMode && (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 640 }}
                      >
                        {" · "}
                        {t("Vibe 模式已开启", "Vibe Mode Active")}
                      </span>
                    )}
                </span>
              }
              right={`${formatMediaTime(currentTime)} / ${formatMediaTime(durationSec, false)} · ${speedLabel} · ${fitWidth ? t(`适应宽度 (${zoom}%)`, `Fit Width (${zoom}%)`) : `${zoom}%`}`}
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
