import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { X } from "@phosphor-icons/react";
import {
  AppIconBadge,
  CircleButton,
  EASE_FLUID_CSS,
  SurfaceBox,
  buildSuperellipsePath,
  useTheme,
  type AppId,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import type { WindowBounds } from "../state/windowHelpers";

export function WindowHelpDialog({
  winId,
  appId,
  isFocused,
  bounds,
  radius,
  zIndex,
}: {
  winId: string;
  appId: AppId;
  isFocused: boolean;
  bounds: WindowBounds;
  radius: number;
  zIndex: number;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    getWindowById,
    closeWindowHelp,
    resolveAppHelpList,
    resolveAppTitle,
  } = useShellStore();

  const open = Boolean(getWindowById(winId)?.helpOpen);
  const backdropDownRef = useRef(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const headingId = useId();

  useEffect(() => {
    if (!open || !isFocused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeWindowHelp(winId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWindowHelp, isFocused, open, winId]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = cardRef.current;
    if (el && typeof el.animate === "function") {
      el.animate(
        [
          { opacity: 0, transform: "translate3d(0, 6px, 0) scale(0.96)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        { duration: 185, easing: EASE_FLUID_CSS }
      );
    }
  }, [open]);

  if (!open) return null;

  const entries = resolveAppHelpList(appId, locale);
  const appTitle = resolveAppTitle(appId, locale);
  const closeText = t("关闭", "Close");
  const backdropPath =
    radius > 0 && bounds.width > 0 && bounds.height > 0
      ? buildSuperellipsePath(bounds.width, bounds.height, radius, 2.85, 0)
      : "";

  return (
    <div
      data-app-help-backdrop={appId}
      data-no-drag="true"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          closeWindowHelp(winId);
        }
        backdropDownRef.current = false;
      }}
      style={{
        position: "fixed",
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: bounds.height,
        clipPath: backdropPath ? `path('${backdropPath}')` : undefined,
        overflow: "hidden",
        zIndex,
        background: theme.isDarkText
          ? "rgba(15, 20, 30, 0.14)"
          : "rgba(0, 0, 0, 0.36)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "22px 20px",
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={headingId}
        data-app-help-dialog={appId}
        data-selectable="true"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(404px, 100%)",
          maxHeight: "100%",
          display: "flex",
        }}
      >
        <SurfaceBox
          token={theme.popoverSurface}
          radius={theme.radii.largeCard}
          style={{ width: "100%", maxHeight: "100%" }}
          innerStyle={{
            padding: "16px 18px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            maxHeight: "100%",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingBottom: 10,
              borderBottom: `1px solid ${theme.divider}`,
              flexShrink: 0,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
              }}
            >
              <AppIconBadge appId={appId} variant="taskbar" />
              <span
                id={headingId}
                style={{
                  fontSize: 13.4,
                  fontWeight: 780,
                  color: theme.textPrimary,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {appTitle} · {t("使用帮助", "Usage Guide")}
              </span>
            </div>

            <CircleButton
              data-app-help-close={appId}
              size={22}
              fill={theme.inputWell.fill}
              borderColor={theme.divider}
              title={closeText}
              aria-label={closeText}
              onClick={() => closeWindowHelp(winId)}
              style={{ color: theme.textSecondary }}
            >
              <X size={11} weight="bold" aria-hidden="true" />
            </CircleButton>
          </div>

          <div
            style={{
              overflowY: "auto",
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              gap: 8,
              userSelect: "text",
            }}
          >
            {entries.length === 0 ? (
              <SurfaceBox
                token={theme.inputWell}
                radius={11}
                innerStyle={{
                  padding: "10px 12px",
                  fontSize: 12,
                  color: theme.textSecondary,
                }}
              >
                {t("该应用未提供额外帮助说明。", "No additional usage guide provided.")}
              </SurfaceBox>
            ) : (
              entries.map((entry) => (
                <SurfaceBox
                  key={entry.title}
                  token={theme.inputWell}
                  radius={11}
                  innerStyle={{
                    padding: "10px 12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <span
                    style={{
                      fontSize: 12.6,
                      fontWeight: 740,
                      color: theme.textPrimary,
                    }}
                  >
                    {entry.title}
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      lineHeight: 1.52,
                      color: theme.textSecondary,
                    }}
                  >
                    {entry.body}
                  </span>
                </SurfaceBox>
              ))
            )}
          </div>
        </SurfaceBox>
      </div>
    </div>
  );
}
