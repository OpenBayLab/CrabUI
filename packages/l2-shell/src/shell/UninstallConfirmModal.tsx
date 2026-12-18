import { Trash } from "@phosphor-icons/react";
import { AppIconBadge, Button, ModalDialog, useTheme } from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function UninstallConfirmModal() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    pendingUninstallAppIds,
    confirmPendingUninstall,
    cancelPendingUninstall,
    resolveAppTitle,
    resolveAppCategoryLabel,
  } = useShellStore();

  if (pendingUninstallAppIds.length === 0) return null;

  const primaryId = pendingUninstallAppIds[0];
  const count = pendingUninstallAppIds.length;
  const appNames = pendingUninstallAppIds
    .map((id) => resolveAppTitle(id, locale))
    .join(locale === "en-US" ? ", " : "、");

  return (
    <ModalDialog
      role="alertdialog"
      title={t("卸载应用确认", "Confirm App Uninstall")}
      closeLabel={t("关闭", "Close")}
      width={382}
      zIndex={9650}
      onClose={cancelPendingUninstall}
      onEnterConfirm={() => void confirmPendingUninstall()}
      backdropProps={{ "data-uninstall-modal-backdrop": "true" }}
      cardWrapperProps={{ "data-uninstall-modal": "true" }}
      footer={
        <>
          <Button
            data-uninstall-cancel="true"
            variant="secondary"
            size="md"
            onClick={cancelPendingUninstall}
          >
            {t("取消", "Cancel")}
          </Button>
          <Button
            data-autofocus="true"
            data-uninstall-confirm="true"
            variant="danger"
            size="md"
            icon={<Trash size={13.5} weight="bold" aria-hidden="true" />}
            onClick={() => void confirmPendingUninstall()}
          >
            {t("确认卸载", "Uninstall")}
          </Button>
        </>
      }
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "10px 12px",
          marginBottom: 12,
          borderTop: `1px solid ${theme.divider}`,
          borderBottom: `1px solid ${theme.divider}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
          }}
        >
          {pendingUninstallAppIds.slice(0, 3).map((appId) => (
            <AppIconBadge key={appId} appId={appId} variant="list" />
          ))}
        </div>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 14,
              fontWeight: 760,
              color: theme.textPrimary,
              lineHeight: 1.35,
            }}
          >
            {count === 1
              ? t(`确认卸载「${appNames}」？`, `Uninstall "${appNames}"?`)
              : t(
                  `确认卸载 ${count} 款应用（${appNames}）？`,
                  `Uninstall ${count} apps (${appNames})?`
                )}
          </div>
          <div
            style={{
              fontSize: 12,
              color: theme.textMuted,
              marginTop: 2,
            }}
          >
            {resolveAppCategoryLabel(primaryId, locale)}
          </div>
        </div>
      </div>

      <div
        style={{
          fontSize: 12.5,
          lineHeight: 1.58,
          color: theme.textSecondary,
        }}
      >
        {t(
          "卸载后将自动关闭该应用已打开的窗口与运行实例，并清理权限记录与关联快捷方式。官方应用后续可随时前往「设置 -> 应用管理」重新安装。",
          "Open windows, running instances, permissions, and shortcuts will be closed and removed. Official apps can be reinstalled anytime from Settings -> Apps."
        )}
      </div>
    </ModalDialog>
  );
}
