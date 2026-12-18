import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AppWindow as AppWindowIcon,
  ArrowSquareOut,
  Power,
  Trash,
} from "@phosphor-icons/react";
import {
  APP_ORDER,
  AppIconBadge,
  ContextMenu,
  CrabTrayGlyph,
  Superellipse,
  SurfaceBox,
  TASKBAR_HEIGHT,
  clientToStagePoint,
  getStagePortalRoot,
  useOutsideAndEscapeDismiss,
  useTheme,
  type AppId,
  type ContextMenuItem,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { isCrabAppId } from "../state/windowHelpers";

export function StartMenu({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    availableStartAppIds,
    openApp,
    createDesktopShortcut,
    requestUninstallApp,
    requestExitSystem,
    resolveAppTitle,
    isAppMultiWindow,
  } = useShellStore();

  const [hoveredAppId, setHoveredAppId] = useState<AppId | null>(null);
  const [exitHovered, setExitHovered] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) setCtxMenu(null);
  }, [open]);

  useOutsideAndEscapeDismiss({
    active: open,
    onDismiss: onClose,
    ignoreRefs: [panelRef],
    ignoreSelector: "[data-start-button], [data-context-menu]",
  });

  if (!open || typeof document === "undefined") return null;

  const availableSet = new Set(availableStartAppIds);
  const builtinOrdered = APP_ORDER.filter((id) => availableSet.has(id));
  const builtinSet = new Set<string>(APP_ORDER);
  const thirdPartyOrdered = availableStartAppIds
    .filter((id) => !builtinSet.has(id))
    .sort((a, b) => a.localeCompare(b));
  const visibleApps: AppId[] = [...builtinOrdered, ...thirdPartyOrdered];

  const handleTileContextMenu = (e: React.MouseEvent, appId: AppId) => {
    e.preventDefault();
    e.stopPropagation();
    const multiInstance = isAppMultiWindow(appId);
    const items: ContextMenuItem[] = [
      {
        id: "open",
        label: multiInstance
          ? t("打开新窗口", "Open New Window")
          : t("打开", "Open"),
        icon: <AppWindowIcon size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => {
          openApp(appId);
          onClose();
        },
      },
      {
        id: "add-shortcut",
        label: t("添加快捷方式到桌面", "Add Shortcut to Desktop"),
        icon: <ArrowSquareOut size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => {
          void createDesktopShortcut("app", appId);
        },
      },
      ...(isCrabAppId(appId)
        ? [
            {
              id: "uninstall",
              label: t("卸载应用", "Uninstall App"),
              icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
              danger: true,
              dividerBefore: true,
              onClick: () => {
                onClose();
                requestUninstallApp(appId);
              },
            },
          ]
        : []),
    ];
    const pt = clientToStagePoint(e.clientX, e.clientY);
    setCtxMenu({ x: pt.x, y: pt.y, items });
  };

  return createPortal(
    <>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="false"
        aria-label={t("开始菜单", "Start Menu")}
        data-start-menu="true"
        onContextMenu={(e) => e.preventDefault()}
        style={{
          position: "fixed",
          left: 12,
          bottom: TASKBAR_HEIGHT + 8,
          zIndex: 9200,
        }}
      >
        <SurfaceBox
          token={theme.popoverSurface}
          radius={22}
          style={{ width: 388 }}
          innerStyle={{
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div
            style={{
              padding: "12px 12px 10px",
              display: "grid",
              gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
              gap: 4,
            }}
          >
            {visibleApps.map((appId) => {
              const hovered = hoveredAppId === appId;
              return (
                <button
                  key={appId}
                  type="button"
                  data-start-app={appId}
                  onMouseEnter={() => setHoveredAppId(appId)}
                  onMouseLeave={() => setHoveredAppId(null)}
                  onClick={() => {
                    openApp(appId);
                    onClose();
                  }}
                  onContextMenu={(e) => handleTileContextMenu(e, appId)}
                  style={{ cursor: "pointer", padding: 0 }}
                >
                  <Superellipse
                    radius={13}
                    fill={hovered ? theme.hoverBg : "transparent"}
                    rim={false}
                    innerStyle={{
                      padding: "10px 6px 9px",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <AppIconBadge appId={appId} variant="start" />
                    <div
                      style={{
                        width: "100%",
                        textAlign: "center",
                        fontSize: 12,
                        fontWeight: 640,
                        color: theme.textPrimary,
                        lineHeight: 1.25,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {resolveAppTitle(appId, locale)}
                    </div>
                  </Superellipse>
                </button>
              );
            })}
          </div>

          <div
            style={{
              padding: "8px 12px 10px",
              borderTop: `1px solid ${theme.divider}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                paddingLeft: 4,
              }}
            >
              <CrabTrayGlyph
                theme={theme.isDarkText ? "light" : "dark"}
                size={14}
              />
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 760,
                  color: theme.textSecondary,
                  letterSpacing: "-0.01em",
                }}
              >
                Crab<span style={{ color: theme.accentCoral }}>UI</span>
              </span>
            </div>

            <button
              type="button"
              data-start-exit="true"
              onMouseEnter={() => setExitHovered(true)}
              onMouseLeave={() => setExitHovered(false)}
              onClick={() => {
                onClose();
                requestExitSystem();
              }}
              style={{ height: 30, padding: 0, cursor: "pointer", flexShrink: 0 }}
            >
              <Superellipse
                radius={9}
                fill={exitHovered ? theme.dangerSoftBg : theme.inputWell.fill}
                rim
                rimColor={
                  exitHovered ? theme.dangerAction.rimStops.mid : theme.divider
                }
                style={{ height: "100%" }}
                innerStyle={{
                  padding: "0 11px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 680,
                  color: exitHovered ? theme.dangerText : theme.textPrimary,
                  whiteSpace: "nowrap",
                }}
              >
                <Power
                  size={13.5}
                  weight="bold"
                  aria-hidden="true"
                  color={exitHovered ? theme.dangerText : theme.accentCoral}
                />
                <span>{t("退出 CrabUI", "Exit CrabUI")}</span>
              </Superellipse>
            </button>
          </div>
        </SurfaceBox>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          ariaLabel={t("应用菜单", "App Context Menu")}
          items={ctxMenu.items}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </>,
    getStagePortalRoot()
  );
}
