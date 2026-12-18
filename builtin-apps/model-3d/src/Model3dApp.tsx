import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowsClockwise,
  ArrowsLeftRight,
  ArrowsOut,
  Bone,
  Crosshair,
  Cube,
  Eye,
  EyeSlash,
  FolderSimple,
  Pause,
  Play,
  Scissors,
  ShieldWarning,
  TreeStructure,
  X,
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
  ArtifactStatusBar,
  ArtifactToolbar,
  ArtifactWelcomeView,
  Button,
  CircleButton,
  Dropdown,
  SegmentedTabs,
  SidebarToggleButton,
  SidebarTreeRow,
  Slider,
  SurfaceBox,
  Switch,
  THEME_MAP,
  ThemeContext,
  beginWindowPointerDrag,
  stopWheelIfScrollable,
  useZoomControls,
  type ArtifactWelcomeRecord,
  type DropdownOption,
  type VibeTimeRange,
} from "@crabui/ui";
import { ViewCubeGizmo } from "./ViewCubeGizmo";
import { Model3dStudio, type ProjectedJointOverlay } from "./sceneStudio";
import {
  NONE_ANIM_ID,
  type PlaybackSpeedRate,
  type SceneAnimClipMeta,
  type SceneSnapshot,
  type SceneTreeGroupNode,
  type SceneTreeJointNode,
  type SceneTreeMeshNode,
  type SectionCutSpec,
  type ViewportLayoutMode,
  type ViewportShadingMode,
} from "./types";
import { beginOrbitDrag, buildDescendantGroupIdMap } from "./viewCubeMath";

interface ActiveVibeTarget {
  key: string;
  kind: "mesh-part" | "rig-joint" | "anim-range";
  nodeId?: string;
  timeRange?: VibeTimeRange;
}

interface SoloTargetState {
  kind: "group" | "mesh";
  id: string;
  label: string;
}

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function clampAnchorRect(
  x: number,
  y: number,
  width = 28,
  height = 28
): VibeAnchorRect {
  const vw =
    typeof window !== "undefined" ? Math.max(160, window.innerWidth) : 800;
  const vh =
    typeof window !== "undefined" ? Math.max(140, window.innerHeight) : 600;
  return {
    x: Math.round(Math.max(6, Math.min(vw - 28, x))),
    y: Math.round(Math.max(6, Math.min(vh - 28, y))),
    width: Math.round(Math.max(16, Math.min(vw - 12, width))),
    height: Math.round(Math.max(16, Math.min(vh - 12, height))),
  };
}

function anchorRectFromElement(
  el: Element | null,
  fallbackX: number,
  fallbackY: number
): VibeAnchorRect {
  if (el) {
    const r = el.getBoundingClientRect();
    if (r.width > 0.5 || r.height > 0.5) {
      const sidebarHost = el.closest("[data-artifact-sidebar]");
      if (sidebarHost) {
        const sr = sidebarHost.getBoundingClientRect();
        const left = Math.max(r.left, sr.left);
        const right = Math.min(r.right, sr.right);
        if (right > left + 4) {
          return clampAnchorRect(left, r.top, right - left, r.height);
        }
      }
      return clampAnchorRect(r.left, r.top, r.width, r.height);
    }
  }
  return clampAnchorRect(fallbackX - 12, fallbackY - 12, 24, 24);
}

// Three.js 轨道相机位置为 (-sin(yaw)cos(pitch), sin(pitch), cos(yaw)cos(pitch))，据此判定朝向相机的剖面法线方向
function computeCameraFacingFlip(
  ax: "x" | "y" | "z",
  curYaw: number,
  curPitch: number
): boolean {
  const cp = Math.cos(curPitch);
  const camComp =
    ax === "x"
      ? -Math.sin(curYaw) * cp
      : ax === "y"
        ? Math.sin(curPitch)
        : Math.cos(curYaw) * cp;
  return camComp < 0;
}

const singletonStudio = new Model3dStudio();

export function Model3dApp() {
  const initialCtx = useMemo(() => getLaunchContext(), []);
  const [env, setEnv] = useState<CrabSystemEnv>(initialCtx.env);
  const [snapshot, setSnapshot] = useState<SceneSnapshot>(() =>
    singletonStudio.getSnapshot()
  );
  const [recentRecords, setRecentRecords] = useState<ArtifactWelcomeRecord[]>(
    []
  );

  const [loading, setLoading] = useState<boolean>(
    Boolean(initialCtx.target?.path)
  );
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingTargetPath, setPendingTargetPath] = useState<string | null>(
    initialCtx.target?.path ?? null
  );

  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [layoutMode, setLayoutMode] = useState<ViewportLayoutMode>("orbit");
  const [yaw, setYaw] = useState(-0.66);
  const [pitch, setPitch] = useState(0.46);
  const { zoom, setZoom, resetZoom } = useZoomControls({
    initial: 100,
    min: 45,
    max: 240,
    step: 15,
  });
  const [shadingMode, setShadingMode] = useState<ViewportShadingMode>("lit");
  const [sectionEnabled, setSectionEnabled] = useState(false);
  const [sectionAxis, setSectionAxis] = useState<"x" | "y" | "z">("y");
  const [sectionOffset, setSectionOffset] = useState(12);
  const [sectionFlip, setSectionFlip] = useState(false);
  const [explodeEnabled, setExplodeEnabled] = useState(false);
  const [explodePercent, setExplodePercent] = useState(42);
  const [xrayJoints, setXrayJoints] = useState(true);
  const [hiddenNodeMap, setHiddenNodeMap] = useState<Record<string, boolean>>(
    {}
  );
  const [soloTarget, setSoloTarget] = useState<SoloTargetState | null>(null);
  const [soloGhostContext, setSoloGhostContext] = useState(true);

  const [focusedGroupId, setFocusedGroupId] = useState<string | null>(null);
  const [focusedMeshId, setFocusedMeshId] = useState<string | null>(null);
  const [focusedJointId, setFocusedJointId] = useState<string | null>(null);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeTarget, setActiveVibeTarget] =
    useState<ActiveVibeTarget | null>(null);
  const [drawingRange, setDrawingRange] = useState<VibeTimeRange | null>(null);

  const [playing, setPlaying] = useState(false);
  const [speedRate, setSpeedRate] = useState<PlaybackSpeedRate>("1.0");
  const [currentTime, setCurrentTime] = useState(0);

  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: 800,
    h: 520,
  });

  const viewportHostRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const movedDuringOrbitRef = useRef(false);
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activeVibeTargetRef = useRef(activeVibeTarget);
  activeVibeTargetRef.current = activeVibeTarget;

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const clearLocalVibeSelection = useCallback((notifyShell: boolean) => {
    const had = activeVibeTargetRef.current !== null;
    activeVibeTargetRef.current = null;
    setActiveVibeTarget(null);
    setDrawingRange(null);
    if (notifyShell && had) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const unregister = registerTools(singletonStudio.buildToolHandlers());
    const unsub = singletonStudio.subscribe((nextSnap) => {
      setSnapshot(nextSnap);
    });
    return () => {
      unregister();
      unsub();
    };
  }, []);

  useEffect(() => {
    const activePath = snapshot.activePath;
    if (
      !snapshot.hasScene ||
      !activePath ||
      loading ||
      permissionBlocked ||
      errorMessage
    ) {
      return;
    }

    let cancelled = false;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });

    void (async () => {
      while (!cancelled) {
        try {
          const stat = await invoke<{ mtime_ms?: number; size?: number }>(
            "StatPath",
            { path: activePath }
          );
          if (cancelled) break;
          const knownMtime = singletonStudio.getSnapshot().latestMtimeMs;
          if (
            typeof stat?.mtime_ms === "number" &&
            (stat.size ?? 1) > 0 &&
            stat.mtime_ms > knownMtime + 0.5
          ) {
            await sleep(60);
            if (cancelled) break;
            if (singletonStudio.getSnapshot().activePath === activePath) {
              await singletonStudio.reloadActiveGlbFromDisk();
            }
            continue;
          }

          // 文件可能在 StatPath 与监听就绪之间被替换，短超时后重新核对修改时间。
          await invoke<{ changed?: boolean }>("WaitPathChange", {
            path: activePath,
            timeout_seconds: 2,
          });
        } catch (err) {
          if (cancelled || isPermissionDeniedError(err)) {
            break;
          }
          await sleep(1200);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    errorMessage,
    loading,
    permissionBlocked,
    snapshot.activePath,
    snapshot.hasScene,
  ]);

  const selectedAnimId = snapshot.selectedAnimId;

  useEffect(() => {
    if (snapshot.clips.length === 0) {
      setPlaying(false);
      setCurrentTime(0);
    }
  }, [snapshot.clips.length]);

  const activeClip: SceneAnimClipMeta | undefined =
    selectedAnimId !== NONE_ANIM_ID
      ? (snapshot.clips.find((c) => c.id === selectedAnimId) ??
        snapshot.clips[0])
      : undefined;

  const timelineDurationSec = activeClip?.durationSec ?? 0;
  const timelineFps = activeClip?.fps ?? 30;
  const timelineKeyframes =
    activeClip?.keyframeNormalized ?? [0, 0.25, 0.5, 0.75, 1];

  const totalFrames = Math.max(
    0,
    Math.round(timelineDurationSec * timelineFps)
  );
  const currentFrame = Math.max(
    0,
    Math.min(totalFrames, Math.round(currentTime * timelineFps))
  );

  useEffect(() => {
    if (!playing || timelineDurationSec <= 0) return;
    let last = performance.now();
    let raf = 0;
    const rate = Number(speedRate);
    const loop = (now: number) => {
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      setCurrentTime((prev) => {
        const next = prev + dt * rate;
        return next >= timelineDurationSec
          ? next % timelineDurationSec
          : next;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speedRate, timelineDurationSec]);

  useEffect(() => {
    singletonStudio.setPlaybackTime(currentTime);
  }, [currentTime]);

  const descendantGroupIdsByRoot = useMemo(
    () => buildDescendantGroupIdMap(snapshot.groups),
    [snapshot.groups]
  );

  const hiddenNodeIds = useMemo(() => {
    const out = new Set<string>();
    for (const [id, flag] of Object.entries(hiddenNodeMap)) {
      if (flag) out.add(id);
    }
    return out;
  }, [hiddenNodeMap]);

  const soloNodeIds = useMemo<Set<string> | null>(() => {
    if (!soloTarget) return null;
    return new Set([soloTarget.id]);
  }, [soloTarget]);

  const highlightedNodeIds = useMemo(() => {
    const out = new Set<string>();
    if (activeVibeTarget?.nodeId) out.add(activeVibeTarget.nodeId);
    if (focusedGroupId) out.add(focusedGroupId);
    if (focusedMeshId) out.add(focusedMeshId);
    return out;
  }, [activeVibeTarget, focusedGroupId, focusedMeshId]);

  const activeSectionSpec = useMemo<SectionCutSpec | null>(
    () =>
      sectionEnabled
        ? {
            axis: sectionAxis,
            offsetPercent: sectionOffset,
            flip: sectionFlip,
          }
        : null,
    [sectionAxis, sectionEnabled, sectionFlip, sectionOffset]
  );

  const activeExplodePct = explodeEnabled ? explodePercent : 0;

  useEffect(() => {
    singletonStudio.setViewportState({
      yaw,
      pitch,
      zoom,
      layoutMode,
      shadingMode,
      sectionCut: activeSectionSpec,
      explodePercent: activeExplodePct,
      xrayJoints,
      isDarkTheme: env.theme === "dark",
      highlightedNodeIds,
      hiddenNodeIds,
      soloNodeIds,
      soloGhostContext,
    });
  }, [
    activeExplodePct,
    activeSectionSpec,
    env.theme,
    hiddenNodeIds,
    highlightedNodeIds,
    layoutMode,
    pitch,
    shadingMode,
    soloGhostContext,
    soloNodeIds,
    xrayJoints,
    yaw,
    zoom,
  ]);

  useEffect(() => {
    if (!snapshot.hasScene || loading || permissionBlocked || errorMessage) {
      return;
    }
    const mountEl = canvasMountRef.current;
    const hostEl = viewportHostRef.current;
    if (!mountEl || !hostEl) return;

    singletonStudio.attachCanvasContainer(mountEl);
    const syncSize = () => {
      const rect = hostEl.getBoundingClientRect();
      const w = Math.max(240, Math.round(rect.width || 800));
      const h = Math.max(180, Math.round(rect.height || 520));
      setViewportSize((prev) =>
        prev.w === w && prev.h === h ? prev : { w, h }
      );
      singletonStudio.resizeViewport(w, h);
    };
    syncSize();

    const ro = new ResizeObserver(() => {
      syncSize();
    });
    ro.observe(hostEl);
    return () => {
      ro.disconnect();
    };
  }, [errorMessage, layoutMode, loading, permissionBlocked, snapshot.hasScene]);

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

  const openPathInStudio = useCallback(
    async (targetPath: string) => {
      clearLocalVibeSelection(true);
      setPendingTargetPath(targetPath);
      setLoading(true);
      setPermissionBlocked(false);
      setErrorMessage(null);
      try {
        await singletonStudio.toolOpenGlb({ path: targetPath });
        setLoading(false);
        const snapNow = singletonStudio.getSnapshot();
        setPlaying(snapNow.clips.length > 0);
        setCurrentTime(0);
        setFocusedGroupId(null);
        setFocusedMeshId(null);
        setFocusedJointId(null);
        setHiddenNodeMap({});
        setSoloTarget(null);
        setSectionEnabled(false);
        setSectionAxis("y");
        setSectionOffset(12);
        setSectionFlip(false);
        setExplodeEnabled(false);
        setExplodePercent(42);
      } catch (err) {
        setLoading(false);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [clearLocalVibeSelection]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void openPathInStudio(initialCtx.target.path);
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target?.path, openPathInStudio, refreshRecentList]);

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      setEnv(nextEnv);
    });
    const offVibe = onVibeModeChange((enabled) => {
      vibeModeRef.current = enabled;
      setVibeMode(enabled);
      if (!enabled) {
        activeVibeTargetRef.current = null;
        setActiveVibeTarget(null);
        setDrawingRange(null);
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeTargetRef.current = null;
      setActiveVibeTarget(null);
      setDrawingRange(null);
    });
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        void openPathInStudio(target.path);
      } else {
        clearLocalVibeSelection(true);
        void refreshRecentList();
      }
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
      offOpen();
    };
  }, [clearLocalVibeSelection, openPathInStudio, refreshRecentList]);

  const animDropdownOptions = useMemo<DropdownOption[]>(() => {
    if (snapshot.clips.length === 0) {
      return [
        {
          id: NONE_ANIM_ID,
          label: t("无动画片段", "No Animation Clips"),
          disabled: true,
        },
      ];
    }
    return snapshot.clips.map((c) => ({
      id: c.id,
      label: c.clipName,
    }));
  }, [snapshot.clips, t]);

  const shadingOptions = useMemo<DropdownOption[]>(
    () => [
      { id: "lit", label: t("标准材质", "PBR Lit") },
      { id: "wireframe_overlay", label: t("线框叠加", "Wireframe") },
      { id: "uv_checker", label: t("UV 棋盘格", "UV Checker") },
      { id: "skin_weights", label: t("蒙皮权重", "Skin Weights") },
      { id: "normals_defect", label: t("法线与破面", "Normals & Defects") },
    ],
    [t]
  );

  const speedOptions = useMemo<DropdownOption[]>(
    () => [
      { id: "0.5", label: "0.5x" },
      { id: "1.0", label: "1.0x" },
      { id: "1.5", label: "1.5x" },
      { id: "2.0", label: "2.0x" },
    ],
    []
  );

  const projectedJoints: ProjectedJointOverlay[] = useMemo(() => {
    if (!xrayJoints || !snapshot.hasScene || layoutMode === "quad") {
      return [];
    }
    void currentTime;
    void yaw;
    void pitch;
    void zoom;
    void soloTarget;
    void activeSectionSpec;
    void activeExplodePct;
    void snapshot.revision;
    return singletonStudio.computeProjectedJoints(
      viewportSize.w,
      viewportSize.h
    );
  }, [
    activeExplodePct,
    activeSectionSpec,
    currentTime,
    layoutMode,
    pitch,
    snapshot.hasScene,
    snapshot.revision,
    soloTarget,
    viewportSize.h,
    viewportSize.w,
    xrayJoints,
    yaw,
    zoom,
  ]);

  const handleToggleSection = (next: boolean) => {
    setSectionEnabled(next);
    if (next) {
      setSectionFlip(computeCameraFacingFlip(sectionAxis, yaw, pitch));
    }
  };

  const handleSelectSectionAxis = (ax: "x" | "y" | "z") => {
    setSectionAxis(ax);
    setSectionFlip(computeCameraFacingFlip(ax, yaw, pitch));
  };

  const applyLayoutMode = (mode: ViewportLayoutMode) => {
    setLayoutMode(mode);
  };

  const toggleTreeExpand = (treeId: string) => {
    setCollapsedTreeIds((prev) => ({ ...prev, [treeId]: !prev[treeId] }));
  };

  const toggleNodeHidden = (nodeId: string) => {
    setHiddenNodeMap((prev) => ({ ...prev, [nodeId]: !prev[nodeId] }));
  };

  const toggleSoloTarget = (spec: SoloTargetState) => {
    setSoloTarget((prev) =>
      prev && prev.kind === spec.kind && prev.id === spec.id ? null : spec
    );
  };

  const handleWheelZoom = (e: React.WheelEvent<HTMLElement>) => {
    const rawDelta =
      Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(rawDelta) < 1) return;
    e.preventDefault();
    const delta = Math.max(
      4,
      Math.min(18, Math.round(Math.abs(rawDelta) * 0.13))
    );
    setZoom(rawDelta < 0 ? zoom + delta : zoom - delta);
  };

  const commitMeshGroupVibe = (
    group: SceneTreeGroupNode,
    anchorRect: VibeAnchorRect
  ) => {
    setFocusedGroupId(group.id);
    setFocusedMeshId(null);
    setFocusedJointId(null);
    if (!vibeModeRef.current) return;

    const subIds =
      descendantGroupIdsByRoot.get(group.id) ?? new Set([group.id]);
    const subMeshes = snapshot.meshes.filter(
      (m) => m.groupId && subIds.has(m.groupId)
    );
    const subJoints = snapshot.joints.filter(
      (j) =>
        subIds.has(j.armatureGroupId) ||
        (j.modelGroupId && subIds.has(j.modelGroupId))
    );

    const key = `mesh-group:${group.id}`;
    const nextTarget: ActiveVibeTarget = {
      key,
      kind: "mesh-part",
      nodeId: group.id,
    };
    activeVibeTargetRef.current = nextTarget;
    setActiveVibeTarget(nextTarget);
    setDrawingRange(null);

    const summary = `[${group.badge}] ${group.name} (${subMeshes.length} ${t("部件", "meshes")}${
      subJoints.length > 0 ? ` · ${subJoints.length} ${t("骨骼", "bones")}` : ""
    })`;

    void invoke("OpenVibeComment", {
      kind: "mesh-part",
      ...(snapshot.activePath ? { source_path: snapshot.activePath } : {}),
      target_summary: summary,
      anchor_rect: anchorRect,
      metadata: {
        node_type: "group",
        node_name: group.name,
        node_path: group.nodePath,
        ...(group.operator ? { operator: group.operator } : {}),
      },
    }).catch(() => undefined);
  };

  const commitMeshPartVibe = (
    mesh: SceneTreeMeshNode,
    anchorRect: VibeAnchorRect,
    hitPoint?: [number, number, number]
  ) => {
    setFocusedGroupId(null);
    setFocusedJointId(null);
    setFocusedMeshId(mesh.id);
    if (!vibeModeRef.current) return;

    const key = `mesh:${mesh.id}`;
    const nextTarget: ActiveVibeTarget = {
      key,
      kind: "mesh-part",
      nodeId: mesh.id,
    };
    activeVibeTargetRef.current = nextTarget;
    setActiveVibeTarget(nextTarget);
    setDrawingRange(null);

    const summary = `${mesh.name} · ${mesh.operator} (${mesh.dimensionsLabel} · ${mesh.trianglesLabel})`;
    void invoke("OpenVibeComment", {
      kind: "mesh-part",
      ...(snapshot.activePath ? { source_path: snapshot.activePath } : {}),
      target_summary: summary,
      anchor_rect: anchorRect,
      metadata: {
        node_type: "mesh",
        node_name: mesh.name,
        node_path: mesh.nodePath,
        operator: mesh.operator,
        ...(hitPoint ? { point: hitPoint } : {}),
      },
    }).catch(() => undefined);
  };

  const commitRigJointVibe = (
    joint: SceneTreeJointNode,
    anchorRect: VibeAnchorRect
  ) => {
    if (!xrayJoints) setXrayJoints(true);
    setFocusedGroupId(null);
    setFocusedMeshId(null);
    setFocusedJointId(joint.id);
    if (!vibeModeRef.current) return;

    const frame = Math.round(currentTime * timelineFps);
    const key = `rig-joint:${joint.id}`;
    const nextTarget: ActiveVibeTarget = {
      key,
      kind: "rig-joint",
      nodeId: joint.id,
    };
    activeVibeTargetRef.current = nextTarget;
    setActiveVibeTarget(nextTarget);
    setDrawingRange(null);

    const summary = `${joint.name} · ${joint.axisConstraint} · F${frame}`;
    void invoke("OpenVibeComment", {
      kind: "rig-joint",
      ...(snapshot.activePath ? { source_path: snapshot.activePath } : {}),
      target_summary: summary,
      anchor_rect: anchorRect,
      metadata: {
        joint_name: joint.name,
        parent_joint: joint.parentName,
        frame,
      },
    }).catch(() => undefined);
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    beginOrbitDrag(e, {
      startYaw: yaw,
      startPitch: pitch,
      movedRef: movedDuringOrbitRef,
      onOrbitChange: (ny, np) => {
        setYaw(ny);
        setPitch(np);
      },
    });
  };

  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (movedDuringOrbitRef.current) return;
    const hit = singletonStudio.pickViewportMeshAtClientPoint(
      e.clientX,
      e.clientY
    );
    if (hit) {
      commitMeshPartVibe(
        hit.meshNode,
        clampAnchorRect(e.clientX - 14, e.clientY - 14, 28, 28),
        hit.point
      );
    } else {
      setFocusedGroupId(null);
      setFocusedMeshId(null);
      setFocusedJointId(null);
      if (vibeModeRef.current) {
        clearLocalVibeSelection(true);
      }
    }
  };

  const activeAnimRange: VibeTimeRange | null =
    drawingRange ??
    (activeVibeTarget?.kind === "anim-range"
      ? (activeVibeTarget.timeRange ?? null)
      : null);

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || timelineDurationSec <= 0 || !trackRef.current) return;
    const trackEl = trackRef.current;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 4) return;

    const clientXToSec = (cx: number) => {
      const ratio = Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
      return ratio * timelineDurationSec;
    };

    const startSec0 = clientXToSec(e.clientX);
    setPlaying(false);

    if (!vibeModeRef.current) {
      setCurrentTime(startSec0);
      beginWindowPointerDrag(e, {
        onMove: (ev) => {
          setCurrentTime(clientXToSec(ev.clientX));
        },
      });
      return;
    }

    let latestEndSec = startSec0;
    let dragged = false;
    const startX = e.clientX;

    beginWindowPointerDrag(e, {
      onMove: (ev) => {
        if (!dragged && Math.abs(ev.clientX - startX) >= 4) {
          dragged = true;
          if (activeVibeTargetRef.current) {
            void invoke("CloseVibeComment").catch(() => undefined);
          }
        }
        latestEndSec = clientXToSec(ev.clientX);
        if (dragged) {
          const s = Math.min(startSec0, latestEndSec);
          const end = Math.max(startSec0, latestEndSec);
          setDrawingRange({ startSec: s, endSec: end });
          setCurrentTime(latestEndSec);
        }
      },
      onEnd: () => {
        const s = Math.min(startSec0, latestEndSec);
        const end = Math.max(startSec0, latestEndSec);
        if (!dragged || end - s < 0.08) {
          setDrawingRange(null);
          setCurrentTime(latestEndSec);
          return;
        }
        const range: VibeTimeRange = { startSec: s, endSec: end };
        setDrawingRange(null);
        setFocusedGroupId(null);
        setFocusedMeshId(null);
        setFocusedJointId(null);

        const fStart = Math.round(s * timelineFps);
        const fEnd = Math.round(end * timelineFps);
        const clipName = activeClip ? activeClip.clipName : NONE_ANIM_ID;

        const key = `anim-range:${selectedAnimId}:${fStart}-${fEnd}`;
        const nextTarget: ActiveVibeTarget = {
          key,
          kind: "anim-range",
          timeRange: range,
        };
        activeVibeTargetRef.current = nextTarget;
        setActiveVibeTarget(nextTarget);

        const freshRect = trackEl.getBoundingClientRect();
        const leftPx =
          freshRect.left + (s / timelineDurationSec) * freshRect.width;
        const widthPx = Math.max(
          20,
          ((end - s) / timelineDurationSec) * freshRect.width
        );

        void invoke("OpenVibeComment", {
          kind: "anim-range",
          ...(snapshot.activePath ? { source_path: snapshot.activePath } : {}),
          target_summary: `${clipName} · F${fStart}~F${fEnd} (${s.toFixed(2)}s ~ ${end.toFixed(2)}s)`,
          anchor_rect: clampAnchorRect(
            leftPx,
            freshRect.top,
            widthPx,
            freshRect.height
          ),
          metadata: {
            clip_name: clipName,
            start_frame: fStart,
            end_frame: fEnd,
            start_sec: Number(s.toFixed(3)),
            end_sec: Number(end.toFixed(3)),
          },
        }).catch(() => undefined);
      },
    });
  };

  const activeHighlightedSubgroups = useMemo(() => {
    const out = new Set<string>();
    for (const g of snapshot.groups) {
      const selectedOrFocused =
        activeVibeTarget?.key === `mesh-group:${g.id}` ||
        focusedGroupId === g.id;
      if (selectedOrFocused) {
        for (const sub of descendantGroupIdsByRoot.get(g.id) ?? [g.id]) {
          out.add(sub);
        }
      }
    }
    return out;
  }, [
    activeVibeTarget?.key,
    descendantGroupIdsByRoot,
    focusedGroupId,
    snapshot.groups,
  ]);

  const renderTreeRowActions = (spec: SoloTargetState) => {
    const isHidden = Boolean(hiddenNodeMap[spec.id]);
    const isSoloActive =
      soloTarget?.kind === spec.kind && soloTarget?.id === spec.id;
    const soloLabel = isSoloActive
      ? t(`退出独显 ${spec.label}`, `Exit Solo ${spec.label}`)
      : t(`独显观察 ${spec.label}`, `Solo ${spec.label}`);
    const hideLabel = isHidden
      ? t(`显示 ${spec.label}`, `Show ${spec.label}`)
      : t(`隐藏 ${spec.label}`, `Hide ${spec.label}`);
    const btnBase: React.CSSProperties = {
      width: 19,
      height: 19,
      padding: 0,
      border: "none",
      borderRadius: 5,
      background: "transparent",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      cursor: "pointer",
      flexShrink: 0,
    };

    return (
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 1,
        }}
      >
        <button
          type="button"
          title={soloLabel}
          aria-label={soloLabel}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (isHidden) {
              setHiddenNodeMap((prev) => ({ ...prev, [spec.id]: false }));
            }
            toggleSoloTarget(spec);
          }}
          style={{
            ...btnBase,
            color: isSoloActive ? theme.accentCoral : theme.textMuted,
            background: isSoloActive ? theme.dangerSoftBg : "transparent",
          }}
        >
          <Crosshair
            size={12}
            weight={isSoloActive ? "bold" : "regular"}
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          title={hideLabel}
          aria-label={hideLabel}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (!isHidden && isSoloActive) {
              setSoloTarget(null);
            }
            toggleNodeHidden(spec.id);
          }}
          style={{
            ...btnBase,
            color: isHidden ? theme.accentCoral : theme.textMuted,
          }}
        >
          {isHidden ? (
            <EyeSlash size={12} weight="bold" aria-hidden="true" />
          ) : (
            <Eye size={12} weight="regular" aria-hidden="true" />
          )}
        </button>
      </span>
    );
  };

  const renderJointSubtree = (
    armatureId: string,
    parentJointId: string | null,
    depth: number
  ): React.ReactNode => {
    const children = snapshot.joints.filter(
      (j) => j.armatureGroupId === armatureId && j.parentId === parentJointId
    );
    return children.map((joint) => {
      const subJoints = snapshot.joints.filter(
        (cj) => cj.armatureGroupId === armatureId && cj.parentId === joint.id
      );
      const attachedMeshes = snapshot.meshes.filter(
        (m) => m.parentBoneName === joint.name
      );
      const hasChildren = subJoints.length > 0 || attachedMeshes.length > 0;
      const expanded = !collapsedTreeIds[`joint:${joint.id}`];
      const jSelected = activeVibeTarget?.key === `rig-joint:${joint.id}`;
      const jFocused =
        focusedJointId === joint.id ||
        activeHighlightedSubgroups.has(joint.armatureGroupId);

      return (
        <React.Fragment key={joint.id}>
          <SidebarTreeRow
            depth={depth}
            hasChildren={hasChildren}
            expanded={expanded}
            toggleExpandLabel={
              expanded
                ? t(`收起 ${joint.name}`, `Collapse ${joint.name}`)
                : t(`展开 ${joint.name}`, `Expand ${joint.name}`)
            }
            onToggleExpand={() => toggleTreeExpand(`joint:${joint.id}`)}
            icon={
              <Bone
                size={12.5}
                weight="duotone"
                aria-hidden="true"
                color={jSelected ? theme.accentCoral : joint.heatColor}
              />
            }
            label={joint.name}
            tag="Bone"
            selected={jSelected}
            focused={jFocused}
            dataAttrs={{ "data-rig-joint-row": joint.id }}
            onClick={(e) => {
              e.stopPropagation();
              commitRigJointVibe(
                joint,
                anchorRectFromElement(e.currentTarget, e.clientX, e.clientY)
              );
            }}
          />
          {expanded && (
            <>
              {attachedMeshes.map((mesh) => {
                const mSelected = activeVibeTarget?.key === `mesh:${mesh.id}`;
                const mFocused = focusedMeshId === mesh.id;
                const mHidden = Boolean(hiddenNodeMap[mesh.id]);
                return (
                  <SidebarTreeRow
                    key={mesh.id}
                    depth={depth + 1}
                    dotColor={mesh.colorHex}
                    label={mesh.name}
                    tag="Socket"
                    dimmed={mHidden}
                    rightSlot={renderTreeRowActions({
                      kind: "mesh",
                      id: mesh.id,
                      label: mesh.name,
                    })}
                    selected={mSelected}
                    focused={mFocused}
                    dataAttrs={{ "data-mesh-part-row": mesh.id }}
                    onClick={(e) => {
                      e.stopPropagation();
                      const proj = singletonStudio.projectNodeScreenPoint(
                        mesh.id
                      );
                      const rect = proj
                        ? clampAnchorRect(proj.x - 14, proj.y - 14, 28, 28)
                        : anchorRectFromElement(
                            e.currentTarget,
                            e.clientX,
                            e.clientY
                          );
                      commitMeshPartVibe(mesh, rect);
                    }}
                  />
                );
              })}
              {renderJointSubtree(armatureId, joint.id, depth + 1)}
            </>
          )}
        </React.Fragment>
      );
    });
  };

  const renderGroupSubtree = (
    parentGroupId: string | null,
    depth: number
  ): React.ReactNode => {
    const groups = snapshot.groups.filter(
      (g) => g.parentGroupId === parentGroupId
    );
    return groups.map((group) => {
      const childGroups = snapshot.groups.filter(
        (cg) => cg.parentGroupId === group.id
      );
      const directMeshes = snapshot.meshes.filter(
        (m) => m.groupId === group.id && !m.parentBoneName
      );
      const rootJoints = snapshot.joints.filter(
        (j) => j.armatureGroupId === group.id && j.parentId === null
      );
      const hasChildren =
        childGroups.length > 0 ||
        directMeshes.length > 0 ||
        rootJoints.length > 0;
      const expanded = !collapsedTreeIds[`grp:${group.id}`];
      const gSelected = activeVibeTarget?.key === `mesh-group:${group.id}`;
      const gFocused = focusedGroupId === group.id;
      const gHidden = Boolean(hiddenNodeMap[group.id]);

      return (
        <React.Fragment key={group.id}>
          <SidebarTreeRow
            depth={depth}
            hasChildren={hasChildren}
            expanded={expanded}
            toggleExpandLabel={
              expanded
                ? t(`收起 ${group.name}`, `Collapse ${group.name}`)
                : t(`展开 ${group.name}`, `Expand ${group.name}`)
            }
            onToggleExpand={() => toggleTreeExpand(`grp:${group.id}`)}
            icon={
              group.badge === "Armature" ? (
                <Bone
                  size={13}
                  weight="fill"
                  aria-hidden="true"
                  color={gSelected ? theme.accentCoral : group.accent}
                />
              ) : group.badge === "Model" ? (
                <Cube
                  size={13}
                  weight="duotone"
                  aria-hidden="true"
                  color={gSelected ? theme.accentCoral : group.accent}
                />
              ) : (
                <FolderSimple
                  size={13}
                  weight="duotone"
                  aria-hidden="true"
                  color={gSelected ? theme.accentCoral : group.accent}
                />
              )
            }
            label={group.name}
            tag={
              group.badge === "Armature" || group.badge === "Socket"
                ? group.badge
                : undefined
            }
            dimmed={gHidden}
            rightSlot={
              group.badge !== "Armature" && group.badge !== "Socket"
                ? renderTreeRowActions({
                    kind: "group",
                    id: group.id,
                    label: group.name,
                  })
                : undefined
            }
            selected={gSelected}
            focused={gFocused}
            dataAttrs={{ "data-model-group-row": group.id }}
            onClick={(e) => {
              e.stopPropagation();
              commitMeshGroupVibe(
                group,
                anchorRectFromElement(e.currentTarget, e.clientX, e.clientY)
              );
            }}
          />
          {expanded && (
            <>
              {directMeshes.map((mesh) => {
                const mSelected = activeVibeTarget?.key === `mesh:${mesh.id}`;
                const mFocused =
                  focusedMeshId === mesh.id ||
                  (mesh.groupId !== null &&
                    activeHighlightedSubgroups.has(mesh.groupId));
                const mHidden = Boolean(hiddenNodeMap[mesh.id]) || gHidden;
                return (
                  <SidebarTreeRow
                    key={mesh.id}
                    depth={depth + 1}
                    dotColor={mesh.colorHex}
                    label={mesh.name}
                    dimmed={mHidden}
                    rightSlot={renderTreeRowActions({
                      kind: "mesh",
                      id: mesh.id,
                      label: mesh.name,
                    })}
                    selected={mSelected}
                    focused={mFocused}
                    dataAttrs={{ "data-mesh-part-row": mesh.id }}
                    onClick={(e) => {
                      e.stopPropagation();
                      const proj = singletonStudio.projectNodeScreenPoint(
                        mesh.id
                      );
                      const rect = proj
                        ? clampAnchorRect(proj.x - 14, proj.y - 14, 28, 28)
                        : anchorRectFromElement(
                            e.currentTarget,
                            e.clientX,
                            e.clientY
                          );
                      commitMeshPartVibe(mesh, rect);
                    }}
                  />
                );
              })}
              {renderGroupSubtree(group.id, depth + 1)}
              {renderJointSubtree(group.id, null, depth + 1)}
            </>
          )}
        </React.Fragment>
      );
    });
  };

  const rootExpanded = !collapsedTreeIds["__scene_root__"];
  const selectedJoint = useMemo(
    () =>
      snapshot.joints.find(
        (j) =>
          j.id === focusedJointId ||
          activeVibeTarget?.key === `rig-joint:${j.id}`
      ),
    [activeVibeTarget?.key, focusedJointId, snapshot.joints]
  );
  const selectedMesh = useMemo(
    () =>
      snapshot.meshes.find(
        (m) =>
          m.id === focusedMeshId || activeVibeTarget?.key === `mesh:${m.id}`
      ),
    [activeVibeTarget?.key, focusedMeshId, snapshot.meshes]
  );
  const selectedGroup = useMemo(
    () =>
      snapshot.groups.find(
        (g) =>
          g.id === focusedGroupId ||
          activeVibeTarget?.key === `mesh-group:${g.id}`
      ),
    [activeVibeTarget?.key, focusedGroupId, snapshot.groups]
  );
  const diag = snapshot.diagnostics;

  const statusBarInfo = useMemo<{
    left: React.ReactNode;
    right: React.ReactNode;
  }>(() => {
    const vibeSuffix = vibeMode
      ? ` · ${t("Vibe 模式已开启", "Vibe Mode Active")}`
      : "";

    if (selectedJoint) {
      return {
        left: (
          <span
            role="status"
            aria-label={t("三维场景状态栏", "3D Scene Status")}
          >
            <span style={{ color: theme.textPrimary, fontWeight: 680 }}>
              {t("骨骼", "Bone")} · {selectedJoint.name}
            </span>
            {" · "}
            {selectedJoint.axisConstraint} · {t("蒙皮覆盖", "Skin")}{" "}
            {selectedJoint.weightCoverage}
            {vibeSuffix}
          </span>
        ),
        right: selectedJoint.parentName
          ? t(
              `父骨骼 ${selectedJoint.parentName}`,
              `Parent ${selectedJoint.parentName}`
            )
          : t("根骨骼", "Root Bone"),
      };
    }

    if (selectedMesh) {
      return {
        left: (
          <span
            role="status"
            aria-label={t("三维场景状态栏", "3D Scene Status")}
          >
            <span style={{ color: theme.textPrimary, fontWeight: 680 }}>
              {t("部件", "Mesh")} · {selectedMesh.name}
            </span>
            {" · "}
            {selectedMesh.trianglesLabel} · {selectedMesh.dimensionsLabel}
            {vibeSuffix}
          </span>
        ),
        right: selectedMesh.parentBoneName
          ? t(
              `绑定骨骼 ${selectedMesh.parentBoneName}`,
              `Bone ${selectedMesh.parentBoneName}`
            )
          : selectedMesh.operator,
      };
    }

    if (selectedGroup) {
      const subIds =
        descendantGroupIdsByRoot.get(selectedGroup.id) ??
        new Set([selectedGroup.id]);
      const subMeshes = snapshot.meshes.filter(
        (m) => m.groupId && subIds.has(m.groupId)
      );
      const subJoints = snapshot.joints.filter(
        (j) =>
          subIds.has(j.armatureGroupId) ||
          (j.modelGroupId && subIds.has(j.modelGroupId))
      );
      const subTris = subMeshes.reduce((sum, m) => sum + m.triangles, 0);
      const kindLabel =
        selectedGroup.badge === "Armature"
          ? t("骨架", "Armature")
          : selectedGroup.badge === "Model"
            ? t("总成", "Model")
            : selectedGroup.badge === "Socket"
              ? t("挂点", "Socket")
              : t("分组", "Group");
      return {
        left: (
          <span
            role="status"
            aria-label={t("三维场景状态栏", "3D Scene Status")}
          >
            <span style={{ color: theme.textPrimary, fontWeight: 680 }}>
              {kindLabel} · {selectedGroup.name}
            </span>
            {subMeshes.length > 0
              ? ` · ${subMeshes.length} ${t("部件", "Meshes")} · ${subTris.toLocaleString("en-US")} Tris`
              : subJoints.length > 0
                ? ` · ${subJoints.length} ${t("骨骼", "Bones")}`
                : ""}
            {vibeSuffix}
          </span>
        ),
        right:
          subMeshes.length > 0 && subJoints.length > 0
            ? `${subJoints.length} ${t("骨骼", "Bones")}`
            : diag.isManifold
              ? t("水密流形已校验", "Watertight manifold")
              : t(
                  `${diag.openEdgeTotal} 处开放破边`,
                  `${diag.openEdgeTotal} open edges`
                ),
      };
    }

    if (activeAnimRange && activeClip) {
      const fStart = Math.round(activeAnimRange.startSec * timelineFps);
      const fEnd = Math.round(activeAnimRange.endSec * timelineFps);
      return {
        left: (
          <span
            role="status"
            aria-label={t("三维场景状态栏", "3D Scene Status")}
          >
            <span style={{ color: theme.textPrimary, fontWeight: 680 }}>
              {t("动作区间", "Clip Range")} · {activeClip.clipName}
            </span>
            {` · F${fStart}~F${fEnd} (${activeAnimRange.startSec.toFixed(2)}s ~ ${activeAnimRange.endSec.toFixed(2)}s)`}
            {vibeSuffix}
          </span>
        ),
        right: `${timelineFps} FPS`,
      };
    }

    return {
      left: (
        <span role="status" aria-label={t("三维场景状态栏", "3D Scene Status")}>
          {snapshot.fileName} · glTF 2.0 (.glb) · {diag.totalTrianglesLabel} ·{" "}
          {diag.boundingBoxLabel}
          {vibeSuffix}
        </span>
      ),
      right: `${diag.meshCount} ${t("部件", "Meshes")}${
        diag.boneCount > 0 ? ` · ${diag.boneCount} ${t("骨骼", "Bones")}` : ""
      } · ${t("自动热重载", "Auto Hot-Reload")}`,
    };
  }, [
    activeAnimRange,
    activeClip,
    descendantGroupIdsByRoot,
    diag.boneCount,
    diag.boundingBoxLabel,
    diag.isManifold,
    diag.meshCount,
    diag.openEdgeTotal,
    diag.totalTrianglesLabel,
    selectedGroup,
    selectedJoint,
    selectedMesh,
    snapshot.fileName,
    snapshot.joints,
    snapshot.meshes,
    t,
    theme.textPrimary,
    timelineFps,
    vibeMode,
  ]);

  const renderViewportOverlays = () => {
    const showNormalsLegend = shadingMode === "normals_defect";
    if (
      !soloTarget &&
      !sectionEnabled &&
      !explodeEnabled &&
      !showNormalsLegend
    ) {
      return null;
    }

    const closeBtnStyle: React.CSSProperties = {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      width: 20,
      height: 20,
      padding: 0,
      borderRadius: 6,
      border: "none",
      background: "transparent",
      color: theme.textMuted,
      cursor: "pointer",
    };

    return (
      <div
        style={{
          position: "absolute",
          top: 10,
          left: 12,
          zIndex: 6,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 6,
          pointerEvents: "none",
        }}
      >
        {soloTarget && (
          <div
            role="region"
            aria-label={t("独显观察状态栏", "Solo Observation Banner")}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ pointerEvents: "auto", display: "inline-flex" }}
          >
            <SurfaceBox
              token={theme.popoverSurface}
              radius={10}
              innerStyle={{
                padding: "5px 9px 5px 11px",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 660,
                  color: theme.textSecondary,
                }}
              >
                <Crosshair size={13} weight="bold" aria-hidden="true" />
                {t("独显", "Solo")}
                <span style={{ color: theme.textPrimary, fontWeight: 720 }}>
                  {soloTarget.label}
                </span>
              </span>
              <button
                type="button"
                aria-label={t(
                  "切换非独显部件参照模式",
                  "Toggle Solo Context Mode"
                )}
                onClick={() => setSoloGhostContext((v) => !v)}
                style={{
                  padding: "2px 8px",
                  borderRadius: 6,
                  border: "none",
                  background: theme.tabRail.fill,
                  color: theme.textSecondary,
                  fontSize: 12,
                  fontWeight: 640,
                  cursor: "pointer",
                }}
              >
                {soloGhostContext
                  ? t("幽灵参照", "Ghost")
                  : t("隐藏其余", "Hidden")}
              </button>
              <button
                type="button"
                title={t("退出独显观察", "Exit Solo")}
                aria-label={t("退出独显观察", "Exit Solo")}
                onClick={() => setSoloTarget(null)}
                style={closeBtnStyle}
              >
                <X size={12} weight="bold" aria-hidden="true" />
              </button>
            </SurfaceBox>
          </div>
        )}

        {sectionEnabled && (
          <div
            role="region"
            aria-label={t("剖切控制栏", "Section Cut Controls")}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ pointerEvents: "auto", display: "inline-flex" }}
          >
            <SurfaceBox
              token={theme.popoverSurface}
              radius={10}
              innerStyle={{
                padding: "5px 9px 5px 11px",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 660,
                  color: theme.textSecondary,
                }}
              >
                <Scissors size={13} weight="regular" aria-hidden="true" />
                {t("剖切", "Section")}
              </span>

              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 2,
                  padding: 2,
                  borderRadius: 6.5,
                  background: theme.tabRail.fill,
                }}
              >
                {(["x", "y", "z"] as const).map((ax) => {
                  const active = sectionAxis === ax;
                  return (
                    <button
                      key={ax}
                      type="button"
                      aria-label={t(
                        `剖切轴 ${ax.toUpperCase()}`,
                        `Section Axis ${ax.toUpperCase()}`
                      )}
                      aria-pressed={active}
                      onClick={() => handleSelectSectionAxis(ax)}
                      style={{
                        padding: "1px 7px",
                        borderRadius: 5,
                        border: "none",
                        background: active
                          ? theme.tabActive.fill
                          : "transparent",
                        color: active ? theme.textPrimary : theme.textMuted,
                        fontSize: 12,
                        fontWeight: active ? 740 : 620,
                        cursor: "pointer",
                        textTransform: "uppercase",
                      }}
                    >
                      {ax}
                    </button>
                  );
                })}
              </span>

              <Slider
                size="sm"
                tone="neutral"
                ariaLabel={t("剖切位置偏移", "Section Offset")}
                value={sectionOffset}
                min={-48}
                max={48}
                step={2}
                onChange={setSectionOffset}
                width={88}
              />

              <span
                style={{
                  minWidth: 34,
                  fontFamily: "var(--crabui-font-mono)",
                  fontSize: 12,
                  color: theme.textSecondary,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {sectionOffset > 0 ? `+${sectionOffset}` : sectionOffset}%
              </span>

              <button
                type="button"
                aria-label={t("翻转剖切方向", "Flip Section")}
                aria-pressed={sectionFlip}
                onClick={() => setSectionFlip((v) => !v)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  padding: "2px 7px",
                  borderRadius: 6,
                  border: "none",
                  background: sectionFlip ? theme.tabRail.fill : "transparent",
                  color: sectionFlip ? theme.textPrimary : theme.textSecondary,
                  fontSize: 12,
                  fontWeight: sectionFlip ? 700 : 620,
                  cursor: "pointer",
                }}
              >
                <ArrowsLeftRight size={12} weight="regular" aria-hidden="true" />
                {t("翻转", "Flip")}
              </button>

              <button
                type="button"
                title={t("关闭剖切", "Close Section")}
                aria-label={t("关闭剖切", "Close Section")}
                onClick={() => setSectionEnabled(false)}
                style={closeBtnStyle}
              >
                <X size={12} weight="bold" aria-hidden="true" />
              </button>
            </SurfaceBox>
          </div>
        )}

        {explodeEnabled && (
          <div
            role="region"
            aria-label={t("爆炸拆解控制栏", "Explode Controls")}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ pointerEvents: "auto", display: "inline-flex" }}
          >
            <SurfaceBox
              token={theme.popoverSurface}
              radius={10}
              innerStyle={{
                padding: "5px 9px 5px 11px",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 660,
                  color: theme.textSecondary,
                }}
              >
                <ArrowsOut size={13} weight="regular" aria-hidden="true" />
                {t("爆炸", "Explode")}
              </span>

              <Slider
                size="sm"
                tone="neutral"
                ariaLabel={t("爆炸拆解幅度", "Explode Factor")}
                value={explodePercent}
                min={10}
                max={100}
                step={5}
                onChange={setExplodePercent}
                width={92}
              />

              <span
                style={{
                  minWidth: 32,
                  fontFamily: "var(--crabui-font-mono)",
                  fontSize: 12,
                  color: theme.textSecondary,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {explodePercent}%
              </span>

              <button
                type="button"
                title={t("关闭爆炸拆解", "Close Explode")}
                aria-label={t("关闭爆炸拆解", "Close Explode")}
                onClick={() => setExplodeEnabled(false)}
                style={closeBtnStyle}
              >
                <X size={12} weight="bold" aria-hidden="true" />
              </button>
            </SurfaceBox>
          </div>
        )}

        {showNormalsLegend && (
          <div
            role="region"
            aria-label={t("法线与破面图例", "Normals & Defects Legend")}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ pointerEvents: "auto", display: "inline-flex" }}
          >
            <SurfaceBox
              token={theme.popoverSurface}
              radius={10}
              innerStyle={{
                padding: "5px 11px",
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                fontSize: 12,
                color: theme.textSecondary,
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 640,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 99,
                    background:
                      "linear-gradient(135deg, #FF5C5C 0%, #34D399 52%, #38BDF8 100%)",
                  }}
                />
                {t("RGB 正向法线", "RGB Front")}
              </span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 640,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 2,
                    background: "#FF1E8E",
                  }}
                />
                {t("品红反面", "Backface")}
              </span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontWeight: 640,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 11,
                    height: 0,
                    borderTop: "2px dashed #FACC15",
                  }}
                />
                {t("破边切口", "Open Edge")}
              </span>
            </SurfaceBox>
          </div>
        )}
      </div>
    );
  };

  const viewportBg = theme.isDarkText ? "#EEF1F7" : "#11141C";

  return (
    <ThemeContext.Provider value={theme}>
      <div
        style={{
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: theme.windowInnerSheet.fill,
        }}
      >
        {permissionBlocked ? (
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
                    fontSize: 14,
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
                    `无法读取 "${pendingTargetPath ?? ""}"。请在「设置 -> 应用管理 -> 3D 模型」中开启对应目录权限后重试。`,
                    `Cannot read "${pendingTargetPath ?? ""}". Enable directory access under Settings -> Apps -> 3D Model and retry.`
                  )}
                </div>
                {pendingTargetPath && (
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
                    onClick={() => void openPathInStudio(pendingTargetPath)}
                  >
                    {t("重试读取", "Retry")}
                  </Button>
                )}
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
                fontSize: 13,
              }}
            >
              <span>
                {t("3D 模型加载失败：", "Failed to load .glb model: ")}
                {errorMessage}
              </span>
              {pendingTargetPath && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void openPathInStudio(pendingTargetPath)}
                >
                  {t("重新加载", "Reload")}
                </Button>
              )}
            </div>
          </ArtifactFrame>
        ) : !snapshot.hasScene && !loading ? (
          <ArtifactWelcomeView
            appId="model-3d"
            embedded
            records={recentRecords}
            locale={env.locale}
            onOpenRecord={(path) => {
              void openPathInStudio(path);
            }}
          />
        ) : (
          <ArtifactFrame embedded>
            <ArtifactToolbar
              left={
                <>
                  <SidebarToggleButton
                    collapsed={sidebarCollapsed}
                    label={
                      sidebarCollapsed
                        ? t("展开场景节点树", "Expand Scene Tree")
                        : t("收起场景节点树", "Collapse Scene Tree")
                    }
                    onToggle={() => setSidebarCollapsed((v) => !v)}
                  />
                  <SegmentedTabs
                    ariaLabel={t("视图布局", "Viewport Layout")}
                    value={layoutMode}
                    onChange={applyLayoutMode}
                    options={[
                      { id: "orbit", label: t("透视视图", "Perspective") },
                      { id: "ortho", label: t("正交视图", "Orthographic") },
                      { id: "quad", label: t("四视图", "Quad View") },
                    ]}
                  />
                </>
              }
              right={
                <>
                  <Dropdown
                    size="sm"
                    align="right"
                    width={142}
                    highlightSelected
                    ariaLabel={t("渲染着色模式", "Shading Mode")}
                    options={shadingOptions}
                    value={shadingMode}
                    onSelect={(next) =>
                      setShadingMode(next as ViewportShadingMode)
                    }
                  />
                  <Switch
                    size="sm"
                    aria-label={t("剖切", "Section")}
                    label={t("剖切", "Section")}
                    checked={sectionEnabled}
                    onChange={handleToggleSection}
                  />
                  <Switch
                    size="sm"
                    aria-label={t("爆炸", "Explode")}
                    label={t("爆炸", "Explode")}
                    checked={explodeEnabled}
                    onChange={setExplodeEnabled}
                  />
                  <Switch
                    size="sm"
                    aria-label={t("骨骼透视", "X-Ray")}
                    label={t("骨骼透视", "X-Ray")}
                    checked={xrayJoints}
                    onChange={setXrayJoints}
                  />
                </>
              }
            />

            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
              <ArtifactSidebar
                collapsed={sidebarCollapsed}
                embedded
                width={216}
                gap={2}
                scrollableX
                treeLabel={t("三维场景节点树", "3D Scene Graph Tree")}
                onWheel={stopWheelIfScrollable}
              >
                <SidebarTreeRow
                  depth={0}
                  hasChildren
                  expanded={rootExpanded}
                  toggleExpandLabel={
                    rootExpanded
                      ? t(
                          `收起 ${snapshot.rootLabel}`,
                          `Collapse ${snapshot.rootLabel}`
                        )
                      : t(
                          `展开 ${snapshot.rootLabel}`,
                          `Expand ${snapshot.rootLabel}`
                        )
                  }
                  onToggleExpand={() => toggleTreeExpand("__scene_root__")}
                  icon={
                    <TreeStructure
                      size={13}
                      weight="bold"
                      aria-hidden="true"
                      color={theme.textSecondary}
                    />
                  }
                  label={snapshot.rootLabel}
                  focused={!selectedJoint && !selectedMesh && !selectedGroup}
                  onClick={() => {
                    setFocusedGroupId(null);
                    setFocusedMeshId(null);
                    setFocusedJointId(null);
                    if (vibeModeRef.current) {
                      clearLocalVibeSelection(true);
                    }
                  }}
                />
                {rootExpanded && renderGroupSubtree(null, 1)}
              </ArtifactSidebar>

              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <div
                  ref={viewportHostRef}
                  role="region"
                  aria-label={t("三维渲染主视口", "3D Viewport Stage")}
                  data-model3d-viewport="true"
                  onPointerDown={handleViewportPointerDown}
                  onClick={handleViewportClick}
                  onWheel={handleWheelZoom}
                  style={{
                    flex: 1,
                    minHeight: 0,
                    position: "relative",
                    background: viewportBg,
                    overflow: "hidden",
                    cursor: vibeMode ? "crosshair" : "grab",
                    userSelect: "none",
                  }}
                >
                  {loading ? (
                    <div
                      role="status"
                      style={{
                        width: "100%",
                        height: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 12.5,
                        color: theme.textMuted,
                      }}
                    >
                      {t("正在装载三维资产...", "Loading 3D asset...")}
                    </div>
                  ) : (
                    <>
                      <div
                        ref={canvasMountRef}
                        style={{
                          position: "absolute",
                          inset: 0,
                        }}
                      />

                      {renderViewportOverlays()}

                      {xrayJoints &&
                        layoutMode !== "quad" &&
                        projectedJoints.length > 0 && (
                          <svg
                            width={viewportSize.w}
                            height={viewportSize.h}
                            viewBox={`0 0 ${viewportSize.w} ${viewportSize.h}`}
                            style={{
                              position: "absolute",
                              inset: 0,
                              pointerEvents: "none",
                              zIndex: 3,
                            }}
                          >
                            {projectedJoints.map((pj) =>
                              pj.visible &&
                              pj.parentSx !== undefined &&
                              pj.parentSy !== undefined ? (
                                <line
                                  key={`bone-line-${pj.joint.id}`}
                                  x1={pj.parentSx}
                                  y1={pj.parentSy}
                                  x2={pj.sx}
                                  y2={pj.sy}
                                  stroke="#38BDF8"
                                  strokeWidth="2.3"
                                  strokeLinecap="round"
                                  aria-hidden="true"
                                />
                              ) : null
                            )}
                            {projectedJoints.map((pj) => {
                              if (!pj.visible) return null;
                              const jSelected =
                                activeVibeTarget?.key ===
                                `rig-joint:${pj.joint.id}`;
                              const jFocused =
                                focusedJointId === pj.joint.id ||
                                activeHighlightedSubgroups.has(
                                  pj.joint.armatureGroupId
                                );
                              return (
                                <circle
                                  key={`joint-dot-${pj.joint.id}`}
                                  role="button"
                                  tabIndex={0}
                                  aria-label={t(
                                    `骨骼关节 ${pj.joint.name}`,
                                    `Rig Joint ${pj.joint.name}`
                                  )}
                                  data-rig-joint={pj.joint.id}
                                  cx={pj.sx}
                                  cy={pj.sy}
                                  r={jSelected ? 7.5 : jFocused ? 6.5 : 5.2}
                                  fill={
                                    jSelected ? "#FF4D2D" : pj.joint.heatColor
                                  }
                                  stroke="#FFFFFF"
                                  strokeWidth="1.8"
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                  }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    commitRigJointVibe(
                                      pj.joint,
                                      anchorRectFromElement(
                                        e.currentTarget,
                                        e.clientX,
                                        e.clientY
                                      )
                                    );
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      commitRigJointVibe(
                                        pj.joint,
                                        anchorRectFromElement(
                                          e.currentTarget,
                                          pj.sx,
                                          pj.sy
                                        )
                                      );
                                    }
                                  }}
                                  style={{
                                    cursor: "pointer",
                                    pointerEvents: "auto",
                                  }}
                                />
                              );
                            })}
                          </svg>
                        )}

                      {layoutMode !== "quad" ? (
                        <ViewCubeGizmo
                          yaw={yaw}
                          pitch={pitch}
                          locale={env.locale}
                          onOrbitChange={(ny, np) => {
                            setYaw(ny);
                            setPitch(np);
                          }}
                          onResetIsometric={() => {
                            setYaw(-0.66);
                            setPitch(0.46);
                            resetZoom();
                            if (sectionEnabled) {
                              setSectionFlip(
                                computeCameraFacingFlip(
                                  sectionAxis,
                                  -0.66,
                                  0.46
                                )
                              );
                            }
                          }}
                        />
                      ) : (
                        <div
                          role="group"
                          aria-label={t("四视图面板网格", "Quad Viewport Grid")}
                          data-model3d-quad-grid="true"
                          style={{
                            position: "absolute",
                            inset: 0,
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr",
                            gridTemplateRows: "1fr 1fr",
                            pointerEvents: "none",
                            zIndex: 4,
                          }}
                        >
                          {[
                            { id: "top", zh: "顶视图", en: "Top" },
                            { id: "front", zh: "前视图", en: "Front" },
                            { id: "right", zh: "右视图", en: "Right" },
                            { id: "persp", zh: "透视视图", en: "Perspective" },
                          ].map((pane, idx) => (
                            <div
                              key={pane.id}
                              role="region"
                              aria-label={t(pane.zh, pane.en)}
                              style={{
                                position: "relative",
                                borderRight:
                                  idx % 2 === 0
                                    ? `1px solid ${theme.divider}`
                                    : "none",
                                borderBottom:
                                  idx < 2
                                    ? `1px solid ${theme.divider}`
                                    : "none",
                              }}
                            >
                              <span
                                style={{
                                  position: "absolute",
                                  top: 8,
                                  right: 10,
                                  fontSize: 12,
                                  fontWeight: 720,
                                  color: theme.textSecondary,
                                }}
                              >
                                {t(pane.zh, pane.en)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div
                  style={{
                    padding: "8px 14px",
                    borderTop: `1px solid ${theme.divider}`,
                    background: theme.windowInnerSheet.fill,
                    display: "flex",
                    alignItems: "center",
                    gap: 9,
                    flexShrink: 0,
                  }}
                >
                  <CircleButton
                    size={25}
                    fill={theme.primaryAction.fill}
                    borderColor={theme.primaryAction.rimStops.mid}
                    disabled={snapshot.clips.length === 0}
                    title={playing ? t("暂停", "Pause") : t("播放", "Play")}
                    aria-label={playing ? t("暂停", "Pause") : t("播放", "Play")}
                    onClick={() => setPlaying((v) => !v)}
                    style={{
                      color: theme.primaryActionText,
                      flexShrink: 0,
                      opacity: snapshot.clips.length === 0 ? 0.45 : 1,
                    }}
                  >
                    {playing ? (
                      <Pause size={11.5} weight="fill" aria-hidden="true" />
                    ) : (
                      <Play size={11.5} weight="fill" aria-hidden="true" />
                    )}
                  </CircleButton>

                  <Dropdown
                    size="sm"
                    placement="top"
                    align="left"
                    width={216}
                    highlightSelected
                    ariaLabel={t("动画片段选择器", "Animation Clip Selector")}
                    disabled={snapshot.clips.length === 0}
                    options={animDropdownOptions}
                    value={selectedAnimId}
                    onSelect={(id) => {
                      singletonStudio.selectAnimation(id);
                      setCurrentTime(0);
                      setDrawingRange(null);
                      if (activeVibeTarget?.kind === "anim-range") {
                        clearLocalVibeSelection(true);
                      }
                    }}
                  />

                  <div
                    ref={trackRef}
                    role="slider"
                    tabIndex={0}
                    aria-label={t(
                      "关键帧动画时间轴",
                      "Keyframe Animation Timeline"
                    )}
                    aria-valuemin={0}
                    aria-valuemax={totalFrames}
                    aria-valuenow={currentFrame}
                    aria-valuetext={`F${currentFrame} / ${totalFrames}`}
                    data-model3d-timeline="true"
                    onPointerDown={handleTimelinePointerDown}
                    onKeyDown={(e) => {
                      if (timelineDurationSec <= 0) return;
                      const stepSec = 1 / timelineFps;
                      if (e.key === "ArrowRight") {
                        e.preventDefault();
                        setPlaying(false);
                        setCurrentTime((cur) =>
                          Math.min(timelineDurationSec, cur + stepSec)
                        );
                      } else if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        setPlaying(false);
                        setCurrentTime((cur) => Math.max(0, cur - stepSec));
                      } else if (e.key === "Home") {
                        e.preventDefault();
                        setPlaying(false);
                        setCurrentTime(0);
                      } else if (e.key === "End") {
                        e.preventDefault();
                        setPlaying(false);
                        setCurrentTime(timelineDurationSec);
                      }
                    }}
                    style={{
                      position: "relative",
                      flex: 1,
                      height: 24,
                      borderRadius: 6,
                      background: theme.inputWell.fill,
                      border: `1px solid ${
                        vibeMode || activeAnimRange
                          ? theme.accentCoral
                          : theme.divider
                      }`,
                      cursor:
                        snapshot.clips.length === 0
                          ? "default"
                          : vibeMode
                            ? "ew-resize"
                            : "pointer",
                      userSelect: "none",
                      overflow: "hidden",
                    }}
                  >
                    {timelineKeyframes.map((kf, idx) => (
                      <div
                        key={idx}
                        aria-hidden="true"
                        style={{
                          position: "absolute",
                          top: 5,
                          bottom: 5,
                          left: `${kf * 100}%`,
                          width: 2,
                          background: theme.isDarkText ? "#94A3B8" : "#64748B",
                          pointerEvents: "none",
                        }}
                      />
                    ))}

                    {activeAnimRange && timelineDurationSec > 0 && (
                      <div
                        role="status"
                        aria-label={t(
                          "当前动画选区区间",
                          "Selected Animation Range"
                        )}
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: `${(activeAnimRange.startSec / timelineDurationSec) * 100}%`,
                          width: `${Math.max(
                            1,
                            ((activeAnimRange.endSec -
                              activeAnimRange.startSec) /
                              timelineDurationSec) *
                              100
                          )}%`,
                          background: "rgba(255, 77, 45, 0.2)",
                          borderLeft: `2px solid ${theme.accentCoral}`,
                          borderRight: `2px solid ${theme.accentCoral}`,
                          pointerEvents: "none",
                        }}
                      />
                    )}

                    <div
                      aria-hidden="true"
                      style={{
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: `${
                          timelineDurationSec > 0
                            ? Math.min(
                                100,
                                (currentTime / timelineDurationSec) * 100
                              )
                            : 0
                        }%`,
                        width: 2,
                        background: theme.accentCoral,
                        pointerEvents: "none",
                      }}
                    />
                  </div>

                  <Dropdown
                    size="sm"
                    placement="top"
                    align="right"
                    width={92}
                    highlightSelected
                    ariaLabel={t("动画播放倍速", "Animation Playback Speed")}
                    disabled={snapshot.clips.length === 0}
                    options={speedOptions}
                    value={speedRate}
                    onSelect={(next) =>
                      setSpeedRate(next as PlaybackSpeedRate)
                    }
                  />

                  <span
                    style={{
                      fontSize: 12,
                      fontFamily: "var(--crabui-font-mono)",
                      color: theme.textSecondary,
                      flexShrink: 0,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    F{currentFrame} / {totalFrames}
                  </span>
                </div>
              </div>
            </div>

            <ArtifactStatusBar
              left={statusBarInfo.left}
              right={statusBarInfo.right}
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
