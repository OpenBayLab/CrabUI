import { CheckCircle, ShieldWarning, X } from "@phosphor-icons/react";
import {
  CircleButton,
  CrabTrayGlyph,
  SurfaceBox,
  TASKBAR_HEIGHT,
  solidRim,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function SystemToastHost() {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    systemToasts,
    dismissSystemToast,
    openApp,
    openSettingsTo,
    poweredOff,
  } = useShellStore();

  if (systemToasts.length === 0 || poweredOff) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-system-toast-host="true"
      style={{
        position: "fixed",
        bottom: TASKBAR_HEIGHT + 14,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 9780,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        pointerEvents: "none",
      }}
    >
      {systemToasts.map((toast) => {
        const isWarn = toast.tone === "warning";
        const rimColor = isWarn ? theme.accentCoral : theme.iconEmerald;
        const trayTheme = theme.isDarkText ? "light" : "dark";

        return (
          <div
            key={toast.id}
            data-system-toast={toast.id}
            style={{ pointerEvents: "auto" }}
          >
            <SurfaceBox
              token={{
                fill: theme.popoverSurface.fill,
                rimStops: solidRim(rimColor),
                rimWidth: 1.25,
                shadowCss: theme.popoverSurface.shadowCss,
              }}
              radius={14}
              style={{ maxWidth: 520 }}
              innerStyle={{
                padding: "8px 10px 8px 13px",
                display: "inline-flex",
                alignItems: "center",
                gap: 9,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  if (toast.permissionAppId) {
                    openSettingsTo("apps", { appId: toast.permissionAppId });
                  } else {
                    openApp("agent-chat");
                  }
                  dismissSystemToast(toast.id);
                }}
                style={{
                  padding: 0,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  minWidth: 0,
                  cursor: "pointer",
                }}
              >
                <CrabTrayGlyph theme={trayTheme} size={15} />
                {isWarn ? (
                  <ShieldWarning
                    size={15.5}
                    weight="fill"
                    color={theme.accentCoral}
                    aria-hidden="true"
                    style={{ flexShrink: 0 }}
                  />
                ) : (
                  <CheckCircle
                    size={15.5}
                    weight="fill"
                    color={theme.iconEmerald}
                    aria-hidden="true"
                    style={{ flexShrink: 0 }}
                  />
                )}

                <span
                  style={{
                    fontSize: 12.6,
                    fontWeight: 740,
                    color: theme.textPrimary,
                    whiteSpace: "nowrap",
                  }}
                >
                  {toast.title}
                </span>
                {toast.detail && (
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 640,
                      color: theme.textMuted,
                      fontFamily: "var(--crabui-font-mono)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      maxWidth: 224,
                    }}
                  >
                    {toast.detail}
                  </span>
                )}
              </button>

              <CircleButton
                data-toast-dismiss={toast.id}
                size={20}
                fill={theme.inputWell.fill}
                borderColor={theme.divider}
                title={t("关闭提示", "Dismiss")}
                aria-label={t("关闭提示", "Dismiss")}
                onClick={(e) => {
                  e.stopPropagation();
                  dismissSystemToast(toast.id);
                }}
                style={{ color: theme.textMuted, flexShrink: 0 }}
              >
                <X size={10} weight="bold" aria-hidden="true" />
              </CircleButton>
            </SurfaceBox>
          </div>
        );
      })}
    </div>
  );
}
