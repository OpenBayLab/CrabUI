import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowClockwise,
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
  type VibeAnchorRect,
} from "@crabui/sdk";
import {
  ArtifactFrame,
  ArtifactSidebar,
  ArtifactStatusBar,
  ArtifactToolbar,
  ArtifactWelcomeView,
  Button,
  CircleButton,
  SidebarToggleButton,
  Slider,
  SurfaceBox,
  Switch,
  THEME_MAP,
  ThemeContext,
  ToolbarDivider,
  ToolbarPager,
  ToolbarResetButton,
  ToolbarZoom,
  VibeMarqueeOverlays,
  beginPercentMarqueeDrag,
  beginWindowPointerDrag,
  solidRim,
  stopWheelIfScrollable,
  useAutoFitZoom,
  useDiscretePager,
  type ArtifactWelcomeRecord,
  type VibeMarqueeRect,
} from "@crabui/ui";
import {
  EMPTY_EXIF_METADATA,
  formatBytesCompact,
  formatExifOrLocalDateTime,
  parseExifFromStreamUrl,
  type ParsedExifMetadata,
} from "./exifInspector";
import {
  computeFittedImageFrame,
  extractImageFormatLabel,
  extractParentDirectoryPath,
  forwardTransformOriginalRectToScreen,
  inverseTransformScreenRectToOriginal,
  isSupportedImagePath,
  nextClockwiseRotation,
  type ImageNaturalSize,
  type ImageNormalizedRect,
  type RotationQuarterDeg,
} from "./imageTransform";

interface StatPathResult {
  path: string;
  name: string;
  is_directory: boolean;
  size: number;
  mtime_ms: number;
}

interface ListDirectoryEntry {
  path: string;
  name: string;
  kind: "file" | "directory";
  is_directory: boolean;
  size: number;
  mtime_ms: number;
}

interface ListDirectoryResult {
  entries: ListDirectoryEntry[];
  truncated: boolean;
}

interface StreamUrlResult {
  url: string;
  token: string;
  is_directory: boolean;
}

interface SiblingImageItem {
  path: string;
  name: string;
  size: number;
  mtime_ms: number;
}

interface ActiveImageVibeSelection {
  path: string;
  rect: ImageNormalizedRect;
  naturalSize: ImageNaturalSize;
}

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function sortSiblingImages(items: SiblingImageItem[]): SiblingImageItem[] {
  return [...items].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );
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

export function ImageViewerApp() {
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

  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const [rotation, setRotation] = useState<RotationQuarterDeg>(0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const [loading, setLoading] = useState(Boolean(initialCtx.target?.path));
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [activeStreamUrl, setActiveStreamUrl] = useState<string | null>(null);
  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [fileMtimeMs, setFileMtimeMs] = useState(0);
  const [naturalSize, setNaturalSize] = useState<ImageNaturalSize | null>(null);
  const [exifMeta, setExifMeta] =
    useState<ParsedExifMetadata>(EMPTY_EXIF_METADATA);

  const [siblingImages, setSiblingImages] = useState<SiblingImageItem[]>([]);
  const [thumbUrlsByPath, setThumbUrlsByPath] = useState<
    Record<string, string>
  >({});
  const [knownDimsByPath, setKnownDimsByPath] = useState<
    Record<string, ImageNaturalSize>
  >({});

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveImageVibeSelection | null>(null);
  const [drawingRect, setDrawingRect] = useState<VibeMarqueeRect | null>(null);

  const [stageViewport, setStageViewport] = useState<{
    width: number;
    height: number;
  }>({ width: 680, height: 460 });

  const effectiveNaturalSize = useMemo<ImageNaturalSize>(() => {
    if (naturalSize) return naturalSize;
    if (exifMeta.fallbackWidth && exifMeta.fallbackHeight) {
      return {
        width: exifMeta.fallbackWidth,
        height: exifMeta.fallbackHeight,
      };
    }
    return { width: 640, height: 400 };
  }, [exifMeta.fallbackHeight, exifMeta.fallbackWidth, naturalSize]);

  const orientedNatWidth =
    rotation === 90 || rotation === 270
      ? effectiveNaturalSize.height
      : effectiveNaturalSize.width;

  const {
    fitWidth,
    zoom,
    min,
    max,
    setZoom,
    zoomIn,
    zoomOut,
    toggleFitWidth: rawToggleFitWidth,
    resetZoom,
    resetToActualSize,
  } = useAutoFitZoom({
    availableWidth: Math.max(120, stageViewport.width - 40),
    baseWidth: orientedNatWidth,
    min: 10,
    max: 300,
    step: 15,
    defaultFitWidth: true,
  });

  const toggleFitWidth = useCallback(() => {
    rawToggleFitWidth();
    setPan({ x: 0, y: 0 });
  }, [rawToggleFitWidth]);

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const screenFrameRef = useRef<HTMLDivElement | null>(null);
  const thumbButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const thumbInFlightSetRef = useRef<Set<string>>(new Set());
  const thumbUrlCacheRef = useRef<Record<string, string>>({});
  const exifAbortRef = useRef<AbortController | null>(null);

  const loadSeqRef = useRef(0);
  const windowStateChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const activeWaitPollRef = useRef<Promise<{ changed: boolean }> | null>(null);
  const latestKnownMtimeRef = useRef(0);
  const latestKnownSizeRef = useRef(0);

  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const siblingImagesRef = useRef(siblingImages);
  siblingImagesRef.current = siblingImages;
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const rotationRef = useRef(rotation);
  rotationRef.current = rotation;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const naturalSizeRef = useRef(naturalSize);
  naturalSizeRef.current = naturalSize;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const clearLocalVibeSelection = useCallback((notifyShell: boolean) => {
    const hadSelection = activeVibeSelectionRef.current !== null;
    activeVibeSelectionRef.current = null;
    setActiveVibeSelection(null);
    setDrawingRect(null);
    if (notifyShell && hadSelection) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      setEnv(nextEnv);
    });
    const offVibe = onVibeModeChange((enabled) => {
      vibeModeRef.current = enabled;
      setVibeMode(enabled);
      if (!enabled) {
        activeVibeSelectionRef.current = null;
        setActiveVibeSelection(null);
        setDrawingRect(null);
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      setDrawingRect(null);
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
      exifAbortRef.current?.abort();
    };
  }, []);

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

  const resetToFitWidth = useCallback(() => {
    resetZoom();
    setPan({ x: 0, y: 0 });
  }, [resetZoom]);

  const resetViewport = useCallback(() => {
    resetToActualSize();
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, [resetToActualSize]);

  const enumerateDirectorySiblings = useCallback(
    async (
      currentFileStat: StatPathResult,
      seq: number
    ): Promise<void> => {
      const parentDir = extractParentDirectoryPath(currentFileStat.path);
      const fallbackItem: SiblingImageItem = {
        path: currentFileStat.path,
        name: currentFileStat.name,
        size: currentFileStat.size,
        mtime_ms: currentFileStat.mtime_ms,
      };
      if (!parentDir) {
        if (seq === loadSeqRef.current) {
          setSiblingImages([fallbackItem]);
        }
        return;
      }

      try {
        const dirRes = await invoke<ListDirectoryResult>("ListDirectory", {
          path: parentDir,
        });
        if (seq !== loadSeqRef.current) return;
        const filtered: SiblingImageItem[] = [];
        let hasCurrent = false;
        for (const entry of dirRes.entries ?? []) {
          if (entry.is_directory || entry.kind !== "file") continue;
          if (!isSupportedImagePath(entry.name)) continue;
          if (entry.path === currentFileStat.path) {
            hasCurrent = true;
          }
          filtered.push({
            path: entry.path,
            name: entry.name,
            size: entry.size,
            mtime_ms: entry.mtime_ms,
          });
        }
        if (!hasCurrent) {
          filtered.push(fallbackItem);
        }
        setSiblingImages(sortSiblingImages(filtered));
      } catch {
        if (seq === loadSeqRef.current) {
          setSiblingImages([fallbackItem]);
        }
      }
    },
    []
  );

  const loadTargetFile = useCallback(
    async (
      targetPath: string,
      options?: {
        backgroundReload?: boolean;
        preservePanels?: boolean;
      }
    ) => {
      const isBackground = Boolean(options?.backgroundReload);
      const preservePanels = Boolean(options?.preservePanels || isBackground);
      const seq = ++loadSeqRef.current;

      exifAbortRef.current?.abort();
      clearLocalVibeSelection(true);

      activePathRef.current = targetPath;
      setActivePath(targetPath);
      setActiveFileName(targetPath.split("/").pop() ?? targetPath);

      if (!preservePanels) {
        setSidebarCollapsed(true);
      }
      if (!isBackground) {
        resetZoom();
        setRotation(0);
        setPan({ x: 0, y: 0 });
        setNaturalSize(null);
        setExifMeta(EMPTY_EXIF_METADATA);
        setLoading(true);
      }
      setPermissionBlocked(false);
      setErrorMessage(null);

      if (!isSupportedImagePath(targetPath)) {
        setLoading(false);
        setActiveStreamUrl(null);
        setErrorMessage(
          isEnRef.current
            ? "Unsupported image format. Supported formats: PNG, JPG, JPEG, WebP, GIF, BMP."
            : "不支持的图像格式，仅支持 PNG、JPG、JPEG、WebP、GIF 与 BMP 位图。"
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
              ? "Target path is a directory, not an image file."
              : "目标路径是目录而非图像文件。"
          );
          return;
        }

        const origin = window.location.origin;
        const resolvedUrl = new URL(streamRes.url, origin).toString();

        latestKnownMtimeRef.current = statRes.mtime_ms;
        latestKnownSizeRef.current = statRes.size;
        setActiveFileName(statRes.name);
        setFileSizeBytes(statRes.size);
        setFileMtimeMs(statRes.mtime_ms);
        setActiveStreamUrl(resolvedUrl);

        thumbUrlCacheRef.current[statRes.path] = resolvedUrl;
        setThumbUrlsByPath((prev) =>
          prev[statRes.path] === resolvedUrl
            ? prev
            : { ...prev, [statRes.path]: resolvedUrl }
        );

        // 串行化 SetAppWindowState 并跳过已被更新翻页取代的中间请求，防止浏览器多 TCP 连接并发乱序覆盖窗口标题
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

        void enumerateDirectorySiblings(statRes, seq);

        const abortCtrl = new AbortController();
        exifAbortRef.current = abortCtrl;
        void parseExifFromStreamUrl({
          streamUrl: resolvedUrl,
          fileSize: statRes.size,
          isEn: isEnRef.current,
          signal: abortCtrl.signal,
        }).then((parsedExif) => {
          if (seq !== loadSeqRef.current || abortCtrl.signal.aborted) return;
          setExifMeta(parsedExif);
        });
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        setActiveStreamUrl(null);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          const fallback = isEnRef.current
            ? "Unable to open this image file."
            : "无法读取该图像文件，文件可能不存在或已损坏。";
          const detail = err instanceof Error ? err.message : "";
          setErrorMessage(detail ? `${fallback} (${detail})` : fallback);
        }
      }
    },
    [clearLocalVibeSelection, enumerateDirectorySiblings, resetZoom]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadTargetFile(initialCtx.target.path);
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target?.path, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        const sameDir =
          activePathRef.current !== null &&
          extractParentDirectoryPath(activePathRef.current) ===
            extractParentDirectoryPath(target.path);
        void loadTargetFile(target.path, { preservePanels: sameDir });
      } else {
        exifAbortRef.current?.abort();
        clearLocalVibeSelection(true);
        setActivePath(null);
        setActiveFileName("");
        setActiveStreamUrl(null);
        setNaturalSize(null);
        setExifMeta(EMPTY_EXIF_METADATA);
        setSiblingImages([]);
        setErrorMessage(null);
        setPermissionBlocked(false);
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [clearLocalVibeSelection, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    if (sidebarCollapsed || siblingImages.length === 0) return;
    let cancelled = false;

    for (const item of siblingImages) {
      if (
        thumbUrlCacheRef.current[item.path] ||
        thumbInFlightSetRef.current.has(item.path)
      ) {
        continue;
      }
      thumbInFlightSetRef.current.add(item.path);
      void invoke<StreamUrlResult>("GetFileStreamUrl", { path: item.path })
        .then((res) => {
          thumbInFlightSetRef.current.delete(item.path);
          if (cancelled) return;
          const url = new URL(res.url, window.location.origin).toString();
          thumbUrlCacheRef.current[item.path] = url;
          setThumbUrlsByPath((prev) =>
            prev[item.path] === url ? prev : { ...prev, [item.path]: url }
          );
        })
        .catch(() => {
          thumbInFlightSetRef.current.delete(item.path);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [sidebarCollapsed, siblingImages]);

  const watchedDirectoryOrFile = useMemo(() => {
    if (!activePath || permissionBlocked || errorMessage) return null;
    return extractParentDirectoryPath(activePath) ?? activePath;
  }, [activePath, errorMessage, permissionBlocked]);

  useEffect(() => {
    if (!watchedDirectoryOrFile) return;
    const watchTarget = watchedDirectoryOrFile;
    let cancelled = false;

    // Chromium 同源 HTTP/1.1 连接池上限为 6：同目录翻页必须复用单条长轮询且严格限制最多 1 个在途 WaitPathChange，防止切图叠加长连接耗尽连接池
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

          const currentFile = activePathRef.current;
          if (!currentFile) continue;

          const statNow = await invoke<StatPathResult>("StatPath", {
            path: currentFile,
          });
          if (cancelled || activePathRef.current !== currentFile) continue;

          const fileChanged =
            Math.abs(statNow.mtime_ms - latestKnownMtimeRef.current) > 1 ||
            statNow.size !== latestKnownSizeRef.current;

          if (fileChanged) {
            delete thumbUrlCacheRef.current[currentFile];
            await loadTargetFile(currentFile, {
              backgroundReload: true,
              preservePanels: true,
            });
          } else {
            await enumerateDirectorySiblings(statNow, loadSeqRef.current);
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
  }, [enumerateDirectorySiblings, loadTargetFile, watchedDirectoryOrFile]);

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
  }, [
    activePath,
    errorMessage,
    inspectorOpen,
    loading,
    permissionBlocked,
    sidebarCollapsed,
  ]);

  const activeImageIndex = useMemo(() => {
    if (!activePath || siblingImages.length === 0) return 0;
    const idx = siblingImages.findIndex((item) => item.path === activePath);
    return idx >= 0 ? idx : 0;
  }, [activePath, siblingImages]);

  const totalImages = Math.max(1, siblingImages.length);

  useEffect(() => {
    if (sidebarCollapsed || !activePath) return;
    thumbButtonRefs.current[activePath]?.scrollIntoView({ block: "nearest" });
  }, [activePath, sidebarCollapsed]);

  const handleSelectSiblingIndex = useCallback(
    (nextIndex: number) => {
      const list = siblingImagesRef.current;
      if (list.length === 0) return;
      const clamped = Math.max(0, Math.min(list.length - 1, nextIndex));
      const nextItem = list[clamped];
      if (!nextItem || nextItem.path === activePathRef.current) return;
      void loadTargetFile(nextItem.path, { preservePanels: true });
    },
    [loadTargetFile]
  );

  const handleStepSibling = useCallback(
    (delta: -1 | 1) => {
      const list = siblingImagesRef.current;
      if (list.length <= 1) return;
      const curIdx = list.findIndex(
        (item) => item.path === activePathRef.current
      );
      const baseIdx = curIdx >= 0 ? curIdx : 0;
      handleSelectSiblingIndex(baseIdx + delta);
    },
    [handleSelectSiblingIndex]
  );

  const onWheelPager = useDiscretePager({
    active: Boolean(activePath && !permissionBlocked && !errorMessage),
    currentIndex: activeImageIndex,
    pageCount: totalImages,
    onPageChange: handleSelectSiblingIndex,
  });

  const handleStageWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const rawDelta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (Math.abs(rawDelta) < 0.5) return;
        const stepDelta = Math.max(
          1,
          Math.min(20, Math.round(Math.abs(rawDelta) * 0.16))
        );
        setZoom(zoomRef.current + (rawDelta < 0 ? stepDelta : -stepDelta));
      }
    },
    [setZoom]
  );

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !activeStreamUrl) return;

      if (vibeModeRef.current) {
        const frameEl = screenFrameRef.current;
        if (!frameEl) return;

        beginPercentMarqueeDrag({
          e,
          boxEl: frameEl,
          enabled: true,
          onStart: () => {
            setDrawingRect({ left: 0, top: 0, width: 0, height: 0 });
          },
          onDraftChange: setDrawingRect,
          onFinish: ({ latest, boxRect }) => {
            setDrawingRect(null);
            if (!vibeModeRef.current) return;
            if (latest.width < 2 || latest.height < 2) {
              clearLocalVibeSelection(true);
              return;
            }

            const currentNat = naturalSizeRef.current ?? {
              width: exifMeta.fallbackWidth ?? 1,
              height: exifMeta.fallbackHeight ?? 1,
            };
            const origRect = inverseTransformScreenRectToOriginal(
              latest,
              rotationRef.current
            );
            const currentPath = activePathRef.current;
            if (!currentPath) return;

            const nextSel: ActiveImageVibeSelection = {
              path: currentPath,
              rect: origRect,
              naturalSize: currentNat,
            };
            activeVibeSelectionRef.current = nextSel;
            setActiveVibeSelection(nextSel);

            const anchorRect = computeClampedAnchorRect(
              latest,
              boxRect,
              stageRef.current
            );
            const summary = isEnRef.current
              ? `Region (x: ${origRect.x}%, y: ${origRect.y}%, w: ${origRect.w}%, h: ${origRect.h}%)`
              : `框选区域 (x: ${origRect.x}%, y: ${origRect.y}%, w: ${origRect.w}%, h: ${origRect.h}%)`;

            void invoke("OpenVibeComment", {
              kind: "image-region",
              source_path: currentPath,
              target_summary: summary,
              anchor_rect: anchorRect,
              metadata: {
                rect: origRect,
                natural_size: currentNat,
              },
            }).catch(() => undefined);
          },
        });
        return;
      }

      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const originPan = panRef.current;
      beginWindowPointerDrag(e, {
        onStart: () => {
          setIsPanning(true);
        },
        onMove: (ev) => {
          setPan({
            x: originPan.x + (ev.clientX - startX),
            y: originPan.y + (ev.clientY - startY),
          });
        },
        onEnd: () => {
          setIsPanning(false);
        },
      });
    },
    [
      activeStreamUrl,
      clearLocalVibeSelection,
      exifMeta.fallbackHeight,
      exifMeta.fallbackWidth,
    ]
  );

  const fittedFrame = useMemo(
    () =>
      computeFittedImageFrame({
        stageWidth: stageViewport.width,
        stageHeight: stageViewport.height,
        naturalWidth: effectiveNaturalSize.width,
        naturalHeight: effectiveNaturalSize.height,
        zoom,
        rotation,
        fitWidth,
      }),
    [
      effectiveNaturalSize.height,
      effectiveNaturalSize.width,
      fitWidth,
      rotation,
      stageViewport.height,
      stageViewport.width,
      zoom,
    ]
  );

  const projectedCommittedRect = useMemo<VibeMarqueeRect | null>(() => {
    if (!activeVibeSelection || activeVibeSelection.path !== activePath) {
      return null;
    }
    return forwardTransformOriginalRectToScreen(
      activeVibeSelection.rect,
      rotation
    );
  }, [activePath, activeVibeSelection, rotation]);

  const resolutionLabel = useMemo(() => {
    if (naturalSize) {
      return `${naturalSize.width} × ${naturalSize.height} px`;
    }
    if (exifMeta.fallbackWidth && exifMeta.fallbackHeight) {
      return `${exifMeta.fallbackWidth} × ${exifMeta.fallbackHeight} px`;
    }
    return "—";
  }, [exifMeta.fallbackHeight, exifMeta.fallbackWidth, naturalSize]);

  const formatLabel = useMemo(
    () => (activePath ? extractImageFormatLabel(activePath) : ""),
    [activePath]
  );
  const sizeLabel = useMemo(
    () => formatBytesCompact(fileSizeBytes),
    [fileSizeBytes]
  );
  const modifiedLabel = useMemo(
    () => formatExifOrLocalDateTime(fileMtimeMs, false) ?? "—",
    [fileMtimeMs]
  );

  const exifRows = useMemo(() => {
    const rows: Array<[string, string]> = [];
    if (exifMeta.camera) {
      rows.push([t("相机", "Camera"), exifMeta.camera]);
    }
    if (exifMeta.lens) {
      rows.push([t("镜头", "Lens"), exifMeta.lens]);
    }
    if (exifMeta.focalLength) {
      rows.push([t("焦距", "Focal Length"), exifMeta.focalLength]);
    }
    if (exifMeta.aperture) {
      rows.push([t("光圈", "Aperture"), exifMeta.aperture]);
    }
    if (exifMeta.shutter) {
      rows.push([t("快门", "Shutter"), exifMeta.shutter]);
    }
    if (exifMeta.iso) {
      rows.push(["ISO", exifMeta.iso]);
    }
    if (exifMeta.capturedAt) {
      rows.push([t("拍摄时间", "Captured"), exifMeta.capturedAt]);
    }
    if (exifMeta.colorSpace) {
      rows.push([t("色彩空间", "Color Space"), exifMeta.colorSpace]);
    }
    if (exifMeta.gps) {
      rows.push(["GPS", exifMeta.gps]);
    }
    return rows;
  }, [exifMeta, t]);

  const sidebarToggleLabel = sidebarCollapsed
    ? t("展开左侧栏", "Expand Sidebar")
    : t("收起左侧栏", "Collapse Sidebar");

  const stageBg = theme.isDarkText ? "#ECEFF5" : "#12151D";
  const thumbActiveFill = theme.isDarkText ? "#FFFFFF" : "#1B1F2A";
  const checkerCss = theme.isDarkText
    ? "repeating-conic-gradient(#F4F6FA 0% 25%, #FFFFFF 0% 50%) 50% / 16px 16px"
    : "repeating-conic-gradient(#171B24 0% 25%, #1E2430 0% 50%) 50% / 16px 16px";

  const stageCursor = vibeMode
    ? "crosshair"
    : isPanning
      ? "grabbing"
      : !fitWidth || pan.x !== 0 || pan.y !== 0
        ? "grab"
        : "default";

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
            appId="images"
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 图片」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Images and retry.`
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
                  {t("图像加载失败", "Failed to Load Image")}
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
          <ArtifactFrame embedded rootProps={{ onWheel: onWheelPager }}>
            <ArtifactToolbar
              left={
                <SidebarToggleButton
                  collapsed={sidebarCollapsed}
                  label={sidebarToggleLabel}
                  onToggle={() => setSidebarCollapsed((v) => !v)}
                />
              }
              right={
                <>
                  <ToolbarPager
                    current={activeImageIndex + 1}
                    total={totalImages}
                    locale={env.locale}
                    onPrev={() => handleStepSibling(-1)}
                    onNext={() => handleStepSibling(1)}
                    indicatorProps={{
                      "aria-label": t("图片序号指示", "Image Index Indicator"),
                      "data-image-page-indicator": "true",
                    }}
                  />

                  <ToolbarDivider />

                  <ToolbarZoom
                    zoom={zoom}
                    min={min}
                    max={max}
                    fitWidth={fitWidth}
                    onToggleFitWidth={toggleFitWidth}
                    locale={env.locale}
                    onZoomOut={zoomOut}
                    onZoomIn={zoomIn}
                    onReset={resetToFitWidth}
                  />

                  {/* 阻断 Slider 键盘左右键冒泡，避免误触 useDiscretePager 的 window 翻页监听 */}
                  <div onKeyDown={(e) => e.stopPropagation()}>
                    <Slider
                      value={zoom}
                      min={min}
                      max={max}
                      width={64}
                      ariaLabel={t("无级缩放滑杆", "Stepless Zoom Slider")}
                      valueText={`${zoom}%`}
                      onChange={setZoom}
                    />
                  </div>

                  <ToolbarResetButton
                    title={t("1:1 复位", "Reset 1:1")}
                    onClick={resetViewport}
                  />

                  <CircleButton
                    size={24}
                    fill={theme.pillControl.fill}
                    borderColor={theme.pillControl.rimStops.mid}
                    title={t("顺时针旋转 90°", "Rotate 90° CW")}
                    aria-label={t("顺时针旋转 90°", "Rotate 90° CW")}
                    onClick={() =>
                      setRotation((prev) => nextClockwiseRotation(prev))
                    }
                    style={{ color: theme.textPrimary }}
                  >
                    <ArrowClockwise
                      size={12}
                      weight="bold"
                      aria-hidden="true"
                    />
                  </CircleButton>

                  <ToolbarDivider />

                  <Switch
                    data-image-metadata-toggle="true"
                    size="sm"
                    label={t("元数据", "Metadata")}
                    checked={inspectorOpen}
                    onChange={setInspectorOpen}
                  />
                </>
              }
            />

            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                overflow: "hidden",
              }}
            >
              <ArtifactSidebar
                collapsed={sidebarCollapsed}
                gap={7}
                navLabel={t("同目录图片缩略图", "Directory Image Thumbnails")}
                onWheel={stopWheelIfScrollable}
              >
                {siblingImages.map((item, idx) => {
                  const active = item.path === activePath;
                  const hasSelectionOnItem =
                    activeVibeSelection?.path === item.path;
                  const thumbUrl = thumbUrlsByPath[item.path];
                  const itemDims = knownDimsByPath[item.path];
                  const subMeta = itemDims
                    ? `${itemDims.width} × ${itemDims.height}`
                    : formatBytesCompact(item.size);

                  return (
                    <button
                      key={item.path}
                      ref={(el) => {
                        thumbButtonRefs.current[item.path] = el;
                      }}
                      type="button"
                      aria-label={item.name}
                      aria-current={active ? "page" : undefined}
                      data-image-thumb={item.name}
                      onClick={() => handleSelectSiblingIndex(idx)}
                      style={{
                        width: "100%",
                        padding: 0,
                        border: "none",
                        background: "transparent",
                        cursor: "pointer",
                        textAlign: "left",
                        fontFamily: "inherit",
                        flexShrink: 0,
                      }}
                    >
                      <SurfaceBox
                        token={{
                          fill: active ? thumbActiveFill : theme.inputWell.fill,
                          rimStops: solidRim(
                            active ? theme.accentCoral : theme.divider
                          ),
                          rimWidth: active ? 1.6 : 1,
                        }}
                        radius={10}
                        innerStyle={{
                          padding: "7px 8px",
                          display: "flex",
                          flexDirection: "column",
                          gap: 5,
                        }}
                      >
                        <div
                          aria-hidden="true"
                          style={{
                            width: "100%",
                            aspectRatio: "16 / 10",
                            border: `1px solid ${theme.divider}`,
                            borderRadius: 5,
                            overflow: "hidden",
                            background: stageBg,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            pointerEvents: "none",
                          }}
                        >
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt=""
                              loading="lazy"
                              draggable={false}
                              onLoad={(ev) => {
                                const w = ev.currentTarget.naturalWidth;
                                const h = ev.currentTarget.naturalHeight;
                                if (w > 0 && h > 0) {
                                  setKnownDimsByPath((prev) =>
                                    prev[item.path]?.width === w &&
                                    prev[item.path]?.height === h
                                      ? prev
                                      : {
                                          ...prev,
                                          [item.path]: { width: w, height: h },
                                        }
                                  );
                                }
                              }}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                display: "block",
                              }}
                            />
                          ) : (
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                color: theme.textMuted,
                                fontFamily: "var(--crabui-font-mono)",
                              }}
                            >
                              {extractImageFormatLabel(item.name)}
                            </span>
                          )}
                        </div>

                        <div
                          aria-hidden="true"
                          style={{
                            fontSize: 12,
                            fontWeight: active ? 730 : 620,
                            color: theme.textPrimary,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {item.name}
                        </div>

                        <div
                          aria-hidden="true"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 4,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 11.5,
                              fontWeight: 600,
                              color: active
                                ? theme.accentCoral
                                : theme.textMuted,
                              fontFamily: "var(--crabui-font-mono)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {subMeta}
                          </span>
                          {hasSelectionOnItem && (
                            <span
                              style={{
                                fontSize: 11.5,
                                fontWeight: 800,
                                color: theme.accentCoral,
                                flexShrink: 0,
                              }}
                            >
                              {t("已选定", "Selected")}
                            </span>
                          )}
                        </div>
                      </SurfaceBox>
                    </button>
                  );
                })}
              </ArtifactSidebar>

              <div
                ref={stageRef}
                role="region"
                aria-label={t("图片检视画布", "Image Stage")}
                data-image-stage="true"
                onWheel={handleStageWheel}
                onPointerDown={handleStagePointerDown}
                style={{
                  position: "relative",
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  padding: "16px 20px",
                  display: "flex",
                  overflow: "auto",
                  background: stageBg,
                  cursor: stageCursor,
                  userSelect: "none",
                }}
              >
                {activeStreamUrl && (
                  <div
                    ref={screenFrameRef}
                    data-image-frame="true"
                    style={{
                      position: "relative",
                      width: fittedFrame.frameWidth,
                      height: fittedFrame.frameHeight,
                      margin: "auto",
                      transform: `translate(${pan.x}px, ${pan.y}px)`,
                      background: checkerCss,
                      border: `1px solid ${
                        vibeMode ? theme.accentCoral : theme.divider
                      }`,
                      boxShadow: theme.isDarkText
                        ? "0 10px 24px rgba(18, 26, 40, 0.08)"
                        : "0 12px 28px rgba(0, 0, 0, 0.42)",
                      flexShrink: 0,
                      opacity: loading && !naturalSize ? 0.02 : 1,
                      transition: "opacity 120ms ease",
                    }}
                  >
                    <img
                      src={activeStreamUrl}
                      alt={activeFileName}
                      draggable={false}
                      onLoad={(ev) => {
                        const w = ev.currentTarget.naturalWidth;
                        const h = ev.currentTarget.naturalHeight;
                        if (w > 0 && h > 0) {
                          const dims = { width: w, height: h };
                          setNaturalSize(dims);
                          if (activePath) {
                            setKnownDimsByPath((prev) => ({
                              ...prev,
                              [activePath]: dims,
                            }));
                          }
                        }
                        setLoading(false);
                      }}
                      onError={() => {
                        setLoading(false);
                        setErrorMessage(
                          isEnRef.current
                            ? "Browser failed to decode this image stream. The file may be corrupted or use an unsupported encoding."
                            : "浏览器无法解码该图像字节流，文件可能已损坏或编码格式不受支持。"
                        );
                      }}
                      style={{
                        position: "absolute",
                        left:
                          (fittedFrame.frameWidth -
                            fittedFrame.innerImgWidth) /
                          2,
                        top:
                          (fittedFrame.frameHeight -
                            fittedFrame.innerImgHeight) /
                          2,
                        width: fittedFrame.innerImgWidth,
                        height: fittedFrame.innerImgHeight,
                        transform: `rotate(${rotation}deg)`,
                        transformOrigin: "center center",
                        display: "block",
                        pointerEvents: "none",
                        userSelect: "none",
                      }}
                    />

                    <VibeMarqueeOverlays
                      committedRect={projectedCommittedRect}
                      drawingRect={drawingRect}
                      committedDataAttr="data-image-vibe-marquee"
                      committedLabel={
                        activeVibeSelection &&
                        activeVibeSelection.path === activePath
                          ? `${Math.round(activeVibeSelection.rect.w)}% × ${Math.round(activeVibeSelection.rect.h)}%`
                          : undefined
                      }
                    />
                  </div>
                )}

                {loading && !naturalSize && (
                  <div
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      fontSize: 12.5,
                      color: theme.textMuted,
                      pointerEvents: "none",
                    }}
                  >
                    {t("正在加载图像...", "Loading image...")}
                  </div>
                )}
              </div>

              {inspectorOpen && (
                <aside
                  role="region"
                  aria-label={t("图像元数据面板", "Image Metadata Panel")}
                  onWheel={stopWheelIfScrollable}
                  style={{
                    width: 236,
                    borderLeft: `1px solid ${theme.divider}`,
                    padding: "15px 14px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 13,
                    flexShrink: 0,
                    overflowY: "auto",
                    background: theme.windowInnerSheet.fill,
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 760,
                        letterSpacing: "0.06em",
                        textTransform: "uppercase",
                        color: theme.eyebrowAccent,
                      }}
                    >
                      Image Inspector
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 740,
                        color: theme.textPrimary,
                        marginTop: 4,
                        lineHeight: 1.4,
                        wordBreak: "break-all",
                      }}
                    >
                      {activeFileName}
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                      fontSize: 12,
                    }}
                  >
                    {[
                      [t("文件名", "Filename"), activeFileName],
                      [t("格式", "Format"), formatLabel],
                      [t("像素尺寸", "Dimensions"), resolutionLabel],
                      [t("文件大小", "File Size"), sizeLabel],
                      [t("修改时间", "Modified"), modifiedLabel],
                    ].map(([k, v]) => (
                      <div
                        key={k}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "baseline",
                          gap: 8,
                        }}
                      >
                        <span style={{ color: theme.textMuted, flexShrink: 0 }}>
                          {k}
                        </span>
                        <span
                          style={{
                            color: theme.textPrimary,
                            fontWeight: 640,
                            textAlign: "right",
                            wordBreak: "break-all",
                          }}
                        >
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div
                    style={{
                      paddingTop: 11,
                      borderTop: `1px solid ${theme.divider}`,
                      display: "flex",
                      flexDirection: "column",
                      gap: 7,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        color: theme.textSecondary,
                      }}
                    >
                      {t("EXIF 拍摄参数", "EXIF Shooting Data")}
                    </span>

                    {exifRows.length > 0 ? (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 7,
                          fontSize: 12,
                        }}
                      >
                        {exifRows.map(([k, v]) => (
                          <div
                            key={k}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "baseline",
                              gap: 8,
                            }}
                          >
                            <span
                              style={{ color: theme.textMuted, flexShrink: 0 }}
                            >
                              {k}
                            </span>
                            <span
                              style={{
                                color: theme.textPrimary,
                                fontWeight: 640,
                                textAlign: "right",
                                wordBreak: "break-word",
                              }}
                            >
                              {v}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        style={{
                          fontSize: 11.8,
                          color: theme.textMuted,
                          lineHeight: 1.5,
                        }}
                      >
                        {t(
                          "未包含 EXIF 拍摄元数据",
                          "No EXIF shooting metadata"
                        )}
                      </div>
                    )}
                  </div>
                </aside>
              )}
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {`${activeFileName} · ${resolutionLabel} · ${sizeLabel}`}
                  {activeVibeSelection &&
                    activeVibeSelection.path === activePath && (
                      <span
                        style={{ color: theme.accentCoral, fontWeight: 680 }}
                      >
                        {" · "}
                        {t(
                          `Vibe 已框选区域 (${activeVibeSelection.rect.x}%, ${activeVibeSelection.rect.y}%, ${activeVibeSelection.rect.w}%×${activeVibeSelection.rect.h}%)`,
                          `Vibe region selected (${activeVibeSelection.rect.x}%, ${activeVibeSelection.rect.y}%, ${activeVibeSelection.rect.w}%×${activeVibeSelection.rect.h}%)`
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
              right={
                fitWidth
                  ? t(
                      `支持滚轮前后切换 · 适应宽度 (${zoom}%)${rotation ? ` · ${rotation}°` : ""}`,
                      `Scroll wheel flips images · Fit Width (${zoom}%)${rotation ? ` · ${rotation}°` : ""}`
                    )
                  : t(
                      `支持滚轮前后切换 · ${zoom}%${rotation ? ` · ${rotation}°` : ""}`,
                      `Scroll wheel flips images · ${zoom}%${rotation ? ` · ${rotation}°` : ""}`
                    )
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
