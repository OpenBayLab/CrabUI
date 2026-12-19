import { useEffect, useRef, useState } from "react";
import { CheckCircle, Info, ShieldWarning, WarningCircle, X } from "@phosphor-icons/react";
import { CircleButton, SurfaceBox, TOPBAR_HEIGHT, useTheme } from "@crabui/ui";
import type { SystemToastItem } from "../state/useSystemToasts";
import { useI18n, useShellStore } from "../state/shellStore";

function Toast({ toast }: { toast: SystemToastItem }) {
  const theme = useTheme();
  const { t } = useI18n();
  const { dismissSystemToast, openApp, openSettingsTo, openNotificationTarget, requestRestart } = useShellStore();
  const [hovered, setHovered] = useState(false);
  const remaining = useRef(toast.durationMs ?? 3200);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (hovered || focused) return;
    const start = performance.now();
    const timer = setTimeout(() => dismissSystemToast(toast.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= performance.now() - start;
    };
  }, [hovered, focused, toast.id, toast.durationMs, dismissSystemToast]);
  const tone = toast.tone ?? "info";
  const Icon = { info: Info, success: CheckCircle, warning: ShieldWarning, error: WarningCircle }[tone];
  const color = { info: theme.iconBlue, success: theme.iconEmerald, warning: theme.accentCoral, error: theme.dangerText }[tone];
  const activate = () => {
    if (toast.notificationId) openNotificationTarget(toast.notificationId);
    else if (toast.permissionAppId) openSettingsTo("apps", { appId: toast.permissionAppId });
    else if (toast.action === "restart") requestRestart();
    else if (toast.action === "chat") openApp("agent-chat");
    dismissSystemToast(toast.id);
  };
  const interactive = toast.action || toast.notificationId || toast.permissionAppId;
  const label = <>
    <Icon size={17} weight="fill" color={color} style={{ flexShrink: 0 }} aria-hidden="true" />
    <span style={{ minWidth: 0, textAlign: "left", lineHeight: 1.45, overflowWrap: "anywhere" }}>
      <span style={{ fontSize: 12.6, fontWeight: 680, color: theme.textPrimary }}>{toast.title}</span>
      {toast.detail && <span title={toast.detail} style={{
        display: "block", color: theme.textSecondary, fontSize: 12,
        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
      }}>{toast.detail}</span>}
    </span>
  </>;
  const layout = { display: "flex", alignItems: "center", gap: 9, minWidth: 0, padding: 0 };
  return (
    <SurfaceBox
      data-system-toast={toast.id}
      data-tone={tone}
      token={theme.popoverSurface}
      radius={theme.radii.popover}
      style={{ pointerEvents: "auto", maxWidth: "100%" }}
      innerStyle={{ display: "flex", alignItems: "center", padding: "9px 10px 9px 14px", gap: 12 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
    >
      {interactive
        ? <button type="button" style={{ ...layout, cursor: "pointer" }} onClick={activate}>{label}</button>
        : <div style={layout}>{label}</div>}
      <CircleButton
        data-toast-dismiss={toast.id}
        size={20}
        fill={theme.inputWell.fill}
        borderColor={theme.divider}
        title={t("关闭提示", "Dismiss")}
        aria-label={t("关闭提示", "Dismiss")}
        onClick={() => dismissSystemToast(toast.id)}
        style={{ color: theme.textMuted, flexShrink: 0 }}
      >
        <X size={10} weight="bold" aria-hidden="true" />
      </CircleButton>
    </SurfaceBox>
  );
}

export function SystemToastHost() {
  const { systemToasts, poweredOff } = useShellStore();
  if (!systemToasts.length || poweredOff) return null;
  return (
    <div role="status" aria-live="polite" data-system-toast-host="true" style={{
      position: "fixed", top: TOPBAR_HEIGHT + 12, left: "50%", transform: "translateX(-50%)",
      width: "min(520px, calc(100% - 32px))", zIndex: 9780, display: "flex",
      flexDirection: "column", alignItems: "center", gap: 8, pointerEvents: "none",
    }}>
      {systemToasts.map(toast => <Toast key={toast.id} toast={toast} />)}
    </div>
  );
}
