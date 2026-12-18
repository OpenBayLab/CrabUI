import { useState } from "react";
import { Desktop, SquaresFour, X } from "@phosphor-icons/react";
import {
  AppIconBadge,
  CircleButton,
  EASE_FLUID_CSS,
  Superellipse,
  SurfaceBox,
  TASKBAR_HEIGHT,
  solidRim,
  useLiquidPill,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { StartMenu } from "./StartMenu";

export function Taskbar() {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    windowList,
    focusedWinId,
    holdingTaskbarWinId,
    toggleTaskbarWindow,
    toggleMinimizeAllWindows,
    closeWindow,
    getWindowTitle,
    beginHudHoldSession,
  } = useShellStore();

  const openWindows = windowList.filter(
    (w) => w.isOpen && !w.isHeadless && !w.attachedToAgent
  );
  const hasOpenWindows = openWindows.length > 0;
  const hasVisibleWindows = openWindows.some((w) => !w.isMinimized);
  const allMinimized = hasOpenWindows && !hasVisibleWindows;

  const [minimizeAllHovered, setMinimizeAllHovered] = useState(false);
  const [startMenuOpen, setStartMenuOpen] = useState(false);
  const [startHovered, setStartHovered] = useState(false);

  const activeTaskbarWinId = openWindows.some(
    (w) => w.winId === focusedWinId && !w.isMinimized
  )
    ? focusedWinId
    : null;

  const focusBarPill = useLiquidPill({
    activeKey: activeTaskbarWinId,
    axis: "x",
    durationMs: 250,
    maxStretchPx: 26,
    fixedSpan: 22,
  });

  const minimizeAllLabel = !hasOpenWindows
    ? t("当前无打开窗口", "No Open Windows")
    : allMinimized
      ? t("恢复已最小化窗口", "Restore Minimized Windows")
      : t("最小化所有窗口", "Minimize All Windows");

  return (
    <>
      <nav
        role="navigation"
        aria-label={t("任务栏", "Taskbar")}
        data-taskbar="true"
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          height: TASKBAR_HEIGHT,
          background: theme.barBg,
          borderTop: `1px solid ${theme.barBorder}`,
          padding: "0 14px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          zIndex: 4000,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            data-start-button="true"
            aria-haspopup="dialog"
            aria-expanded={startMenuOpen}
            onMouseEnter={() => setStartHovered(true)}
            onMouseLeave={() => setStartHovered(false)}
            onClick={() => setStartMenuOpen((v) => !v)}
            style={{ height: 34, padding: 0, cursor: "pointer", flexShrink: 0 }}
          >
            <Superellipse
              radius={9}
              exponent={2.6}
              fill={
                startMenuOpen || startHovered ? theme.hoverBg : "transparent"
              }
              rim={false}
              style={{ height: "100%" }}
              innerStyle={{
                padding: "0 10px 0 8px",
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
              }}
            >
              <SquaresFour
                size={17}
                weight={startMenuOpen ? "fill" : "duotone"}
                aria-hidden="true"
                color={startMenuOpen ? theme.accentCoral : theme.textPrimary}
                style={{ display: "block", flexShrink: 0 }}
              />
              <span
                style={{
                  display: "block",
                  fontSize: 12.5,
                  lineHeight: 1,
                  fontWeight: 740,
                  color: startMenuOpen ? theme.accentCoral : theme.textPrimary,
                  letterSpacing: "-0.01em",
                  transform: "translateY(1px)",
                }}
              >
                {t("开始", "Start")}
              </span>
            </Superellipse>
          </button>

          {hasOpenWindows && (
            <div
              aria-hidden="true"
              style={{
                width: 1,
                height: 18,
                background: theme.divider,
                flexShrink: 0,
              }}
            />
          )}
        </div>

        <div
          style={{
            position: "relative",
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-start",
            gap: 6,
            flex: 1,
            minWidth: 0,
            overflowX: "auto",
          }}
        >
          {focusBarPill.ready && activeTaskbarWinId && focusBarPill.span > 0 && (
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                bottom: 1.5,
                left: 0,
                width: focusBarPill.span,
                height: 2.5,
                transform: `translate3d(${focusBarPill.pos}px, 0, 0)`,
                zIndex: 4,
                pointerEvents: "none",
                willChange: "transform, width",
              }}
            >
              <Superellipse
                radius={1.5}
                exponent={2.1}
                fill={theme.accentCoral}
                rim={false}
                exactSize={{ w: focusBarPill.span, h: 2.5 }}
                style={{ width: "100%", height: "100%" }}
              />
            </div>
          )}

          {openWindows.map((w) => {
            const isFocused = focusedWinId === w.winId && !w.isMinimized;
            const isHoldingThis = holdingTaskbarWinId === w.winId;
            const state = isFocused
              ? "focused"
              : w.isMinimized
                ? "minimized"
                : "open";
            const baseToken =
              state === "focused"
                ? theme.taskbarTabFocused
                : state === "open"
                  ? theme.taskbarTabOpen
                  : theme.taskbarTabIdle;
            const token = isHoldingThis
              ? {
                  ...baseToken,
                  rimStops: solidRim(theme.accentCoral),
                  rimWidth: 1.4,
                }
              : baseToken;
            const label = getWindowTitle(w.winId);
            const closeBtnLabel = t(
              `关闭 ${label}`,
              `Close ${label}`
            );

            return (
              <div
                key={w.winId}
                ref={(node) => focusBarPill.registerItem(w.winId, node)}
                style={{ position: "relative", flexShrink: 0 }}
              >
                <SurfaceBox
                  data-taskbar-tab={w.winId}
                  token={token}
                  radius={theme.radii.taskbarTabRadius}
                  exponent={2.6}
                  style={{
                    height: 36,
                    minWidth: 144,
                    maxWidth: 216,
                  }}
                  innerStyle={{
                    padding: "0 10px 0 8px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={isFocused}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      beginHudHoldSession({
                        source: "taskbar",
                        winId: w.winId,
                        canSnap: true,
                        onIdleRelease: () => toggleTaskbarWindow(w.winId),
                      });
                    }}
                    onClick={(e) => {
                      if (e.detail === 0) {
                        toggleTaskbarWindow(w.winId);
                      }
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      minWidth: 0,
                      flex: 1,
                      height: "100%",
                      padding: 0,
                      cursor: "pointer",
                    }}
                  >
                    <AppIconBadge appId={w.appId} variant="taskbar" />
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: state === "focused" ? 740 : 600,
                        color:
                          state === "minimized"
                            ? theme.textSecondary
                            : theme.textPrimary,
                        transition: `color 190ms ${EASE_FLUID_CSS}`,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {label}
                    </span>
                  </button>

                  <CircleButton
                    size={18}
                    title={closeBtnLabel}
                    aria-label={closeBtnLabel}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeWindow(w.winId);
                    }}
                    style={{
                      color: theme.textMuted,
                      opacity: state === "focused" ? 0.88 : 0.55,
                    }}
                  >
                    <X size={10.5} weight="bold" aria-hidden="true" />
                  </CircleButton>
                </SurfaceBox>

                {state !== "minimized" &&
                  !(state === "focused" && focusBarPill.ready) && (
                    <Superellipse
                      aria-hidden="true"
                      radius={1.5}
                      exponent={2.1}
                      fill={
                        state === "focused"
                          ? theme.accentCoral
                          : theme.textMuted
                      }
                      rim={false}
                      style={{
                        position: "absolute",
                        bottom: 1.5,
                        left: "50%",
                        transform: "translateX(-50%)",
                        width: state === "focused" ? 22 : 8,
                        height: 2.5,
                        zIndex: 3,
                        pointerEvents: "none",
                      }}
                    />
                  )}
              </div>
            );
          })}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexShrink: 0,
          }}
        >
          {hasOpenWindows && (
            <div
              aria-hidden="true"
              style={{
                width: 1,
                height: 18,
                background: theme.divider,
                flexShrink: 0,
              }}
            />
          )}

          <button
            type="button"
            data-minimize-all="true"
            disabled={!hasOpenWindows}
            title={minimizeAllLabel}
            aria-label={minimizeAllLabel}
            onMouseEnter={() => setMinimizeAllHovered(true)}
            onMouseLeave={() => setMinimizeAllHovered(false)}
            onClick={hasOpenWindows ? toggleMinimizeAllWindows : undefined}
            style={{
              width: 34,
              height: 34,
              padding: 0,
              flexShrink: 0,
              cursor: hasOpenWindows ? "pointer" : "default",
              opacity: hasOpenWindows ? 1 : 0.38,
            }}
          >
            <Superellipse
              radius={9}
              exponent={2.6}
              fill={
                hasOpenWindows && (allMinimized || minimizeAllHovered)
                  ? theme.hoverBg
                  : "transparent"
              }
              rim={false}
              style={{ width: "100%", height: "100%" }}
              innerStyle={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: allMinimized
                  ? theme.accentCoral
                  : minimizeAllHovered && hasOpenWindows
                    ? theme.textPrimary
                    : theme.textSecondary,
              }}
            >
              <Desktop
                size={16.5}
                weight={allMinimized ? "fill" : "duotone"}
                aria-hidden="true"
              />
            </Superellipse>
          </button>
        </div>
      </nav>

      <StartMenu open={startMenuOpen} onClose={() => setStartMenuOpen(false)} />
    </>
  );
}
