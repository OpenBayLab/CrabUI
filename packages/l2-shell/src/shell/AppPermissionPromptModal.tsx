import { useId } from "react";
import { createPortal } from "react-dom";
import { Bell, FolderLock, Globe } from "@phosphor-icons/react";
import {
  AppIconBadge,
  Button,
  SurfaceBox,
  getStagePortalRoot,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function AppPermissionPromptModal() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    pendingPermissionPrompt,
    resolvePendingPermissionPrompt,
    resolveAppTitle,
  } = useShellStore();
  const headingId = useId();
  const descId = useId();

  if (!pendingPermissionPrompt || typeof document === "undefined") return null;

  const req = pendingPermissionPrompt;
  const appName = resolveAppTitle(req.app_id, locale);
  const isNetwork = req.category === "network";
  const isNotification = req.category === "notification";
  const accessText =
    req.required_access === "read_write"
      ? t("读写权限", "Read & Write access")
      : t("只读权限", "Read-Only access");

  return createPortal(
    <div
      data-permission-prompt-backdrop="true"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9720,
        background: theme.isDarkText
          ? "rgba(15, 20, 30, 0.24)"
          : "rgba(0, 0, 0, 0.48)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descId}
        data-permission-prompt-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <SurfaceBox
          token={theme.popoverSurface}
          radius={22}
          style={{ width: 416 }}
          innerStyle={{
            padding: "20px 22px 18px",
            display: "flex",
            flexDirection: "column",
            gap: 15,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <AppIconBadge appId={req.app_id} variant="list" />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                id={headingId}
                style={{
                  fontSize: 13.8,
                  fontWeight: 780,
                  color: theme.textPrimary,
                }}
              >
                {isNetwork
                  ? t(
                      `「${appName}」申请网络权限`,
                      `"${appName}" Requests Network Access`
                    )
                  : isNotification
                    ? t(
                        `「${appName}」申请通知权限`,
                        `"${appName}" Requests Notification Access`
                      )
                    : t(
                        `「${appName}」申请目录权限`,
                        `"${appName}" Requests Directory Access`
                      )}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: theme.textMuted,
                  marginTop: 2,
                }}
              >
                {t(
                  "可随时在「设置 -> 应用管理」中进入该应用修改",
                  "Manage anytime under this app in Settings -> Apps"
                )}
              </div>
            </div>
          </div>

          <SurfaceBox
            token={theme.inputWell}
            radius={13}
            innerStyle={{
              padding: "13px 14px",
              display: "flex",
              alignItems: "center",
              gap: 10,
            }}
          >
            {isNetwork ? (
              <Globe
                size={19}
                weight="duotone"
                aria-hidden="true"
                color={theme.accentCoral}
                style={{ flexShrink: 0 }}
              />
            ) : isNotification ? (
              <Bell
                size={19}
                weight="duotone"
                aria-hidden="true"
                color={theme.accentCoral}
                style={{ flexShrink: 0 }}
              />
            ) : (
              <FolderLock
                size={19}
                weight="duotone"
                aria-hidden="true"
                color={theme.accentCoral}
                style={{ flexShrink: 0 }}
              />
            )}
            <div
              id={descId}
              style={{
                fontSize: 12.8,
                lineHeight: 1.5,
                color: theme.textPrimary,
                fontWeight: 680,
                wordBreak: "break-all",
              }}
            >
              {isNetwork ? (
                t(
                  "需要获取外部网络访问权限",
                  "Needs external network communication access"
                )
              ) : isNotification ? (
                t(
                  "需要获取发送系统桌面通知的权限",
                  "Needs permission to send system notifications"
                )
              ) : (
                <>
                  {t("需要获取 ", "Needs ")}
                  <span
                    style={{
                      fontFamily: "var(--crabui-font-mono)",
                      color: theme.accentCoral,
                      fontWeight: 760,
                    }}
                  >
                    &quot;{req.scope_key}&quot;
                  </span>
                  {locale === "en-US" ? ` ${accessText}` : ` 的${accessText}`}
                </>
              )}
            </div>
          </SurfaceBox>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 8,
            }}
          >
            <Button
              data-permission-deny="true"
              variant="danger"
              size="md"
              onClick={() => void resolvePendingPermissionPrompt("deny")}
            >
              {t("拒绝", "Deny")}
            </Button>
            <Button
              data-permission-allow-once="true"
              variant="secondary"
              size="md"
              onClick={() => void resolvePendingPermissionPrompt("allow_once")}
            >
              {t("仅本次允许", "Allow Once")}
            </Button>
            <Button
              data-autofocus="true"
              data-permission-always-allow="true"
              variant="primary"
              size="md"
              onClick={() => void resolvePendingPermissionPrompt("always_allow")}
            >
              {t("始终允许", "Always Allow")}
            </Button>
          </div>
        </SurfaceBox>
      </div>
    </div>,
    getStagePortalRoot()
  );
}
