import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  LinkSimple,
  Minus,
  X,
} from "@phosphor-icons/react";
import {
  CircleButton,
  CircleDot,
  EASE_FLUID_CSS,
  SurfaceBox,
  Switch,
  getStagePortalRoot,
  getStageViewport,
  getUiScaleFactor,
  getVibeWindowTip,
  solidRim,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { windowHasOpenTarget } from "../state/windowHelpers";

export function WindowControls({ winId }: { winId: string }) {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    getWindowById,
    focusedWinId,
    closeWindow,
    minimizeWindow,
    toggleFullscreenWindow,
    attachWindowToAgent,
    isAppAttachable,
  } = useShellStore();
  const [hovered, setHovered] = useState(false);

  const win = getWindowById(winId);
  if (!win) return null;

  const attachLabel = t("附加到 Agent 会话", "Attach to Agent Chat");
  const isFocused = focusedWinId === winId && !win.isMinimized;
  const activeColors = isFocused || hovered;
  const unfocusedDot = theme.isDarkText ? "#C9D1DF" : "#343B4B";

  const closeLabel = t("关闭窗口", "Close Window");
  const minimizeLabel = t("最小化", "Minimize");
  const fullscreenLabel = win.isFullscreen
    ? t("退出全屏", "Exit Fullscreen")
    : t("进入全屏", "Enter Fullscreen");

  return (
    <div
      data-no-drag="true"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ display: "inline-flex", alignItems: "center", gap: 9 }}
    >
      <CircleButton
        size={14.5}
        fill={activeColors ? theme.accentCoral : unfocusedDot}
        title={closeLabel}
        aria-label={closeLabel}
        onClick={(e) => {
          e.stopPropagation();
          closeWindow(winId);
        }}
        style={{ color: "#FFFFFF" }}
      >
        {hovered && <X size={8.8} weight="bold" aria-hidden="true" />}
      </CircleButton>

      <CircleButton
        size={14.5}
        fill={activeColors ? "#F5A623" : unfocusedDot}
        title={minimizeLabel}
        aria-label={minimizeLabel}
        onClick={(e) => {
          e.stopPropagation();
          minimizeWindow(winId);
        }}
        style={{ color: "#1A160B" }}
      >
        {hovered && <Minus size={8.8} weight="bold" aria-hidden="true" />}
      </CircleButton>

      <CircleButton
        size={14.5}
        fill={activeColors ? "#28C840" : unfocusedDot}
        title={fullscreenLabel}
        aria-label={fullscreenLabel}
        onClick={(e) => {
          e.stopPropagation();
          toggleFullscreenWindow(winId);
        }}
        style={{ color: "#0B2410" }}
      >
        {hovered &&
          (win.isFullscreen ? (
            <ArrowsInSimple size={8.8} weight="bold" aria-hidden="true" />
          ) : (
            <ArrowsOutSimple size={8.8} weight="bold" aria-hidden="true" />
          ))}
      </CircleButton>
      {isAppAttachable(win.appId) && (
        <CircleButton
          size={14.5}
          fill={activeColors ? "#2585E6" : unfocusedDot}
          title={attachLabel}
          aria-label={attachLabel}
          onClick={(e) => {
            e.stopPropagation();
            attachWindowToAgent(winId);
          }}
          style={{ color: "#FFFFFF" }}
        >
          {hovered && <LinkSimple size={10} weight="bold" aria-hidden="true" />}
        </CircleButton>
      )}
    </div>
  );
}

function VibeModeButton({ winId }: { winId: string }) {
  const { t } = useI18n();
  const { getWindowById, toggleWindowVibeMode } = useShellStore();
  const active = Boolean(getWindowById(winId)?.vibeMode);

  return (
    <Switch
      data-no-drag="true"
      data-vibe-toggle={winId}
      size="sm"
      checked={active}
      onChange={() => toggleWindowVibeMode(winId)}
      label={t("Vibe 模式", "Vibe Mode")}
      aria-label={t("Vibe 模式", "Vibe Mode")}
    />
  );
}

export function VibeTitlebarControls({ winId }: { winId: string }) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    appCatalog,
    getWindowById,
    isAppVibeSupported,
    pendingVibeDraft,
    draggingWinId,
  } = useShellStore();

  const win = getWindowById(winId);
  const hasTarget = Boolean(win && windowHasOpenTarget(win));
  const supported = Boolean(win && isAppVibeSupported(win.appId));
  const active = Boolean(win?.vibeMode && hasTarget && supported);
  const hasSelection = pendingVibeDraft?.winId === winId;
  const manifestTips = win
    ? appCatalog.find((c) => c.app_id === win.appId)?.vibe?.tips
    : undefined;
  const tipText =
    active && win
      ? getVibeWindowTip(win.appId, hasSelection, locale, manifestTips)
      : "";

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const floatRef = useRef<HTMLDivElement | null>(null);

  const [hovered, setHovered] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    right: number;
    maxWidth: number;
  } | null>(null);

  useEffect(() => {
    setHovered(false);
  }, [active, winId]);

  const tipVisible = Boolean(
    active &&
      tipText &&
      win?.isOpen &&
      !win.isMinimized &&
      !draggingWinId &&
      hovered
  );

  const updateFloatingCoords = useCallback(() => {
    const el = anchorRef.current;
    if (!el || typeof window === "undefined") return;
    const scale = getUiScaleFactor();
    const rawRect = el.getBoundingClientRect();
    if (rawRect.width === 0 && rawRect.height === 0) return;
    const { vw } = getStageViewport();
    const pillH = 28;
    const gap = 5;
    const anchorTop = rawRect.top / scale;
    const anchorBottom = rawRect.bottom / scale;
    const right = Math.max(8, Math.round(vw - rawRect.right / scale));
    const placeAbove = anchorTop >= pillH + gap + 2;
    const top = placeAbove
      ? Math.round(anchorTop - pillH - gap)
      : Math.round(anchorBottom + gap);
    const maxWidth = Math.max(160, Math.min(360, Math.round(vw - right - 12)));
    setCoords((prev) =>
      prev &&
      prev.top === top &&
      prev.right === right &&
      prev.maxWidth === maxWidth
        ? prev
        : { top, right, maxWidth }
    );
  }, []);

  useLayoutEffect(() => {
    if (!tipVisible) return;
    updateFloatingCoords();
    const el = floatRef.current;
    if (el && typeof el.animate === "function") {
      el.animate(
        [
          {
            opacity: 0,
            transform: "translate3d(0, 4px, 0) scale(0.97)",
          },
          {
            opacity: 1,
            transform: "translate3d(0, 0, 0) scale(1)",
          },
        ],
        {
          duration: 165,
          easing: EASE_FLUID_CSS,
        }
      );
    }
  }, [
    tipVisible,
    updateFloatingCoords,
    win?.bounds.x,
    win?.bounds.y,
    win?.bounds.width,
    win?.isFullscreen,
  ]);

  useEffect(() => {
    if (!tipVisible) return;
    window.addEventListener("resize", updateFloatingCoords);
    return () => window.removeEventListener("resize", updateFloatingCoords);
  }, [tipVisible, updateFloatingCoords]);

  if (!win || !supported || !hasTarget) return null;

  const portalRoot = getStagePortalRoot();

  return (
    <div
      ref={anchorRef}
      data-no-drag="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        flexShrink: 0,
      }}
    >
      {active && tipText && (
        <CircleButton
          data-vibe-tip-trigger={winId}
          size={18}
          fill={hovered ? theme.dangerAction.fill : theme.pillControl.fill}
          borderColor={
            hovered
              ? theme.accentCoral
              : theme.isDarkText
                ? "#9BA4B5"
                : "#636D82"
          }
          borderWidth={1.25}
          aria-label={t("Vibe 模式操作提示", "Vibe Mode Tip")}
          title={tipText}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setHovered(true)}
          onBlur={() => setHovered(false)}
          style={{
            cursor: "default",
            color: hovered ? theme.accentCoral : theme.textPrimary,
          }}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
            style={{ display: "block", flexShrink: 0 }}
          >
            <path
              d="M4.15 4.2C4.25 3.05 5.05 2.35 6.1 2.35C7.2 2.35 8 3.02 8 3.95C8 4.78 7.45 5.25 6.62 5.68C6.15 5.92 6 6.22 6 6.75"
              stroke="currentColor"
              strokeWidth="1.55"
              strokeLinecap="round"
            />
            <circle cx="6" cy="9.55" r="0.95" fill="currentColor" />
          </svg>
        </CircleButton>
      )}

      <VibeModeButton winId={winId} />

      {tipVisible &&
        coords &&
        portalRoot &&
        createPortal(
          <div
            ref={floatRef}
            role="tooltip"
            style={{
              position: "fixed",
              top: coords.top,
              right: coords.right,
              zIndex: 9300,
              pointerEvents: "none",
              maxWidth: coords.maxWidth,
            }}
          >
            <SurfaceBox
              data-vibe-status-tip={winId}
              token={{
                ...theme.popoverSurface,
                rimStops: solidRim(theme.accentCoral),
                rimWidth: 1.15,
              }}
              radius={10.5}
              exponent={2.85}
              style={{ height: 28 }}
              innerStyle={{
                padding: "0 10px",
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              <CircleDot size={6} fill={theme.accentCoral} />
              <span
                style={{
                  display: "block",
                  fontSize: 12,
                  fontWeight: 680,
                  lineHeight: 1,
                  color: theme.textPrimary,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  transform: "translateY(1px)",
                }}
              >
                {tipText}
              </span>
            </SurfaceBox>
          </div>,
          portalRoot
        )}
    </div>
  );
}
