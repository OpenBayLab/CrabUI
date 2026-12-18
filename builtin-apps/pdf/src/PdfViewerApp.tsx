import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowsClockwise, ShieldWarning } from "@phosphor-icons/react";
import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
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
  VibeMarqueeOverlays,
  beginPercentMarqueeDrag,
  solidRim,
  stopWheelIfScrollable,
  useAutoFitZoom,
  useContinuousPageScroll,
  type ArtifactWelcomeRecord,
  type VibeMarqueeRect,
} from "@crabui/ui";

if (typeof window !== "undefined") {
  GlobalWorkerOptions.workerSrc = new URL(
    "/pdf.worker.min.mjs",
    window.location.origin
  ).toString();
}

const PDF_RANGE_CHUNK_SIZE = 16384;
const VIRTUAL_PAGE_BUFFER = 1;
const DEFAULT_PAGE_DIMS_PT = { widthPt: 595.28, heightPt: 841.89 };

// tokens.css 在根节点全局设置了 user-select: none，文本层必须显式开启 user-select: text 且保持 ::selection 文字透明以避免重影
const PDF_TEXT_LAYER_CSS = `
.textLayer {
  position: absolute;
  text-align: initial;
  inset: 0;
  overflow: clip;
  opacity: 1;
  line-height: 1;
  -webkit-text-size-adjust: none;
  -moz-text-size-adjust: none;
  text-size-adjust: none;
  forced-color-adjust: none;
  transform-origin: 0 0;
  caret-color: CanvasText;
  user-select: text;
  -webkit-user-select: text;
  z-index: 2;
}
.textLayer :is(span, br) {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: text;
  transform-origin: 0% 0%;
  user-select: text;
  -webkit-user-select: text;
}
.textLayer > :not(.markedContent),
.textLayer .markedContent span:not(.markedContent) {
  z-index: 1;
}
.textLayer span.markedContent {
  top: 0;
  height: 0;
}
.textLayer ::selection {
  background: rgba(37, 99, 235, 0.24);
  color: transparent;
}
.textLayer br::selection {
  background: transparent;
  color: transparent;
}
`;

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

interface PageDimsPt {
  widthPt: number;
  heightPt: number;
}

export interface PdfNormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type ActivePdfVibeSelection =
  | {
      mode: "pdf-text";
      page: number;
      quote: string;
      quads: PdfNormalizedRect[];
    }
  | {
      mode: "image-region";
      page: number;
      rect: PdfNormalizedRect;
    };

function roundPct(val: number): number {
  return Math.round(Math.max(0, Math.min(100, val)) * 100) / 100;
}

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseTargetPageParam(target: WindowTarget | null | undefined): number | null {
  const raw = target?.params?.page;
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

function isInteractiveTextSpanTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const span = target.closest(".textLayer span");
  if (!(span instanceof HTMLElement)) return false;
  if (span.classList.contains("markedContent")) return false;
  return (span.textContent?.trim().length ?? 0) > 0;
}

function PdfPageSurface({
  pdfDoc,
  pageNumber,
  cssWidth,
  expectedDimsPt,
  canvasAriaLabel,
  onMeasuredDims,
  onThumbnailReady,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  cssWidth: number;
  expectedDimsPt: PageDimsPt;
  canvasAriaLabel: string;
  onMeasuredDims: (pageNumber: number, dims: PageDimsPt) => void;
  onThumbnailReady: (pageNumber: number, dataUrl: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const expectedDimsRef = useRef(expectedDimsPt);
  expectedDimsRef.current = expectedDimsPt;

  useEffect(() => {
    let cancelled = false;
    let activePage: PDFPageProxy | null = null;
    let activeRenderTask: RenderTask | null = null;
    let activeTextLayer: TextLayer | null = null;
    const canvasEl = canvasRef.current;
    const textEl = textLayerRef.current;

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) {
          page.cleanup();
          return;
        }
        activePage = page;

        const baseVp = page.getViewport({ scale: 1 });
        if (
          Math.abs(baseVp.width - expectedDimsRef.current.widthPt) > 0.5 ||
          Math.abs(baseVp.height - expectedDimsRef.current.heightPt) > 0.5
        ) {
          onMeasuredDims(pageNumber, {
            widthPt: baseVp.width,
            heightPt: baseVp.height,
          });
        }

        if (!canvasEl || !textEl) return;
        const cssScale = cssWidth / Math.max(1, baseVp.width);
        const viewport = page.getViewport({ scale: cssScale });
        const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));

        canvasEl.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvasEl.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvasEl.style.width = `${viewport.width}px`;
        canvasEl.style.height = `${viewport.height}px`;

        const ctx = canvasEl.getContext("2d", { alpha: false });
        if (!ctx) return;

        textEl.replaceChildren();
        // pdfjs-dist v4 的 setLayerDimensions 与 TextLayer.#appendText 依赖 --scale-factor 计算文本层尺寸与字号
        textEl.style.setProperty("--scale-factor", String(viewport.scale));

        activeRenderTask = page.render({
          canvasContext: ctx,
          viewport,
          ...(dpr !== 1 ? { transform: [dpr, 0, 0, dpr, 0, 0] } : {}),
        });
        activeTextLayer = new TextLayer({
          textContentSource: page.streamTextContent(),
          container: textEl,
          viewport,
        });

        await Promise.all([
          activeRenderTask.promise,
          activeTextLayer.render(),
        ]);
        if (cancelled) return;

        try {
          const thumbW = 96;
          const thumbH = Math.max(
            1,
            Math.round((viewport.height / Math.max(1, viewport.width)) * thumbW)
          );
          const thumbCanvas = document.createElement("canvas");
          thumbCanvas.width = thumbW;
          thumbCanvas.height = thumbH;
          const thumbCtx = thumbCanvas.getContext("2d", { alpha: false });
          if (thumbCtx) {
            thumbCtx.drawImage(canvasEl, 0, 0, thumbW, thumbH);
            const dataUrl = thumbCanvas.toDataURL("image/webp", 0.72);
            thumbCanvas.width = 0;
            thumbCanvas.height = 0;
            onThumbnailReady(pageNumber, dataUrl);
          }
        } catch {
          // 缩略图快照失败不影响正文渲染
        }
      } catch {
        // 视口虚拟化卸载或缩放切换时取消中的 RenderTask / TextLayer 会抛出 AbortException
      }
    })();

    return () => {
      cancelled = true;
      activeRenderTask?.cancel();
      activeTextLayer?.cancel();
      textEl?.replaceChildren();
      // 显式归零离屏远端页 canvas 宽高，立即释放底层像素缓冲区而非等待 GC
      if (canvasEl) {
        canvasEl.width = 0;
        canvasEl.height = 0;
      }
      activePage?.cleanup();
    };
  }, [cssWidth, onMeasuredDims, onThumbnailReady, pageNumber, pdfDoc]);

  return (
    <>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={canvasAriaLabel}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          userSelect: "none",
        }}
      />
      <div ref={textLayerRef} className="textLayer" />
    </>
  );
}

export function PdfViewerApp() {
  const initialCtx = useMemo(() => getLaunchContext(), []);
  const [env, setEnv] = useState<CrabSystemEnv>(initialCtx.env);
  const [activePath, setActivePath] = useState<string | null>(
    initialCtx.target?.path ?? null
  );
  const [recentRecords, setRecentRecords] = useState<ArtifactWelcomeRecord[]>(
    []
  );

  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [loading, setLoading] = useState(Boolean(initialCtx.target?.path));
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [fileSizeBytes, setFileSizeBytes] = useState(0);
  const [defaultDimsPt, setDefaultDimsPt] =
    useState<PageDimsPt>(DEFAULT_PAGE_DIMS_PT);
  const [pageDimsByNum, setPageDimsByNum] = useState<
    Record<number, PageDimsPt>
  >({});
  const [thumbnailsByPage, setThumbnailsByPage] = useState<
    Record<number, string>
  >({});

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActivePdfVibeSelection | null>(null);
  const [drawingMarquee, setDrawingMarquee] = useState<{
    page: number;
    rect: VibeMarqueeRect;
  } | null>(null);

  const [stageClientWidth, setStageClientWidth] = useState(640);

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
    availableWidth: stageClientWidth,
    baseWidth: defaultDimsPt.widthPt,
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

  const totalPages = Math.max(1, pdfDoc?.numPages ?? 1);
  const {
    clampedPageIdx,
    setPageIdx,
    stageScrollRef,
    pageRefs,
    scrollToPage,
    handleStageScroll,
  } = useContinuousPageScroll(totalPages);
  const currentPageNum = clampedPageIdx + 1;

  const [pageJumpDraft, setPageJumpDraft] = useState("1");

  const paperBoxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const thumbnailsCacheRef = useRef<Record<number, string>>({});
  const loadSeqRef = useRef(0);
  const latestKnownMtimeRef = useRef(0);
  const pendingJumpPageRef = useRef<number | null>(
    parseTargetPageParam(initialCtx.target)
  );
  const pendingTextDragPageRef = useRef<{
    pageIdx: number;
    pageNum: number;
  } | null>(null);

  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  useEffect(() => {
    setPageJumpDraft(String(currentPageNum));
  }, [currentPageNum]);

  const destroyActivePdfResources = useCallback(() => {
    const prevTask = loadingTaskRef.current;
    loadingTaskRef.current = null;
    if (prevTask) {
      void prevTask.destroy().catch(() => undefined);
    }
    const prevDoc = pdfDocRef.current;
    pdfDocRef.current = null;
    if (prevDoc) {
      void prevDoc.destroy().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    return () => {
      destroyActivePdfResources();
    };
  }, [destroyActivePdfResources]);

  const clearDomSelectionAndDrafts = useCallback(() => {
    setDrawingMarquee(null);
    pendingTextDragPageRef.current = null;
    window.getSelection()?.removeAllRanges();
  }, []);

  const clearLocalVibeSelection = useCallback(
    (notifyShell: boolean) => {
      const hadSelection = activeVibeSelectionRef.current !== null;
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      clearDomSelectionAndDrafts();
      if (notifyShell && hadSelection) {
        void invoke("CloseVibeComment").catch(() => undefined);
      }
    },
    [clearDomSelectionAndDrafts]
  );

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
        clearDomSelectionAndDrafts();
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      clearDomSelectionAndDrafts();
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, [clearDomSelectionAndDrafts]);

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

  const handleMeasuredDims = useCallback(
    (pageNumber: number, dims: PageDimsPt) => {
      setPageDimsByNum((prev) => {
        const existing = prev[pageNumber];
        if (
          existing &&
          Math.abs(existing.widthPt - dims.widthPt) <= 0.5 &&
          Math.abs(existing.heightPt - dims.heightPt) <= 0.5
        ) {
          return prev;
        }
        return { ...prev, [pageNumber]: dims };
      });
    },
    []
  );

  const handleThumbnailReady = useCallback(
    (pageNumber: number, dataUrl: string) => {
      if (thumbnailsCacheRef.current[pageNumber]) return;
      thumbnailsCacheRef.current[pageNumber] = dataUrl;
      setThumbnailsByPage((prev) =>
        prev[pageNumber] ? prev : { ...prev, [pageNumber]: dataUrl }
      );
    },
    []
  );

  const loadTargetFile = useCallback(
    async (
      targetPath: string,
      options?: { backgroundReload?: boolean; initialPage?: number | null }
    ) => {
      const isBackground = Boolean(options?.backgroundReload);
      const seq = ++loadSeqRef.current;
      clearLocalVibeSelection(true);
      setActivePath(targetPath);

      if (!isBackground) {
        setSidebarCollapsed(true);
        setLoading(true);
        thumbnailsCacheRef.current = {};
        setThumbnailsByPage({});
        setPageDimsByNum({});
        pendingJumpPageRef.current = options?.initialPage ?? 1;
      }
      setPermissionBlocked(false);
      setErrorMessage(null);

      try {
        const [statRes, streamRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: targetPath }),
          invoke<StreamUrlResult>("GetFileStreamUrl", { path: targetPath }),
        ]);
        if (seq !== loadSeqRef.current) return;

        const origin = window.location.origin;
        // 关闭流式全量拉取与自动预取并设定分片阈值，驱动 pdfjs-dist 对 /stream/<token> 发起按需 HTTP 206 Range 请求
        const loadingTask = getDocument({
          url: new URL(streamRes.url, origin).toString(),
          length: statRes.size,
          cMapUrl: new URL("/cmaps/", origin).toString(),
          cMapPacked: true,
          standardFontDataUrl: new URL("/standard_fonts/", origin).toString(),
          disableAutoFetch: true,
          disableStream: true,
          rangeChunkSize: PDF_RANGE_CHUNK_SIZE,
        });

        destroyActivePdfResources();
        loadingTaskRef.current = loadingTask;

        const loadedDoc = await loadingTask.promise;
        if (seq !== loadSeqRef.current) {
          void loadedDoc.destroy().catch(() => undefined);
          return;
        }

        const firstPage = await loadedDoc.getPage(1);
        const firstVp = firstPage.getViewport({ scale: 1 });
        firstPage.cleanup();
        if (seq !== loadSeqRef.current) {
          void loadedDoc.destroy().catch(() => undefined);
          return;
        }

        pdfDocRef.current = loadedDoc;
        latestKnownMtimeRef.current = statRes.mtime_ms;
        setFileSizeBytes(statRes.size);
        setDefaultDimsPt({
          widthPt: firstVp.width,
          heightPt: firstVp.height,
        });
        setPdfDoc(loadedDoc);
        setLoading(false);

        await invoke("SetAppWindowState", {
          title: statRes.name,
          target: { path: statRes.path },
          close_guard: false,
        }).catch(() => undefined);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        destroyActivePdfResources();
        setLoading(false);
        setPdfDoc(null);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          const fallbackMsg = isEnRef.current
            ? "Unable to open or parse this PDF file."
            : "无法解析该 PDF 文件，文件可能已损坏或格式不受支持。";
          const rawMsg = err instanceof Error ? err.message : "";
          setErrorMessage(rawMsg ? `${fallbackMsg} (${rawMsg})` : fallbackMsg);
        }
      }
    },
    [clearLocalVibeSelection, destroyActivePdfResources]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadTargetFile(initialCtx.target.path, {
        initialPage: parseTargetPageParam(initialCtx.target),
      });
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        const nextPage = parseTargetPageParam(target);
        if (target.path === activePathRef.current && pdfDocRef.current && nextPage) {
          scrollToPage(nextPage - 1, "auto");
          return;
        }
        void loadTargetFile(target.path, { initialPage: nextPage });
      } else {
        clearLocalVibeSelection(true);
        destroyActivePdfResources();
        setActivePath(null);
        setPdfDoc(null);
        void invoke("SetAppWindowState", { close_guard: false }).catch(
          () => undefined
        );
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [
    clearLocalVibeSelection,
    destroyActivePdfResources,
    loadTargetFile,
    refreshRecentList,
    scrollToPage,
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
    const stageEl = stageScrollRef.current;
    if (!stageEl) return;

    const updateWidth = () => {
      const inner = Math.max(280, stageEl.clientWidth - 40);
      setStageClientWidth(inner);
    };
    updateWidth();

    const ro = new ResizeObserver(updateWidth);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [
    activePath,
    errorMessage,
    loading,
    permissionBlocked,
    sidebarCollapsed,
    stageScrollRef,
  ]);

  useLayoutEffect(() => {
    if (!pdfDoc) return;
    const targetPage = pendingJumpPageRef.current;
    if (targetPage === null) return;
    pendingJumpPageRef.current = null;
    const clampedTarget = Math.max(1, Math.min(pdfDoc.numPages, targetPage));
    if (clampedTarget === 1) {
      setPageIdx(0);
      if (stageScrollRef.current) {
        stageScrollRef.current.scrollTop = 0;
        stageScrollRef.current.scrollLeft = 0;
      }
    } else {
      scrollToPage(clampedTarget - 1, "auto");
    }
  }, [pdfDoc, scrollToPage, setPageIdx, stageScrollRef]);

  const jumpToPage = useCallback(
    (targetPageNum: number) => {
      const clamped = Math.max(1, Math.min(totalPages, Math.round(targetPageNum)));
      setPageJumpDraft(String(clamped));
      scrollToPage(clamped - 1, "auto");
    },
    [scrollToPage, totalPages]
  );

  const commitPageJumpDraft = useCallback(() => {
    const parsed = Number.parseInt(pageJumpDraft.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setPageJumpDraft(String(currentPageNum));
      return;
    }
    jumpToPage(parsed);
  }, [currentPageNum, jumpToPage, pageJumpDraft]);

  const evaluatePdfTextSelection = useCallback(
    (fallbackPageIdx: number, fallbackPageNum: number) => {
      if (!vibeModeRef.current) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        clearLocalVibeSelection(true);
        return;
      }
      const cleanQuote = sel.toString().replace(/\s+/g, " ").trim();
      if (cleanQuote.length === 0) {
        clearLocalVibeSelection(true);
        return;
      }

      const range = sel.getRangeAt(0);
      const bounding = range.getBoundingClientRect();
      let resolvedIdx = fallbackPageIdx;
      const startNode = range.startContainer;

      for (let i = 0; i < paperBoxRefs.current.length; i += 1) {
        const box = paperBoxRefs.current[i];
        if (box && box.contains(startNode)) {
          resolvedIdx = i;
          break;
        }
      }

      const paperEl = paperBoxRefs.current[resolvedIdx];
      if (!paperEl) {
        clearLocalVibeSelection(true);
        return;
      }
      const paperRect = paperEl.getBoundingClientRect();
      if (paperRect.width <= 0 || paperRect.height <= 0) {
        clearLocalVibeSelection(true);
        return;
      }

      const resolvedPageNum = resolvedIdx + 1 || fallbackPageNum;
      const clientRects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0.5 && r.height > 0.5
      );
      const sourceRects =
        clientRects.length > 0 ? clientRects : [bounding];

      const quads: PdfNormalizedRect[] = [];
      for (const r of sourceRects) {
        if (r.bottom < paperRect.top || r.top > paperRect.bottom) continue;
        if (r.right < paperRect.left || r.left > paperRect.right) continue;
        const leftPx = Math.max(0, Math.min(paperRect.width, r.left - paperRect.left));
        const topPx = Math.max(0, Math.min(paperRect.height, r.top - paperRect.top));
        const rightPx = Math.max(
          leftPx,
          Math.min(paperRect.width, r.right - paperRect.left)
        );
        const bottomPx = Math.max(
          topPx,
          Math.min(paperRect.height, r.bottom - paperRect.top)
        );
        const wPx = rightPx - leftPx;
        const hPx = bottomPx - topPx;
        if (wPx > 0.5 && hPx > 0.5) {
          quads.push({
            x: roundPct((leftPx / paperRect.width) * 100),
            y: roundPct((topPx / paperRect.height) * 100),
            w: roundPct((wPx / paperRect.width) * 100),
            h: roundPct((hPx / paperRect.height) * 100),
          });
        }
      }

      if (quads.length === 0) {
        clearLocalVibeSelection(true);
        return;
      }

      const nextSel: ActivePdfVibeSelection = {
        mode: "pdf-text",
        page: resolvedPageNum,
        quote: cleanQuote,
        quads,
      };
      activeVibeSelectionRef.current = nextSel;
      setActiveVibeSelection(nextSel);

      const excerpt =
        cleanQuote.length > 48 ? `${cleanQuote.slice(0, 48)}...` : cleanQuote;
      const summary = isEnRef.current
        ? `Page ${resolvedPageNum} "${excerpt}"`
        : `第 ${resolvedPageNum} 页「${excerpt}」`;

      const anchorRect = {
        x: bounding.left,
        y: bounding.top,
        width: Math.max(16, bounding.width),
        height: Math.max(16, bounding.height),
      };

      const currentPath = activePathRef.current;
      void invoke("OpenVibeComment", {
        kind: "pdf-text",
        ...(currentPath ? { source_path: currentPath } : {}),
        target_summary: summary,
        anchor_rect: anchorRect,
        metadata: {
          page: resolvedPageNum,
          quote: cleanQuote,
          quads,
        },
      }).catch(() => undefined);
    },
    [clearLocalVibeSelection]
  );

  useEffect(() => {
    const onWindowPointerRelease = () => {
      const pending = pendingTextDragPageRef.current;
      if (!pending) return;
      pendingTextDragPageRef.current = null;
      requestAnimationFrame(() => {
        evaluatePdfTextSelection(pending.pageIdx, pending.pageNum);
      });
    };
    window.addEventListener("pointerup", onWindowPointerRelease);
    window.addEventListener("mouseup", onWindowPointerRelease);
    return () => {
      window.removeEventListener("pointerup", onWindowPointerRelease);
      window.removeEventListener("mouseup", onWindowPointerRelease);
    };
  }, [evaluatePdfTextSelection]);

  const handlePagePointerDown = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      pageIdx: number,
      pageNum: number
    ) => {
      if (!vibeModeRef.current || e.button !== 0) return;

      if (isInteractiveTextSpanTarget(e.target)) {
        setDrawingMarquee(null);
        pendingTextDragPageRef.current = { pageIdx, pageNum };
        return;
      }

      pendingTextDragPageRef.current = null;
      window.getSelection()?.removeAllRanges();
      const boxEl = paperBoxRefs.current[pageIdx] ?? null;

      beginPercentMarqueeDrag({
        e,
        boxEl,
        enabled: true,
        onStart: () => {
          setDrawingMarquee({
            page: pageNum,
            rect: { left: 0, top: 0, width: 0, height: 0 },
          });
        },
        onDraftChange: (draft) => {
          setDrawingMarquee(draft ? { page: pageNum, rect: draft } : null);
        },
        onFinish: ({ latest, boxRect }) => {
          setDrawingMarquee(null);
          if (!vibeModeRef.current) return;
          if (latest.width < 2 || latest.height < 2) {
            clearLocalVibeSelection(true);
            return;
          }

          const normalizedRect: PdfNormalizedRect = {
            x: roundPct(latest.left),
            y: roundPct(latest.top),
            w: roundPct(latest.width),
            h: roundPct(latest.height),
          };
          const nextSel: ActivePdfVibeSelection = {
            mode: "image-region",
            page: pageNum,
            rect: normalizedRect,
          };
          activeVibeSelectionRef.current = nextSel;
          setActiveVibeSelection(nextSel);

          const anchorRect = {
            x: boxRect.left + (latest.left / 100) * boxRect.width,
            y: boxRect.top + (latest.top / 100) * boxRect.height,
            width: Math.max(16, (latest.width / 100) * boxRect.width),
            height: Math.max(16, (latest.height / 100) * boxRect.height),
          };
          const summary = isEnRef.current
            ? `Page ${pageNum} Region (${Math.round(normalizedRect.x)}%, ${Math.round(normalizedRect.y)}%, ${Math.round(normalizedRect.w)}%×${Math.round(normalizedRect.h)}%)`
            : `第 ${pageNum} 页 区域 (${Math.round(normalizedRect.x)}%, ${Math.round(normalizedRect.y)}%, ${Math.round(normalizedRect.w)}%×${Math.round(normalizedRect.h)}%)`;

          const currentPath = activePathRef.current;
          void invoke("OpenVibeComment", {
            kind: "image-region",
            ...(currentPath ? { source_path: currentPath } : {}),
            target_summary: summary,
            anchor_rect: anchorRect,
            metadata: {
              page: pageNum,
              rect: normalizedRect,
            },
          }).catch(() => undefined);
        },
      });
    },
    [clearLocalVibeSelection]
  );

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target instanceof Element ? e.target : null;
      const anchor = target?.closest("a");
      if (!anchor) return;
      e.preventDefault();
      if (vibeModeRef.current) return;
      const rawHref = anchor.getAttribute("href")?.trim() ?? "";
      if (!rawHref) return;
      try {
        const parsed = new URL(rawHref);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          e.stopPropagation();
          void invoke("OpenExternalUrl", { url: parsed.toString() }).catch(
            () => undefined
          );
        }
      } catch {
        // 非 http/https 外链忽略
      }
    },
    []
  );

  const isDark = env.theme === "dark";
  const stageBg = isDark ? "#12151E" : "#EBEEF5";
  const thumbCardFill = isDark ? "#1A1E28" : "#FFFFFF";
  const paperShadow = isDark
    ? "0 12px 26px rgba(0, 0, 0, 0.42)"
    : "0 9px 22px rgba(20, 28, 44, 0.08)";

  const pageCssWidth = Math.max(180, contentWidth);

  const sidebarToggleLabel = sidebarCollapsed
    ? t("展开左侧栏", "Expand Sidebar")
    : t("收起左侧栏", "Collapse Sidebar");

  const pageIndices = useMemo(
    () => Array.from({ length: totalPages }, (_, idx) => idx),
    [totalPages]
  );

  const sizeLabel = formatBytesCompact(fileSizeBytes);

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
        <style>{PDF_TEXT_LAYER_CSS}</style>

        {activePath === null ? (
          <ArtifactWelcomeView
            appId="pdf"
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> PDF」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> PDF and retry.`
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
          <ArtifactFrame embedded>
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
                    current={currentPageNum}
                    total={totalPages}
                    locale={env.locale}
                    onPrev={() => jumpToPage(currentPageNum - 1)}
                    onNext={() => jumpToPage(currentPageNum + 1)}
                    indicatorProps={{
                      "aria-label": t("页码指示", "Page Indicator"),
                    }}
                  />
                  <input
                    type="number"
                    min={1}
                    max={totalPages}
                    aria-label={t("跳转页码", "Go to Page")}
                    value={pageJumpDraft}
                    disabled={loading || !pdfDoc}
                    onChange={(e) => setPageJumpDraft(e.target.value)}
                    onBlur={commitPageJumpDraft}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitPageJumpDraft();
                      }
                    }}
                    style={{
                      width: 44,
                      height: 24,
                      padding: "0 4px",
                      borderRadius: 7,
                      border: `1px solid ${theme.divider}`,
                      background: theme.inputWell.fill,
                      color: theme.textPrimary,
                      fontSize: 11.8,
                      fontWeight: 680,
                      textAlign: "center",
                      fontFamily: "var(--crabui-font-mono)",
                      fontVariantNumeric: "tabular-nums",
                      outline: "none",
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
                navLabel={t("页面缩略图", "Page Thumbnails")}
                gap={7}
                onWheel={stopWheelIfScrollable}
              >
                {pageIndices.map((idx) => {
                  const pageNum = idx + 1;
                  const active = idx === clampedPageIdx;
                  const isVibePage =
                    activeVibeSelection?.page === pageNum;
                  const dims = pageDimsByNum[pageNum] ?? defaultDimsPt;
                  const aspect =
                    dims.heightPt / Math.max(1, dims.widthPt);
                  const thumbUrl = thumbnailsByPage[pageNum];
                  const paddedNum = String(pageNum).padStart(2, "0");

                  return (
                    <button
                      key={pageNum}
                      type="button"
                      aria-label={t(`第 ${pageNum} 页`, `Page ${pageNum}`)}
                      aria-current={active ? "page" : undefined}
                      onClick={() => jumpToPage(pageNum)}
                      style={{
                        width: "100%",
                        padding: 0,
                        border: "none",
                        background: "transparent",
                        cursor: "pointer",
                        textAlign: "left",
                        flexShrink: 0,
                      }}
                    >
                      <SurfaceBox
                        token={{
                          fill: active ? thumbCardFill : theme.inputWell.fill,
                          rimStops: solidRim(
                            isVibePage
                              ? theme.accentCoral
                              : active
                                ? "#DC2626"
                                : theme.divider
                          ),
                          rimWidth: active || isVibePage ? 1.6 : 1,
                        }}
                        radius={10}
                        innerStyle={{
                          padding: "7px 8px",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div
                          aria-hidden="true"
                          style={{
                            width: "100%",
                            aspectRatio: `1 / ${aspect.toFixed(3)}`,
                            maxHeight: 112,
                            borderRadius: 5,
                            overflow: "hidden",
                            background: "#FFFFFF",
                            border: `1px solid ${theme.divider}`,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          {thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt=""
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "contain",
                                display: "block",
                              }}
                            />
                          ) : (
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 740,
                                color: "#94A3B8",
                                fontFamily: "var(--crabui-font-mono)",
                              }}
                            >
                              P.{paddedNum}
                            </span>
                          )}
                        </div>
                        <div
                          aria-hidden="true"
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            fontSize: 11,
                            fontWeight: active ? 800 : 680,
                            color: isVibePage
                              ? theme.accentCoral
                              : active
                                ? "#DC2626"
                                : theme.textSecondary,
                            fontFamily: "var(--crabui-font-mono)",
                          }}
                        >
                          <span>PAGE {paddedNum}</span>
                          {isVibePage && <span>VIBE</span>}
                        </div>
                      </SurfaceBox>
                    </button>
                  );
                })}
              </ArtifactSidebar>

              <div
                ref={stageScrollRef}
                role="region"
                aria-label={t("PDF 页面内容", "PDF Document Pages")}
                onScroll={handleStageScroll}
                onWheel={stopWheelIfScrollable}
                onClick={handleStageClick}
                style={{
                  position: "relative",
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  overflow: "auto",
                  background: stageBg,
                  padding: "16px 20px 24px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 18,
                }}
              >
                {loading || !pdfDoc ? (
                  <div
                    role="status"
                    style={{
                      width: "100%",
                      padding: 32,
                      textAlign: "center",
                      fontSize: 12.5,
                      color: theme.textMuted,
                    }}
                  >
                    {t("正在按需加载 PDF...", "Streaming PDF...")}
                  </div>
                ) : (
                  pageIndices.map((idx) => {
                    const pageNum = idx + 1;
                    const dims = pageDimsByNum[pageNum] ?? defaultDimsPt;
                    const cssWidth = pageCssWidth;
                    const cssHeight = Math.max(
                      180,
                      Math.round(
                        cssWidth * (dims.heightPt / Math.max(1, dims.widthPt))
                      )
                    );
                    const isVirtualizedActive =
                      Math.abs(idx - clampedPageIdx) <= VIRTUAL_PAGE_BUFFER;

                    const textQuads =
                      activeVibeSelection?.mode === "pdf-text" &&
                      activeVibeSelection.page === pageNum
                        ? activeVibeSelection.quads
                        : [];

                    const committedRegion =
                      activeVibeSelection?.mode === "image-region" &&
                      activeVibeSelection.page === pageNum
                        ? {
                            left: activeVibeSelection.rect.x,
                            top: activeVibeSelection.rect.y,
                            width: activeVibeSelection.rect.w,
                            height: activeVibeSelection.rect.h,
                          }
                        : null;

                    const draftRegion =
                      drawingMarquee?.page === pageNum
                        ? drawingMarquee.rect
                        : null;

                    return (
                      <section
                        key={pageNum}
                        ref={(el) => {
                          pageRefs.current[idx] = el;
                        }}
                        role="region"
                        aria-label={t(`第 ${pageNum} 页`, `Page ${pageNum}`)}
                        style={{
                          width: cssWidth,
                          height: cssHeight,
                          margin: "0 auto",
                          flexShrink: 0,
                        }}
                      >
                        <div
                          ref={(el) => {
                            paperBoxRefs.current[idx] = el;
                          }}
                          onPointerDown={(e) =>
                            handlePagePointerDown(e, idx, pageNum)
                          }
                          style={{
                            position: "relative",
                            width: cssWidth,
                            height: cssHeight,
                            background: "#FFFFFF",
                            border: `1px solid ${theme.divider}`,
                            boxShadow: paperShadow,
                            cursor: vibeMode ? "crosshair" : "auto",
                            overflow: "hidden",
                          }}
                        >
                          {isVirtualizedActive && (
                            <PdfPageSurface
                              pdfDoc={pdfDoc}
                              pageNumber={pageNum}
                              cssWidth={cssWidth}
                              expectedDimsPt={dims}
                              canvasAriaLabel={t(
                                `第 ${pageNum} 页画布`,
                                `Page ${pageNum} Canvas`
                              )}
                              onMeasuredDims={handleMeasuredDims}
                              onThumbnailReady={handleThumbnailReady}
                            />
                          )}

                          {textQuads.map((quad, qIdx) => (
                            <div
                              key={qIdx}
                              data-vibe-highlight="pdf-text"
                              aria-hidden="true"
                              style={{
                                position: "absolute",
                                left: `${quad.x}%`,
                                top: `${quad.y}%`,
                                width: `${quad.w}%`,
                                height: `${quad.h}%`,
                                background: "rgba(255, 170, 0, 0.30)",
                                borderBottom: `2px solid ${theme.accentCoral}`,
                                borderRadius: 2,
                                pointerEvents: "none",
                                zIndex: 4,
                              }}
                            />
                          ))}

                          {(committedRegion || draftRegion) && (
                            <div
                              aria-hidden="true"
                              style={{
                                position: "absolute",
                                inset: 0,
                                pointerEvents: "none",
                                zIndex: 5,
                              }}
                            >
                              <VibeMarqueeOverlays
                                committedRect={committedRegion}
                                drawingRect={draftRegion}
                                committedLabel={
                                  committedRegion
                                    ? `P${pageNum} · ${Math.round(committedRegion.width)}%×${Math.round(committedRegion.height)}%`
                                    : undefined
                                }
                                committedDataAttr="data-vibe-marquee"
                              />
                            </div>
                          )}
                        </div>
                      </section>
                    );
                  })
                )}
              </div>
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {t(
                    `第 ${currentPageNum} / ${totalPages} 页`,
                    `Page ${currentPageNum} of ${totalPages}`
                  )}
                  {sizeLabel ? ` · ${sizeLabel}` : ""}
                  {activeVibeSelection && (
                    <span style={{ color: theme.accentCoral, fontWeight: 680 }}>
                      {" · "}
                      {activeVibeSelection.mode === "pdf-text"
                        ? t(
                            `Vibe 已选定第 ${activeVibeSelection.page} 页文本`,
                            `Vibe selected text on Page ${activeVibeSelection.page}`
                          )
                        : t(
                            `Vibe 已选定第 ${activeVibeSelection.page} 页区域`,
                            `Vibe selected region on Page ${activeVibeSelection.page}`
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
                <span>
                  {fitWidth
                    ? t(`PDF · 适应宽度 (${zoom}%)`, `PDF · Fit Width (${zoom}%)`)
                    : `PDF · ${zoom}%`}
                </span>
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
