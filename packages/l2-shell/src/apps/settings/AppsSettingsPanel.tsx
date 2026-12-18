import React, { useMemo } from "react";
import {
  ArrowSquareOut,
  Bell,
  DownloadSimple,
  Folders,
  Globe,
  HardDrives,
  LockKey,
  SelectionPlus,
  ShieldCheck,
  Trash,
  Wrench,
} from "@phosphor-icons/react";
import {
  APP_ORDER,
  AppIconBadge,
  Button,
  SegmentedTabs,
  SurfaceBox,
  Switch,
  useTheme,
  type AppId,
} from "@crabui/ui";
import {
  useI18n,
  useShellStore,
  type BinaryAccessState,
  type DirectoryAccessState,
} from "../../state/shellStore";
import {
  L0_SECOND_LEVEL_DIRS,
  L2_BUILTIN_SYSTEM_APPS,
  isCrabAppId,
} from "../../state/windowHelpers";
import {
  SettingsBadgePill,
  SettingsDetailHeroCard,
  SettingsEntityListRow,
  SettingsRowCard,
} from "./SettingsPrimitives";

function DirectoryPermissionGroup({
  icon,
  title,
  items,
  appId,
  dirOptions,
  getPersistedDirectoryState,
  setAppDirectoryPermission,
}: {
  icon: React.ReactNode;
  title: string;
  items: Array<{ scopeKey: string }>;
  appId: AppId;
  dirOptions: Array<{ id: DirectoryAccessState; label: string }>;
  getPersistedDirectoryState: (
    appId: AppId,
    scopeKey: string
  ) => DirectoryAccessState;
  setAppDirectoryPermission: (
    appId: AppId,
    scopeKey: string,
    nextState: DirectoryAccessState
  ) => Promise<void>;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 7,
        marginTop: 2,
      }}
    >
      <div
        style={{
          fontSize: 12,
          fontWeight: 730,
          color: theme.textSecondary,
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        {icon}
        <span>{title}</span>
      </div>

      {items.map(({ scopeKey }) => (
        <SurfaceBox
          key={scopeKey}
          token={theme.inputWell}
          radius={12}
          innerStyle={{
            padding: "10px 14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <span
            style={{
              minWidth: 0,
              fontSize: 12.5,
              fontWeight: 740,
              fontFamily: "var(--crabui-font-mono)",
              color: theme.textPrimary,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {scopeKey}
          </span>

          <SegmentedTabs
            ariaLabel={t(
              `${scopeKey} 目录权限`,
              `${scopeKey} Directory Permission`
            )}
            value={getPersistedDirectoryState(appId, scopeKey)}
            onChange={(val) => void setAppDirectoryPermission(appId, scopeKey, val)}
            options={dirOptions}
          />
        </SurfaceBox>
      ))}
    </div>
  );
}

export function AppsSettingsPanel() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    appCatalog,
    installedAppIds,
    isAppDefaultVibeEnabled,
    setAppDefaultVibeEnabled,
    requestUninstallApp,
    reinstallApp,
    createDesktopShortcut,
    openApp,
    selectedSettingsAppId,
    setSelectedSettingsAppId,
    workspaces,
    resolveAppTitle,
    resolveAppDescription,
    resolveAppCategoryLabel,
    getPersistedDirectoryState,
    getPersistedNetworkState,
    getPersistedNotificationState,
    setAppDirectoryPermission,
    setAppNetworkPermission,
    setAppNotificationPermission,
  } = useShellStore();

  const installedSet = useMemo(
    () => new Set(installedAppIds),
    [installedAppIds]
  );

  const catalogMap = useMemo(() => {
    const map = new Map(appCatalog.map((item) => [item.app_id, item]));
    return map;
  }, [appCatalog]);

  const orderedAppIds = useMemo<AppId[]>(() => {
    const present = new Set<string>(L2_BUILTIN_SYSTEM_APPS);
    for (const entry of appCatalog) {
      present.add(entry.app_id);
    }
    const orderedKnown = APP_ORDER.filter((id) => present.has(id));
    const knownSet = new Set<string>(APP_ORDER);
    const thirdParty = Array.from(present)
      .filter((id) => !knownSet.has(id))
      .sort((a, b) => a.localeCompare(b));
    return [...orderedKnown, ...thirdParty];
  }, [appCatalog]);

  if (selectedSettingsAppId) {
    const appId = selectedSettingsAppId;
    const catEntry = catalogMap.get(appId);
    const isCrabApp = isCrabAppId(appId);
    const installed = !isCrabApp || installedSet.has(appId);
    const exposedTools = catEntry?.tools ?? [];
    const vibeSupported = Boolean(catEntry?.vibe?.supported);

    const dirOptions: Array<{ id: DirectoryAccessState; label: string }> = [
      { id: "unset", label: t("询问", "Ask") },
      { id: "denied", label: t("禁止", "Deny") },
      { id: "read", label: t("只读", "Read") },
      { id: "read_write", label: t("读写", "R/W") },
    ];

    const binaryOptions: Array<{ id: BinaryAccessState; label: string }> = [
      { id: "unset", label: t("询问", "Ask") },
      { id: "denied", label: t("禁止", "Deny") },
      { id: "allowed", label: t("允许", "Allow") },
    ];

    const workspaceScopes = workspaces.map((ws) => ({
      scopeKey: `workspaces/${ws.name}`,
    }));

    const systemScopes = L0_SECOND_LEVEL_DIRS.map((dirName) => ({
      scopeKey: dirName,
    }));

    return (
      <div
        data-settings-app-detail={appId}
        style={{ display: "flex", flexDirection: "column", gap: 14 }}
      >
        <SettingsDetailHeroCard
          icon={<AppIconBadge appId={appId} variant="list" />}
          title={resolveAppTitle(appId, locale)}
          badges={
            <>
              <SettingsBadgePill
                height={22}
                fontSize={11.8}
                icon={
                  !isCrabApp ? (
                    <LockKey size={10} weight="fill" aria-hidden="true" />
                  ) : undefined
                }
              >
                {resolveAppCategoryLabel(appId, locale)}
              </SettingsBadgePill>
              {catEntry?.version && (
                <SettingsBadgePill height={22} fontSize={11.5} monospace>
                  v{catEntry.version}
                </SettingsBadgePill>
              )}
              {exposedTools.length > 0 && (
                <SettingsBadgePill
                  height={22}
                  fontSize={11.8}
                  color={theme.accentCoral}
                >
                  {t(
                    `${exposedTools.length} 项 Harness 工具`,
                    `${exposedTools.length} Harness Tools`
                  )}
                </SettingsBadgePill>
              )}
              {!installed && (
                <SettingsBadgePill
                  height={22}
                  fontSize={11.8}
                  color={theme.textMuted}
                >
                  {t("已卸载", "Uninstalled")}
                </SettingsBadgePill>
              )}
            </>
          }
          description={resolveAppDescription(appId, locale)}
          actions={
            !installed ? (
              catEntry?.can_reinstall ? (
                <Button
                  data-reinstall-app-btn={appId}
                  variant="primary"
                  size="sm"
                  icon={
                    <DownloadSimple
                      size={12.5}
                      weight="bold"
                      aria-hidden="true"
                    />
                  }
                  onClick={() => void reinstallApp(appId)}
                >
                  {t("重新安装", "Reinstall")}
                </Button>
              ) : null
            ) : (
              <>
                {appId !== "settings" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openApp(appId)}
                  >
                    {t("打开", "Open")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  icon={
                    <ArrowSquareOut
                      size={12.5}
                      weight="bold"
                      aria-hidden="true"
                    />
                  }
                  onClick={() => void createDesktopShortcut("app", appId)}
                >
                  {t("桌面快捷方式", "Add Shortcut")}
                </Button>
                {isCrabApp ? (
                  <Button
                    data-uninstall-app-btn={appId}
                    variant="danger"
                    size="sm"
                    icon={<Trash size={12.5} weight="bold" aria-hidden="true" />}
                    onClick={() => requestUninstallApp(appId)}
                  >
                    {t("卸载", "Uninstall")}
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" disabled>
                    {t("系统内置", "Built-in")}
                  </Button>
                )}
              </>
            )
          }
        />

        {installed && exposedTools.length > 0 && (
          <SurfaceBox
            token={theme.inputWell}
            radius={15}
            innerStyle={{
              padding: "13px 15px",
              display: "flex",
              flexDirection: "column",
              gap: 9,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 12.8,
                  fontWeight: 740,
                  color: theme.textPrimary,
                }}
              >
                <Wrench
                  size={16}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.textSecondary}
                />
                <span>
                  {t(
                    "面向 Harness 暴露的应用工具",
                    "App Tools Exposed to Harness"
                  )}
                </span>
              </div>
              <span style={{ fontSize: 11.6, color: theme.textMuted }}>
                {t(
                  "支持前台窗口或 Headless 后台同步调用",
                  "Callable in visible or Headless mode"
                )}
              </span>
            </div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              {exposedTools.map((tool) => (
                <SurfaceBox
                  key={tool.name}
                  token={theme.pillControl}
                  radius={7}
                  title={tool.description}
                  innerStyle={{
                    padding: "3px 8px",
                    fontSize: 11.5,
                    fontWeight: 680,
                    fontFamily: "var(--crabui-font-mono)",
                    color: theme.textSecondary,
                  }}
                >
                  {tool.name}
                </SurfaceBox>
              ))}
            </div>
          </SurfaceBox>
        )}

        {installed && vibeSupported && (
          <SettingsRowCard
            radius={15}
            icon={
              <SelectionPlus
                size={19}
                weight="duotone"
                aria-hidden="true"
                color={theme.textSecondary}
                style={{ flexShrink: 0 }}
              />
            }
            title={t("默认开启 Vibe 模式", "Default Vibe Mode")}
            description={t(
              "使用该应用打开文件时自动进入 Vibe 批注态，仍可在窗口标题栏单独开关",
              "Auto-enable Vibe annotation mode when opening files; still toggleable per window"
            )}
            control={
              <Switch
                data-app-default-vibe-switch={appId}
                aria-label={t("默认开启 Vibe 模式", "Default Vibe Mode")}
                checked={isAppDefaultVibeEnabled(appId)}
                onChange={(enabled) => setAppDefaultVibeEnabled(appId, enabled)}
              />
            }
          />
        )}

        {installed && isCrabApp && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <span
                style={{
                  fontSize: 13.2,
                  fontWeight: 760,
                  color: theme.textPrimary,
                }}
              >
                {t("应用权限", "Permissions")}
              </span>
              <span
                style={{
                  fontSize: 11.8,
                  color: theme.textMuted,
                }}
              >
                {t(
                  "设为「询问」时，下次访问将弹窗请求授权",
                  "Set to Ask to prompt on next access"
                )}
              </span>
            </div>

            <SettingsRowCard
              padding="13px 15px"
              icon={
                <Bell
                  size={19}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.textSecondary}
                  style={{ flexShrink: 0 }}
                />
              }
              title={t("通知", "Notifications")}
              description={t(
                "管控应用通过 SDK 发送顶栏通知中心消息与桌面未读提醒",
                "Controls sending top-bar Notification Center alerts via SDK"
              )}
              control={
                <SegmentedTabs
                  ariaLabel={t("通知权限", "Notification Permission")}
                  value={getPersistedNotificationState(appId)}
                  onChange={(val) => void setAppNotificationPermission(appId, val)}
                  options={binaryOptions}
                />
              }
            />

            <SettingsRowCard
              padding="13px 15px"
              icon={
                <Globe
                  size={19}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.textSecondary}
                  style={{ flexShrink: 0 }}
                />
              }
              title={t("网络", "Network")}
              description={t(
                "统一管控 SDK 的 HTTP 请求、文件上传下载与 SSH/SFTP 远程连接",
                "Controls SDK HTTP requests, file transfers, and SSH/SFTP connections"
              )}
              control={
                <SegmentedTabs
                  ariaLabel={t("网络权限", "Network Permission")}
                  value={getPersistedNetworkState(appId)}
                  onChange={(val) => void setAppNetworkPermission(appId, val)}
                  options={binaryOptions}
                />
              }
            />

            <DirectoryPermissionGroup
              icon={
                <Folders
                  size={14}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.textSecondary}
                />
              }
              title={t("工作区目录", "Workspace Directories")}
              items={workspaceScopes}
              appId={appId}
              dirOptions={dirOptions}
              getPersistedDirectoryState={getPersistedDirectoryState}
              setAppDirectoryPermission={setAppDirectoryPermission}
            />

            <DirectoryPermissionGroup
              icon={
                <HardDrives
                  size={14}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.textSecondary}
                />
              }
              title={t("系统目录", "System Directories")}
              items={systemScopes}
              appId={appId}
              dirOptions={dirOptions}
              getPersistedDirectoryState={getPersistedDirectoryState}
              setAppDirectoryPermission={setAppDirectoryPermission}
            />

            <div
              style={{
                fontSize: 11.8,
                color: theme.textMuted,
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginTop: 2,
              }}
            >
              <ShieldCheck
                size={13.5}
                weight="fill"
                aria-hidden="true"
                color={theme.textMuted}
                style={{ flexShrink: 0 }}
              />
              <span>
                {t(
                  `应用自有目录 "apps/${appId}/data" 默认免授权读写`,
                  `App private directory "apps/${appId}/data" is always accessible`
                )}
              </span>
            </div>
          </div>
        )}

        {installed && !isCrabApp && (
          <SurfaceBox
            token={theme.inputWell}
            radius={14}
            innerStyle={{
              padding: "13px 15px",
              display: "flex",
              alignItems: "center",
              gap: 9,
              fontSize: 12.2,
              color: theme.textSecondary,
            }}
          >
            <ShieldCheck
              size={16}
              weight="duotone"
              aria-hidden="true"
              color={theme.textSecondary}
              style={{ flexShrink: 0 }}
            />
            <span>
              {t(
                "系统内置核心窗口，直接通过桌面外壳通道运行，无需配置应用沙箱权限。",
                "Built-in system window running directly in the desktop shell; no sandbox permissions required."
              )}
            </span>
          </SurfaceBox>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      {orderedAppIds.map((appId) => {
        const catEntry = catalogMap.get(appId);
        const isCrabApp = isCrabAppId(appId);
        const installed = !isCrabApp || installedSet.has(appId);
        const exposedTools = catEntry?.tools ?? [];
        const defaultVibeOn =
          installed &&
          Boolean(catEntry?.vibe?.supported) &&
          isAppDefaultVibeEnabled(appId);

        return (
          <SettingsEntityListRow
            key={appId}
            dataAttr="data-settings-app-row"
            dataVal={appId}
            dimmed={!installed}
            onClick={() => setSelectedSettingsAppId(appId)}
            icon={<AppIconBadge appId={appId} variant="list" />}
            title={resolveAppTitle(appId, locale)}
            badges={
              <>
                <SettingsBadgePill
                  icon={
                    !isCrabApp ? (
                      <LockKey size={10} weight="fill" aria-hidden="true" />
                    ) : undefined
                  }
                >
                  {resolveAppCategoryLabel(appId, locale)}
                </SettingsBadgePill>
                {exposedTools.length > 0 && (
                  <SettingsBadgePill color={theme.accentCoral}>
                    {t(
                      `${exposedTools.length} 项 Harness 工具`,
                      `${exposedTools.length} Harness Tools`
                    )}
                  </SettingsBadgePill>
                )}
                {defaultVibeOn && (
                  <SettingsBadgePill color={theme.textPrimary}>
                    {t("默认 Vibe", "Default Vibe")}
                  </SettingsBadgePill>
                )}
                {!installed && (
                  <SettingsBadgePill color={theme.textMuted}>
                    {t("已卸载", "Uninstalled")}
                  </SettingsBadgePill>
                )}
              </>
            }
            subtitle={resolveAppDescription(appId, locale)}
          />
        );
      })}
    </div>
  );
}
