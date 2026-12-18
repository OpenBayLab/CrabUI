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
  CaretDown,
  CaretUp,
  ShieldWarning,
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
  type WindowTarget,
} from "@crabui/sdk";
import {
  ArtifactFrame,
  ArtifactSidebar,
  ArtifactStatusBar,
  ArtifactToolbar,
  ArtifactWelcomeView,
  Button,
  SidebarToggleButton,
  SurfaceBox,
  THEME_MAP,
  ThemeContext,
  ToolbarDivider,
  ToolbarPager,
  ToolbarZoom,
  solidRim,
  stopWheelIfScrollable,
  useAutoFitZoom,
  useDiscretePager,
  type ArtifactWelcomeRecord,
} from "@crabui/ui";
import {
  SlidesFormatError,
  renderPptxFromBase64,
  type RenderedPptxDeck,
} from "./pptxRenderer";

interface StatPathResult {
  path: string;
  name: string;
  is_directory: boolean;
  size: number;
  mtime_ms: number;
}

interface ReadFileResult {
  content: string;
  size: number;
}

interface HighlightOverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

type ActiveSlideVibeSelection =
  | {
      mode: "slide-element";
      slideIndex: number;
      shapeId: string;
      shapeName: string;
    }
  | {
      mode: "text";
      slideIndex: number;
      source: "shape" | "notes";
      quote: string;
    };

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function parseTargetSlideParam(
  target: WindowTarget | null | undefined
): number | null {
  const raw = target?.params?.slide ?? target?.params?.page;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return parsed;
    }
  }
  return null;
}

function resolveShapeBoxFromNode(
  node: Node | null,
  boundary: HTMLElement
): HTMLElement | null {
  let el: Element | null =
    node instanceof Element ? node : node?.parentElement ?? null;
  while (el && boundary.contains(el)) {
    if (el instanceof HTMLElement && el.hasAttribute("data-shape-id")) {
      return el;
    }
    if (el.hasAttribute("data-shape-wrap-id")) {
      const wrapId = el.getAttribute("data-shape-wrap-id") ?? "";
      if (wrapId) {
        return boundary.querySelector<HTMLElement>(
          `[data-shape-id="${CSS.escape(wrapId)}"]`
        );
      }
    }
    el = el.parentElement;
  }
  return null;
}

function SlideThumbnailPreview({
  thumbEl,
  slideWidth,
  slideHeight,
  letterboxBg,
  dividerColor,
}: {
  thumbEl: HTMLElement;
  slideWidth: number;
  slideHeight: number;
  letterboxBg: string;
  dividerColor: string;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [frameSize, setFrameSize] = useState({ width: 148, height: 83.25 });

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => {
      const w = Math.max(48, frame.clientWidth);
      const h = Math.max(27, frame.clientHeight || w * (9 / 16));
      setFrameSize((prev) =>
        Math.abs(prev.width - w) < 0.5 && Math.abs(prev.height - h) < 0.5
          ? prev
          : { width: w, height: h }
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(frame);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const host = mountRef.current;
    if (!host) return;
    host.replaceChildren(thumbEl);
  }, [thumbEl]);

  const safeW = Math.max(1, slideWidth);
  const safeH = Math.max(1, slideHeight);
  const scale = Math.min(frameSize.width / safeW, frameSize.height / safeH);
  const offsetX = Math.max(0, (frameSize.width - safeW * scale) / 2);
  const offsetY = Math.max(0, (frameSize.height - safeH * scale) / 2);

  return (
    <div
      ref={frameRef}
      aria-hidden="true"
      style={{
        position: "relative",
        width: "100%",
        aspectRatio: "16 / 9",
        background: letterboxBg,
        border: `1px solid ${dividerColor}`,
        borderRadius: 5,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      <div
        ref={mountRef}
        className="pptxjs"
        style={{
          position: "absolute",
          left: offsetX,
          top: offsetY,
          width: safeW,
          height: safeH,
          transform: `scale(${scale})`,
          transformOrigin: "0 0",
        }}
      />
    </div>
  );
}

export function SlideViewerApp() {
  const initialCtx = useMemo(() => getLaunchContext(), []);
  const [env, setEnv] = useState<CrabSystemEnv>(initialCtx.env);
  const [activePath, setActivePath] = useState<string | null>(
    initialCtx.target?.path ?? null
  );
  const [recentRecords, setRecentRecords] = useState<ArtifactWelcomeRecord[]>(
    []
  );

  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [notesCollapsed, setNotesCollapsed] = useState(false);
  const [slideIdx, setSlideIdx] = useState(() => {
    const initialSlide = parseTargetSlideParam(initialCtx.target);
    return initialSlide ? Math.max(0, initialSlide - 1) : 0;
  });

  const [loading, setLoading] = useState(Boolean(initialCtx.target?.path));
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deck, setDeck] = useState<RenderedPptxDeck | null>(null);

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveSlideVibeSelection | null>(null);
  const [stageHighlightRects, setStageHighlightRects] = useState<
    HighlightOverlayRect[]
  >([]);
  const [notesHighlightRects, setNotesHighlightRects] = useState<
    HighlightOverlayRect[]
  >([]);

  const [stageAvailSize, setStageAvailSize] = useState({
    width: 640,
    height: 360,
  });

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const totalSlides = Math.max(1, deck?.slides.length ?? 1);
  const clampedSlideIdx = Math.min(
    Math.max(0, slideIdx),
    Math.max(0, totalSlides - 1)
  );
  const currentSlideNum = clampedSlideIdx + 1;
  const currentSlide = deck?.slides[clampedSlideIdx] ?? null;

  const stageViewportRef = useRef<HTMLDivElement | null>(null);
  const slideMountHostRef = useRef<HTMLDivElement | null>(null);
  const notesScrollRef = useRef<HTMLDivElement | null>(null);
  const notesBodyRef = useRef<HTMLDivElement | null>(null);

  const loadSeqRef = useRef(0);
  const latestKnownMtimeRef = useRef(0);
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const currentSlideNumRef = useRef(currentSlideNum);
  currentSlideNumRef.current = currentSlideNum;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const pointerDownInStageRef = useRef(false);
  const pointerDownStageTargetRef = useRef<Element | null>(null);
  const pointerDownInNotesRef = useRef(false);

  const clearDomVibeHighlights = useCallback(() => {
    setStageHighlightRects([]);
    setNotesHighlightRects([]);
    window.getSelection()?.removeAllRanges();
    const host = slideMountHostRef.current;
    if (host) {
      for (const el of Array.from(
        host.querySelectorAll("[data-vibe-selected]")
      )) {
        el.removeAttribute("data-vibe-selected");
      }
    }
  }, []);

  const clearLocalVibeSelection = useCallback(
    (notifyShell: boolean) => {
      const hadSelection = activeVibeSelectionRef.current !== null;
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      clearDomVibeHighlights();
      if (notifyShell && hadSelection) {
        void invoke("CloseVibeComment").catch(() => undefined);
      }
    },
    [clearDomVibeHighlights]
  );

  const goToSlideIndex = useCallback((nextIndex: number) => {
    setStageHighlightRects([]);
    setNotesHighlightRects([]);
    window.getSelection()?.removeAllRanges();
    setSlideIdx(nextIndex);
  }, []);

  const onWheelStage = useDiscretePager({
    active: Boolean(
      activePath && deck && !loading && !permissionBlocked && !errorMessage
    ),
    currentIndex: clampedSlideIdx,
    pageCount: totalSlides,
    onPageChange: goToSlideIndex,
  });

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
        clearDomVibeHighlights();
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      clearDomVibeHighlights();
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, [clearDomVibeHighlights]);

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

  const formatSlidesLoadError = useCallback((err: unknown): string => {
    if (err instanceof SlidesFormatError) {
      if (err.kind === "legacy_ppt") {
        return isEnRef.current
          ? "Legacy binary .ppt files are not supported. Please save the presentation as .pptx."
          : "不支持旧版二进制 .ppt 格式，请转换为 .pptx 后再打开。";
      }
      if (err.kind === "keynote_unsupported") {
        return isEnRef.current
          ? "Apple Keynote .key files are not supported. Please export the presentation as .pptx."
          : "不支持 Keynote (.key) 格式，请导出为 .pptx 后再打开。";
      }
      return isEnRef.current
        ? "Unable to parse .pptx presentation structure."
        : "无法解析该 .pptx 演示文稿结构，文件可能已损坏。";
    }
    return err instanceof Error ? err.message : String(err);
  }, []);

  const loadTargetFile = useCallback(
    async (
      targetPath: string,
      options?: { backgroundReload?: boolean; initialSlide?: number | null }
    ) => {
      const isBackground = Boolean(options?.backgroundReload);
      const seq = ++loadSeqRef.current;
      clearLocalVibeSelection(true);
      setActivePath(targetPath);
      if (!isBackground) {
        setSidebarCollapsed(true);
        setNotesCollapsed(false);
        setSlideIdx(
          options?.initialSlide ? Math.max(0, options.initialSlide - 1) : 0
        );
        setLoading(true);
      }
      setPermissionBlocked(false);
      setErrorMessage(null);

      try {
        const [statRes, readRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: targetPath }),
          invoke<ReadFileResult>("ReadFile", {
            path: targetPath,
            encoding: "base64",
          }),
        ]);
        if (seq !== loadSeqRef.current) return;

        const parsedDeck = await renderPptxFromBase64(
          readRes.content,
          statRes.path
        );
        if (seq !== loadSeqRef.current) return;

        latestKnownMtimeRef.current = statRes.mtime_ms;
        setDeck(parsedDeck);
        if (!isBackground && options?.initialSlide) {
          setSlideIdx(
            Math.max(
              0,
              Math.min(parsedDeck.slides.length - 1, options.initialSlide - 1)
            )
          );
        }
        setLoading(false);

        await invoke("SetAppWindowState", {
          title: statRes.name,
          target: { path: statRes.path },
          close_guard: false,
        }).catch(() => undefined);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        setDeck(null);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          setErrorMessage(formatSlidesLoadError(err));
        }
      }
    },
    [clearLocalVibeSelection, formatSlidesLoadError]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadTargetFile(initialCtx.target.path, {
        initialSlide: parseTargetSlideParam(initialCtx.target),
      });
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        const requestedSlide = parseTargetSlideParam(target);
        if (target.path === activePathRef.current && deck && requestedSlide) {
          goToSlideIndex(
            Math.max(0, Math.min(deck.slides.length - 1, requestedSlide - 1))
          );
          return;
        }
        void loadTargetFile(target.path, { initialSlide: requestedSlide });
      } else {
        clearLocalVibeSelection(true);
        setActivePath(null);
        setDeck(null);
        void invoke("SetAppWindowState", { close_guard: false }).catch(
          () => undefined
        );
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [
    clearLocalVibeSelection,
    deck,
    goToSlideIndex,
    loadTargetFile,
    refreshRecentList,
  ]);

  useEffect(() => {
    if (!activePath || loading || permissionBlocked || errorMessage) return;

    let cancelled = false;
    const watchedPath = activePath;

    void (async () => {
      while (!cancelled) {
        try {
          const res = await invoke<{ changed: boolean }>("WaitPathChange", {
            path: watchedPath,
            timeout_seconds: 15,
          });
          if (cancelled || !res?.changed) continue;
          const statNow = await invoke<StatPathResult>("StatPath", {
            path: watchedPath,
          });
          if (cancelled) continue;
          if (
            latestKnownMtimeRef.current > 0 &&
            Math.abs(statNow.mtime_ms - latestKnownMtimeRef.current) <= 1
          ) {
            continue;
          }
          await loadTargetFile(watchedPath, { backgroundReload: true });
        } catch {
          if (cancelled) return;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePath, errorMessage, loadTargetFile, loading, permissionBlocked]);

  useLayoutEffect(() => {
    const viewport = stageViewportRef.current;
    if (!viewport) return;

    const measure = () => {
      const availW = Math.max(200, viewport.clientWidth - 40);
      const availH = Math.max(112, viewport.clientHeight - 32);
      setStageAvailSize((prev) =>
        Math.abs(prev.width - availW) < 0.5 &&
        Math.abs(prev.height - availH) < 0.5
          ? prev
          : { width: availW, height: availH }
      );
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [
    activePath,
    errorMessage,
    loading,
    notesCollapsed,
    permissionBlocked,
    sidebarCollapsed,
  ]);

  useLayoutEffect(() => {
    const host = slideMountHostRef.current;
    if (!host || !currentSlide) return;
    host.replaceChildren(currentSlide.stageEl);
  }, [currentSlide]);

  useLayoutEffect(() => {
    const host = slideMountHostRef.current;
    if (!host) return;
    for (const el of Array.from(host.querySelectorAll("[data-vibe-selected]"))) {
      el.removeAttribute("data-vibe-selected");
    }
    if (
      activeVibeSelection?.mode === "slide-element" &&
      activeVibeSelection.slideIndex === currentSlideNum
    ) {
      const target = host.querySelector<HTMLElement>(
        `[data-shape-id="${CSS.escape(activeVibeSelection.shapeId)}"]`
      );
      target?.setAttribute("data-vibe-selected", "true");
    }
  }, [activeVibeSelection, currentSlide, currentSlideNum]);

  const measureSelectionWithin = useCallback(
    (boundaryEl: HTMLElement | null, overlayHostEl: HTMLElement | null) => {
      if (!boundaryEl || !overlayHostEl) return null;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      if (!boundaryEl.contains(range.commonAncestorContainer)) return null;
      const rawQuote = sel.toString();
      if (rawQuote.trim().length === 0) return null;

      const hostRect = overlayHostEl.getBoundingClientRect();
      const clientRects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0.5 && r.height > 0.5
      );
      const bounding = range.getBoundingClientRect();
      const overlays = (clientRects.length > 0 ? clientRects : [bounding])
        .filter((r) => r.width > 0.5 && r.height > 0.5)
        .map((r) => ({
          left: r.left - hostRect.left + overlayHostEl.scrollLeft,
          top: r.top - hostRect.top + overlayHostEl.scrollTop,
          width: r.width,
          height: r.height,
        }));

      const anchorRect =
        bounding.width > 0.5 || bounding.height > 0.5
          ? {
              x: bounding.left,
              y: bounding.top,
              width: Math.max(12, bounding.width),
              height: Math.max(16, bounding.height),
            }
          : {
              x: hostRect.left + 20,
              y: hostRect.top + 20,
              width: Math.max(24, hostRect.width * 0.4),
              height: 20,
            };

      return {
        rawQuote,
        anchorRect,
        overlays,
      };
    },
    []
  );

  const evaluateStagePointerRelease = useCallback(
    (downTarget: Element | null, upTarget: Element | null) => {
      if (!vibeModeRef.current) return;
      const viewportEl = stageViewportRef.current;
      const hostEl = slideMountHostRef.current;
      if (!viewportEl || !hostEl) return;

      const slideNum = currentSlideNumRef.current;
      const measuredText = measureSelectionWithin(hostEl, viewportEl);
      if (measuredText) {
        const cleanQuote = measuredText.rawQuote.trim();
        const compact = cleanQuote.replace(/\s+/g, " ");
        const excerpt =
          compact.length > 44 ? `${compact.slice(0, 44)}...` : compact;
        const slidePrefix = isEnRef.current
          ? `Slide ${slideNum} · Stage Text`
          : `第 ${slideNum} 页 · 舞台文本`;

        setNotesHighlightRects([]);
        setStageHighlightRects(measuredText.overlays);
        const nextSel: ActiveSlideVibeSelection = {
          mode: "text",
          slideIndex: slideNum,
          source: "shape",
          quote: cleanQuote,
        };
        activeVibeSelectionRef.current = nextSel;
        setActiveVibeSelection(nextSel);

        const currentPath = activePathRef.current;
        void invoke("OpenVibeComment", {
          kind: "text",
          ...(currentPath ? { source_path: currentPath } : {}),
          target_summary: `${slidePrefix} 「${excerpt}」`,
          anchor_rect: measuredText.anchorRect,
          metadata: {
            slide_index: slideNum,
            source: "shape",
            quote: cleanQuote,
          },
        }).catch(() => undefined);
        return;
      }

      const upShape = resolveShapeBoxFromNode(upTarget, hostEl);
      const downShape = resolveShapeBoxFromNode(downTarget, hostEl);
      const clickedShape =
        upShape && downShape && upShape === downShape
          ? upShape
          : upShape ?? downShape;

      if (clickedShape) {
        const shapeId =
          clickedShape.getAttribute("data-shape-id")?.trim() || "shape-1";
        const shapeName =
          clickedShape.getAttribute("data-shape-name")?.trim() || shapeId;
        const rect = clickedShape.getBoundingClientRect();
        const snippetRaw = (clickedShape.textContent ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const snippet =
          snippetRaw.length > 32 ? `${snippetRaw.slice(0, 32)}...` : snippetRaw;
        const slidePrefix = isEnRef.current
          ? `Slide ${slideNum}`
          : `第 ${slideNum} 页`;
        const targetSummary =
          snippet && snippet !== shapeName
            ? `${slidePrefix} · ${shapeName} 「${snippet}」`
            : `${slidePrefix} · ${shapeName}`;

        setStageHighlightRects([]);
        setNotesHighlightRects([]);
        const nextSel: ActiveSlideVibeSelection = {
          mode: "slide-element",
          slideIndex: slideNum,
          shapeId,
          shapeName,
        };
        activeVibeSelectionRef.current = nextSel;
        setActiveVibeSelection(nextSel);

        const currentPath = activePathRef.current;
        void invoke("OpenVibeComment", {
          kind: "slide-element",
          ...(currentPath ? { source_path: currentPath } : {}),
          target_summary: targetSummary,
          anchor_rect: {
            x: rect.left,
            y: rect.top,
            width: Math.max(24, rect.width),
            height: Math.max(20, rect.height),
          },
          metadata: {
            slide_index: slideNum,
            shape_id: shapeId,
            shape_name: shapeName,
          },
        }).catch(() => undefined);
        return;
      }

      clearLocalVibeSelection(true);
    },
    [clearLocalVibeSelection, measureSelectionWithin]
  );

  const evaluateNotesPointerRelease = useCallback(() => {
    if (!vibeModeRef.current) return;
    const notesBody = notesBodyRef.current;
    const notesScroller = notesScrollRef.current;
    if (!notesBody || !notesScroller) return;

    const measured = measureSelectionWithin(notesBody, notesScroller);
    if (!measured) return;

    const slideNum = currentSlideNumRef.current;
    const cleanQuote = measured.rawQuote.trim();
    const compact = cleanQuote.replace(/\s+/g, " ");
    const excerpt =
      compact.length > 44 ? `${compact.slice(0, 44)}...` : compact;
    const notesPrefix = isEnRef.current
      ? `Slide ${slideNum} · Speaker Notes`
      : `第 ${slideNum} 页 · 演讲备注`;

    setStageHighlightRects([]);
    setNotesHighlightRects(measured.overlays);
    const nextSel: ActiveSlideVibeSelection = {
      mode: "text",
      slideIndex: slideNum,
      source: "notes",
      quote: cleanQuote,
    };
    activeVibeSelectionRef.current = nextSel;
    setActiveVibeSelection(nextSel);

    const currentPath = activePathRef.current;
    void invoke("OpenVibeComment", {
      kind: "text",
      ...(currentPath ? { source_path: currentPath } : {}),
      target_summary: `${notesPrefix} 「${excerpt}」`,
      anchor_rect: measured.anchorRect,
      metadata: {
        slide_index: slideNum,
        source: "notes",
        quote: cleanQuote,
      },
    }).catch(() => undefined);
  }, [measureSelectionWithin]);

  useEffect(() => {
    const onWindowMouseUp = (e: MouseEvent) => {
      if (pointerDownInStageRef.current) {
        pointerDownInStageRef.current = false;
        const downTarget = pointerDownStageTargetRef.current;
        pointerDownStageTargetRef.current = null;
        const upTarget = e.target instanceof Element ? e.target : null;
        requestAnimationFrame(() => {
          evaluateStagePointerRelease(downTarget, upTarget);
        });
        return;
      }
      if (pointerDownInNotesRef.current) {
        pointerDownInNotesRef.current = false;
        requestAnimationFrame(() => {
          evaluateNotesPointerRelease();
        });
      }
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", onWindowMouseUp);
    };
  }, [evaluateNotesPointerRelease, evaluateStagePointerRelease]);

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target instanceof Element ? e.target : null;
      const anchor = target?.closest("a");
      if (!anchor) return;

      e.preventDefault();
      if (vibeModeRef.current) return;

      const internalSlide = anchor.getAttribute("data-pptx-slide-link");
      if (internalSlide && deck) {
        const targetFile = `ppt/slides/slide${internalSlide}.xml`;
        const idx = deck.slides.findIndex((s) => s.slideFile === targetFile);
        if (idx >= 0) {
          goToSlideIndex(idx);
        }
        return;
      }

      const rawHref = anchor.getAttribute("href")?.trim() ?? "";
      if (!rawHref || rawHref.startsWith("#")) return;

      try {
        const parsed = new URL(rawHref);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          e.stopPropagation();
          void invoke("OpenExternalUrl", { url: parsed.toString() }).catch(
            () => undefined
          );
        }
      } catch {
        // 非外网合法协议已在净化阶段剥离
      }
    },
    [deck, goToSlideIndex]
  );

  const handleStageAuxClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("a")) {
        e.preventDefault();
      }
    },
    []
  );

  const isDark = env.theme === "dark";
  const stageBg = isDark ? "#12151D" : "#ECEFF5";
  const letterboxBg = isDark ? "#0A0C11" : "#DCE1EC";
  const thumbActiveCardFill = isDark ? "#1B1F2A" : "#FFFFFF";
  const vibeShapeHoverBg = isDark
    ? "rgba(255, 107, 79, 0.10)"
    : "rgba(255, 77, 45, 0.07)";
  const vibeShapeSelectedBg = isDark
    ? "rgba(255, 107, 79, 0.20)"
    : "rgba(255, 77, 45, 0.14)";

  // tokens.css 全局设定了 user-select: none，必须在幻灯片舞台与备注区显式恢复 user-select: text 才能支持划词批注
  const scopedStageCss = useMemo(
    () => `
.pptxjs .slide,
.pptxjs .slide * {
  user-select: text;
  -webkit-user-select: text;
}
.pptxjs .slide a[href] {
  cursor: ${vibeMode ? "text" : "pointer"};
}
.pptxjs .slide [data-shape-id] {
  border-radius: 4px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
${
  vibeMode
    ? `
.pptxjs .slide [data-shape-id]:hover {
  background-color: ${vibeShapeHoverBg};
  box-shadow: inset 0 0 0 1.5px rgba(255, 92, 61, 0.58), 0 0 0 1px rgba(255, 92, 61, 0.42);
}
`
    : ""
}
.pptxjs .slide [data-shape-id][data-vibe-selected="true"] {
  background-color: ${vibeShapeSelectedBg} !important;
  box-shadow: inset 0 0 0 2.5px ${theme.accentCoral}, 0 0 0 1.5px ${theme.accentCoral} !important;
}
`,
    [theme.accentCoral, vibeMode, vibeShapeHoverBg, vibeShapeSelectedBg]
  );

  const nativeW = Math.max(1, deck?.widthPx ?? 960);
  const nativeH = Math.max(1, deck?.heightPx ?? 540);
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
    availableWidth: stageAvailSize.width,
    baseWidth: nativeW,
    min: 50,
    max: 220,
    step: 10,
    defaultFitWidth: true,
  });

  const slideScale = contentWidth / nativeW;
  const scaledSlideWidth = Math.max(160, contentWidth);
  const scaledSlideHeight = Math.max(90, Math.round(nativeH * slideScale));
  const stageFrameWidth = scaledSlideWidth;
  const stageFrameHeight = scaledSlideHeight;

  const sidebarToggleLabel = sidebarCollapsed
    ? t("展开左侧栏", "Expand Sidebar")
    : t("收起左侧栏", "Collapse Sidebar");

  const notesToggleLabel = notesCollapsed
    ? t("展开演讲备注", "Expand Speaker Notes")
    : t("折叠演讲备注", "Collapse Speaker Notes");

  const currentNotes = currentSlide?.notes ?? "";
  const isCurrentNotesVibeSelected =
    activeVibeSelection?.mode === "text" &&
    activeVibeSelection.source === "notes" &&
    activeVibeSelection.slideIndex === currentSlideNum;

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
            appId="slides"
            embedded
            records={recentRecords}
            locale={env.locale}
            onOpenRecord={(path) => {
              void loadTargetFile(path);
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 幻灯片」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Slides and retry.`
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
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
                padding: 24,
                color: theme.textSecondary,
                fontSize: 12.8,
                textAlign: "center",
              }}
            >
              <span>{errorMessage}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadTargetFile(activePath)}
              >
                {t("重新加载", "Reload")}
              </Button>
            </div>
          </ArtifactFrame>
        ) : (
          <ArtifactFrame embedded rootProps={{ onWheel: onWheelStage }}>
            {deck?.styleCssText && <style>{deck.styleCssText}</style>}
            <style>{scopedStageCss}</style>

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
                    current={currentSlideNum}
                    total={totalSlides}
                    locale={env.locale}
                    onPrev={() =>
                      goToSlideIndex(Math.max(0, clampedSlideIdx - 1))
                    }
                    onNext={() =>
                      goToSlideIndex(
                        Math.min(totalSlides - 1, clampedSlideIdx + 1)
                      )
                    }
                    indicatorProps={{
                      "aria-label": t("页码指示", "Page Indicator"),
                      "data-slide-page-indicator": "true",
                    }}
                  />
                  <ToolbarDivider />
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
                gap={8}
                navLabel={t("幻灯片缩略图", "Slide Thumbnails")}
                onWheel={stopWheelIfScrollable}
              >
                {(deck?.slides ?? []).map((sl, idx) => {
                  const slideNum = idx + 1;
                  const active = idx === clampedSlideIdx;
                  const hasSelectionOnSlide =
                    activeVibeSelection?.slideIndex === slideNum;
                  const indexLabel = String(slideNum).padStart(2, "0");
                  const accessibleThumbLabel = sl.title
                    ? t(
                        `第 ${slideNum} 页 · ${sl.title}`,
                        `Slide ${slideNum} · ${sl.title}`
                      )
                    : t(`第 ${slideNum} 页`, `Slide ${slideNum}`);

                  return (
                    <button
                      key={`${sl.slideFile}-${slideNum}`}
                      type="button"
                      aria-label={accessibleThumbLabel}
                      aria-current={active ? "page" : undefined}
                      data-slide-thumb={indexLabel}
                      onClick={() => goToSlideIndex(idx)}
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
                          fill: active
                            ? thumbActiveCardFill
                            : theme.inputWell.fill,
                          rimStops: solidRim(
                            active ? "#EA580C" : theme.divider
                          ),
                          rimWidth: active ? 1.6 : 1,
                        }}
                        radius={10}
                        innerStyle={{
                          padding: "7px 8px",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <SlideThumbnailPreview
                          thumbEl={sl.thumbEl}
                          slideWidth={nativeW}
                          slideHeight={nativeH}
                          letterboxBg={letterboxBg}
                          dividerColor={theme.divider}
                        />
                        <div
                          aria-hidden="true"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 5,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 11.8,
                              fontWeight: active ? 760 : 620,
                              color: active ? "#EA580C" : theme.textSecondary,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {sl.title
                              ? `${indexLabel} · ${sl.title}`
                              : indexLabel}
                          </span>
                          {hasSelectionOnSlide && (
                            <span
                              style={{
                                fontSize: 11.2,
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
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                  background: stageBg,
                }}
              >
                <div
                  ref={stageViewportRef}
                  role="region"
                  aria-label={t("幻灯片舞台", "Slide Stage")}
                  data-slide-stage="true"
                  onMouseDown={(e) => {
                    pointerDownInStageRef.current = true;
                    pointerDownStageTargetRef.current =
                      e.target instanceof Element ? e.target : null;
                  }}
                  onClick={handleStageClick}
                  onAuxClick={handleStageAuxClick}
                  style={{
                    position: "relative",
                    flex: 1,
                    minHeight: 0,
                    padding: "16px 20px",
                    display: "flex",
                    overflow: "auto",
                    cursor: vibeMode ? "pointer" : "default",
                    userSelect: "text",
                    WebkitUserSelect: "text",
                  }}
                >
                  {loading && !deck ? (
                    <div
                      role="status"
                      style={{
                        margin: "auto",
                        padding: 32,
                        textAlign: "center",
                        fontSize: 12.5,
                        color: theme.textMuted,
                      }}
                    >
                      {t("正在解析幻灯片...", "Rendering presentation...")}
                    </div>
                  ) : (
                    <div
                      data-slide-stage-16x9="true"
                      style={{
                        width: stageFrameWidth,
                        height: stageFrameHeight,
                        margin: "auto",
                        background: letterboxBg,
                        border: `1px solid ${theme.divider}`,
                        borderRadius: 6,
                        boxShadow: isDark
                          ? "0 12px 28px rgba(0, 0, 0, 0.44)"
                          : "0 10px 24px rgba(18, 26, 40, 0.09)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        overflow: "hidden",
                        flexShrink: 0,
                      }}
                    >
                      <div
                        role="group"
                        aria-roledescription="slide"
                        aria-label={t(
                          `第 ${currentSlideNum} 页`,
                          `Slide ${currentSlideNum}`
                        )}
                        style={{
                          position: "relative",
                          width: scaledSlideWidth,
                          height: scaledSlideHeight,
                          overflow: "hidden",
                          flexShrink: 0,
                        }}
                      >
                        <div
                          ref={slideMountHostRef}
                          className="pptxjs"
                          style={{
                            width: nativeW,
                            height: nativeH,
                            transform: `scale(${slideScale})`,
                            transformOrigin: "0 0",
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {activeVibeSelection?.mode === "text" &&
                    activeVibeSelection.source === "shape" &&
                    activeVibeSelection.slideIndex === currentSlideNum &&
                    stageHighlightRects.map((rect, idx) => (
                      <div
                        key={idx}
                        data-vibe-highlight="stage-text"
                        aria-hidden="true"
                        style={{
                          position: "absolute",
                          left: rect.left,
                          top: rect.top,
                          width: rect.width,
                          height: rect.height,
                          background: isDark
                            ? "rgba(255, 107, 79, 0.28)"
                            : "rgba(255, 77, 45, 0.20)",
                          borderBottom: `1.5px solid ${theme.accentCoral}`,
                          borderRadius: 3,
                          pointerEvents: "none",
                        }}
                      />
                    ))}
                </div>

                <div
                  onWheel={(e) => e.stopPropagation()}
                  style={{
                    borderTop: `1px solid ${theme.divider}`,
                    background: theme.windowInnerSheet.fill,
                    flexShrink: 0,
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  <button
                    type="button"
                    aria-label={notesToggleLabel}
                    aria-expanded={!notesCollapsed}
                    aria-controls="crabui-slide-speaker-notes-panel"
                    data-slide-notes-toggle="true"
                    onClick={() => setNotesCollapsed((v) => !v)}
                    style={{
                      width: "100%",
                      height: 30,
                      padding: "0 14px",
                      border: "none",
                      borderBottom: notesCollapsed
                        ? "none"
                        : `1px solid ${theme.divider}`,
                      background: "transparent",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      textAlign: "left",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 760,
                          color: "#EA580C",
                          flexShrink: 0,
                        }}
                      >
                        {t("演讲备注", "Speaker Notes")}
                      </span>
                      {notesCollapsed && currentNotes && (
                        <span
                          style={{
                            fontSize: 12,
                            color: theme.textMuted,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {currentNotes.replace(/\s+/g, " ")}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexShrink: 0,
                      }}
                    >
                      {isCurrentNotesVibeSelected && (
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 800,
                            color: theme.accentCoral,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {t("已选", "Selected")}
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3.5,
                          fontSize: 12,
                          fontWeight: 650,
                          color: theme.textMuted,
                        }}
                      >
                        <span>
                          {notesCollapsed
                            ? t("展开", "Expand")
                            : t("折叠", "Collapse")}
                        </span>
                        {notesCollapsed ? (
                          <CaretUp size={11.5} weight="bold" />
                        ) : (
                          <CaretDown size={11.5} weight="bold" />
                        )}
                      </span>
                    </div>
                  </button>

                  {!notesCollapsed && (
                    <div
                      ref={notesScrollRef}
                      id="crabui-slide-speaker-notes-panel"
                      role="region"
                      aria-label={t("演讲备注内容", "Speaker Notes Content")}
                      tabIndex={0}
                      data-slide-speaker-note-scroll="true"
                      onWheel={(e) => e.stopPropagation()}
                      style={{
                        position: "relative",
                        maxHeight: 96,
                        overflowY: "auto",
                        padding: "8px 14px 10px",
                      }}
                    >
                      <div
                        ref={notesBodyRef}
                        data-slide-speaker-note={String(currentSlideNum)}
                        onMouseDown={() => {
                          if (currentNotes) {
                            pointerDownInNotesRef.current = true;
                          }
                        }}
                        style={{
                          borderRadius: 6,
                          background: isCurrentNotesVibeSelected
                            ? theme.dangerSoftBg
                            : vibeMode && currentNotes
                              ? theme.inputWell.fill
                              : "transparent",
                          border: `${isCurrentNotesVibeSelected ? 1.6 : 1}px solid ${
                            isCurrentNotesVibeSelected
                              ? theme.accentCoral
                              : vibeMode && currentNotes
                                ? theme.divider
                                : "transparent"
                          }`,
                          padding:
                            vibeMode && currentNotes ? "7px 10px" : "2px 4px",
                          fontSize: 12,
                          lineHeight: 1.6,
                          color: currentNotes
                            ? theme.textSecondary
                            : theme.textMuted,
                          whiteSpace: "pre-line",
                          cursor: vibeMode && currentNotes ? "text" : "default",
                          userSelect: currentNotes ? "text" : "none",
                          WebkitUserSelect: currentNotes ? "text" : "none",
                        }}
                      >
                        {currentNotes ||
                          t(
                            "当前幻灯片无演讲者备注",
                            "No speaker notes for this slide"
                          )}
                      </div>

                      {isCurrentNotesVibeSelected &&
                        notesHighlightRects.map((rect, idx) => (
                          <div
                            key={idx}
                            data-vibe-highlight="notes-text"
                            aria-hidden="true"
                            style={{
                              position: "absolute",
                              left: rect.left,
                              top: rect.top,
                              width: rect.width,
                              height: rect.height,
                              background: isDark
                                ? "rgba(255, 107, 79, 0.28)"
                                : "rgba(255, 77, 45, 0.20)",
                              borderBottom: `1.5px solid ${theme.accentCoral}`,
                              borderRadius: 3,
                              pointerEvents: "none",
                            }}
                          />
                        ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {t(
                    `第 ${currentSlideNum} / ${totalSlides} 页 · ${totalSlides} 页幻灯片 · ${deck?.aspectRatioLabel ?? "16:9"} 舞台`,
                    `Slide ${currentSlideNum} of ${totalSlides} · ${deck?.aspectRatioLabel ?? "16:9"} Stage`
                  )}
                  {activeVibeSelection && (
                    <span style={{ color: theme.accentCoral, fontWeight: 680 }}>
                      {" · "}
                      {activeVibeSelection.mode === "slide-element"
                        ? t(
                            `Vibe 已选定第 ${activeVibeSelection.slideIndex} 页元素「${activeVibeSelection.shapeName}」`,
                            `Vibe selected Slide ${activeVibeSelection.slideIndex} element "${activeVibeSelection.shapeName}"`
                          )
                        : activeVibeSelection.source === "notes"
                          ? t(
                              `Vibe 已选定第 ${activeVibeSelection.slideIndex} 页备注文本`,
                              `Vibe selected Slide ${activeVibeSelection.slideIndex} notes text`
                            )
                          : t(
                              `Vibe 已选定第 ${activeVibeSelection.slideIndex} 页舞台文本`,
                              `Vibe selected Slide ${activeVibeSelection.slideIndex} stage text`
                            )}
                    </span>
                  )}
                  {!activeVibeSelection && vibeMode && (
                    <span style={{ color: theme.accentCoral, fontWeight: 640 }}>
                      {" · "}
                      {t("Vibe 模式已开启", "Vibe Mode Active")}
                    </span>
                  )}
                </span>
              }
              right={
                fitWidth
                  ? t(
                      `适应宽度 (${zoom}%) · PPTX 只读预览`,
                      `Fit Width (${zoom}%) · Read-only PPTX`
                    )
                  : t(
                      `${zoom}% · PPTX 只读预览`,
                      `${zoom}% · Read-only PPTX`
                    )
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
