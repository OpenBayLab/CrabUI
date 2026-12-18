import React from "react";
import {
  Cpu,
  HardDrives,
  Palette,
  SquaresFour,
  TextAa,
} from "@phosphor-icons/react";
import {
  EASE_FLUID_CSS,
  SurfaceBox,
  useLiquidPill,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";
import type { SettingsSection } from "../../state/windowHelpers";
import {
  getWindowTitleElementId,
  useWindowTitlebarDrag,
} from "../../wm/AppWindow";
import { WindowControls } from "../../wm/WindowControls";
import { AppsSettingsPanel } from "./AppsSettingsPanel";
import { HarnessSettingsPanel } from "./HarnessSettingsPanel";
import { SettingsBreadcrumbHeader } from "./SettingsPrimitives";
import {
  AppearanceSettingsPanel,
  StorageSettingsPanel,
  TypographySettingsPanel,
} from "./SettingsSectionPanels";

export function SettingsApp({ winId = "win-settings" }: { winId?: string }) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const { onTitlebarPointerDown, onTitlebarDoubleClick, isResizeLocked } =
    useWindowTitlebarDrag();
  const {
    settingsSection,
    openSettingsTo,
    harnesses,
    selectedSettingsHarnessId,
    setSelectedSettingsHarnessId,
    selectedSettingsAppId,
    setSelectedSettingsAppId,
    resolveAppTitle,
  } = useShellStore();

  const selectedSettingsHarness = selectedSettingsHarnessId
    ? harnesses.find((h) => h.id === selectedSettingsHarnessId) ?? null
    : null;

  const navItems: Array<{
    id: SettingsSection;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "appearance",
      label: t("外观与桌面", "Appearance"),
      icon: <Palette size={16} weight="duotone" aria-hidden="true" />,
    },
    {
      id: "typography",
      label: t("语言与字体", "Language & Fonts"),
      icon: <TextAa size={16} weight="duotone" aria-hidden="true" />,
    },
    {
      id: "harness",
      label: t("Harness 管理", "Harnesses"),
      icon: <Cpu size={16} weight="duotone" aria-hidden="true" />,
    },
    {
      id: "apps",
      label: t("应用管理", "Apps"),
      icon: <SquaresFour size={16} weight="duotone" aria-hidden="true" />,
    },
    {
      id: "storage",
      label: t("存储与数据", "Storage & Data"),
      icon: <HardDrives size={16} weight="duotone" aria-hidden="true" />,
    },
  ];

  const navPill = useLiquidPill({
    activeKey: settingsSection,
    axis: "y",
    durationMs: 245,
    maxStretchPx: 15,
  });

  const titlebarCursor = isResizeLocked ? "default" : "grab";
  const activeSectionLabel =
    navItems.find((i) => i.id === settingsSection)?.label ?? "";

  return (
    <div style={{ width: "100%", height: "100%", display: "flex" }}>
      <div
        style={{
          width: 210,
          height: "100%",
          flexShrink: 0,
          padding: "11px 14px 18px 18px",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div
          onPointerDown={onTitlebarPointerDown}
          onDoubleClick={onTitlebarDoubleClick}
          style={{
            height: 26,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            cursor: titlebarCursor,
          }}
        >
          <WindowControls winId={winId} />
          <span
            id={getWindowTitleElementId(winId)}
            style={{
              fontSize: 12,
              fontWeight: 720,
              color: theme.textMuted,
            }}
          >
            {t("设置", "Settings")}
          </span>
        </div>

        <div
          role="tablist"
          aria-orientation="vertical"
          aria-label={t("设置分类", "Settings Sections")}
          style={{
            position: "relative",
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          {navPill.ready && navPill.span > 0 && (
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                left: navPill.crossPos,
                top: 0,
                width: navPill.crossSpan || "100%",
                height: navPill.span,
                transform: `translate3d(0, ${navPill.pos}px, 0)`,
                pointerEvents: "none",
                zIndex: 0,
                willChange: "transform, height",
              }}
            >
              <SurfaceBox
                token={theme.sidebarCardActive}
                radius={12}
                exactSize={
                  navPill.crossSpan > 0
                    ? { w: navPill.crossSpan, h: navPill.span }
                    : undefined
                }
                style={{ width: "100%", height: "100%" }}
              />
            </div>
          )}

          {navItems.map((item) => {
            const active = settingsSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-settings-nav={item.id}
                ref={(node) => navPill.registerItem(item.id, node)}
                onClick={() => openSettingsTo(item.id)}
                style={{
                  position: "relative",
                  zIndex: 1,
                  height: 38,
                  width: "100%",
                  padding: "0 12px",
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 13,
                  fontWeight: active ? 730 : 580,
                  color: active ? theme.textPrimary : theme.textSecondary,
                  transition: `color 190ms ${EASE_FLUID_CSS}`,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                {!navPill.ready && active && (
                  <SurfaceBox
                    token={theme.sidebarCardActive}
                    radius={12}
                    style={{
                      position: "absolute",
                      inset: 0,
                      pointerEvents: "none",
                      zIndex: -1,
                    }}
                  />
                )}
                <span
                  style={{
                    color: active ? theme.textPrimary : theme.textMuted,
                    transition: `color 190ms ${EASE_FLUID_CSS}`,
                    display: "inline-flex",
                  }}
                >
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        style={{
          flex: 1,
          height: "100%",
          padding: "10px 10px 10px 0",
          minWidth: 0,
        }}
      >
        <SurfaceBox
          token={theme.windowInnerSheet}
          radius={theme.radii.windowInner}
          style={{ width: "100%", height: "100%" }}
          innerStyle={{
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            onPointerDown={onTitlebarPointerDown}
            onDoubleClick={onTitlebarDoubleClick}
            style={{
              height: 56,
              padding: "0 26px",
              borderBottom: `1px solid ${theme.divider}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              cursor: titlebarCursor,
              flexShrink: 0,
            }}
          >
            {settingsSection === "harness" && selectedSettingsHarness ? (
              <SettingsBreadcrumbHeader
                backDataAttr="data-settings-harness-back"
                backTitle={t("返回 Harness 列表", "Back to Harnesses")}
                parentLabel={navItems.find((i) => i.id === "harness")?.label}
                currentLabel={selectedSettingsHarness.name}
                onBack={() => setSelectedSettingsHarnessId(null)}
              />
            ) : settingsSection === "apps" && selectedSettingsAppId ? (
              <SettingsBreadcrumbHeader
                backDataAttr="data-settings-apps-back"
                backTitle={t("返回应用列表", "Back to Apps")}
                parentLabel={navItems.find((i) => i.id === "apps")?.label}
                currentLabel={resolveAppTitle(selectedSettingsAppId, locale)}
                onBack={() => setSelectedSettingsAppId(null)}
              />
            ) : (
              <span
                style={{
                  fontSize: 15.5,
                  fontWeight: 780,
                  color: theme.textPrimary,
                }}
              >
                {activeSectionLabel}
              </span>
            )}
          </div>

          <div
            role="tabpanel"
            aria-label={activeSectionLabel}
            style={{
              flex: 1,
              padding: "22px 26px",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 18,
            }}
          >
            {settingsSection === "appearance" && <AppearanceSettingsPanel />}
            {settingsSection === "typography" && <TypographySettingsPanel />}
            {settingsSection === "harness" && <HarnessSettingsPanel />}
            {settingsSection === "apps" && <AppsSettingsPanel />}
            {settingsSection === "storage" && <StorageSettingsPanel />}
          </div>
        </SurfaceBox>
      </div>
    </div>
  );
}
