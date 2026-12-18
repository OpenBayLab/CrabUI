import React, {
  useCallback,
  useEffect,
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
  MediaTransportToolbar,
  SurfaceBox,
  THEME_MAP,
  ThemeContext,
  beginWindowPointerDrag,
  formatBytesLabel,
  formatMediaTime,
  solidRim,
  type ArtifactWelcomeRecord,
  type VibeTimeRange,
} from "@crabui/ui";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, {
  type Region,
} from "wavesurfer.js/dist/plugins/regions.esm.js";
import {
  FLAT_PLACEHOLDER_PEAKS,
  PLAYBACK_SPEEDS,
  REAL_WAVEFORM_MAX_BYTES,
  computeWaveformRangeAnchorRect,
  describeAudioMediaError,
  estimateBitrateKbpsLabel,
  formatAudioChannelsLabel,
  formatPlaybackSpeed,
  getAudioFormatShortLabel,
  isSupportedAudioPath,
  roundMediaSec,
  systemVolumeToMediaState,
} from "./audioPlayerHelpers";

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

type AudioRenderMode = "waveform" | "stream-fallback";

interface LoadedAudioMetadata {
  duration: number;
  channels: number | null;
  mode: AudioRenderMode;
}

interface CommittedAudioRangeSelection {
  path: string;
  range: VibeTimeRange;
}

const REGION_FILL_COLOR = "rgba(255, 77, 45, 0.2)";
const WAVEFORM_HEIGHT_PX = 196;
const RULER_STEPS = 6;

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

function decorateRegionElement(
  region: Region,
  accentCoral: string,
  badgeText?: string
): void {
  const el = region.element;
  if (!el) return;
  // Shadow DOM 内的 Region 默认 pointerEvents: "all" 会拦截后续重拖选区，设为 none 让波形容器统一捕获指针
  el.style.pointerEvents = "none";
  el.style.borderLeft = `2.5px solid ${accentCoral}`;
  el.style.borderRight = `2.5px solid ${accentCoral}`;
  el.style.boxSizing = "border-box";
  if (badgeText !== undefined) {
    const badge = document.createElement("span");
    badge.textContent = badgeText;
    Object.assign(badge.style, {
      position: "absolute",
      top: "8px",
      left: "5px",
      background: accentCoral,
      color: "#FFFFFF",
      fontSize: "12px",
      fontWeight: "780",
      padding: "1px 6px",
      whiteSpace: "nowrap",
      fontFamily: "var(--crabui-font-mono)",
      pointerEvents: "none",
    });
    region.setContent(badge);
  }
}

export function AudioPlayerApp() {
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

  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [pendingMode, setPendingMode] = useState<AudioRenderMode>("waveform");
  const [audioMeta, setAudioMeta] = useState<LoadedAudioMetadata | null>(null);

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
  const [committedSelection, setCommittedSelection] =
    useState<CommittedAudioRangeSelection | null>(null);
  const [drawingRange, setDrawingRange] = useState<VibeTimeRange | null>(null);

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const currentSpeed = PLAYBACK_SPEEDS[speedIdx] ?? 1.0;
  const speedLabel = formatPlaybackSpeed(currentSpeed);
  const durationSec = audioMeta?.duration ?? 0;
  const effectiveMode: AudioRenderMode = audioMeta?.mode ?? pendingMode;

  const waveformSliderRef = useRef<HTMLDivElement | null>(null);
  const waveMountRef = useRef<HTMLDivElement | null>(null);
  const audioMountRef = useRef<HTMLDivElement | null>(null);

  const waveSurferRef = useRef<WaveSurfer | null>(null);
  const regionsPluginRef = useRef<RegionsPlugin | null>(null);
  const activeAudioElRef = useRef<HTMLAudioElement | null>(null);
  const cleanupActiveInstanceRef = useRef<(() => void) | null>(null);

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
  const themeRef = useRef(theme);
  themeRef.current = theme;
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
  const committedSelectionRef = useRef(committedSelection);
  committedSelectionRef.current = committedSelection;

  const destroyActivePlayer = useCallback(() => {
    if (cleanupActiveInstanceRef.current) {
      cleanupActiveInstanceRef.current();
      cleanupActiveInstanceRef.current = null;
    }
    regionsPluginRef.current = null;
    if (waveSurferRef.current) {
      try {
        waveSurferRef.current.destroy();
      } catch {
        // Ignore teardown errors on partially initialized instances
      }
      waveSurferRef.current = null;
    }
    if (activeAudioElRef.current) {
      const el = activeAudioElRef.current;
      activeAudioElRef.current = null;
      try {
        el.pause();
        el.removeAttribute("src");
        el.load();
        el.remove();
      } catch {
        // Ignore detached audio cleanup errors
      }
    }
    if (waveMountRef.current) {
      waveMountRef.current.innerHTML = "";
    }
  }, []);

  useEffect(() => {
    return () => {
      destroyActivePlayer();
    };
  }, [destroyActivePlayer]);

  const applyVolumeToAudioElement = useCallback((sysVolume: number) => {
    const volState = systemVolumeToMediaState(sysVolume);
    const el = activeAudioElRef.current;
    if (el) {
      el.volume = volState.volume;
      el.muted = volState.muted;
      setAppliedVolumePct(el.muted ? 0 : Math.round(el.volume * 100));
    } else {
      setAppliedVolumePct(volState.percent);
    }
  }, []);

  const clearRegionsAndLocalSelection = useCallback((notifyShell: boolean) => {
    const hadSelection = committedSelectionRef.current !== null;
    committedSelectionRef.current = null;
    setCommittedSelection(null);
    setDrawingRange(null);
    regionsPluginRef.current?.clearRegions();
    if (notifyShell && hadSelection) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  const pauseAudioNow = useCallback(() => {
    const el = activeAudioElRef.current;
    if (el && !el.paused) {
      el.pause();
    }
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    applyVolumeToAudioElement(env.volume);
  }, [applyVolumeToAudioElement, env.volume]);

  useEffect(() => {
    const ws = waveSurferRef.current;
    if (!ws) return;
    const unplayedColor = theme.isDarkText ? "#CBD5E1" : "#334155";
    const playedColor = theme.isDarkText ? "#4F46E5" : "#818CF8";
    ws.setOptions({
      waveColor: unplayedColor,
      progressColor: playedColor,
      cursorColor: "#4F46E5",
    });
  }, [theme.isDarkText]);

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      envRef.current = nextEnv;
      setEnv(nextEnv);
      applyVolumeToAudioElement(nextEnv.volume);
    });
    const offVibe = onVibeModeChange((enabled) => {
      vibeModeRef.current = enabled;
      setVibeMode(enabled);
      if (enabled) {
        pauseAudioNow();
      } else {
        committedSelectionRef.current = null;
        setCommittedSelection(null);
        setDrawingRange(null);
        regionsPluginRef.current?.clearRegions();
      }
    });
    const offClear = onVibeSelectionClear(() => {
      committedSelectionRef.current = null;
      setCommittedSelection(null);
      setDrawingRange(null);
      regionsPluginRef.current?.clearRegions();
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, [applyVolumeToAudioElement, pauseAudioNow]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const syncPlayhead = () => {
      const el = activeAudioElRef.current;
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

  const waitForWaveMountElement =
    useCallback(async (): Promise<HTMLDivElement | null> => {
      if (waveMountRef.current) return waveMountRef.current;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      );
      return waveMountRef.current;
    }, []);

  const mountWaveSurferForStream = useCallback(
    async (params: {
      seq: number;
      streamUrl: string;
      sizeBytes: number;
      mode: AudioRenderMode;
    }) => {
      const { seq, streamUrl, mode } = params;
      const containerEl = await waitForWaveMountElement();
      if (!containerEl || seq !== loadSeqRef.current) return;

      destroyActivePlayer();

      const audioEl = document.createElement("audio");
      audioEl.preload = "metadata";
      audioEl.loop = loopRef.current;
      audioEl.playbackRate = currentSpeedRef.current;
      audioEl.setAttribute("aria-hidden", "true");
      audioEl.style.display = "none";

      const volState = systemVolumeToMediaState(envRef.current.volume);
      audioEl.volume = volState.volume;
      audioEl.muted = volState.muted;
      setAppliedVolumePct(
        audioEl.muted ? 0 : Math.round(audioEl.volume * 100)
      );

      audioMountRef.current?.appendChild(audioEl);
      activeAudioElRef.current = audioEl;

      let settledError = false;
      const failWithAudioError = (code?: number, detail?: string) => {
        if (seq !== loadSeqRef.current || settledError) return;
        settledError = true;
        destroyActivePlayer();
        setIsPlaying(false);
        setLoading(false);
        setAudioMeta(null);
        setErrorMessage(describeAudioMediaError(code, detail, isEnRef.current));
      };

      const onAudioTimeUpdate = () => {
        if (seq !== loadSeqRef.current) return;
        const cur = audioEl.currentTime;
        if (Number.isFinite(cur)) {
          currentTimeRef.current = cur;
          setCurrentTime(cur);
        }
      };
      const onAudioPlay = () => {
        if (seq !== loadSeqRef.current) return;
        setIsPlaying(true);
      };
      const onAudioPause = () => {
        if (seq !== loadSeqRef.current) return;
        setIsPlaying(false);
      };
      const onAudioEnded = () => {
        if (seq !== loadSeqRef.current) return;
        if (!audioEl.loop) {
          setIsPlaying(false);
        }
      };
      const onAudioVolumeChange = () => {
        if (seq !== loadSeqRef.current) return;
        setAppliedVolumePct(
          audioEl.muted ? 0 : Math.round(audioEl.volume * 100)
        );
      };
      const onAudioError = () => {
        failWithAudioError(
          audioEl.error?.code,
          audioEl.error?.message
        );
      };

      audioEl.addEventListener("timeupdate", onAudioTimeUpdate);
      audioEl.addEventListener("seeked", onAudioTimeUpdate);
      audioEl.addEventListener("play", onAudioPlay);
      audioEl.addEventListener("pause", onAudioPause);
      audioEl.addEventListener("ended", onAudioEnded);
      audioEl.addEventListener("volumechange", onAudioVolumeChange);
      // WaveSurfer.load 在损坏文件上等待 loadedmetadata 不会自动 reject，必须同时监听原生 audio error
      audioEl.addEventListener("error", onAudioError);

      cleanupActiveInstanceRef.current = () => {
        audioEl.removeEventListener("timeupdate", onAudioTimeUpdate);
        audioEl.removeEventListener("seeked", onAudioTimeUpdate);
        audioEl.removeEventListener("play", onAudioPlay);
        audioEl.removeEventListener("pause", onAudioPause);
        audioEl.removeEventListener("ended", onAudioEnded);
        audioEl.removeEventListener("volumechange", onAudioVolumeChange);
        audioEl.removeEventListener("error", onAudioError);
      };

      const curTheme = themeRef.current;
      const unplayedColor = curTheme.isDarkText ? "#CBD5E1" : "#334155";
      const playedColor = curTheme.isDarkText ? "#4F46E5" : "#818CF8";

      const finalizeReady = (ws: WaveSurfer, resolvedMode: AudioRenderMode) => {
        if (seq !== loadSeqRef.current || settledError) return;
        const dur = ws.getDuration();
        if (!Number.isFinite(dur) || dur <= 0) {
          failWithAudioError(
            undefined,
            isEnRef.current ? "Invalid zero duration" : "无效的零时长音频流"
          );
          return;
        }
        const decoded = ws.getDecodedData();
        const channels =
          resolvedMode === "waveform"
            ? (decoded?.numberOfChannels ?? null)
            : null;

        audioEl.playbackRate = currentSpeedRef.current;
        audioEl.loop = loopRef.current;
        applyVolumeToAudioElement(envRef.current.volume);

        durationSecRef.current = dur;
        setAudioMeta({
          duration: dur,
          channels,
          mode: resolvedMode,
        });

        if (pendingInitialSeekRef.current !== null) {
          const targetSec = Math.max(
            0,
            Math.min(dur, pendingInitialSeekRef.current)
          );
          pendingInitialSeekRef.current = null;
          ws.setTime(targetSec);
          currentTimeRef.current = targetSec;
          setCurrentTime(targetSec);
        } else {
          const cur = Number.isFinite(audioEl.currentTime)
            ? audioEl.currentTime
            : 0;
          currentTimeRef.current = cur;
          setCurrentTime(cur);
        }
        setLoading(false);
      };

      if (mode === "stream-fallback") {
        // > 32 MB 大文件先由原生 <audio> 走 HTTP 206 Range 读取头部元数据，拿到 duration 后再注入平直占位 peaks，阻止 WaveSurfer 内部发起全量 fetch
        const onLoadedMetadata = () => {
          audioEl.removeEventListener("loadedmetadata", onLoadedMetadata);
          if (seq !== loadSeqRef.current || settledError) return;

          const dur = audioEl.duration;
          if (!Number.isFinite(dur) || dur <= 0) {
            failWithAudioError(
              undefined,
              isEnRef.current ? "Invalid audio duration" : "音频元数据时长无效"
            );
            return;
          }

          const regions = RegionsPlugin.create();
          const ws = WaveSurfer.create({
            container: containerEl,
            media: audioEl,
            peaks: [FLAT_PLACEHOLDER_PEAKS],
            duration: dur,
            height: WAVEFORM_HEIGHT_PX,
            waveColor: unplayedColor,
            progressColor: playedColor,
            cursorColor: "#4F46E5",
            cursorWidth: 2,
            barWidth: 3,
            barGap: 2,
            barRadius: 2,
            barHeight: 0.84,
            barMinHeight: 4,
            normalize: false,
            interact: false,
            dragToSeek: false,
            hideScrollbar: true,
            plugins: [regions],
          });

          waveSurferRef.current = ws;
          regionsPluginRef.current = regions;

          ws.on("error", (err) => {
            failWithAudioError(
              audioEl.error?.code,
              err instanceof Error ? err.message : String(err)
            );
          });
          ws.once("ready", () => {
            finalizeReady(ws, "stream-fallback");
          });
        };

        audioEl.addEventListener("loadedmetadata", onLoadedMetadata);
        const prevCleanup = cleanupActiveInstanceRef.current;
        cleanupActiveInstanceRef.current = () => {
          audioEl.removeEventListener("loadedmetadata", onLoadedMetadata);
          prevCleanup?.();
        };
        audioEl.src = streamUrl;
        return;
      }

      const regions = RegionsPlugin.create();
      const ws = WaveSurfer.create({
        container: containerEl,
        media: audioEl,
        height: WAVEFORM_HEIGHT_PX,
        waveColor: unplayedColor,
        progressColor: playedColor,
        cursorColor: "#4F46E5",
        cursorWidth: 2,
        barWidth: 3,
        barGap: 2,
        barRadius: 2,
        barHeight: 0.84,
        barMinHeight: 3,
        normalize: true,
        interact: false,
        dragToSeek: false,
        hideScrollbar: true,
        sampleRate: 8000,
        plugins: [regions],
      });

      waveSurferRef.current = ws;
      regionsPluginRef.current = regions;

      ws.on("error", (err) => {
        failWithAudioError(
          audioEl.error?.code,
          err instanceof Error ? err.message : String(err)
        );
      });
      ws.once("ready", () => {
        finalizeReady(ws, "waveform");
      });

      await ws.load(streamUrl).catch((err) => {
        failWithAudioError(
          audioEl.error?.code,
          err instanceof Error ? err.message : String(err)
        );
      });
    },
    [applyVolumeToAudioElement, destroyActivePlayer, waitForWaveMountElement]
  );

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

      clearRegionsAndLocalSelection(true);
      pauseAudioNow();
      destroyActivePlayer();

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
        setAudioMeta(null);
        durationSecRef.current = 0;
        setCurrentTime(0);
        currentTimeRef.current = 0;
        setLoading(true);
      }

      if (!isSupportedAudioPath(targetPath)) {
        setLoading(false);
        setErrorMessage(
          isEnRef.current
            ? "Unsupported audio format. Supported formats: MP3, WAV, OGG, M4A, FLAC."
            : "不支持的音频格式，仅支持 MP3、WAV、OGG、M4A 与 FLAC 音频文件。"
        );
        return;
      }

      try {
        const statRes = await invoke<StatPathResult>("StatPath", {
          path: targetPath,
        });
        if (seq !== loadSeqRef.current) return;

        if (statRes.is_directory) {
          setLoading(false);
          setErrorMessage(
            isEnRef.current
              ? "Target path is a directory, not an audio file."
              : "目标路径是目录而非音频文件。"
          );
          return;
        }

        if (statRes.size <= 0) {
          setLoading(false);
          setErrorMessage(
            isEnRef.current
              ? "Audio file is empty or corrupted (0 bytes)."
              : "音频文件为空或已损坏（0 字节）。"
          );
          return;
        }

        const nextMode: AudioRenderMode =
          statRes.size > REAL_WAVEFORM_MAX_BYTES
            ? "stream-fallback"
            : "waveform";
        setPendingMode(nextMode);

        const streamRes = await invoke<StreamUrlResult>("GetFileStreamUrl", {
          path: targetPath,
        });
        if (seq !== loadSeqRef.current) return;

        const resolvedUrl = new URL(
          streamRes.url,
          window.location.origin
        ).toString();

        latestKnownMtimeRef.current = statRes.mtime_ms;
        latestKnownSizeRef.current = statRes.size;
        setActiveFileName(statRes.name);
        setFileSizeBytes(statRes.size);

        // 串行化 SetAppWindowState 并校验加载序号，防止快速切换文件时乱序覆盖标题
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

        await mountWaveSurferForStream({
          seq,
          streamUrl: resolvedUrl,
          sizeBytes: statRes.size,
          mode: nextMode,
        });
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        destroyActivePlayer();
        setLoading(false);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          const fallback = isEnRef.current
            ? "Unable to open this audio file."
            : "无法读取该音频文件，文件可能不存在或已损坏。";
          const detail = err instanceof Error ? err.message : "";
          setErrorMessage(detail ? `${fallback} (${detail})` : fallback);
        }
      }
    },
    [
      clearRegionsAndLocalSelection,
      destroyActivePlayer,
      mountWaveSurferForStream,
      pauseAudioNow,
    ]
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
        loadSeqRef.current += 1;
        clearRegionsAndLocalSelection(true);
        pauseAudioNow();
        destroyActivePlayer();
        activePathRef.current = null;
        setActivePath(null);
        setActiveFileName("");
        setAudioMeta(null);
        durationSecRef.current = 0;
        setCurrentTime(0);
        currentTimeRef.current = 0;
        setErrorMessage(null);
        setPermissionBlocked(false);
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [
    clearRegionsAndLocalSelection,
    destroyActivePlayer,
    loadTargetFile,
    pauseAudioNow,
    refreshRecentList,
  ]);

  useEffect(() => {
    if (!activePath || permissionBlocked || errorMessage) return;
    const watchTarget = activePath;
    let cancelled = false;

    // Chromium 同源 HTTP/1.1 连接池上限为 6：严格单飞复用单条 WaitPathChange，避免与 /stream Range 请求争抢连接配额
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

  const seekTo = useCallback((nextSec: number) => {
    const dur = durationSecRef.current;
    const clamped =
      dur > 0 ? Math.max(0, Math.min(dur, nextSec)) : Math.max(0, nextSec);
    const ws = waveSurferRef.current;
    if (ws && dur > 0) {
      try {
        ws.setTime(clamped);
      } catch {
        // Ignore seek before media element reaches HAVE_METADATA
      }
    } else if (activeAudioElRef.current) {
      try {
        activeAudioElRef.current.currentTime = clamped;
      } catch {
        // Ignore seek before media element reaches HAVE_METADATA
      }
    }
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
  }, []);

  const handleTogglePlay = useCallback(() => {
    const ws = waveSurferRef.current;
    const el = activeAudioElRef.current;
    const dur = durationSecRef.current;
    if (!ws || !el || dur <= 0) return;

    if (el.paused) {
      if (el.currentTime >= dur - 0.05) {
        ws.setTime(0);
        currentTimeRef.current = 0;
        setCurrentTime(0);
      }
      el.playbackRate = currentSpeedRef.current;
      void ws.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      ws.pause();
    }
  }, []);

  const handleCycleSpeed = useCallback(() => {
    setSpeedIdx((prevIdx) => {
      const nextIdx = (prevIdx + 1) % PLAYBACK_SPEEDS.length;
      const nextSpeed = PLAYBACK_SPEEDS[nextIdx] ?? 1.0;
      currentSpeedRef.current = nextSpeed;
      if (waveSurferRef.current) {
        waveSurferRef.current.setPlaybackRate(nextSpeed);
      } else if (activeAudioElRef.current) {
        activeAudioElRef.current.playbackRate = nextSpeed;
      }
      return nextIdx;
    });
  }, []);

  const handleToggleLoop = useCallback((nextLoop: boolean) => {
    loopRef.current = nextLoop;
    setLoopState(nextLoop);
    if (activeAudioElRef.current) {
      activeAudioElRef.current.loop = nextLoop;
    }
  }, []);

  const handleWaveformPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const sliderEl = waveformSliderRef.current;
      const dur = durationSecRef.current;
      if (e.button !== 0 || !sliderEl || dur <= 0) return;

      const wrapperEl = waveSurferRef.current?.getWrapper() ?? sliderEl;
      const trackRect = wrapperEl.getBoundingClientRect();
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
      const regions = regionsPluginRef.current;
      const accentCoral = themeRef.current.accentCoral;
      let liveRegion: Region | null = null;
      let latestRange: VibeTimeRange = {
        startSec,
        endSec: startSec,
      };

      beginWindowPointerDrag(e, {
        onStart: () => {
          pauseAudioNow();
          regions?.clearRegions();
          if (regions) {
            // SingleRegion 在初始 start === end 时会锁定 backgroundColor: "none" 退化为单点 marker，需保证 end > start
            liveRegion = regions.addRegion({
              id: "vibe-audio-range",
              start: startSec,
              end: Math.min(dur, startSec + Math.max(0.01, dur * 0.002)),
              color: REGION_FILL_COLOR,
              drag: false,
              resize: false,
            });
            decorateRegionElement(liveRegion, accentCoral);
          }
          setDrawingRange(latestRange);
        },
        onMove: (ev) => {
          const curSec = clientXToSec(ev.clientX);
          const nextStart = Math.min(startSec, curSec);
          const nextEnd = Math.max(startSec, curSec);
          latestRange = {
            startSec: nextStart,
            endSec: nextEnd,
          };
          if (liveRegion) {
            liveRegion.setOptions({
              start: nextStart,
              end: Math.min(
                dur,
                Math.max(nextStart + Math.max(0.01, dur * 0.002), nextEnd)
              ),
              color: REGION_FILL_COLOR,
            });
            decorateRegionElement(liveRegion, accentCoral);
          }
          setDrawingRange(latestRange);
        },
        onEnd: (ev) => {
          setDrawingRange(null);
          if (!vibeModeRef.current) {
            regions?.clearRegions();
            return;
          }
          const dxPx = Math.abs(ev.clientX - startX);
          if (
            dxPx < 6 ||
            latestRange.endSec - latestRange.startSec < minSpanSec
          ) {
            regions?.clearRegions();
            clearRegionsAndLocalSelection(true);
            seekTo(startSec);
            return;
          }

          const currentPath = activePathRef.current;
          if (!currentPath) {
            regions?.clearRegions();
            return;
          }

          const startVal = roundMediaSec(latestRange.startSec);
          const endVal = roundMediaSec(latestRange.endSec);
          const committedRange: VibeTimeRange = {
            startSec: startVal,
            endSec: endVal,
          };

          const sLabel = formatMediaTime(startVal);
          const eLabel = formatMediaTime(endVal);
          const spanLabel = (endVal - startVal).toFixed(1);
          const badgeText = `${sLabel} ~ ${eLabel} (${spanLabel}s)`;

          if (regions) {
            regions.clearRegions();
            const finalRegion = regions.addRegion({
              id: "vibe-audio-range",
              start: startVal,
              end: endVal,
              color: REGION_FILL_COLOR,
              drag: false,
              resize: false,
            });
            decorateRegionElement(finalRegion, accentCoral, badgeText);
          }

          seekTo(startVal);
          const nextSel: CommittedAudioRangeSelection = {
            path: currentPath,
            range: committedRange,
          };
          committedSelectionRef.current = nextSel;
          setCommittedSelection(nextSel);

          const summary = isEnRef.current
            ? `Time Range ${sLabel} ~ ${eLabel} (${spanLabel}s)`
            : `时间段 ${sLabel} ~ ${eLabel}（共 ${spanLabel}s）`;

          const anchorRect = computeWaveformRangeAnchorRect(
            committedRange,
            dur,
            trackRect
          );

          void invoke("OpenVibeComment", {
            kind: "audio-range",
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
    [clearRegionsAndLocalSelection, pauseAudioNow, seekTo]
  );

  const handleWaveformKeyDown = useCallback(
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
        case " ":
        case "Enter":
          e.preventDefault();
          handleTogglePlay();
          break;
        default:
          break;
      }
    },
    [handleTogglePlay, seekTo]
  );

  const activeTimeRange: VibeTimeRange | null =
    drawingRange ??
    (committedSelection && committedSelection.path === activePath
      ? committedSelection.range
      : null);

  const rulerTicks = useMemo(() => {
    const safeDur = Math.max(0, durationSec);
    return Array.from({ length: RULER_STEPS + 1 }, (_, i) =>
      formatMediaTime((safeDur / RULER_STEPS) * i, false)
    );
  }, [durationSec]);

  const formatShort = activePath ? getAudioFormatShortLabel(activePath) : "AUDIO";
  const channelsLabel = formatAudioChannelsLabel(
    audioMeta?.channels ?? null,
    isEn
  );
  const bitrateLabel = estimateBitrateKbpsLabel(fileSizeBytes, durationSec);
  const sizeLabel = formatBytesLabel(fileSizeBytes);
  const volumeLabel =
    appliedVolumePct <= 0
      ? t("静音 0%", "Muted 0%")
      : t(`音量 ${appliedVolumePct}%`, `Vol ${appliedVolumePct}%`);

  const modeBadgeLabel =
    effectiveMode === "stream-fallback"
      ? t("HTTP 206 流式降级", "HTTP 206 Stream Fallback")
      : t("真实波形包络", "Decoded Waveform");

  const headerSpecsParts = [
    formatShort,
    channelsLabel,
    bitrateLabel,
  ].filter(Boolean);

  const statusLeftParts = [
    activeFileName,
    formatShort,
    channelsLabel,
    bitrateLabel,
    formatMediaTime(durationSec, false),
    sizeLabel,
    modeBadgeLabel,
    volumeLabel,
  ].filter(Boolean);

  const stageBg = theme.isDarkText ? "#ECEFF5" : "#12151E";
  const cardFill = theme.isDarkText ? "#FFFFFF" : "#1B1F2A";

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
            appId="audio"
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 音频」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Audio and retry.`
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
                  {t("音频无法播放", "Unable to Play Audio")}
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
              dataPrefix="audio"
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
            />

            <div
              style={{
                flex: 1,
                minHeight: 0,
                background: stageBg,
                padding: "20px 24px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflowY: "auto",
              }}
            >
              <div
                role="region"
                aria-label={t("音频波形舞台", "Audio Waveform Stage")}
                style={{ width: "100%", maxWidth: 688 }}
              >
                <SurfaceBox
                  token={{
                    fill: cardFill,
                    rimStops: solidRim(
                      activeTimeRange || vibeMode
                        ? theme.accentCoral
                        : theme.divider
                    ),
                    rimWidth: activeTimeRange ? 1.5 : 1.05,
                    shadowCss: theme.isDarkText
                      ? "drop-shadow(0 8px 22px rgba(20, 28, 44, 0.06))"
                      : "drop-shadow(0 12px 28px rgba(0, 0, 0, 0.36))",
                  }}
                  radius={16}
                  style={{ width: "100%" }}
                  innerStyle={{
                    padding: "18px 20px 16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          letterSpacing: "0.05em",
                          color: theme.isDarkText ? "#4F46E5" : "#818CF8",
                          fontFamily: "var(--crabui-font-mono)",
                        }}
                      >
                        {headerSpecsParts.join(" · ")}
                      </span>

                      <span
                        role="status"
                        aria-label={t("音频渲染模式", "Audio Render Mode")}
                        data-audio-render-mode={effectiveMode}
                        style={{
                          fontSize: 11,
                          fontWeight: 740,
                          padding: "2px 8px",
                          borderRadius: 999,
                          background:
                            effectiveMode === "stream-fallback"
                              ? theme.isDarkText
                                ? "rgba(14, 165, 233, 0.14)"
                                : "rgba(56, 189, 248, 0.18)"
                              : theme.isDarkText
                                ? "rgba(79, 70, 229, 0.12)"
                                : "rgba(129, 140, 248, 0.18)",
                          color:
                            effectiveMode === "stream-fallback"
                              ? theme.isDarkText
                                ? "#0369A1"
                                : "#38BDF8"
                              : theme.isDarkText
                                ? "#4338CA"
                                : "#A5B4FC",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {modeBadgeLabel}
                      </span>
                    </div>

                    {activeTimeRange ? (
                      <span
                        role="status"
                        aria-label={t("当前选区范围", "Selected Time Range")}
                        data-audio-range-badge="true"
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: theme.accentCoral,
                          fontFamily: "var(--crabui-font-mono)",
                        }}
                      >
                        {formatMediaTime(activeTimeRange.startSec)} ~{" "}
                        {formatMediaTime(activeTimeRange.endSec)} (
                        {(
                          activeTimeRange.endSec - activeTimeRange.startSec
                        ).toFixed(1)}
                        s)
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: theme.textMuted,
                          fontFamily: "var(--crabui-font-mono)",
                        }}
                      >
                        {formatMediaTime(currentTime)}
                      </span>
                    )}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                    }}
                  >
                    <div
                      ref={waveformSliderRef}
                      role="slider"
                      tabIndex={0}
                      aria-label={t(
                        "音频波形时间轴",
                        "Audio Waveform Timeline"
                      )}
                      aria-valuemin={0}
                      aria-valuemax={Math.round(Math.max(0, durationSec))}
                      aria-valuenow={Math.round(currentTime)}
                      aria-valuetext={`${formatMediaTime(currentTime)} / ${formatMediaTime(durationSec, false)}`}
                      data-audio-waveform="true"
                      onPointerDown={handleWaveformPointerDown}
                      onKeyDown={handleWaveformKeyDown}
                      style={{
                        position: "relative",
                        height: WAVEFORM_HEIGHT_PX,
                        background: theme.inputWell.fill,
                        border: `1px solid ${
                          activeTimeRange || vibeMode
                            ? theme.accentCoral
                            : theme.divider
                        }`,
                        cursor: vibeMode ? "ew-resize" : "pointer",
                        userSelect: "none",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        aria-hidden="true"
                        style={{
                          position: "absolute",
                          left: 0,
                          right: 0,
                          top: "50%",
                          height: 1,
                          background: theme.divider,
                          pointerEvents: "none",
                        }}
                      />

                      <div
                        ref={waveMountRef}
                        style={{
                          position: "relative",
                          width: "100%",
                          height: WAVEFORM_HEIGHT_PX,
                          opacity: loading && !audioMeta ? 0.08 : 1,
                          transition: "opacity 120ms ease",
                        }}
                      />

                      {loading && !audioMeta && (
                        <div
                          aria-hidden="true"
                          style={{
                            position: "absolute",
                            inset: 0,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 12.5,
                            color: theme.textMuted,
                            pointerEvents: "none",
                          }}
                        >
                          {t("正在加载音频...", "Loading audio...")}
                        </div>
                      )}
                    </div>

                    <div
                      aria-hidden="true"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: 12,
                        color: theme.textMuted,
                        fontFamily: "var(--crabui-font-mono)",
                      }}
                    >
                      {rulerTicks.map((tick, idx) => (
                        <span key={idx}>{tick}</span>
                      ))}
                    </div>
                  </div>

                  <div ref={audioMountRef} aria-hidden="true" />
                </SurfaceBox>
              </div>
            </div>

            <ArtifactStatusBar
              left={
                <span
                  role="status"
                  aria-label={t("音频播放状态", "Audio Playback Status")}
                >
                  {statusLeftParts.join(" · ")}
                  {committedSelection &&
                    committedSelection.path === activePath && (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 680 }}
                      >
                        {" · "}
                        {t(
                          `Vibe 已选区间 ${formatMediaTime(committedSelection.range.startSec)} ~ ${formatMediaTime(committedSelection.range.endSec)}`,
                          `Vibe range ${formatMediaTime(committedSelection.range.startSec)} ~ ${formatMediaTime(committedSelection.range.endSec)}`
                        )}
                      </span>
                    )}
                  {(!committedSelection ||
                    committedSelection.path !== activePath) &&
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
              right={`${formatMediaTime(currentTime)} / ${formatMediaTime(durationSec, false)} · ${speedLabel}`}
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
