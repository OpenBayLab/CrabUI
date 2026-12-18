import { WarningCircle, X } from "@phosphor-icons/react";
import {
  AppIconBadge,
  Button,
  ModalDialog,
  useTheme,
  type AppId,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

function CloseConfirmTargetHeader({
  appId,
  title,
  subtitle,
}: {
  appId: AppId;
  title: string;
  subtitle: string;
}) {
  const theme = useTheme();
  return (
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
      <AppIconBadge appId={appId} variant="list" />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{
            fontSize: 13.8,
            fontWeight: 760,
            color: theme.textPrimary,
            lineHeight: 1.35,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </div>
        <div
          style={{
            fontSize: 12,
            color: theme.textMuted,
            marginTop: 2,
          }}
        >
          {subtitle}
        </div>
      </div>
      <WarningCircle
        size={20}
        weight="fill"
        aria-hidden="true"
        color={theme.accentCoral}
        style={{ flexShrink: 0 }}
      />
    </div>
  );
}

export function WindowCloseGuardModal() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    pendingCloseGuardWinId,
    windowList,
    getWindowTitle,
    resolveAppCategoryLabel,
    confirmPendingCloseGuard,
    cancelPendingCloseGuard,
  } = useShellStore();

  if (!pendingCloseGuardWinId) return null;

  const targetWin = windowList.find((w) => w.winId === pendingCloseGuardWinId);
  if (!targetWin) return null;

  const displayTitle = getWindowTitle(targetWin.winId);

  return (
    <ModalDialog
      role="alertdialog"
      title={t("关闭窗口确认", "Confirm Window Close")}
      closeLabel={t("关闭", "Close")}
      width={384}
      zIndex={9670}
      onClose={cancelPendingCloseGuard}
      onEnterConfirm={confirmPendingCloseGuard}
      backdropProps={{ "data-close-guard-backdrop": "true" }}
      cardWrapperProps={{ "data-close-guard-modal": "true" }}
      footer={
        <>
          <Button
            data-close-guard-cancel="true"
            variant="secondary"
            size="md"
            onClick={cancelPendingCloseGuard}
          >
            {t("取消", "Cancel")}
          </Button>
          <Button
            data-autofocus="true"
            data-close-guard-confirm="true"
            variant="danger"
            size="md"
            icon={<X size={13.5} weight="bold" aria-hidden="true" />}
            onClick={confirmPendingCloseGuard}
          >
            {t("关闭窗口", "Close Window")}
          </Button>
        </>
      }
    >
      <CloseConfirmTargetHeader
        appId={targetWin.appId}
        title={displayTitle}
        subtitle={resolveAppCategoryLabel(targetWin.appId, locale)}
      />

      <div
        style={{
          fontSize: 12.6,
          lineHeight: 1.6,
          color: theme.textSecondary,
        }}
      >
        {t(
          "当前窗口可能包含尚未保存的更改，强制关闭后未保存的修改将会丢失。",
          "Changes you made in this window may not be saved and will be lost if you close it."
        )}
      </div>
    </ModalDialog>
  );
}

export function InstanceCloseConfirmModal() {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    pendingInstanceCloseWinId,
    windowList,
    getInstanceTitle,
    confirmPendingInstanceClose,
    cancelPendingInstanceClose,
  } = useShellStore();

  if (!pendingInstanceCloseWinId) return null;

  const targetWin = windowList.find(
    (w) => w.winId === pendingInstanceCloseWinId
  );
  if (!targetWin) return null;

  const displayTitle = getInstanceTitle(targetWin.winId);
  const modeText = targetWin.isHeadless
    ? t("后台运行 (Headless)", "Background (Headless)")
    : t("前台运行", "Foreground");
  const subtitle = targetWin.activeToolCall
    ? `${modeText} · ${targetWin.activeToolCall.harnessLabel} · ${targetWin.activeToolCall.toolName}()`
    : modeText;

  return (
    <ModalDialog
      role="alertdialog"
      title={t("关闭运行实例确认", "Confirm Instance Close")}
      closeLabel={t("关闭", "Close")}
      width={386}
      zIndex={9675}
      onClose={cancelPendingInstanceClose}
      onEnterConfirm={confirmPendingInstanceClose}
      backdropProps={{ "data-instance-close-modal-backdrop": "true" }}
      cardWrapperProps={{ "data-instance-close-modal": "true" }}
      footer={
        <>
          <Button
            data-instance-close-cancel="true"
            variant="secondary"
            size="md"
            onClick={cancelPendingInstanceClose}
          >
            {t("取消", "Cancel")}
          </Button>
          <Button
            data-autofocus="true"
            data-instance-close-confirm="true"
            variant="danger"
            size="md"
            icon={<X size={13.5} weight="bold" aria-hidden="true" />}
            onClick={confirmPendingInstanceClose}
          >
            {t("确认关闭", "Close Instance")}
          </Button>
        </>
      }
    >
      <CloseConfirmTargetHeader
        appId={targetWin.appId}
        title={displayTitle}
        subtitle={subtitle}
      />

      <div
        style={{
          fontSize: 12.6,
          lineHeight: 1.6,
          color: theme.textSecondary,
        }}
      >
        {targetWin.activeToolCall
          ? t(
              `该实例正在执行 ${targetWin.activeToolCall.harnessLabel} 的工具调用（${targetWin.activeToolCall.toolName}），确认关闭将立即中断调用并释放实例内存状态。`,
              `This instance is currently executing "${targetWin.activeToolCall.toolName}" for ${targetWin.activeToolCall.harnessLabel}. Closing it will abort the call and release its runtime state.`
            )
          : targetWin.closeGuard
            ? t(
                "该实例包含尚未保存的更改，确认关闭后未保存的修改将会丢失并释放实例内存状态。",
                "This instance has unsaved changes that will be lost if you close it."
              )
            : t(
                "确认关闭该应用运行实例？关闭后当前实例的页面与内存状态将被释放。",
                "Close this running app instance? Its page and in-memory state will be released."
              )}
      </div>
    </ModalDialog>
  );
}
