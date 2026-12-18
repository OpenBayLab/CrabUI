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
  stopWheelIfScrollable,
  useAutoFitZoom,
  useContinuousPageScroll,
  type ArtifactWelcomeRecord,
} from "@crabui/ui";
import {
  DOCX_CLASS_PREFIX,
  DocxFormatError,
  renderDocxFromBase64,
  type DocBlockType,
  type RenderedDocxDocument,
} from "./docxRenderer";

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

type ActiveDocVibeSelection =
  | {
      mode: "doc-block";
      blockIndex: number;
      blockType: DocBlockType;
    }
  | {
      mode: "text";
      blockIndex: number;
      quote: string;
    };

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function formatBlockTypeLabel(
  blockType: DocBlockType,
  isEn: boolean
): string {
  switch (blockType) {
    case "table":
      return isEn ? "Table" : "表格";
    case "image":
      return isEn ? "Image" : "图片";
    default:
      return isEn ? "Paragraph" : "段落";
  }
}

function resolveBlockElementFromNode(
  node: Node | null,
  boundary: HTMLElement
): HTMLElement | null {
  let el: HTMLElement | null =
    node instanceof HTMLElement ? node : node?.parentElement ?? null;
  while (el && boundary.contains(el)) {
    if (el.hasAttribute("data-doc-block-index")) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

export function DocViewerApp() {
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
  const [renderedDoc, setRenderedDoc] = useState<RenderedDocxDocument | null>(
    null
  );
  const [focusedHeadingId, setFocusedHeadingId] = useState<string | null>(null);

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveDocVibeSelection | null>(null);
  const [highlightRects, setHighlightRects] = useState<HighlightOverlayRect[]>(
    []
  );

  const [stageClientWidth, setStageClientWidth] = useState(680);
  const [naturalDocHeight, setNaturalDocHeight] = useState(0);

  const basePaperWidth = 680;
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
    baseWidth: basePaperWidth,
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

  const totalPages = Math.max(1, renderedDoc?.pageElements.length ?? 1);
  const {
    clampedPageIdx,
    setPageIdx,
    stageScrollRef,
    pageRefs,
    programmaticScrollUntilRef,
    scrollToPage,
    handleStageScroll,
  } = useContinuousPageScroll(totalPages);
  const currentPageNum = clampedPageIdx + 1;

  const mountHostRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const latestKnownMtimeRef = useRef(0);
  const preserveScrollOnMountRef = useRef(false);
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const pointerDownInStageRef = useRef(false);
  const pointerDownTargetRef = useRef<Element | null>(null);

  const clearDomVibeHighlights = useCallback(() => {
    setHighlightRects([]);
    window.getSelection()?.removeAllRanges();
    const host = mountHostRef.current;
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

  useEffect(() => {
    const host = mountHostRef.current;
    if (!host) return;
    for (const el of Array.from(
      host.querySelectorAll("[data-vibe-selected]")
    )) {
      el.removeAttribute("data-vibe-selected");
    }
    if (activeVibeSelection?.mode === "doc-block") {
      const target = host.querySelector<HTMLElement>(
        `[data-doc-block-index="${activeVibeSelection.blockIndex}"]`
      );
      target?.setAttribute("data-vibe-selected", "true");
    }
  }, [activeVibeSelection, renderedDoc]);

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

  const formatDocLoadError = useCallback(
    (err: unknown): string => {
      if (err instanceof DocxFormatError) {
        if (err.kind === "legacy_doc") {
          return isEnRef.current
            ? "Legacy binary .doc files are not supported. Please convert the file to .docx."
            : "不支持旧版二进制 .doc 格式，请转换为 .docx 后再打开。";
        }
        return isEnRef.current
          ? "Unable to parse .docx document structure."
          : "无法解析该 .docx 文档结构，文件可能已损坏。";
      }
      return err instanceof Error ? err.message : String(err);
    },
    []
  );

  const loadTargetFile = useCallback(
    async (targetPath: string, options?: { backgroundReload?: boolean }) => {
      const isBackground = Boolean(options?.backgroundReload);
      const seq = ++loadSeqRef.current;
      clearLocalVibeSelection(true);
      setActivePath(targetPath);
      if (!isBackground) {
        setSidebarCollapsed(true);
        setFocusedHeadingId(null);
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

        const parsedDoc = await renderDocxFromBase64(readRes.content);
        if (seq !== loadSeqRef.current) return;

        latestKnownMtimeRef.current = statRes.mtime_ms;
        preserveScrollOnMountRef.current = isBackground;
        setRenderedDoc(parsedDoc);
        setLoading(false);

        await invoke("SetAppWindowState", {
          title: statRes.name,
          target: { path: statRes.path },
          close_guard: false,
        }).catch(() => undefined);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        setRenderedDoc(null);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          setErrorMessage(formatDocLoadError(err));
        }
      }
    },
    [clearLocalVibeSelection, formatDocLoadError]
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
        void loadTargetFile(target.path);
      } else {
        clearLocalVibeSelection(true);
        setActivePath(null);
        setRenderedDoc(null);
        void invoke("SetAppWindowState", { close_guard: false }).catch(
          () => undefined
        );
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [clearLocalVibeSelection, loadTargetFile, refreshRecentList]);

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
      const inner = Math.max(300, stageEl.clientWidth - 36);
      setStageClientWidth(inner);
    };
    updateWidth();

    const ro = new ResizeObserver(updateWidth);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [activePath, errorMessage, loading, permissionBlocked, sidebarCollapsed, stageScrollRef]);

  useLayoutEffect(() => {
    const host = mountHostRef.current;
    if (!host || !renderedDoc) {
      setNaturalDocHeight(0);
      return;
    }

    host.replaceChildren(renderedDoc.wrapperEl);
    pageRefs.current = renderedDoc.pageElements;
    setNaturalDocHeight(host.offsetHeight);

    if (!preserveScrollOnMountRef.current) {
      setPageIdx(0);
      if (stageScrollRef.current) {
        stageScrollRef.current.scrollTop = 0;
        stageScrollRef.current.scrollLeft = 0;
      }
    }
    preserveScrollOnMountRef.current = false;

    const ro = new ResizeObserver(() => {
      setNaturalDocHeight(host.offsetHeight);
    });
    ro.observe(host);
    return () => {
      ro.disconnect();
    };
  }, [pageRefs, renderedDoc, setPageIdx, stageScrollRef]);

  const recomputeActiveRangeRects = useCallback(() => {
    const stageEl = stageScrollRef.current;
    const host = mountHostRef.current;
    if (!stageEl || !host) return null;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!host.contains(range.commonAncestorContainer)) return null;
    const rawQuote = sel.toString();
    if (rawQuote.trim().length === 0) return null;

    const stageRect = stageEl.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects()).filter(
      (r) => r.width > 0.5 && r.height > 0.5
    );
    const bounding = range.getBoundingClientRect();
    const overlays = (clientRects.length > 0 ? clientRects : [bounding])
      .filter((r) => r.width > 0.5 && r.height > 0.5)
      .map((r) => ({
        left: r.left - stageRect.left + stageEl.scrollLeft,
        top: r.top - stageRect.top + stageEl.scrollTop,
        width: r.width,
        height: r.height,
      }));
    return { range, rawQuote, bounding, stageRect, overlays };
  }, [stageScrollRef]);

  useLayoutEffect(() => {
    if (activeVibeSelection?.mode !== "text") return;
    const measured = recomputeActiveRangeRects();
    if (measured) {
      setHighlightRects(measured.overlays);
    } else {
      setHighlightRects([]);
    }
  }, [activeVibeSelection, contentWidth, recomputeActiveRangeRects, stageClientWidth, zoom]);

  const evaluateVibePointerRelease = useCallback(
    (downTarget: Element | null, upTarget: Element | null) => {
      if (!vibeModeRef.current) return;
      const stageEl = stageScrollRef.current;
      const host = mountHostRef.current;
      if (!stageEl || !host) return;

      const measured = recomputeActiveRangeRects();
      if (measured) {
        const { range, rawQuote, bounding, stageRect, overlays } = measured;
        let blockEl =
          resolveBlockElementFromNode(range.startContainer, host) ??
          resolveBlockElementFromNode(range.endContainer, host) ??
          resolveBlockElementFromNode(range.commonAncestorContainer, host);
        if (!blockEl) {
          blockEl =
            Array.from(
              host.querySelectorAll<HTMLElement>("[data-doc-block-index]")
            ).find((candidate) => range.intersectsNode(candidate)) ?? null;
        }

        const blockIndex = Number.parseInt(
          blockEl?.getAttribute("data-doc-block-index") ?? "0",
          10
        );
        const safeBlockIndex = Number.isFinite(blockIndex) ? blockIndex : 0;
        const cleanQuote = rawQuote.trim();
        const compactQuote = cleanQuote.replace(/\s+/g, " ");
        const excerpt =
          compactQuote.length > 44
            ? `${compactQuote.slice(0, 44)}...`
            : compactQuote;
        const blockLabel = isEnRef.current
          ? `Block #${safeBlockIndex}`
          : `块 #${safeBlockIndex}`;

        const anchorRect =
          bounding.width > 0.5 || bounding.height > 0.5
            ? {
                x: bounding.left,
                y: bounding.top,
                width: Math.max(12, bounding.width),
                height: Math.max(16, bounding.height),
              }
            : {
                x: stageRect.left + 24,
                y: stageRect.top + 24,
                width: Math.max(24, stageRect.width * 0.4),
                height: 22,
              };

        setHighlightRects(overlays);
        const nextSel: ActiveDocVibeSelection = {
          mode: "text",
          blockIndex: safeBlockIndex,
          quote: cleanQuote,
        };
        activeVibeSelectionRef.current = nextSel;
        setActiveVibeSelection(nextSel);

        const currentPath = activePathRef.current;
        void invoke("OpenVibeComment", {
          kind: "text",
          ...(currentPath ? { source_path: currentPath } : {}),
          target_summary: `${blockLabel} 「${excerpt}」`,
          anchor_rect: anchorRect,
          metadata: {
            block_index: safeBlockIndex,
            quote: cleanQuote,
          },
        }).catch(() => undefined);
        return;
      }

      const upBlock = resolveBlockElementFromNode(upTarget, host);
      const downBlock = resolveBlockElementFromNode(downTarget, host);
      const clickedBlock =
        upBlock && downBlock && upBlock === downBlock
          ? upBlock
          : upBlock ?? downBlock;

      if (clickedBlock) {
        const parsedIdx = Number.parseInt(
          clickedBlock.getAttribute("data-doc-block-index") ?? "0",
          10
        );
        const safeBlockIndex = Number.isFinite(parsedIdx) ? parsedIdx : 0;
        const rawType = clickedBlock.getAttribute("data-doc-block-type");
        const blockType: DocBlockType =
          rawType === "table" || rawType === "image" ? rawType : "paragraph";

        setHighlightRects([]);
        const nextSel: ActiveDocVibeSelection = {
          mode: "doc-block",
          blockIndex: safeBlockIndex,
          blockType,
        };
        activeVibeSelectionRef.current = nextSel;
        setActiveVibeSelection(nextSel);

        const rect = clickedBlock.getBoundingClientRect();
        const typeLabel = formatBlockTypeLabel(blockType, isEnRef.current);
        const snippetRaw = (clickedBlock.textContent ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const snippet =
          snippetRaw.length > 36
            ? `${snippetRaw.slice(0, 36)}...`
            : snippetRaw;
        const targetSummary = snippet
          ? `${typeLabel} #${safeBlockIndex} 「${snippet}」`
          : `${typeLabel} #${safeBlockIndex}`;

        const currentPath = activePathRef.current;
        void invoke("OpenVibeComment", {
          kind: "doc-block",
          ...(currentPath ? { source_path: currentPath } : {}),
          target_summary: targetSummary,
          anchor_rect: {
            x: rect.left,
            y: rect.top,
            width: Math.max(24, rect.width),
            height: Math.max(20, rect.height),
          },
          metadata: {
            block_index: safeBlockIndex,
            block_type: blockType,
          },
        }).catch(() => undefined);
        return;
      }

      clearLocalVibeSelection(true);
    },
    [clearLocalVibeSelection, recomputeActiveRangeRects, stageScrollRef]
  );

  useEffect(() => {
    const onWindowMouseUp = (e: MouseEvent) => {
      if (!pointerDownInStageRef.current) return;
      pointerDownInStageRef.current = false;
      const downTarget = pointerDownTargetRef.current;
      pointerDownTargetRef.current = null;
      const upTarget = e.target instanceof Element ? e.target : null;
      requestAnimationFrame(() => {
        evaluateVibePointerRelease(downTarget, upTarget);
      });
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", onWindowMouseUp);
    };
  }, [evaluateVibePointerRelease]);

  const scrollElementIntoStage = useCallback(
    (targetEl: HTMLElement | null) => {
      const container = stageScrollRef.current;
      if (!container || !targetEl) return;
      programmaticScrollUntilRef.current = Date.now() + 160;
      const containerRect = container.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const nextTop =
        container.scrollTop + (targetRect.top - containerRect.top) - 20;
      container.scrollTo({
        top: Math.max(0, nextTop),
        behavior: "auto",
      });
    },
    [programmaticScrollUntilRef, stageScrollRef]
  );

  const handleOutlineClick = useCallback(
    (headingId: string, pageNum: number) => {
      setFocusedHeadingId(headingId);
      setPageIdx(Math.max(0, pageNum - 1));
      const host = mountHostRef.current;
      if (!host) return;
      const headingEl = host.querySelector<HTMLElement>(
        `#${CSS.escape(headingId)}`
      );
      scrollElementIntoStage(headingEl);
    },
    [scrollElementIntoStage, setPageIdx]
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

      if (rawHref.startsWith("#") && rawHref.length > 1) {
        const bookmarkId = decodeURIComponent(rawHref.slice(1));
        const bookmarkEl = mountHostRef.current?.querySelector<HTMLElement>(
          `#${CSS.escape(bookmarkId)}`
        );
        scrollElementIntoStage(bookmarkEl ?? null);
        return;
      }

      try {
        const parsed = new URL(rawHref);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          e.stopPropagation();
          void invoke("OpenExternalUrl", { url: parsed.toString() }).catch(
            () => undefined
          );
        }
      } catch {
        // 非法或非外网协议链接已在渲染净化阶段剥离，此处静默忽略
      }
    },
    [scrollElementIntoStage]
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

  const zoomScale = contentWidth / basePaperWidth;
  const scaledWidth = contentWidth;
  const scaledHeight =
    naturalDocHeight > 0 ? Math.ceil(naturalDocHeight * zoomScale) : undefined;

  const isDark = env.theme === "dark";
  const stageBg = isDark ? "#13161E" : "#EDF0F6";
  const paperBg = isDark ? "#1B1E28" : "#FFFFFF";
  const paperText = isDark ? "#ECEFF6" : "#1B1E26";
  const paperBorder = isDark
    ? "rgba(255, 255, 255, 0.10)"
    : "rgba(20, 26, 40, 0.10)";
  const paperShadow = isDark
    ? "0 12px 28px rgba(0, 0, 0, 0.38)"
    : "0 10px 24px rgba(20, 28, 44, 0.07)";
  const linkColor = isDark ? "#60A5FA" : "#2563EB";
  const tableBorderColor = isDark
    ? "rgba(255, 255, 255, 0.18)"
    : "rgba(25, 32, 48, 0.18)";
  const vibeBlockHoverBg = isDark
    ? "rgba(255, 107, 79, 0.08)"
    : "rgba(255, 77, 45, 0.05)";
  const vibeBlockSelectedBg = isDark
    ? "rgba(255, 107, 79, 0.18)"
    : "rgba(255, 77, 45, 0.12)";

  const scopedThemeCss = useMemo(
    () => `
.${DOCX_CLASS_PREFIX}-wrapper {
  background: transparent !important;
  padding: 0 !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: stretch !important;
  gap: 18px !important;
  width: 100% !important;
}
.${DOCX_CLASS_PREFIX}-wrapper > section.${DOCX_CLASS_PREFIX} {
  width: 100% !important;
  max-width: 100% !important;
  margin: 0 !important;
  background: ${paperBg} !important;
  color: ${paperText} !important;
  border: 1px solid ${paperBorder} !important;
  border-radius: 14px !important;
  box-shadow: ${paperShadow} !important;
  font-family: var(--crabui-font-sans);
  --docx-dk1-color: ${paperText};
  --docx-lt1-color: ${paperBg};
}
section.${DOCX_CLASS_PREFIX},
section.${DOCX_CLASS_PREFIX} p,
section.${DOCX_CLASS_PREFIX} span,
section.${DOCX_CLASS_PREFIX} td,
section.${DOCX_CLASS_PREFIX} th,
section.${DOCX_CLASS_PREFIX} li {
  color: ${paperText};
}
section.${DOCX_CLASS_PREFIX} a[href] {
  color: ${linkColor} !important;
  text-decoration: underline !important;
  text-underline-offset: 2px;
  cursor: ${vibeMode ? "text" : "pointer"};
}
section.${DOCX_CLASS_PREFIX} table {
  width: 100%;
  max-width: 100%;
  border-collapse: collapse;
}
section.${DOCX_CLASS_PREFIX} table td,
section.${DOCX_CLASS_PREFIX} table th {
  border-color: ${tableBorderColor};
}
section.${DOCX_CLASS_PREFIX} img,
section.${DOCX_CLASS_PREFIX} svg {
  max-width: 100%;
  height: auto;
}
section.${DOCX_CLASS_PREFIX} [data-doc-block-index] {
  border-radius: 6px;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
${
  vibeMode
    ? `
section.${DOCX_CLASS_PREFIX} [data-doc-block-index]:hover {
  background-color: ${vibeBlockHoverBg};
  box-shadow: 0 0 0 1px rgba(255, 92, 61, 0.36);
}
`
    : ""
}
section.${DOCX_CLASS_PREFIX} [data-doc-block-index][data-vibe-selected="true"] {
  background-color: ${vibeBlockSelectedBg} !important;
  box-shadow: 0 0 0 2px ${theme.accentCoral} !important;
}
`,
    [
      linkColor,
      paperBg,
      paperBorder,
      paperShadow,
      paperText,
      tableBorderColor,
      theme.accentCoral,
      vibeBlockHoverBg,
      vibeBlockSelectedBg,
      vibeMode,
    ]
  );

  const sidebarToggleLabel = sidebarCollapsed
    ? t("展开左侧栏", "Expand Sidebar")
    : t("收起左侧栏", "Collapse Sidebar");

  const outlineItems = renderedDoc?.outline ?? [];
  const charCount = renderedDoc?.charCount ?? 0;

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
            appId="docs"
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 文档」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Docs and retry.`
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
            {renderedDoc?.styleCssText && (
              <style>{renderedDoc.styleCssText}</style>
            )}
            <style>{scopedThemeCss}</style>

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
                    onPrev={() => scrollToPage(clampedPageIdx - 1, "auto")}
                    onNext={() => scrollToPage(clampedPageIdx + 1, "auto")}
                    indicatorProps={{
                      "aria-label": t("页码指示", "Page Indicator"),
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
                scrollableX
                navLabel={t("章节导航", "Document Outline")}
                onWheel={stopWheelIfScrollable}
              >
                {outlineItems.length === 0 ? (
                  <div
                    style={{
                      padding: "8px 6px",
                      fontSize: 11.8,
                      lineHeight: 1.5,
                      color: theme.textMuted,
                    }}
                  >
                    {t("当前文档未包含章节标题", "No headings in document")}
                  </div>
                ) : (
                  outlineItems.map((item) => {
                    const isFocused = focusedHeadingId === item.id;
                    const isOnCurrentPage = item.page === currentPageNum;
                    const isVibeBlock =
                      activeVibeSelection?.mode === "doc-block" &&
                      activeVibeSelection.blockIndex === item.blockIndex;
                    const indentPx = 8 + Math.max(0, item.level - 1) * 10;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isFocused ? "location" : undefined}
                        onClick={() => handleOutlineClick(item.id, item.page)}
                        style={{
                          minWidth: "100%",
                          width: "max-content",
                          minHeight: 31,
                          paddingTop: 4,
                          paddingBottom: 4,
                          paddingLeft: indentPx,
                          paddingRight: 8,
                          borderRadius: 9,
                          border: isVibeBlock
                            ? `1px solid ${theme.accentCoral}`
                            : "1px solid transparent",
                          background: isVibeBlock
                            ? theme.dangerSoftBg
                            : isFocused
                              ? theme.hoverBg
                              : "transparent",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          cursor: "pointer",
                          textAlign: "left",
                          fontFamily: "inherit",
                          fontSize: 11.8,
                          fontWeight:
                            isVibeBlock || isFocused || isOnCurrentPage
                              ? 720
                              : 560,
                          color: isVibeBlock
                            ? theme.accentCoral
                            : isFocused || isOnCurrentPage
                              ? theme.textPrimary
                              : theme.textSecondary,
                          flexShrink: 0,
                        }}
                      >
                        <span
                          style={{
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.title}
                        </span>
                        <span
                          aria-hidden="true"
                          style={{
                            fontSize: 10.8,
                            fontFamily: "var(--crabui-font-mono)",
                            color: isVibeBlock
                              ? theme.accentCoral
                              : theme.textMuted,
                            flexShrink: 0,
                          }}
                        >
                          P{item.page}
                        </span>
                      </button>
                    );
                  })
                )}
              </ArtifactSidebar>

              <div
                ref={stageScrollRef}
                role="region"
                aria-label={t("文档内容", "Document Content")}
                onScroll={handleStageScroll}
                onWheel={stopWheelIfScrollable}
                onMouseDown={(e) => {
                  pointerDownInStageRef.current = true;
                  pointerDownTargetRef.current =
                    e.target instanceof Element ? e.target : null;
                }}
                onClick={handleStageClick}
                onAuxClick={handleStageAuxClick}
                style={{
                  position: "relative",
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  overflow: "auto",
                  background: stageBg,
                  padding: "16px 18px 24px",
                  cursor: vibeMode ? "text" : "auto",
                  userSelect: "text",
                  WebkitUserSelect: "text",
                }}
              >
                {loading && !renderedDoc ? (
                  <div
                    role="status"
                    style={{
                      padding: 32,
                      textAlign: "center",
                      fontSize: 12.5,
                      color: theme.textMuted,
                    }}
                  >
                    {t("正在解析文档...", "Rendering document...")}
                  </div>
                ) : (
                  <div
                    style={{
                      width: scaledWidth,
                      height: scaledHeight,
                      margin: "0 auto",
                      position: "relative",
                    }}
                  >
                    <div
                      ref={mountHostRef}
                      style={{
                        width: basePaperWidth,
                        transform: `scale(${zoomScale})`,
                        transformOrigin: "top left",
                      }}
                    />
                  </div>
                )}

                {highlightRects.map((rect, idx) => (
                  <div
                    key={idx}
                    data-vibe-highlight="true"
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
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {t(
                    `第 ${currentPageNum} / ${totalPages} 页 · ${charCount} 字符`,
                    `Page ${currentPageNum} of ${totalPages} · ${charCount} chars`
                  )}
                  {activeVibeSelection && (
                    <span style={{ color: theme.accentCoral, fontWeight: 680 }}>
                      {" · "}
                      {activeVibeSelection.mode === "doc-block"
                        ? t(
                            `Vibe 已选定${formatBlockTypeLabel(activeVibeSelection.blockType, false)} #${activeVibeSelection.blockIndex}`,
                            `Vibe selected ${formatBlockTypeLabel(activeVibeSelection.blockType, true)} #${activeVibeSelection.blockIndex}`
                          )
                        : t(
                            `Vibe 已选定文本（块 #${activeVibeSelection.blockIndex}）`,
                            `Vibe selected text (Block #${activeVibeSelection.blockIndex})`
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
                  {outlineItems.length > 0
                    ? t(
                        `${outlineItems.length} 节 · ${fitWidth ? `适应宽度 (${zoom}%)` : `${zoom}%`} · DOCX`,
                        `${outlineItems.length} sections · ${fitWidth ? `Fit Width (${zoom}%)` : `${zoom}%`} · DOCX`
                      )
                    : fitWidth
                      ? t(`适应宽度 (${zoom}%) · DOCX`, `Fit Width (${zoom}%) · DOCX`)
                      : `${zoom}% · DOCX`}
                </span>
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
