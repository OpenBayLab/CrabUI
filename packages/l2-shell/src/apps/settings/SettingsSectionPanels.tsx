import { hostPathKey, joinHostPath } from "../../hostPath";
import { useEffect, useState } from "react";
import {
  ArrowCounterClockwise,
  CheckCircle,
  Folder,
  FolderOpen,
  GlobeSimple,
  HardDrives,
} from "@phosphor-icons/react";
import type { L0PluralDirName } from "@crabui/shell-bridge";
import {
  Button,
  Dropdown,
  OPEN_SOURCE_FONT_PRESETS,
  SYSTEM_WALLPAPERS,
  SegmentedTabs,
  Slider,
  Superellipse,
  SurfaceBox,
  getFontPresetName,
  getWallpaperText,
  resolveWallpaperUrl,
  solidRim,
  useTheme,
  type LocaleId,
  type UiScalePercent,
} from "@crabui/ui";
import { DataRootMigrateModal } from "../../primitives/AddWorkspaceModal";
import { useI18n, useShellStore } from "../../state/shellStore";
import { SettingsBadgePill, SettingsRowCard } from "./SettingsPrimitives";

const LANGUAGE_OPTIONS: Array<{
  id: LocaleId;
  label: string;
  description: string;
}> = [
  {
    id: "zh-CN",
    label: "简体中文",
    description: "Simplified Chinese (zh-CN)",
  },
  {
    id: "en-US",
    label: "English",
    description: "English (United States)",
  },
];

export function AppearanceSettingsPanel() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    themeMode,
    setThemeMode,
    wallpaperId,
    setWallpaperId,
    uiScale,
    setUiScale,
    volume,
    setVolume,
  } = useShellStore();

  const uiScaleOptions: Array<{ id: `${UiScalePercent}`; label: string }> = [
    { id: "90", label: "90%" },
    { id: "100", label: t("100%（推荐）", "100% (Default)") },
    { id: "110", label: "110%" },
    { id: "125", label: "125%" },
    { id: "150", label: "150%" },
  ];

  const scaleTitle = t("界面显示缩放（百分比）", "Display Scaling (%)");
  const volumeTitle = t("系统提示与媒体音量", "System & Media Volume");

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span
          style={{
            fontSize: 13,
            fontWeight: 720,
            color: theme.textPrimary,
          }}
        >
          {t("系统主题配色", "System Theme")}
        </span>
        <div
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}
        >
          {[
            {
              id: "light" as const,
              title: t("Light · 铂白微陶", "Light · Platinum Ceramic"),
              desc: t(
                "实体哑光铂白分层，全天明亮专注",
                "Matte platinum layered surfaces for bright clarity"
              ),
              bg: "#ECEFF4",
              card: "#FFFFFF",
              btn: "#181B22",
            },
            {
              id: "dark" as const,
              title: t("Dark · 钛银黑曜", "Dark · Titanium Obsidian"),
              desc: t(
                "温润碳黑与钛银细边，暗光低疲劳",
                "Warm carbon slate with titanium rims for low-glare focus"
              ),
              bg: "#13151A",
              card: "#1F232C",
              btn: "#FF5536",
            },
          ].map((opt) => {
            const selected = themeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selected}
                data-theme-card={opt.id}
                onClick={() => setThemeMode(opt.id)}
                style={{ cursor: "pointer", padding: 0, textAlign: "left" }}
              >
                <SurfaceBox
                  token={{
                    fill: theme.inputWell.fill,
                    rimStops: solidRim(
                      selected ? theme.accentCoral : theme.divider
                    ),
                    rimWidth: selected ? 1.6 : 1,
                  }}
                  radius={16}
                  innerStyle={{
                    padding: 14,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <Superellipse
                    aria-hidden="true"
                    radius={10}
                    fill={opt.bg}
                    rim
                    rimColor={theme.divider}
                    style={{ height: 74 }}
                    innerStyle={{
                      padding: 12,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <div
                      style={{
                        width: "68%",
                        height: "100%",
                        background: opt.card,
                        border: "1px solid rgba(128,136,152,0.25)",
                      }}
                    />
                    <div
                      style={{
                        width: 34,
                        height: 18,
                        background: opt.btn,
                      }}
                    />
                  </Superellipse>

                  <div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 740,
                        color: theme.textPrimary,
                      }}
                    >
                      {opt.title}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: theme.textSecondary,
                        marginTop: 2,
                      }}
                    >
                      {opt.desc}
                    </div>
                  </div>
                </SurfaceBox>
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span
            style={{
              fontSize: 13,
              fontWeight: 720,
              color: theme.textPrimary,
            }}
          >
            {t("系统桌面壁纸", "Desktop Wallpapers")}
          </span>
          <span style={{ fontSize: 12, color: theme.textMuted }}>
            {t(
              "内置 6 套独立矢量壁纸 · 自动跟随浅色 / 深色主题切换",
              "6 standalone vector wallpapers · Auto-adapts to Light & Dark themes"
            )}
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 11,
          }}
        >
          {SYSTEM_WALLPAPERS.map((wp) => {
            const active = wallpaperId === wp.id;
            const wpText = getWallpaperText(wp.id, locale);
            return (
              <button
                key={wp.id}
                type="button"
                aria-pressed={active}
                data-wallpaper-card={wp.id}
                onClick={() => setWallpaperId(wp.id)}
                style={{ cursor: "pointer", padding: 0, textAlign: "left" }}
              >
                <SurfaceBox
                  token={{
                    fill: theme.inputWell.fill,
                    rimStops: solidRim(
                      active ? theme.accentCoral : theme.divider
                    ),
                    rimWidth: active ? 1.6 : 1,
                  }}
                  radius={14}
                  innerStyle={{
                    padding: 9,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <Superellipse
                    aria-hidden="true"
                    radius={9}
                    fill={theme.barBg}
                    rim
                    rimColor={theme.divider}
                    style={{
                      width: "100%",
                      aspectRatio: "16 / 10",
                      overflow: "hidden",
                    }}
                  >
                    <img
                      src={resolveWallpaperUrl(wp.id, themeMode)}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                        display: "block",
                      }}
                    />
                  </Superellipse>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      padding: "0 2px",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12.6,
                          fontWeight: 740,
                          color: theme.textPrimary,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {wpText.name}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: theme.textSecondary,
                          marginTop: 1,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {wpText.subtitle}
                      </div>
                    </div>

                    {active && (
                      <CheckCircle
                        size={15}
                        weight="fill"
                        aria-hidden="true"
                        color={theme.accentCoral}
                        style={{ flexShrink: 0 }}
                      />
                    )}
                  </div>
                </SurfaceBox>
              </button>
            );
          })}
        </div>
      </div>

      <SettingsRowCard
        title={scaleTitle}
        description={t(
          "调整全局文字、图标与窗口的显示比例",
          "Scale global typography, desktop icons, and window chrome"
        )}
        control={
          <SegmentedTabs
            variant="action"
            ariaLabel={scaleTitle}
            options={uiScaleOptions}
            value={`${uiScale}` as `${UiScalePercent}`}
            onChange={(id) => setUiScale(Number(id) as UiScalePercent)}
          />
        }
      />

      <SettingsRowCard
        title={volumeTitle}
        description={t(
          "与顶栏右侧音量控制滑杆实时同步",
          "Synced in real time with the top menu bar volume slider"
        )}
        control={
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Slider
              ariaLabel={volumeTitle}
              value={volume}
              min={0}
              max={100}
              onChange={setVolume}
              width={140}
            />
            <span
              style={{
                width: 36,
                textAlign: "right",
                fontSize: 12,
                fontWeight: 680,
                color: theme.textPrimary,
              }}
            >
              {volume}%
            </span>
          </div>
        }
      />
    </>
  );
}

export function TypographySettingsPanel() {
  const theme = useTheme();
  const { locale, setLocale, t } = useI18n();
  const { fontPresetId, setFontPresetId } = useShellStore();
  const languageTitle = t("界面显示语言", "System Language");

  return (
    <>
      <SettingsRowCard
        icon={
          <GlobeSimple
            size={18}
            weight="duotone"
            aria-hidden="true"
            color={theme.textSecondary}
          />
        }
        title={languageTitle}
        description={t(
          "实时切换桌面壳层、系统菜单与全部内置应用的界面语言",
          "Switch desktop shell, menus, and built-in apps between Chinese and English"
        )}
        control={
          <Dropdown
            ariaLabel={languageTitle}
            value={locale}
            width={216}
            options={LANGUAGE_OPTIONS}
            onSelect={(id) => setLocale(id as LocaleId)}
          />
        }
      />

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span
          style={{
            fontSize: 13,
            fontWeight: 720,
            color: theme.textPrimary,
          }}
        >
          {t("界面字体", "Interface Font")}
        </span>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 10,
          }}
        >
          {OPEN_SOURCE_FONT_PRESETS.map((preset) => {
            const selected = fontPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                data-font-card={preset.id}
                onClick={() => setFontPresetId(preset.id)}
                style={{ cursor: "pointer", padding: 0, textAlign: "left" }}
              >
                <SurfaceBox
                  token={{
                    fill: theme.inputWell.fill,
                    rimStops: solidRim(
                      selected ? theme.accentCoral : theme.divider
                    ),
                    rimWidth: selected ? 1.6 : 1,
                  }}
                  radius={13}
                  innerStyle={{
                    padding: "13px 15px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <span
                    style={{
                      fontFamily: preset.fontFamily,
                      fontSize: 15,
                      fontWeight: 600,
                      lineHeight: 1.35,
                      color: theme.textPrimary,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {getFontPresetName(preset, locale)}
                  </span>
                  {selected && (
                    <CheckCircle
                      size={16}
                      weight="fill"
                      aria-hidden="true"
                      color={theme.accentCoral}
                      style={{ flexShrink: 0 }}
                    />
                  )}
                </SurfaceBox>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

const L0_SUBDIR_ORDER: readonly L0PluralDirName[] = [
  "configs",
  "workspaces",
  "apps",
  "sessions",
  "notifications",
  "logs",
];

export function StorageSettingsPanel() {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    dataRoot,
    defaultDataRoot,
    storageOverview,
    dataRootMigration,
    fsChangeVersion,
    refreshStorageOverview,
    resetDataRootToDefault,
  } = useShellStore();
  const [migrateOpen, setMigrateOpen] = useState(false);

  useEffect(() => {
    void refreshStorageOverview();
  }, [dataRoot, fsChangeVersion, refreshStorageOverview]);

  const isDefaultRoot =
    Boolean(dataRoot) &&
    Boolean(defaultDataRoot) &&
    hostPathKey(dataRoot) === hostPathKey(defaultDataRoot);
  const isMigrating = Boolean(dataRootMigration);

  const getSubdirDescription = (dir: L0PluralDirName): string => {
    switch (dir) {
      case "configs":
        return t("系统偏好、工作区与权限配置", "Preferences, workspaces & permissions");
      case "workspaces":
        return t("系统桌面与托管工作区文件", "Desktop & managed workspace files");
      case "apps":
        return t("已安装应用包、私有数据与控制台日志", "Installed app bundles, data & console");
      case "sessions":
        return t("Agent 历史会话与消息记录", "Agent chat sessions & messages");
      case "notifications":
        return t("系统通知中心持久化记录", "System notification records");
      case "logs":
      default:
        return t("系统工具分卷脱敏审计日志", "Redacted tool invocation audit logs");
    }
  };

  const itemsByDir = new Map(
    (storageOverview?.items ?? []).map((item) => [item.dir, item])
  );
  const totalBytes = storageOverview?.total_bytes ?? 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <SurfaceBox
        token={theme.inputWell}
        radius={15}
        innerStyle={{
          padding: "16px 18px",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <HardDrives
              size={20}
              weight="duotone"
              aria-hidden="true"
              color={theme.textSecondary}
              style={{ flexShrink: 0 }}
            />
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <span
                  style={{
                    fontSize: 13.5,
                    fontWeight: 760,
                    color: theme.textPrimary,
                  }}
                >
                  {t("数据存储根目录", "Data Storage Root")}
                </span>
                <SettingsBadgePill
                  fontSize={12}
                  color={
                    isDefaultRoot ? theme.textSecondary : theme.textPrimary
                  }
                >
                  {isDefaultRoot
                    ? t("默认位置", "Default")
                    : t("已迁移自定义位置", "Custom")}
                </SettingsBadgePill>
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: theme.textMuted,
                  marginTop: 2,
                }}
              >
                {t(
                  "更改路径后 CrabUI 将自动把全部配置、托管工作区、已安装应用与历史会话迁移至新位置",
                  "Changing this path automatically migrates all configs, managed workspaces, apps, and sessions to the new location"
                )}
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            {!isDefaultRoot && Boolean(defaultDataRoot) && (
              <Button
                data-reset-dataroot-btn="true"
                variant="ghost"
                size="sm"
                disabled={isMigrating}
                icon={
                  <ArrowCounterClockwise
                    size={12.5}
                    weight="bold"
                    aria-hidden="true"
                  />
                }
                onClick={() => {
                  void resetDataRootToDefault().catch(() => undefined);
                }}
              >
                {t("恢复默认路径", "Restore Default")}
              </Button>
            )}
            <Button
              data-change-dataroot-btn="true"
              variant="primary"
              size="sm"
              disabled={isMigrating}
              icon={<FolderOpen size={13} weight="bold" aria-hidden="true" />}
              onClick={() => setMigrateOpen(true)}
            >
              {t("更改位置并迁移...", "Change & Migrate...")}
            </Button>
          </div>
        </div>

        <Superellipse
          data-current-dataroot-box="true"
          radius={10}
          fill={theme.barBg}
          rim
          rimColor={theme.divider}
          innerStyle={{
            padding: "10px 13px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <span
            style={{
              fontSize: 12.8,
              fontWeight: 740,
              fontFamily: "var(--crabui-font-mono)",
              color: theme.textPrimary,
              wordBreak: "break-all",
            }}
          >
            {dataRoot ? joinHostPath(dataRoot, "") : ""}
          </span>
        </Superellipse>
      </SurfaceBox>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <span
            style={{
              fontSize: 13,
              fontWeight: 720,
              color: theme.textPrimary,
            }}
          >
            {t("二级目录占用概览", "Subdirectory Storage Usage")}
          </span>
          <span
            style={{
              fontSize: 12,
              fontWeight: 680,
              color: theme.textSecondary,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {t("总计 ", "Total ")}
            {formatStorageBytes(totalBytes)}
          </span>
        </div>

        <div
          role="list"
          aria-label={t("二级目录占用概览", "Subdirectory Storage Usage")}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 10,
          }}
        >
          {L0_SUBDIR_ORDER.map((dir) => {
            const stat = itemsByDir.get(dir);
            const sizeBytes = stat?.size_bytes ?? 0;
            const fileCount = stat?.file_count ?? 0;
            return (
              <div
                key={dir}
                role="listitem"
                aria-label={`${dir}/ ${formatStorageBytes(sizeBytes)}`}
                data-storage-subdir={dir}
              >
                <SurfaceBox
                  token={theme.inputWell}
                  radius={12}
                  innerStyle={{
                    padding: "11px 13px",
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
                      gap: 9,
                      minWidth: 0,
                    }}
                  >
                    <Folder
                      size={16}
                      weight="duotone"
                      aria-hidden="true"
                      color={theme.accentCoral}
                      style={{ flexShrink: 0 }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12.6,
                          fontWeight: 740,
                          fontFamily: "var(--crabui-font-mono)",
                          color: theme.textPrimary,
                        }}
                      >
                        {dir}/
                      </div>
                      <div
                        style={{
                          fontSize: 11.6,
                          color: theme.textMuted,
                          marginTop: 1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {getSubdirDescription(dir)}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      textAlign: "right",
                      flexShrink: 0,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 12.4,
                        fontWeight: 730,
                        color: theme.textPrimary,
                      }}
                    >
                      {formatStorageBytes(sizeBytes)}
                    </div>
                    <div
                      style={{
                        fontSize: 11.4,
                        color: theme.textMuted,
                        marginTop: 1,
                      }}
                    >
                      {t(`${fileCount} 个文件`, `${fileCount} files`)}
                    </div>
                  </div>
                </SurfaceBox>
              </div>
            );
          })}
        </div>
      </div>

      <DataRootMigrateModal
        open={migrateOpen}
        onClose={() => setMigrateOpen(false)}
      />
    </div>
  );
}
