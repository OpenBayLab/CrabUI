import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  EASE_FLUID_CSS,
  SurfaceBox,
  TASKBAR_HEIGHT,
  TOPBAR_HEIGHT,
  easeFluidOut,
  getStageViewport,
  getUiScaleFactor,
  useTheme,
} from "@crabui/ui";
import { useShellStore } from "../state/shellStore";
import type { WindowBounds } from "../state/windowHelpers";
import { VibeTitlebarControls, WindowControls } from "./WindowControls";
import { WindowHelpDialog } from "./WindowHelpDialog";
import {
  consumeWindowEntrance,
  resolveTaskbarTabStageCenter,
} from "./windowMotion";

interface WindowDragContextValue {
  onTitlebarPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onTitlebarDoubleClick: (e: React.MouseEvent<HTMLElement>) => void;
  isResizeLocked: boolean;
}

const WindowDragContext = createContext<WindowDragContextValue>({
  onTitlebarPointerDown: () => {},
  onTitlebarDoubleClick: () => {},
  isResizeLocked: false,
});

export function useWindowTitlebarDrag(): WindowDragContextValue {
  return useContext(WindowDragContext);
}

type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_HANDLES: Array<{ dir: ResizeDir; style: React.CSSProperties }> = [
  { dir: "n", style: { top: -3, left: 18, right: 18, height: 6, cursor: "ns-resize" } },
  { dir: "s", style: { bottom: -3, left: 18, right: 18, height: 6, cursor: "ns-resize" } },
  { dir: "w", style: { left: -3, top: 18, bottom: 18, width: 6, cursor: "ew-resize" } },
  { dir: "e", style: { right: -3, top: 18, bottom: 18, width: 6, cursor: "ew-resize" } },
  { dir: "nw", style: { top: -3, left: -3, width: 16, height: 16, cursor: "nwse-resize" } },
  { dir: "ne", style: { top: -3, right: -3, width: 16, height: 16, cursor: "nesw-resize" } },
  { dir: "sw", style: { bottom: -3, left: -3, width: 16, height: 16, cursor: "nesw-resize" } },
  { dir: "se", style: { bottom: -3, right: -3, width: 16, height: 16, cursor: "nwse-resize" } },
];

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, input, textarea, select, a, [data-no-drag="true"], [role="button"], [role="tab"]'
    )
  );
}

function rectsClose(a: WindowBounds, b: WindowBounds): boolean {
  return (
    Math.abs(a.x - b.x) < 0.01 &&
    Math.abs(a.y - b.y) < 0.01 &&
    Math.abs(a.width - b.width) < 0.01 &&
    Math.abs(a.height - b.height) < 0.01
  );
}

interface VisualWindowGeometry {
  rect: WindowBounds;
  radius: number;
}

const MIN_WINDOW_WIDTH = 600;
const MIN_WINDOW_HEIGHT = 420;

export function getWindowTitleElementId(winId: string): string {
  return `crabui-win-title-${winId}`;
}

export function AppWindow({
  winId,
  children,
}: {
  winId: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  const {
    uiScale,
    getWindowById,
    agentRightTabs,
    isAgentForcedMaximized,
    focusedWinId,
    draggingWinId,
    setResizingWinId,
    pendingCloseGuardWinId,
    focusWindow,
    updateWindowBounds,
    toggleMaximizeWindow,
    toggleFullscreenWindow,
    getWindowTitle,
    beginHudHoldSession,
  } = useShellStore();

  const win = getWindowById(winId);
  const appId = win?.appId ?? "settings";
  const isFocused = Boolean(
    win &&
      focusedWinId === winId &&
      !win.isMinimized &&
      !win.isHeadless &&
      !win.attachedToAgent
  );
  const isResizeLocked = Boolean(
    win?.isFullscreen || (appId === "agent-chat" && isAgentForcedMaximized)
  );
  const usesStandardWindowFrame = appId !== "agent-chat" && appId !== "settings";
  const isVisibleStandalone = Boolean(
    win &&
      win.isOpen &&
      !win.isMinimized &&
      !win.isHeadless &&
      !win.attachedToAgent
  );

  const rootRef = useRef<HTMLDivElement | null>(null);
  const geomRafRef = useRef<number | null>(null);
  const manualMoveRef = useRef(false);
  const wasVisibleRef = useRef(false);
  const wasFullscreenRef = useRef(false);
  const prevUiScaleRef = useRef(uiScale);

  const stageViewport = getStageViewport();
  const targetRect: WindowBounds = win?.isFullscreen
    ? { x: 0, y: 0, width: stageViewport.vw, height: stageViewport.vh }
    : win?.bounds ?? { x: 80, y: 60, width: 860, height: 580 };
  const targetRadius = win?.isFullscreen ? 0 : theme.radii.windowOuter;

  const liveGeomRef = useRef<VisualWindowGeometry>({
    rect: targetRect,
    radius: targetRadius,
  });
  const [visualGeom, setVisualGeom] = useState<VisualWindowGeometry>(
    liveGeomRef.current
  );
  const [exitingFullscreenZ, setExitingFullscreenZ] = useState(false);

  const cancelGeomRaf = useCallback(() => {
    if (geomRafRef.current !== null) {
      cancelAnimationFrame(geomRafRef.current);
      geomRafRef.current = null;
    }
  }, []);

  const commitGeom = useCallback((next: VisualWindowGeometry) => {
    liveGeomRef.current = next;
    setVisualGeom((prev) =>
      rectsClose(prev.rect, next.rect) &&
      Math.abs(prev.radius - next.radius) < 0.2
        ? prev
        : next
    );
  }, []);

  const startGeomInterpolation = useCallback(
    (
      from: VisualWindowGeometry,
      to: VisualWindowGeometry,
      durationMs: number,
      holdFullscreenZ: boolean
    ) => {
      cancelGeomRaf();
      if (holdFullscreenZ) {
        setExitingFullscreenZ(true);
      }
      commitGeom(from);
      const t0 = performance.now();

      const step = (now: number) => {
        const rawT = Math.min(1, (now - t0) / durationMs);
        const e = easeFluidOut(rawT);
        const nextRect: WindowBounds =
          rawT >= 1
            ? to.rect
            : {
                x: from.rect.x + (to.rect.x - from.rect.x) * e,
                y: from.rect.y + (to.rect.y - from.rect.y) * e,
                width: from.rect.width + (to.rect.width - from.rect.width) * e,
                height:
                  from.rect.height + (to.rect.height - from.rect.height) * e,
              };
        const nextRadius =
          rawT >= 1 ? to.radius : from.radius + (to.radius - from.radius) * e;

        commitGeom({ rect: nextRect, radius: nextRadius });
        if (rawT < 1) {
          geomRafRef.current = requestAnimationFrame(step);
        } else {
          geomRafRef.current = null;
          if (holdFullscreenZ) {
            setExitingFullscreenZ(false);
          }
        }
      };

      geomRafRef.current = requestAnimationFrame(step);
    },
    [cancelGeomRaf, commitGeom]
  );

  useLayoutEffect(() => {
    const scaleChanged = prevUiScaleRef.current !== uiScale;
    prevUiScaleRef.current = uiScale;

    if (!isVisibleStandalone || !win) {
      cancelGeomRaf();
      wasVisibleRef.current = false;
      wasFullscreenRef.current = false;
      setExitingFullscreenZ(false);
      return;
    }

    const toGeom: VisualWindowGeometry = {
      rect: targetRect,
      radius: targetRadius,
    };

    if (!wasVisibleRef.current) {
      wasVisibleRef.current = true;
      wasFullscreenRef.current = win.isFullscreen;
      manualMoveRef.current = false;
      const entrance = consumeWindowEntrance(winId);
      const rootEl = rootRef.current;

      if (entrance?.kind === "detach") {
        startGeomInterpolation(
          { rect: entrance.fromRect, radius: theme.radii.windowInner },
          toGeom,
          255,
          false
        );
        if (rootEl && typeof rootEl.animate === "function") {
          rootEl.animate([{ opacity: 0.78 }, { opacity: 1 }], {
            duration: 165,
            easing: EASE_FLUID_CSS,
          });
        }
        return;
      }

      cancelGeomRaf();
      commitGeom(toGeom);

      if (
        entrance?.kind === "open" &&
        rootEl &&
        typeof rootEl.animate === "function"
      ) {
        rootEl.animate(
          [
            { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.955)" },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          { duration: 220, easing: EASE_FLUID_CSS }
        );
      } else if (
        entrance?.kind === "restore" &&
        rootEl &&
        typeof rootEl.animate === "function"
      ) {
        const tabCenter = resolveTaskbarTabStageCenter(winId);
        const dx = tabCenter.cx - (targetRect.x + targetRect.width * 0.5);
        const dy = tabCenter.cy - (targetRect.y + targetRect.height * 0.5);
        rootEl.animate(
          [
            {
              opacity: 0.08,
              transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.18, 0.14)`,
            },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          { duration: 245, easing: "cubic-bezier(0.2, 1, 0.32, 1)" }
        );
      }
      return;
    }

    const leavingFullscreen = wasFullscreenRef.current && !win.isFullscreen;
    const enteringFullscreen = !wasFullscreenRef.current && win.isFullscreen;
    wasFullscreenRef.current = win.isFullscreen;

    if (manualMoveRef.current || scaleChanged) {
      manualMoveRef.current = false;
      cancelGeomRaf();
      setExitingFullscreenZ(false);
      commitGeom(toGeom);
      return;
    }

    const cur = liveGeomRef.current;
    if (
      rectsClose(cur.rect, toGeom.rect) &&
      Math.abs(cur.radius - toGeom.radius) < 0.25
    ) {
      if (geomRafRef.current === null) {
        commitGeom(toGeom);
      }
      return;
    }

    const duration = leavingFullscreen || enteringFullscreen ? 255 : 240;
    startGeomInterpolation(cur, toGeom, duration, leavingFullscreen);
  }, [
    cancelGeomRaf,
    commitGeom,
    isVisibleStandalone,
    startGeomInterpolation,
    targetRadius,
    targetRect,
    theme.radii.windowInner,
    uiScale,
    win,
    winId,
  ]);

  useEffect(() => cancelGeomRaf, [cancelGeomRaf]);

  const isHelpOpen = Boolean(win?.helpOpen);
  const isDraggingThis = draggingWinId === winId;

  useEffect(() => {
    if (
      !win?.isFullscreen ||
      !win.isOpen ||
      isHelpOpen ||
      isDraggingThis ||
      pendingCloseGuardWinId !== null
    ) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") toggleFullscreenWindow(winId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    isDraggingThis,
    isHelpOpen,
    pendingCloseGuardWinId,
    toggleFullscreenWindow,
    win?.isFullscreen,
    win?.isOpen,
    winId,
  ]);

  const onTitlebarPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!win || e.button !== 0 || isInteractiveTarget(e.target)) return;
      focusWindow(winId);
      if (win.isFullscreen) return;

      const scale0 = getUiScaleFactor();
      const stageX = e.clientX / scale0;
      const stageY = e.clientY / scale0;
      const { vw } = getStageViewport();

      let baseBounds = liveGeomRef.current.rect;
      if (win.snapZone === "max" && !isResizeLocked) {
        const restored = win.restoreBounds;
        const ratio = Math.max(0.15, Math.min(0.85, stageX / vw));
        baseBounds = {
          x: Math.round(stageX - restored.width * ratio),
          y: Math.max(TOPBAR_HEIGHT + 4, Math.round(stageY - 18)),
          width: restored.width,
          height: restored.height,
        };
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let moved = false;

      beginHudHoldSession({
        source: "titlebar",
        winId,
        keepSessionOnKeySnap: true,
        canSnap: !isResizeLocked,
        onPointerMove: (ev, actedByKey) => {
          if (isResizeLocked || actedByKey) return;
          const scale = getUiScaleFactor();
          const dx = (ev.clientX - startX) / scale;
          const dy = (ev.clientY - startY) / scale;
          if (!moved && Math.hypot(dx, dy) < 3) return;
          moved = true;

          const vp = getStageViewport();
          const maxY = vp.vh - TASKBAR_HEIGHT - 44;
          const nextX = Math.max(
            -baseBounds.width + 120,
            Math.min(vp.vw - 120, baseBounds.x + dx)
          );
          const nextY = Math.max(
            TOPBAR_HEIGHT,
            Math.min(maxY, baseBounds.y + dy)
          );

          manualMoveRef.current = true;
          updateWindowBounds(
            winId,
            {
              x: Math.round(nextX),
              y: Math.round(nextY),
              width: baseBounds.width,
              height: baseBounds.height,
            },
            true
          );
        },
      });
    },
    [
      beginHudHoldSession,
      focusWindow,
      isResizeLocked,
      updateWindowBounds,
      win,
      winId,
    ]
  );

  const onTitlebarDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (isInteractiveTarget(e.target) || isResizeLocked) return;
      toggleMaximizeWindow(winId);
    },
    [isResizeLocked, toggleMaximizeWindow, winId]
  );

  const startResize = (dir: ResizeDir, e: React.PointerEvent<HTMLDivElement>) => {
    if (!win || isResizeLocked) return;
    e.stopPropagation();
    e.preventDefault();
    focusWindow(winId);
    cancelGeomRaf();
    setResizingWinId(winId);
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...liveGeomRef.current.rect };

    const onMove = (ev: PointerEvent) => {
      const scale = getUiScaleFactor();
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      const { vw, vh } = getStageViewport();
      let { x, y, width, height } = orig;

      if (dir.includes("e")) {
        const maxW = Math.max(MIN_WINDOW_WIDTH, vw - orig.x);
        width = Math.max(MIN_WINDOW_WIDTH, Math.min(maxW, orig.width + dx));
      }
      if (dir.includes("s")) {
        const maxH = Math.max(MIN_WINDOW_HEIGHT, vh - TASKBAR_HEIGHT - orig.y);
        height = Math.max(MIN_WINDOW_HEIGHT, Math.min(maxH, orig.height + dy));
      }
      if (dir.includes("w")) {
        const maxLeft = orig.x + orig.width - MIN_WINDOW_WIDTH;
        const clampedX = Math.max(0, Math.min(maxLeft, orig.x + dx));
        x = clampedX;
        width = orig.width - (clampedX - orig.x);
      }
      if (dir.includes("n")) {
        const maxTop = orig.y + orig.height - MIN_WINDOW_HEIGHT;
        const clampedY = Math.max(
          TOPBAR_HEIGHT,
          Math.min(maxTop, orig.y + dy)
        );
        y = clampedY;
        height = orig.height - (clampedY - orig.y);
      }

      manualMoveRef.current = true;
      updateWindowBounds(
        winId,
        {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height),
        },
        true
      );
    };

    const onUp = () => {
      setResizingWinId(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!isVisibleStandalone || !win) {
    return null;
  }

  const outerToken =
    win.isFullscreen && visualGeom.radius < 0.5
      ? {
          fill: theme.windowOuterFocused.fill,
          rimStops: theme.windowOuterFocused.rimStops,
          rimWidth: 0,
        }
      : isFocused
        ? theme.windowOuterFocused
        : theme.windowOuterUnfocused;

  const effectiveZ =
    win.isFullscreen || exitingFullscreenZ
      ? 5000 + win.zIndex * 4
      : win.zIndex * 4;

  const titleElId = getWindowTitleElementId(winId);
  const hasEmbeddedHelpOpen =
    appId === "agent-chat" &&
    agentRightTabs.some((t) => Boolean(getWindowById(t.winId)?.helpOpen));

  return (
    <WindowDragContext.Provider
      value={{
        onTitlebarPointerDown,
        onTitlebarDoubleClick,
        isResizeLocked,
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleElId}
        data-window-root={winId}
        onMouseDown={() => focusWindow(winId)}
        style={{
          position: "fixed",
          left: visualGeom.rect.x,
          top: visualGeom.rect.y,
          width: visualGeom.rect.width,
          height: visualGeom.rect.height,
          // 打开窗口级使用帮助时临时抬升至常驻 IframeHostLayer (effectiveZ + 1) 之上，保持帮助弹窗位于窗口 dialog 语义树内部且不被 iframe 遮挡
          zIndex: win.helpOpen || hasEmbeddedHelpOpen ? effectiveZ + 2 : effectiveZ,
          transformOrigin: "50% 50%",
        }}
      >
        <SurfaceBox
          token={outerToken}
          radius={visualGeom.radius}
          exactSize={{
            w: visualGeom.rect.width,
            h: visualGeom.rect.height,
          }}
          style={{ width: "100%", height: "100%" }}
          innerStyle={
            usesStandardWindowFrame
              ? { display: "flex", flexDirection: "column" }
              : undefined
          }
        >
          {usesStandardWindowFrame ? (
            <>
              <div
                data-window-titlebar={winId}
                onPointerDown={onTitlebarPointerDown}
                onDoubleClick={onTitlebarDoubleClick}
                style={{
                  height: 46,
                  padding: "0 12px 0 16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexShrink: 0,
                  cursor: isResizeLocked ? "default" : "grab",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 11,
                    minWidth: 0,
                  }}
                >
                  <WindowControls winId={winId} />
                  <span
                    id={titleElId}
                    style={{
                      fontSize: 13.2,
                      fontWeight: 740,
                      color: theme.textPrimary,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {getWindowTitle(winId)}
                  </span>
                </div>

                <VibeTitlebarControls winId={winId} />
              </div>

              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  padding: "0 10px 10px",
                  overflow: "hidden",
                }}
              >
                {children}
              </div>
            </>
          ) : (
            children
          )}
        </SurfaceBox>

        {!isResizeLocked &&
          RESIZE_HANDLES.map((h) => (
            <div
              key={h.dir}
              aria-hidden="true"
              data-resize-handle={h.dir}
              onPointerDown={(e) => startResize(h.dir, e)}
              style={{
                position: "absolute",
                zIndex: 10,
                ...h.style,
              }}
            />
          ))}

        <WindowHelpDialog
          winId={winId}
          appId={appId}
          isFocused={isFocused}
          bounds={visualGeom.rect}
          radius={visualGeom.radius}
          zIndex={30}
        />
      </div>
    </WindowDragContext.Provider>
  );
}
