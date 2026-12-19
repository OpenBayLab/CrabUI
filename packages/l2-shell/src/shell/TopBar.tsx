import { useEffect, useRef, useState } from "react";
import {
  BellSimple,
  Cpu,
  Moon,
  SpeakerHigh,
  SpeakerLow,
  SpeakerSlash,
  Sun,
} from "@phosphor-icons/react";
import {
  CircleButton,
  CircleDot,
  CrabTrayGlyph,
  Dropdown,
  Superellipse,
  TOPBAR_HEIGHT,
  useOutsideAndEscapeDismiss,
  useTheme,
  type AppId,
  type DropdownOption,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { isCrabAppId } from "../state/windowHelpers";
import { NotificationCenterPopover } from "./NotificationPopover";
import { RunningInstancesPopover } from "./RunningInstancesPopover";
import { VolumeTrayPopover } from "./VolumeTrayPopover";

function formatClock(d: Date, isEn: boolean): string {
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (isEn) {
    const enDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const enMonths = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    return `${enDays[d.getDay()]}, ${enMonths[d.getMonth()]} ${d.getDate()} ${hh}:${mm}`;
  }
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const wk = weekdays[d.getDay()];
  return `${m}月${day}日 ${wk} ${hh}:${mm}`;
}

export function TopBar() {
  const theme = useTheme();
  const { locale, isEn, t } = useI18n();
  const {
    themeMode,
    toggleThemeMode,
    focusedWinId,
    focusedAppId,
    recentRecords,
    openRecentInWindow,
    openWindowHelp,
    volume,
    openSettingsTo,
    openExternalUrl,
    updateInfo,
    currentVersion,
    requestRestart,
    pushSystemToast,
    checkUpdates,
    notifications,
    windowList,
    agentRightTabs,
    activeAgentRightTabId,
    installedAppIds,
    pendingInstanceCloseWinId,
    resolveAppTitle,
    restartOnboarding,
  } = useShellStore();

  const [clockDate, setClockDate] = useState(() => new Date());
  const clockText = formatClock(clockDate, isEn);
  const [activePopover, setActivePopover] = useState<
    "instances" | "volume" | "notifications" | null
  >(null);

  const trayRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockDate(new Date());
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  useOutsideAndEscapeDismiss({
    active: activePopover !== null && !pendingInstanceCloseWinId,
    onDismiss: () => setActivePopover(null),
    ignoreRefs: [trayRef],
  });

  const trayTheme = theme.isDarkText ? "light" : "dark";
  const unreadCount = notifications.filter((n) => !n.read).length;
  const installedSet = new Set(installedAppIds);
  const headlessCount = windowList.filter(
    (w) => w.isOpen && w.isHeadless && installedSet.has(w.appId)
  ).length;

  const [checking, setChecking] = useState(false);
  const updateToast = useRef("");
  useEffect(() => {
    if (updateInfo?.mode !== "ready" && updateInfo?.mode !== "failed") {
      updateToast.current = "";
      return;
    }
    const key = updateInfo.mode + updateInfo.latest_version;
    if (updateToast.current === key) return;
    updateToast.current = key;
    if (updateInfo.mode === "ready") {
      pushSystemToast(t("更新已就绪，重启以应用", "Update ready. Restart to apply"), updateInfo.latest_version,
        { key: "release", tone: "success", action: "restart", durationMs: 6500 });
    } else {
      const detail = updateInfo.error === "storage" ? t("请检查磁盘空间和写入权限", "Check disk space and permissions")
        : updateInfo.error === "validation" ? t("更新包校验失败", "Package validation failed")
        : t("下载失败，请检查网络", "Download failed. Check your connection");
      pushSystemToast(t("更新失败", "Update failed"), detail, { key: "release", tone: "error", durationMs: 6000 });
    }
  }, [updateInfo, t, pushSystemToast]);
  const checkRelease = async () => {
    if (checking) return;
    setChecking(true);
    const status = await checkUpdates().catch(() => "offline");
    setChecking(false);
    if (status === "available" && updateInfo?.mode === "ready") {
      pushSystemToast(t("更新已就绪，重启以应用", "Update ready. Restart to apply"), updateInfo.latest_version,
        { key: "release", tone: "success", action: "restart" });
      return;
    }
    pushSystemToast(status === "current" ? t("已是最新版本", "Up to date")
      : status === "available" ? t("发现新版本", "Update available")
      : status === "limited" ? t("检查过于频繁，请稍后再试", "Rate limited. Try again later.")
      : t("暂时无法检查更新", "Unable to check for updates"), undefined,
      { key: "release", tone: status === "offline" || status === "limited" ? "warning" : "info" });
  };
  const badge = updateInfo?.mode === "ready" ? t("重启以更新", "Restart to update")
    : updateInfo?.mode === "downloading" ? t("正在下载", "Downloading")
    : updateInfo?.mode === "failed" ? t("更新失败", "Update failed")
    : t("有新版本", "Update");
  const versionSuffix = currentVersion ? (isEn ? " (" : "(") + currentVersion + ")" : "";
  const crabMenuOptions: DropdownOption[] = [
    { id: "about", label: t("关于 CrabUI", "About CrabUI") },
    { id: "updates", label: (checking ? t("正在检查…", "Checking…") : t("检查更新", "Check for Updates")) + versionSuffix },
    {
      id: "settings",
      label: t("设置...", "Settings..."),
      shortcut: "⌘,",
    },
  ];

  const buildArtifactRecentMenu = (
    appId: AppId,
    winId: string
  ): { options: DropdownOption[]; onSelect: (id: string) => void } => {
    const appRecents = recentRecords
      .filter((r) => r.app_id === appId)
      .slice(0, 8);
    if (appRecents.length > 0) {
      return {
        options: appRecents.map((rec) => ({
          id: rec.id,
          label: rec.name,
          description: rec.dir_label,
        })),
        onSelect: (id) => openRecentInWindow(winId, id),
      };
    }

    return {
      options: [
        {
          id: "empty",
          label: t("暂无最近打开记录", "No Recent Items"),
          disabled: true,
        },
      ],
      onSelect: () => undefined,
    };
  };

  const activeRightTab =
    focusedAppId === "agent-chat" && agentRightTabs.length > 0
      ? agentRightTabs.find((tab) => tab.id === activeAgentRightTabId) ??
        agentRightTabs[0] ??
        null
      : null;

  const recentTarget =
    focusedAppId && focusedWinId && isCrabAppId(focusedAppId)
      ? { appId: focusedAppId, winId: focusedWinId }
      : activeRightTab && isCrabAppId(activeRightTab.appId)
        ? { appId: activeRightTab.appId, winId: activeRightTab.winId }
        : null;

  const recentMenu = recentTarget
    ? buildArtifactRecentMenu(recentTarget.appId, recentTarget.winId)
    : null;

  const buildHelpMenuOptions = (
    appId: AppId,
    winId: string
  ): DropdownOption[] => {
    const appTitle = resolveAppTitle(appId, locale);
    const items: DropdownOption[] = [
      {
        id: `help:${winId}`,
        label: t(`${appTitle}帮助`, `${appTitle} Help`),
      },
    ];

    if (appId === "agent-chat" && activeRightTab) {
      const embeddedTitle = resolveAppTitle(activeRightTab.appId, locale);
      items.push({
        id: `help:${activeRightTab.winId}`,
        label: t(`${embeddedTitle}帮助`, `${embeddedTitle} Help`),
      });
    }

    if (appId === "settings") {
      items.push({
        id: "onboarding",
        label: t("重温 Harness 配置引导", "Replay Harness Setup Guide"),
        dividerBefore: true,
      });
    }

    return items;
  };

  const helpMenuOptions =
    focusedAppId && focusedWinId
      ? buildHelpMenuOptions(focusedAppId, focusedWinId)
      : null;

  const themeToggleLabel =
    themeMode === "light"
      ? t("切换深色主题", "Switch to Dark Theme")
      : t("切换浅色主题", "Switch to Light Theme");

  const instancesBtnLabel = t("应用运行实例列表", "Running App Instances");
  const volumeBtnLabel = t("系统音量", "System Volume");
  const notifBtnLabel = t("通知中心", "Notification Center");
  const instancesOpen = activePopover === "instances";
  const volumeOpen = activePopover === "volume";
  const notifOpen = activePopover === "notifications";

  return (
    <header
      role="banner"
      aria-label={t("系统顶栏", "System Menu Bar")}
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: TOPBAR_HEIGHT,
        background: theme.barBg,
        borderBottom: `1px solid ${theme.barBorder}`,
        padding: "0 16px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        zIndex: 4000,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Dropdown
            align="left"
            width={Math.min(340, Math.max(isEn ? 240 : 184, (isEn ? 164 : 108) + versionSuffix.length * 8))}
            menuRole="menu"
            ariaLabel="CrabUI"
            options={crabMenuOptions}
            onSelect={(id) => {
              if (id === "about") {
                openExternalUrl("https://github.com/OpenBayLab/CrabUI");
              }
              if (id === "updates") void checkRelease();
              if (id === "settings") openSettingsTo("appearance");
            }}
            renderTrigger={({ open, toggle }) => (
              <button
                type="button"
                aria-label="CrabUI"
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={toggle}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  cursor: "pointer",
                  padding: "3px 6px",
                }}
              >
                <CrabTrayGlyph theme={trayTheme} size={16} />
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 800,
                    color: theme.textPrimary,
                    letterSpacing: "-0.02em",
                  }}
                >
                  Crab<span style={{ color: theme.accentCoral }}>UI</span>
                </span>
              </button>
            )}
          />

          {updateInfo && (
            <button
              type="button"
              data-topbar-update-badge={updateInfo.latest_version}
              aria-label={`${badge} ${updateInfo.latest_version}`}
              onClick={() => {
                if (updateInfo.mode === "ready") requestRestart();
                else if (updateInfo.mode === "failed") void checkRelease();
                else if (updateInfo.mode !== "downloading") openExternalUrl(updateInfo.release_url);
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                cursor: "pointer",
                padding: 0,
              }}
            >
              <Superellipse
                radius={10}
                fill={theme.id === "dark" ? "#DF3826" : "#E53924"}
                style={{ height: 20 }}
                innerStyle={{
                  padding: "0 8px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 11.2,
                  fontWeight: 720,
                  lineHeight: 1,
                  color: "#FFFFFF",
                  letterSpacing: "-0.01em",
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {`${badge} ${updateInfo.latest_version}`}
              </Superellipse>
            </button>
          )}
        </div>

        {focusedAppId && helpMenuOptions && (
          <>
            <span
              data-topbar-app-title={focusedAppId}
              style={{
                fontSize: 12.5,
                fontWeight: 740,
                color: theme.textPrimary,
              }}
            >
              {resolveAppTitle(focusedAppId, locale)}
            </span>

            {recentMenu && (
              <Dropdown
                key={`${focusedAppId}-recent`}
                align="left"
                width={264}
                menuRole="menu"
                ariaLabel={t("最近打开", "Open Recent")}
                options={recentMenu.options}
                onSelect={recentMenu.onSelect}
                renderTrigger={({ open, toggle }) => (
                  <button
                    type="button"
                    data-topbar-recent-trigger={focusedAppId}
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={toggle}
                    style={{
                      fontSize: 12.5,
                      fontWeight: 520,
                      color: open ? theme.textPrimary : theme.textSecondary,
                      cursor: "pointer",
                      padding: "2px 4px",
                    }}
                  >
                    {t("最近打开", "Open Recent")}
                  </button>
                )}
              />
            )}

            <Dropdown
              key={`${focusedAppId}-help`}
              align="left"
              width={216}
              menuRole="menu"
              ariaLabel={t("帮助", "Help")}
              options={helpMenuOptions}
              onSelect={(id) => {
                if (id === "onboarding") {
                  void restartOnboarding();
                  return;
                }
                if (id.startsWith("help:")) {
                  openWindowHelp(id.slice(5));
                }
              }}
              renderTrigger={({ open, toggle }) => (
                <button
                  type="button"
                  data-topbar-help-trigger={focusedAppId}
                  aria-haspopup="menu"
                  aria-expanded={open}
                  onClick={toggle}
                  style={{
                    fontSize: 12.5,
                    fontWeight: 520,
                    color: open ? theme.textPrimary : theme.textSecondary,
                    cursor: "pointer",
                    padding: "2px 4px",
                  }}
                >
                  {t("帮助", "Help")}
                </button>
              )}
            />
          </>
        )}
      </div>

      <div
        ref={trayRef}
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        <div style={{ position: "relative", display: "inline-flex" }}>
          <CircleButton
            data-topbar-instances-btn="true"
            size={24}
            fill={instancesOpen ? theme.hoverBg : "transparent"}
            onClick={() =>
              setActivePopover((cur) =>
                cur === "instances" ? null : "instances"
              )
            }
            title={instancesBtnLabel}
            aria-label={instancesBtnLabel}
            aria-haspopup="dialog"
            aria-expanded={instancesOpen}
            style={{ color: theme.textPrimary }}
          >
            <Cpu size={14.5} weight="duotone" aria-hidden="true" />
          </CircleButton>
          {headlessCount > 0 && (
            <CircleDot
              data-topbar-headless-dot="true"
              size={6.5}
              fill="#10B981"
              style={{
                position: "absolute",
                top: 2,
                right: 2,
                pointerEvents: "none",
              }}
            />
          )}
        </div>

        <CircleButton
          size={24}
          onClick={toggleThemeMode}
          title={themeToggleLabel}
          aria-label={themeToggleLabel}
          style={{ color: theme.textPrimary }}
        >
          {themeMode === "light" ? (
            <Moon size={14} weight="duotone" aria-hidden="true" />
          ) : (
            <Sun size={14.5} weight="duotone" aria-hidden="true" />
          )}
        </CircleButton>

        <CircleButton
          size={24}
          fill={volumeOpen ? theme.hoverBg : "transparent"}
          onClick={() =>
            setActivePopover((cur) => (cur === "volume" ? null : "volume"))
          }
          title={volumeBtnLabel}
          aria-label={volumeBtnLabel}
          aria-haspopup="dialog"
          aria-expanded={volumeOpen}
          style={{ color: theme.textPrimary }}
        >
          {volume === 0 ? (
            <SpeakerSlash size={14.5} weight="bold" aria-hidden="true" />
          ) : volume < 45 ? (
            <SpeakerLow size={14.5} weight="bold" aria-hidden="true" />
          ) : (
            <SpeakerHigh size={14.5} weight="bold" aria-hidden="true" />
          )}
        </CircleButton>

        <div style={{ position: "relative", display: "inline-flex" }}>
          <CircleButton
            data-topbar-notifications-btn="true"
            size={24}
            fill={notifOpen ? theme.hoverBg : "transparent"}
            onClick={() =>
              setActivePopover((cur) =>
                cur === "notifications" ? null : "notifications"
              )
            }
            title={notifBtnLabel}
            aria-label={notifBtnLabel}
            aria-haspopup="dialog"
            aria-expanded={notifOpen}
            style={{ color: theme.textPrimary }}
          >
            <BellSimple size={14.5} weight="duotone" aria-hidden="true" />
          </CircleButton>
          {unreadCount > 0 && (
            <CircleDot
              data-topbar-unread-dot="true"
              size={6.5}
              fill={theme.accentCoral}
              style={{
                position: "absolute",
                top: 2,
                right: 2,
                pointerEvents: "none",
              }}
            />
          )}
        </div>

        <span
          style={{
            fontSize: 12,
            fontWeight: 650,
            color: theme.textPrimary,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {clockText}
        </span>

        {instancesOpen && <RunningInstancesPopover />}
        {volumeOpen && <VolumeTrayPopover />}
        {notifOpen && (
          <NotificationCenterPopover onClose={() => setActivePopover(null)} />
        )}
      </div>
    </header>
  );
}
