import { BellSimple, Trash, X } from "@phosphor-icons/react";
import {
  APP_CATALOG_META,
  AppIconBadge,
  CircleButton,
  CircleDot,
  SurfaceBox,
  formatShortClockOrRelative,
  getAppName,
  useTheme,
  type AppId,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function NotificationCenterPopover({
  onClose,
}: {
  onClose: () => void;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    notifications,
    dismissNotification,
    clearAllNotifications,
    openNotificationTarget,
  } = useShellStore();

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={t("通知中心", "Notifications")}
      style={{
        position: "absolute",
        top: "calc(100% + 8px)",
        right: 0,
        zIndex: 880,
      }}
    >
      <SurfaceBox
        token={theme.popoverSurface}
        radius={18}
        style={{ width: 368 }}
        innerStyle={{
          padding: "14px 15px",
          display: "flex",
          flexDirection: "column",
          gap: 11,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <span
              style={{
                fontSize: 13.2,
                fontWeight: 780,
                color: theme.textPrimary,
              }}
            >
              {t("通知中心", "Notifications")}
            </span>
            {unreadCount > 0 && (
              <SurfaceBox
                token={theme.pillControl}
                radius={6}
                style={{ height: 22 }}
                innerStyle={{
                  padding: "0 6px",
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: 12,
                  fontWeight: 740,
                  color: theme.accentCoral,
                }}
              >
                {t(`${unreadCount} 条未读`, `${unreadCount} Unread`)}
              </SurfaceBox>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
            {notifications.length > 0 && (
              <button
                type="button"
                data-notif-clear-all="true"
                onClick={() => {
                  void clearAllNotifications();
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3.5,
                  fontSize: 12,
                  fontWeight: 620,
                  color: theme.textMuted,
                  cursor: "pointer",
                  padding: "2px 4px",
                }}
              >
                <Trash size={11.5} weight="bold" aria-hidden="true" />
                {t("清空", "Clear")}
              </button>
            )}
          </div>
        </div>

        {notifications.length === 0 ? (
          <SurfaceBox
            token={theme.inputWell}
            radius={13}
            innerStyle={{
              padding: "28px 16px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              color: theme.textMuted,
            }}
          >
            <BellSimple size={22} weight="duotone" aria-hidden="true" />
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              {t("暂无系统通知", "No notifications")}
            </span>
          </SurfaceBox>
        ) : (
          <div
            role="list"
            aria-label={t("通知列表", "Notification List")}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              maxHeight: 460,
              overflowY: "auto",
            }}
          >
            {notifications.map((n) => {
              const cardToken = !n.read ? theme.pillControl : theme.inputWell;
              const badgeAppId: AppId =
                n.target_app_id && n.target_app_id in APP_CATALOG_META
                  ? (n.target_app_id as AppId)
                  : n.sender_app_id in APP_CATALOG_META
                    ? (n.sender_app_id as AppId)
                    : "agent-chat";
              const timeLabel = formatShortClockOrRelative(n.timestamp, locale);

              return (
                <SurfaceBox
                  key={n.id}
                  role="listitem"
                  data-notif-card={n.id}
                  token={cardToken}
                  radius={13}
                  style={{
                    flexShrink: 0,
                    opacity: n.read ? 0.84 : 1,
                  }}
                  innerStyle={{
                    padding: "10px 12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 5,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      <AppIconBadge appId={badgeAppId} variant="taskbar" />
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 680,
                          color: theme.textSecondary,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {getAppName(badgeAppId, locale)}
                      </span>
                      <span
                        style={{
                          fontSize: 12,
                          color: theme.textMuted,
                          whiteSpace: "nowrap",
                        }}
                      >
                        · {timeLabel}
                      </span>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        flexShrink: 0,
                      }}
                    >
                      <CircleButton
                        data-notif-dismiss={n.id}
                        size={19}
                        title={t("移除该通知", "Dismiss notification")}
                        aria-label={t(
                          `移除通知 ${n.title}`,
                          `Dismiss notification ${n.title}`
                        )}
                        onClick={() => {
                          void dismissNotification(n.id);
                        }}
                        style={{ color: theme.textMuted }}
                      >
                        <X size={10} weight="bold" aria-hidden="true" />
                      </CircleButton>
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={n.title}
                    onClick={() => {
                      openNotificationTarget(n.id);
                      onClose();
                    }}
                    style={{
                      width: "100%",
                      padding: 0,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                        width: "100%",
                      }}
                    >
                      {!n.read && (
                        <CircleDot size={6.5} fill={theme.accentCoral} />
                      )}
                      <span
                        style={{
                          fontSize: 12.6,
                          fontWeight: n.read ? 660 : 750,
                          color: theme.textPrimary,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {n.title}
                      </span>
                    </div>

                    {n.detail && (
                      <div
                        style={{
                          fontSize: 12,
                          lineHeight: 1.5,
                          color: theme.textSecondary,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                          width: "100%",
                        }}
                      >
                        {n.detail}
                      </div>
                    )}
                  </button>
                </SurfaceBox>
              );
            })}
          </div>
        )}
      </SurfaceBox>
    </div>
  );
}
