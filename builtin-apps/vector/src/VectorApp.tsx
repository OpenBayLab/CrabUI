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
  BracketsAngle,
  FolderSimple,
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
  SidebarToggleButton,
  SidebarTreeRow,
  SurfaceBox,
  THEME_MAP,
  ThemeContext,
  ToolbarResetButton,
  ToolbarZoom,
  stopWheelIfScrollable,
  useZoomControls,
  type ArtifactWelcomeRecord,
} from "@crabui/ui";
import {
  VectorDiagramError,
  renderVectorDiagram,
  type RenderedVectorDiagram,
  type VectorErrorKind,
  type VectorFormat,
  type VectorNodeType,
  type VectorTreeNode,
} from "./vectorEngine";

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

interface ActiveVectorVibeSelection {
  format: VectorFormat;
  nodeType: VectorNodeType;
  nodeId: string;
  label: string;
}

interface StageSelectionOverlayBox {
  left: number;
  top: number;
  width: number;
  height: number;
  nodeType: VectorNodeType;
  label: string;
  isVibe: boolean;
}

interface VectorErrorState {
  kind: VectorErrorKind | "io";
  detail: string;
}

const PAN_DRAG_THRESHOLD_PX = 5;

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function findAnnotatedSvgElement(
  host: HTMLElement | null,
  nodeId: string
): Element | null {
  if (!host) return null;
  for (const el of Array.from(host.querySelectorAll("[data-vector-id]"))) {
    if (el.getAttribute("data-vector-id") === nodeId) {
      return el;
    }
  }
  return null;
}

function computeViewportAnchorRect(
  svgTarget: Element | null,
  stageEl: HTMLElement | null,
  fallbackEl: Element | null
): VibeAnchorRect {
  const vw = typeof window !== "undefined" ? Math.max(120, window.innerWidth) : 800;
  const vh = typeof window !== "undefined" ? Math.max(120, window.innerHeight) : 600;

  if (svgTarget && stageEl) {
    const raw = svgTarget.getBoundingClientRect();
    const stage = stageEl.getBoundingClientRect();
    const intersectsStage =
      (raw.width > 0.5 || raw.height > 0.5) &&
      raw.right >= stage.left &&
      raw.left <= stage.right &&
      raw.bottom >= stage.top &&
      raw.top <= stage.bottom;

    if (intersectsStage) {
      const left = Math.max(stage.left, Math.min(vw - 24, raw.left));
      const top = Math.max(stage.top, Math.min(vh - 24, raw.top));
      const right = Math.min(stage.right, Math.max(left + 18, raw.right));
      const bottom = Math.min(stage.bottom, Math.max(top + 18, raw.bottom));
      return {
        x: Math.round(left),
        y: Math.round(top),
        width: Math.round(Math.max(18, right - left)),
        height: Math.round(Math.max(18, bottom - top)),
      };
    }
  }

  if (fallbackEl) {
    const fb = fallbackEl.getBoundingClientRect();
    if (fb.width > 0.5 || fb.height > 0.5) {
      let left = fb.left;
      let width = fb.width;
      const sidebarHost = fallbackEl.closest("[data-artifact-sidebar]");
      if (sidebarHost) {
        const sr = sidebarHost.getBoundingClientRect();
        const clippedLeft = Math.max(fb.left, sr.left);
        const clippedRight = Math.min(fb.right, sr.right);
        if (clippedRight > clippedLeft + 4) {
          left = clippedLeft;
          width = clippedRight - clippedLeft;
        }
      }
      return {
        x: Math.round(Math.max(4, Math.min(vw - 24, left))),
        y: Math.round(Math.max(4, Math.min(vh - 24, fb.top))),
        width: Math.round(Math.max(18, Math.min(vw - 8, width))),
        height: Math.round(Math.max(18, Math.min(vh - 8, fb.height))),
      };
    }
  }

  return {
    x: 48,
    y: 72,
    width: 120,
    height: 36,
  };
}

export function VectorApp() {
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
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});

  const { zoom, min, max, setZoom, zoomIn, zoomOut, resetZoom } =
    useZoomControls({
      initial: 100,
      min: 50,
      max: 200,
      step: 10,
    });
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const [loading, setLoading] = useState(Boolean(initialCtx.target?.path));
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorState, setErrorState] = useState<VectorErrorState | null>(null);
  const [sourceContent, setSourceContent] = useState<string | null>(null);
  const [diagram, setDiagram] = useState<RenderedVectorDiagram | null>(null);

  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveVectorVibeSelection | null>(null);
  const [selectionOverlay, setSelectionOverlay] =
    useState<StageSelectionOverlayBox | null>(null);
  const [stageViewport, setStageViewport] = useState<{
    width: number;
    height: number;
  }>({ width: 720, height: 460 });

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const renderSeqRef = useRef(0);
  const latestKnownMtimeRef = useRef(0);
  const didPanDragRef = useRef(false);
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const envThemeRef = useRef(env.theme);
  envThemeRef.current = env.theme;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const clearSvgSelectedAttributes = useCallback(() => {
    const host = svgHostRef.current;
    if (!host) return;
    for (const el of Array.from(host.querySelectorAll("[data-vibe-selected]"))) {
      el.removeAttribute("data-vibe-selected");
    }
  }, []);

  const clearLocalVibeSelection = useCallback(
    (notifyShell: boolean, alsoClearFocus = true) => {
      const hadSelection = activeVibeSelectionRef.current !== null;
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      if (alsoClearFocus) {
        setFocusedNodeId(null);
      }
      clearSvgSelectedAttributes();
      if (notifyShell && hadSelection) {
        void invoke("CloseVibeComment").catch(() => undefined);
      }
    },
    [clearSvgSelectedAttributes]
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
        setFocusedNodeId(null);
        clearSvgSelectedAttributes();
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
      setFocusedNodeId(null);
      clearSvgSelectedAttributes();
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, [clearSvgSelectedAttributes]);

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

  const toErrorState = useCallback((err: unknown): VectorErrorState => {
    if (err instanceof VectorDiagramError) {
      return {
        kind: err.kind,
        detail: err.detail,
      };
    }
    return {
      kind: "io",
      detail: err instanceof Error ? err.message : String(err),
    };
  }, []);

  const resetViewport = useCallback(() => {
    resetZoom();
    setPan({ x: 0, y: 0 });
  }, [resetZoom]);

  const loadTargetFile = useCallback(
    async (targetPath: string, options?: { backgroundReload?: boolean }) => {
      const isBackground = Boolean(options?.backgroundReload);
      const seq = ++loadSeqRef.current;
      clearLocalVibeSelection(true, true);
      setActivePath(targetPath);
      setActiveFileName(targetPath.split("/").pop() ?? targetPath);

      if (!isBackground) {
        setSidebarCollapsed(true);
        setCollapsedTreeIds({});
        resetZoom();
        setPan({ x: 0, y: 0 });
        setLoading(true);
      }
      setPermissionBlocked(false);
      setErrorState(null);

      try {
        const [statRes, readRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: targetPath }),
          invoke<ReadFileResult>("ReadFile", {
            path: targetPath,
            encoding: "utf8",
          }),
        ]);
        if (seq !== loadSeqRef.current) return;

        latestKnownMtimeRef.current = statRes.mtime_ms;
        setActiveFileName(statRes.name);
        setSourceContent(readRes.content);

        void invoke("SetAppWindowState", {
          title: statRes.name,
          target: { path: statRes.path },
          close_guard: false,
        }).catch(() => undefined);

        const renderSeq = ++renderSeqRef.current;
        const parsedDiagram = await renderVectorDiagram({
          sourceText: readRes.content,
          filePath: statRes.path,
          themeMode: envThemeRef.current,
        });
        if (seq !== loadSeqRef.current || renderSeq !== renderSeqRef.current) {
          return;
        }

        setDiagram(parsedDiagram);
        setErrorState(null);
        setLoading(false);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        setDiagram(null);
        if (isPermissionDeniedError(err)) {
          setSourceContent(null);
          setPermissionBlocked(true);
        } else {
          setErrorState(toErrorState(err));
        }
      }
    },
    [clearLocalVibeSelection, resetZoom, toErrorState]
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
        clearLocalVibeSelection(true, true);
        setActivePath(null);
        setActiveFileName("");
        setDiagram(null);
        setSourceContent(null);
        setErrorState(null);
        setPermissionBlocked(false);
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [clearLocalVibeSelection, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    if (
      !activePath ||
      sourceContent === null ||
      diagram?.format !== "mermaid" ||
      loading ||
      permissionBlocked
    ) {
      return;
    }

    const renderSeq = ++renderSeqRef.current;
    let cancelled = false;
    void renderVectorDiagram({
      sourceText: sourceContent,
      filePath: activePath,
      themeMode: env.theme,
    })
      .then((nextDiagram) => {
        if (cancelled || renderSeq !== renderSeqRef.current) return;
        setDiagram(nextDiagram);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [
    activePath,
    diagram?.format,
    env.theme,
    loading,
    permissionBlocked,
    sourceContent,
  ]);

  useEffect(() => {
    if (!activePath || loading || permissionBlocked) return;

    let cancelled = false;
    const watchedPath = activePath;

    void (async () => {
      while (!cancelled) {
        try {
          const res = await invoke<{ changed: boolean }>("WaitPathChange", {
            path: watchedPath,
            timeout_seconds: 15,
          });
          if (cancelled) return;
          if (!res?.changed) continue;

          const latestStat = await invoke<StatPathResult>("StatPath", {
            path: watchedPath,
          });
          if (cancelled) return;
          if (latestStat.mtime_ms === latestKnownMtimeRef.current) {
            continue;
          }
          await loadTargetFile(watchedPath, { backgroundReload: true });
        } catch {
          if (cancelled) return;
          await new Promise((r) => setTimeout(r, 900));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePath, loadTargetFile, loading, permissionBlocked]);

  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const updateSize = () => {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageViewport((prev) => {
          const w = Math.round(rect.width);
          const h = Math.round(rect.height);
          return prev.width === w && prev.height === h
            ? prev
            : { width: w, height: h };
        });
      }
    };

    updateSize();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [activePath, diagram, errorState, permissionBlocked, sidebarCollapsed]);

  const baseFitScale = useMemo(() => {
    if (!diagram) return 1;
    const padX = 44;
    const padY = 44;
    const availW = Math.max(120, stageViewport.width - padX);
    const availH = Math.max(120, stageViewport.height - padY);
    const fitW = availW / Math.max(24, diagram.artboardWidth);
    const fitH = availH / Math.max(24, diagram.artboardHeight);
    return Math.max(0.15, Math.min(1.25, Math.min(fitW, fitH)));
  }, [diagram, stageViewport.height, stageViewport.width]);

  const effectiveScale = baseFitScale * (zoom / 100);

  useLayoutEffect(() => {
    clearSvgSelectedAttributes();
    const targetNodeId = activeVibeSelection?.nodeId ?? focusedNodeId;
    if (!diagram || !targetNodeId) {
      setSelectionOverlay(null);
      return;
    }

    const item = diagram.nodeMap.get(targetNodeId);
    const svgTarget = findAnnotatedSvgElement(svgHostRef.current, targetNodeId);
    const stageEl = stageRef.current;
    if (!item || !svgTarget || !stageEl) {
      setSelectionOverlay(null);
      return;
    }

    if (activeVibeSelection?.nodeId === targetNodeId) {
      svgTarget.setAttribute("data-vibe-selected", "true");
    }

    const targetRect = svgTarget.getBoundingClientRect();
    const stageRect = stageEl.getBoundingClientRect();
    if (targetRect.width <= 0 && targetRect.height <= 0) {
      setSelectionOverlay(null);
      return;
    }

    const pad = item.nodeType === "group" ? 6 : 4;
    const width = Math.max(16, targetRect.width + pad * 2);
    const height = Math.max(16, targetRect.height + pad * 2);
    const cx = targetRect.left - stageRect.left + targetRect.width / 2;
    const cy = targetRect.top - stageRect.top + targetRect.height / 2;

    setSelectionOverlay({
      left: Math.round(cx - width / 2),
      top: Math.round(cy - height / 2),
      width: Math.round(width),
      height: Math.round(height),
      nodeType: item.nodeType,
      label: item.label,
      isVibe: activeVibeSelection?.nodeId === targetNodeId,
    });
  }, [
    activeVibeSelection,
    clearSvgSelectedAttributes,
    diagram,
    effectiveScale,
    focusedNodeId,
    pan.x,
    pan.y,
    stageViewport.height,
    stageViewport.width,
  ]);

  const openVibeForVectorNode = useCallback(
    (item: VectorTreeNode, fallbackTriggerEl: Element | null) => {
      if (!diagram) return;
      const svgTarget = findAnnotatedSvgElement(
        svgHostRef.current,
        item.nodeId
      );
      const anchorRect = computeViewportAnchorRect(
        svgTarget,
        stageRef.current,
        fallbackTriggerEl
      );

      const nextSelection: ActiveVectorVibeSelection = {
        format: diagram.format,
        nodeType: item.nodeType,
        nodeId: item.nodeId,
        label: item.label,
      };
      activeVibeSelectionRef.current = nextSelection;
      setActiveVibeSelection(nextSelection);

      const summary =
        item.nodeType === "group"
          ? isEnRef.current
            ? `Group "${item.label}" (${item.nodeId})`
            : `分组「${item.label}」(${item.nodeId})`
          : isEnRef.current
            ? `Element "${item.label}" (${item.nodeId})`
            : `图元「${item.label}」(${item.nodeId})`;

      void invoke("OpenVibeComment", {
        kind: "canvas-node",
        ...(activePathRef.current
          ? { source_path: activePathRef.current }
          : {}),
        target_summary: summary,
        anchor_rect: anchorRect,
        metadata: {
          format: diagram.format,
          node_type: item.nodeType,
          node_id: item.nodeId,
          label: item.label,
        },
      }).catch(() => undefined);
    },
    [diagram]
  );

  const handleSelectVectorNode = useCallback(
    (item: VectorTreeNode, fallbackTriggerEl: Element | null) => {
      setFocusedNodeId(item.nodeId);
      if (vibeModeRef.current) {
        openVibeForVectorNode(item, fallbackTriggerEl);
      }
    },
    [openVibeForVectorNode]
  );

  const toggleTreeExpand = useCallback((treeId: string) => {
    setCollapsedTreeIds((prev) => ({
      ...prev,
      [treeId]: !prev[treeId],
    }));
  }, []);

  const handleStageWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      const rawDelta =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(rawDelta) < 1) return;
      e.preventDefault();
      const stepDelta = Math.max(
        5,
        Math.min(20, Math.round(Math.abs(rawDelta) * 0.14))
      );
      setZoom(
        rawDelta < 0
          ? zoomRef.current + stepDelta
          : zoomRef.current - stepDelta
      );
    },
    [setZoom]
  );

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      didPanDragRef.current = false;
      const startX = e.clientX;
      const startY = e.clientY;
      const origPan = { ...panRef.current };

      const onPointerMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (
          !didPanDragRef.current &&
          Math.hypot(dx, dy) < PAN_DRAG_THRESHOLD_PX
        ) {
          return;
        }
        if (!didPanDragRef.current) {
          didPanDragRef.current = true;
          setIsPanning(true);
        }
        setPan({
          x: Math.round(origPan.x + dx),
          y: Math.round(origPan.y + dy),
        });
      };

      const onPointerEnd = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerEnd);
        window.removeEventListener("pointercancel", onPointerEnd);
        setIsPanning(false);
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerEnd);
      window.addEventListener("pointercancel", onPointerEnd);
    },
    []
  );

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (didPanDragRef.current) {
        didPanDragRef.current = false;
        return;
      }
      if (!diagram) return;

      const host = svgHostRef.current;
      let cur: Element | null =
        e.target instanceof Element ? e.target : null;
      let hitEl: Element | null = null;
      let hitItem: VectorTreeNode | undefined;

      while (cur && host && host.contains(cur)) {
        const vecId = cur.getAttribute("data-vector-id");
        if (vecId && diagram.nodeMap.has(vecId)) {
          hitEl = cur;
          hitItem = diagram.nodeMap.get(vecId);
          break;
        }
        cur = cur.parentElement;
      }

      if (hitItem) {
        handleSelectVectorNode(hitItem, hitEl);
      } else if (vibeModeRef.current) {
        clearLocalVibeSelection(true, true);
      } else {
        setFocusedNodeId(null);
      }
    },
    [clearLocalVibeSelection, diagram, handleSelectVectorNode]
  );

  const groupIdMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!diagram) return map;
    let seq = 1;
    const walk = (nodes: VectorTreeNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          map.set(n.nodeId, `vector-tree-group-${seq++}`);
          walk(n.children);
        }
      }
    };
    walk(diagram.tree);
    return map;
  }, [diagram]);

  const renderTreeBranch = (
    nodes: VectorTreeNode[],
    depth: number
  ): React.ReactNode => {
    return nodes.map((item) => {
      const hasChildren = item.children.length > 0;
      const expanded = !collapsedTreeIds[item.nodeId];
      const isVibeSelected = activeVibeSelection?.nodeId === item.nodeId;
      const isFocused = focusedNodeId === item.nodeId;
      const childGroupId = groupIdMap.get(item.nodeId);
      const toggleLabel = expanded
        ? t(`收起 ${item.label}`, `Collapse ${item.label}`)
        : t(`展开 ${item.label}`, `Expand ${item.label}`);

      return (
        <React.Fragment key={item.nodeId}>
          <SidebarTreeRow
            depth={depth}
            label={item.label}
            ariaLabel={item.label}
            hasChildren={hasChildren}
            expanded={expanded}
            groupId={childGroupId}
            toggleExpandLabel={toggleLabel}
            onToggleExpand={() => toggleTreeExpand(item.nodeId)}
            icon={
              item.nodeType === "group" ? (
                <FolderSimple
                  size={13}
                  weight="duotone"
                  aria-hidden="true"
                  color={isVibeSelected ? theme.accentCoral : theme.iconBlue}
                />
              ) : undefined
            }
            dotColor={
              item.nodeType === "element"
                ? isVibeSelected
                  ? theme.accentCoral
                  : "#0284C7"
                : undefined
            }
            tag={item.tag}
            selected={isVibeSelected}
            focused={isFocused}
            dataAttrs={{
              "data-vector-tree-id": item.nodeId,
              "data-vector-tree-type": item.nodeType,
            }}
            onClick={(e) => handleSelectVectorNode(item, e.currentTarget)}
          />
          {hasChildren && expanded && (
            <div
              id={childGroupId}
              role="group"
              aria-label={item.label}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              {renderTreeBranch(item.children, depth + 1)}
            </div>
          )}
        </React.Fragment>
      );
    });
  };

  const sidebarToggleLabel = sidebarCollapsed
    ? t("展开左侧栏", "Expand Sidebar")
    : t("收起左侧栏", "Collapse Sidebar");

  const rootExpanded = !collapsedTreeIds["__root__"];
  const rootTitle = activeFileName || t("矢量画板", "Vector Artboard");
  const dotColor = theme.isDarkText
    ? "rgba(24, 34, 52, 0.14)"
    : "rgba(255, 255, 255, 0.12)";
  const canvasBg = theme.isDarkText ? "#EEF2F8" : "#12151D";

  const renderDiagnosticTitle = (kind: VectorErrorState["kind"]): string => {
    switch (kind) {
      case "mermaid_syntax":
        return t("Mermaid 语法解析失败", "Mermaid Syntax Error");
      case "invalid_svg":
        return t("无法解析 SVG 矢量结构", "Invalid SVG Structure");
      case "empty_source":
        return t("矢量图文件内容为空", "Vector File Is Empty");
      case "unsupported_ext":
        return t("不支持的矢量图文件格式", "Unsupported Vector Format");
      default:
        return t("矢量图读取失败", "Failed to Load Vector Diagram");
    }
  };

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
            appId="vector"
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 矢量图」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Vector and retry.`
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
        ) : errorState ? (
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
                style={{ width: "100%", maxWidth: 480 }}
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
                    fontSize: 14,
                    fontWeight: 770,
                    color: theme.textPrimary,
                  }}
                >
                  {renderDiagnosticTitle(errorState.kind)}
                </div>
                <div
                  style={{
                    fontSize: 12.2,
                    lineHeight: 1.55,
                    color: theme.textSecondary,
                  }}
                >
                  {errorState.kind === "mermaid_syntax"
                    ? t(
                        "Mermaid 语法校验未通过，请检查节点括号、连接箭头或 subgraph 闭合关键字：",
                        "Mermaid syntax validation failed. Check brackets, edge arrows, or subgraph end keywords:"
                      )
                    : t(
                        "请检查矢量图源文件格式后重新加载：",
                        "Please inspect the vector file syntax and reload:"
                      )}
                </div>
                <pre
                  style={{
                    width: "100%",
                    maxHeight: 180,
                    margin: 0,
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: `1px solid ${theme.divider}`,
                    background: theme.windowInnerSheet.fill,
                    color: theme.textPrimary,
                    fontFamily: "var(--crabui-font-mono)",
                    fontSize: 11.6,
                    lineHeight: 1.55,
                    textAlign: "left",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    overflowY: "auto",
                  }}
                >
                  {errorState.detail}
                </pre>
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
                  <ToolbarZoom
                    zoom={zoom}
                    min={min}
                    max={max}
                    locale={env.locale}
                    onZoomOut={zoomOut}
                    onZoomIn={zoomIn}
                    onReset={resetViewport}
                  />
                  <ToolbarResetButton
                    title={t("复位视口", "Reset Viewport")}
                    onClick={resetViewport}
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
                gap={2}
                scrollableX
                treeLabel={t("矢量图节点树", "Vector Node Tree")}
                onWheel={stopWheelIfScrollable}
              >
                {diagram && diagram.tree.length > 0 ? (
                  <>
                    <SidebarTreeRow
                      depth={0}
                      label={rootTitle}
                      ariaLabel={rootTitle}
                      hasChildren
                      expanded={rootExpanded}
                      groupId="vector-tree-group-root"
                      toggleExpandLabel={
                        rootExpanded
                          ? t(`收起 ${rootTitle}`, `Collapse ${rootTitle}`)
                          : t(`展开 ${rootTitle}`, `Expand ${rootTitle}`)
                      }
                      onToggleExpand={() => toggleTreeExpand("__root__")}
                      icon={
                        <BracketsAngle
                          size={13}
                          weight="bold"
                          aria-hidden="true"
                          color={theme.textSecondary}
                        />
                      }
                      tag={diagram.format === "mermaid" ? "MMD" : "SVG"}
                      interactive={false}
                    />
                    {rootExpanded && (
                      <div
                        id="vector-tree-group-root"
                        role="group"
                        aria-label={rootTitle}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 2,
                        }}
                      >
                        {renderTreeBranch(diagram.tree, 1)}
                      </div>
                    )}
                  </>
                ) : (
                  <div
                    role="treeitem"
                    aria-level={1}
                    aria-selected={false}
                    style={{
                      padding: "6px 8px",
                      fontSize: 11.8,
                      color: theme.textMuted,
                    }}
                  >
                    {t("当前画板无可交互图元", "No interactive vector nodes")}
                  </div>
                )}
              </ArtifactSidebar>

              <div
                ref={stageRef}
                role="region"
                aria-label={t("矢量图画布", "Vector Canvas")}
                onWheel={handleStageWheel}
                onPointerDown={handleStagePointerDown}
                onClick={handleStageClick}
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  position: "relative",
                  overflow: "hidden",
                  background: canvasBg,
                  backgroundImage: `radial-gradient(${dotColor} 1.25px, transparent 1.25px)`,
                  backgroundSize: "18px 18px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: isPanning ? "grabbing" : "grab",
                  userSelect: "none",
                }}
              >
                {loading && !diagram ? (
                  <div
                    aria-hidden="true"
                    style={{
                      fontSize: 12.5,
                      color: theme.textMuted,
                    }}
                  >
                    {t("正在渲染矢量图...", "Rendering vector diagram...")}
                  </div>
                ) : (
                  diagram && (
                    <div
                      style={{
                        width: diagram.artboardWidth,
                        height: diagram.artboardHeight,
                        transform: `translate(${pan.x}px, ${pan.y}px) scale(${effectiveScale})`,
                        transformOrigin: "center center",
                        flexShrink: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <div
                        ref={svgHostRef}
                        data-vector-svg-host="true"
                        style={{
                          width: diagram.artboardWidth,
                          height: diagram.artboardHeight,
                        }}
                        dangerouslySetInnerHTML={{
                          __html: diagram.sanitizedSvgHtml,
                        }}
                      />
                    </div>
                  )
                )}

                {selectionOverlay && (
                  <div
                    aria-hidden="true"
                    data-vector-selection-overlay="true"
                    style={{
                      position: "absolute",
                      left: selectionOverlay.left,
                      top: selectionOverlay.top,
                      width: selectionOverlay.width,
                      height: selectionOverlay.height,
                      borderRadius:
                        selectionOverlay.nodeType === "group" ? 12 : 9,
                      border: `${selectionOverlay.isVibe ? 2 : 1.5}px ${
                        selectionOverlay.nodeType === "group"
                          ? "dashed"
                          : "solid"
                      } ${
                        selectionOverlay.isVibe
                          ? theme.accentCoral
                          : theme.iconBlue
                      }`,
                      background: selectionOverlay.isVibe
                        ? "rgba(255, 77, 45, 0.08)"
                        : "rgba(2, 132, 199, 0.06)",
                      pointerEvents: "none",
                    }}
                  >
                    <span
                      style={{
                        position: "absolute",
                        top: -19,
                        left: 6,
                        maxWidth: 220,
                        padding: "1px 7px",
                        borderRadius: 6,
                        background: selectionOverlay.isVibe
                          ? theme.accentCoral
                          : theme.iconBlue,
                        color: "#FFFFFF",
                        fontSize: 10.5,
                        fontWeight: 740,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {selectionOverlay.label}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {diagram
                    ? t(
                        `画板 ${diagram.artboardWidth}×${diagram.artboardHeight} · ${diagram.groupCount} 个分组 · ${diagram.elementCount} 个图元`,
                        `Artboard ${diagram.artboardWidth}×${diagram.artboardHeight} · ${diagram.groupCount} groups · ${diagram.elementCount} elements`
                      )
                    : t("正在加载矢量图...", "Loading vector diagram...")}
                  {activeVibeSelection && (
                    <span style={{ color: theme.accentCoral, fontWeight: 680 }}>
                      {" · "}
                      {activeVibeSelection.nodeType === "group"
                        ? t(
                            `Vibe 已选定分组「${activeVibeSelection.label}」`,
                            `Vibe selected group "${activeVibeSelection.label}"`
                          )
                        : t(
                            `Vibe 已选定图元「${activeVibeSelection.label}」`,
                            `Vibe selected element "${activeVibeSelection.label}"`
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
                  {diagram?.format === "mermaid" ? "MERMAID" : "SVG"}
                  {" · "}
                  {t(
                    "节点树支持分组与图元点选 · 滚轮缩放 · 拖拽平移",
                    "Tree group & element pick · Wheel zoom · Drag pan"
                  )}
                </span>
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
