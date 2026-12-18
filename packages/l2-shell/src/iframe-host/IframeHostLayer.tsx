import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  buildBottomSuperellipsePath,
  buildBottomSuperellipseRimPath,
  buildSuperellipsePath,
  getStagePortalRoot,
  getStageViewport,
  getUiScaleFactor,
  useTheme,
} from "@crabui/ui";
import { useShellStore } from "../state/shellStore";
import {
  isCrabAppId,
  type WindowBounds,
  type WindowInstance,
} from "../state/windowHelpers";
import { getCrabAppOrigin } from "./iframeHostController";

function buildFrozenIframeSrc(
  win: WindowInstance,
  env: { theme: string; locale: string; volume: number }
): string {
  const origin = getCrabAppOrigin(win.appId);
  const url = new URL("/index.html", origin);
  url.searchParams.set("win", win.winId);
  url.searchParams.set("run", win.runId);
  url.searchParams.set("theme", env.theme);
  url.searchParams.set("locale", env.locale);
  url.searchParams.set("vol", String(env.volume));
  url.searchParams.set("vibe", win.vibeMode ? "1" : "0");
  const initialTarget =
    win.target ?? (win.targetPath ? { path: win.targetPath } : null);
  if (initialTarget) {
    url.searchParams.set("target", JSON.stringify(initialTarget));
  }
  if (win.reloadNonce > 0) {
    url.searchParams.set("reload", String(win.reloadNonce));
  }
  return url.toString();
}

function measureRightPaneBodyRect(): WindowBounds | null {
  if (typeof document === "undefined") return null;
  const stage = getStagePortalRoot();
  const slotEl = document.querySelector<HTMLElement>(
    '[data-agent-right-body="true"]'
  );
  if (!stage || !slotEl) return null;
  const scale = getUiScaleFactor();
  const sr = stage.getBoundingClientRect();
  const r = slotEl.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  return {
    x: Math.round(((r.left - sr.left) / scale) * 100) / 100,
    y: Math.round(((r.top - sr.top) / scale) * 100) / 100,
    width: Math.max(120, Math.round((r.width / scale) * 100) / 100),
    height: Math.max(100, Math.round((r.height / scale) * 100) / 100),
  };
}

function rectsSame(a: WindowBounds | null, b: WindowBounds | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) < 0.25 &&
    Math.abs(a.y - b.y) < 0.25 &&
    Math.abs(a.width - b.width) < 0.25 &&
    Math.abs(a.height - b.height) < 0.25
  );
}

export function IframeHostLayer() {
  const theme = useTheme();
  const {
    windowList,
    agentRightTabs,
    activeAgentRightTabId,
    installedAppIds,
    iframeController,
    getInstanceTitle,
    themeMode,
    locale,
    uiScale,
    volume,
    activeFsDrag,
    draggingWinId,
    resizingWinId,
    holdingTaskbarWinId,
    draggingAgentTabId,
    pendingCloseGuardWinId,
    pendingInstanceCloseWinId,
    pendingPermissionPrompt,
    pendingUninstallAppIds,
    exitConfirmOpen,
    dataRootMigration,
  } = useShellStore();

  const srcByRunRef = useRef<Map<string, string>>(new Map());
  const [rightPaneRect, setRightPaneRect] = useState<WindowBounds | null>(null);

  const installedSet = useMemo(
    () => new Set(installedAppIds),
    [installedAppIds]
  );

  // 严格按不可变创建序号排布 DOM 兄弟顺序：若按 zIndex 或前后台状态重排兄弟节点，React insertBefore 会触发 Chromium 重载 iframe
  const crabWindows = useMemo(
    () =>
      windowList
        .filter(
          (w) => w.isOpen && isCrabAppId(w.appId) && installedSet.has(w.appId)
        )
        .sort((a, b) => a.createdOrder - b.createdOrder),
    [installedSet, windowList]
  );

  const agentWin = useMemo(
    () => windowList.find((w) => w.winId === "win-agent-chat") ?? null,
    [windowList]
  );

  const activeRightTab = useMemo(
    () =>
      agentRightTabs.find((t) => t.id === activeAgentRightTabId) ??
      agentRightTabs[0] ??
      null,
    [activeAgentRightTabId, agentRightTabs]
  );

  const syncRightPaneRect = useCallback(() => {
    const measured = measureRightPaneBodyRect();
    setRightPaneRect((prev) => (rectsSame(prev, measured) ? prev : measured));
  }, []);

  useLayoutEffect(() => {
    if (
      agentRightTabs.length === 0 ||
      !agentWin?.isOpen ||
      agentWin.isMinimized
    ) {
      setRightPaneRect(null);
      return;
    }

    syncRightPaneRect();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && typeof document !== "undefined") {
      ro = new ResizeObserver(() => {
        syncRightPaneRect();
      });
      const slotEl = document.querySelector('[data-agent-right-body="true"]');
      if (slotEl) ro.observe(slotEl);
      const agentEl = document.querySelector('[data-window-root="win-agent-chat"]');
      if (agentEl) ro.observe(agentEl);
    }

    // 跟随 AppWindow 最大化/全屏插值动画连续采样 320ms，确保过渡期与静止态槽位坐标零滞后
    let rafId: number | null = null;
    const t0 = performance.now();
    const tick = (now: number) => {
      syncRightPaneRect();
      if (now - t0 < 320) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);

    window.addEventListener("resize", syncRightPaneRect);
    return () => {
      if (ro) ro.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener("resize", syncRightPaneRect);
    };
  }, [
    activeRightTab?.id,
    agentRightTabs.length,
    agentWin?.bounds.height,
    agentWin?.bounds.width,
    agentWin?.bounds.x,
    agentWin?.bounds.y,
    agentWin?.isFullscreen,
    agentWin?.isMinimized,
    agentWin?.isOpen,
    syncRightPaneRect,
    uiScale,
  ]);

  useEffect(() => {
    const activeRunKeys = new Set(
      crabWindows.map((w) => `${w.winId}::${w.runId}`)
    );
    for (const key of Array.from(srcByRunRef.current.keys())) {
      if (!activeRunKeys.has(key)) {
        srcByRunRef.current.delete(key);
      }
    }
  }, [crabWindows]);

  if (crabWindows.length === 0) return null;

  const stageVp = getStageViewport();
  const globalPointerBlocked = Boolean(
    activeFsDrag ||
      draggingWinId ||
      resizingWinId ||
      holdingTaskbarWinId ||
      draggingAgentTabId ||
      pendingCloseGuardWinId ||
      pendingInstanceCloseWinId ||
      pendingPermissionPrompt ||
      pendingUninstallAppIds.length > 0 ||
      exitConfirmOpen ||
      Boolean(dataRootMigration)
  );

  return (
    <>
      {crabWindows.map((w) => {
        const runKey = `${w.winId}::${w.runId}`;
        let frozenSrc = srcByRunRef.current.get(runKey);
        if (!frozenSrc) {
          frozenSrc = buildFrozenIframeSrc(w, {
            theme: themeMode,
            locale,
            volume,
          });
          srcByRunRef.current.set(runKey, frozenSrc);
        }

        const frameTitle = `${getInstanceTitle(w.winId)} (${w.winId})`;
        const innerRadius = theme.radii.windowInner;
        const rimWidth = theme.windowInnerSheet.rimWidth;
        const rimColor = theme.windowInnerSheet.rimStops.mid;

        let mode:
          | "headless"
          | "agent-right-hidden"
          | "agent-right"
          | "minimized"
          | "desktop";
        let slotRect: WindowBounds;
        let isVisible = false;
        let pointerBlocked = true;
        let slotZIndex = -1;
        let outerPathD = "";
        let rimPathD = "";

        if (w.isHeadless) {
          // Headless 实例必须维持 1280×800 真实布局视口与 visibility: hidden，严禁 display: none 或 0×0 导致 Canvas/ResizeObserver 失真
          mode = "headless";
          slotRect = { x: 0, y: 0, width: 1280, height: 800 };
        } else if (w.attachedToAgent) {
          const isActiveRightTab = Boolean(
            agentWin?.isOpen &&
              !agentWin.isMinimized &&
              activeRightTab?.winId === w.winId &&
              rightPaneRect
          );
          if (!isActiveRightTab || !rightPaneRect || !agentWin) {
            mode = "agent-right-hidden";
            slotRect = {
              x: rightPaneRect?.x ?? 0,
              y: rightPaneRect?.y ?? 0,
              width: rightPaneRect?.width ?? 680,
              height: rightPaneRect?.height ?? 560,
            };
          } else {
            const agentBaseZ = agentWin.isFullscreen
              ? 5000 + agentWin.zIndex * 4
              : agentWin.zIndex * 4;
            mode = "agent-right";
            slotRect = rightPaneRect;
            isVisible = true;
            pointerBlocked =
              globalPointerBlocked ||
              Boolean(w.helpOpen) ||
              Boolean(agentWin.helpOpen);
            slotZIndex = agentBaseZ + 1;
            outerPathD = buildBottomSuperellipsePath(
              slotRect.width,
              slotRect.height,
              innerRadius,
              2.85,
              0
            );
            rimPathD = buildBottomSuperellipseRimPath(
              slotRect.width,
              slotRect.height,
              Math.max(1, innerRadius - rimWidth * 0.5),
              2.85,
              rimWidth * 0.5
            );
          }
        } else {
          const outerRect = w.isFullscreen
            ? { x: 0, y: 0, width: stageVp.vw, height: stageVp.vh }
            : w.bounds;
          slotRect = {
            x: outerRect.x + 10,
            y: outerRect.y + 46,
            width: Math.max(120, outerRect.width - 20),
            height: Math.max(100, outerRect.height - 56),
          };
          if (w.isMinimized) {
            mode = "minimized";
          } else {
            const baseZ = w.isFullscreen ? 5000 + w.zIndex * 4 : w.zIndex * 4;
            mode = "desktop";
            isVisible = true;
            pointerBlocked = globalPointerBlocked || Boolean(w.helpOpen);
            slotZIndex = baseZ + 1;
            outerPathD = buildSuperellipsePath(
              slotRect.width,
              slotRect.height,
              innerRadius,
              2.85,
              0
            );
            rimPathD = buildSuperellipsePath(
              slotRect.width,
              slotRect.height,
              Math.max(1, innerRadius - rimWidth * 0.5),
              2.85,
              rimWidth * 0.5
            );
          }
        }

        const clipPathStr = outerPathD ? `path('${outerPathD}')` : undefined;

        // 五种运行态必须复用完全一致的 DOM 树结构，避免切换前后台/内嵌时重排 iframe 父节点触发重载
        return (
          <div
            key={w.winId}
            data-iframe-slot={w.winId}
            data-iframe-mode={mode}
            style={{
              position: "fixed",
              left: slotRect.x,
              top: slotRect.y,
              width: slotRect.width,
              height: slotRect.height,
              visibility: isVisible ? "visible" : "hidden",
              pointerEvents: !isVisible || pointerBlocked ? "none" : "auto",
              zIndex: slotZIndex,
              isolation: "isolate",
            }}
          >
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                inset: 0,
                background: isVisible
                  ? theme.windowInnerSheet.fill
                  : "transparent",
                clipPath: clipPathStr,
                pointerEvents: "none",
                zIndex: 0,
              }}
            />

            <div
              data-iframe-clip={w.winId}
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                clipPath: clipPathStr,
                overflow: "hidden",
                zIndex: 1,
              }}
            >
              <iframe
                title={frameTitle}
                src={frozenSrc}
                sandbox="allow-scripts allow-same-origin"
                allow="clipboard-write"
                data-crabapp-iframe={w.appId}
                data-crabapp-win={w.winId}
                ref={(el) =>
                  iframeController.registerFrame(w.winId, w.appId, w.runId, el)
                }
                onLoad={() => iframeController.pingFrameToolsReady(w.winId)}
                style={{
                  width: "100%",
                  height: "100%",
                  border: "none",
                  display: "block",
                  background: "transparent",
                }}
              />
            </div>

            <svg
              width={slotRect.width}
              height={slotRect.height}
              viewBox={`0 0 ${slotRect.width} ${slotRect.height}`}
              aria-hidden="true"
              style={{
                position: "absolute",
                inset: 0,
                pointerEvents: "none",
                zIndex: 2,
                overflow: "hidden",
                display: isVisible && rimPathD ? "block" : "none",
              }}
            >
              {rimPathD && (
                <path
                  d={rimPathD}
                  fill="none"
                  stroke={rimColor}
                  strokeWidth={rimWidth}
                />
              )}
            </svg>
          </div>
        );
      })}
    </>
  );
}
