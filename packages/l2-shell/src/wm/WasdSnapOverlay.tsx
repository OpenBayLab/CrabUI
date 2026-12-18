import { X } from "@phosphor-icons/react";
import {
  KeycapBadge,
  Superellipse,
  SurfaceBox,
  TASKBAR_HEIGHT,
  solidRim,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { computeSnapBounds, type SnapZone } from "../state/windowHelpers";

interface SnapPresetOption {
  zone: SnapZone;
  keysLabel: string;
  windowTitle: string;
  windowTitleEn: string;
  tabDetachTitle: string;
  tabDetachTitleEn: string;
  previewRect: { left: string; top: string; width: string; height: string };
}

const SNAP_OPTIONS: SnapPresetOption[] = [
  {
    zone: "left",
    keysLabel: "A",
    windowTitle: "左半屏",
    windowTitleEn: "Left Half",
    tabDetachTitle: "独立至左半屏",
    tabDetachTitleEn: "Pop Left Half",
    previewRect: { left: "6%", top: "8%", width: "42%", height: "84%" },
  },
  {
    zone: "max",
    keysLabel: "W",
    windowTitle: "放大铺满",
    windowTitleEn: "Maximize",
    tabDetachTitle: "独立并铺满",
    tabDetachTitleEn: "Pop Maximized",
    previewRect: { left: "6%", top: "8%", width: "88%", height: "84%" },
  },
  {
    zone: "center",
    keysLabel: "S",
    windowTitle: "居中窗口",
    windowTitleEn: "Center",
    tabDetachTitle: "独立居中窗口",
    tabDetachTitleEn: "Pop Centered",
    previewRect: { left: "18%", top: "16%", width: "64%", height: "68%" },
  },
  {
    zone: "right",
    keysLabel: "D",
    windowTitle: "右半屏",
    windowTitleEn: "Right Half",
    tabDetachTitle: "独立至右半屏",
    tabDetachTitleEn: "Pop Right Half",
    previewRect: { left: "52%", top: "8%", width: "42%", height: "84%" },
  },
];

export function WasdSnapOverlay() {
  const theme = useTheme();
  const { isEn, t } = useI18n();
  const {
    getWindowById,
    getWindowTitle,
    draggingWinId,
    holdingTaskbarWinId,
    draggingAgentTabId,
    isAgentForcedMaximized,
    isAppAttachable,
    previewSnapZone,
    setPreviewSnapZone,
    previewSpaceAction,
    setPreviewSpaceAction,
    previewEscAction,
    setPreviewEscAction,
    clearHudSession,
    snapWindow,
    closeWindow,
    attachWindowToAgent,
    detachTabFromAgent,
    closeAgentRightTab,
  } = useShellStore();

  const targetWinId = draggingWinId ?? holdingTaskbarWinId;
  const targetWin = targetWinId ? getWindowById(targetWinId) : undefined;
  const isTabMode = Boolean(draggingAgentTabId);

  if (!targetWin && !isTabMode) return null;

  const canAppEmbed = Boolean(
    targetWin && isAppAttachable(targetWin.appId)
  );
  const showSpaceCard = isTabMode || canAppEmbed;
  const snapLocked = Boolean(
    targetWin?.appId === "agent-chat" && isAgentForcedMaximized
  );

  const ghostBounds = previewSnapZone
    ? computeSnapBounds(previewSnapZone)
    : previewSpaceAction && canAppEmbed
      ? computeSnapBounds("right")
      : previewSpaceAction && isTabMode
        ? computeSnapBounds("center")
        : null;

  const hudWidth = isTabMode ? 864 : showSpaceCard ? 798 : 624;

  const headerTitle = isTabMode
    ? t("会话标签排布快捷键", "Session Tab Snap Shortcuts")
    : holdingTaskbarWinId && targetWin
      ? `${t("底栏快捷操作", "Taskbar Actions")} · ${getWindowTitle(targetWin.winId)}`
      : t("窗口空间排布快捷键", "Window Snap Shortcuts");

  const headerHint = isTabMode
    ? t(
        "左右拖动可排序 · 敲击 W / A / S / D 独立并分屏 · Space 弹出为独立窗口 · Esc 关闭",
        "Drag to reorder · W / A / S / D pop & snap · Space pop out · Esc close"
      )
    : canAppEmbed
      ? t(
          "敲击 W / A / S / D 桌面分屏 · Space 嵌入「Agent 会话」右侧标签栏 · Esc 关闭窗口",
          "Press W / A / S / D to snap · Space to embed in Agent Chat · Esc to close"
        )
      : t(
          "敲击 W / A / S / D 桌面快速分屏 · Esc 关闭当前窗口",
          "Press W / A / S / D to snap window · Esc to close window"
        );

  const spaceTitle = isTabMode
    ? t("弹出为独立窗口", "Pop Out Window")
    : t("嵌入 Agent 会话", "Embed in Chat");
  const escTitle = isTabMode
    ? t("关闭该标签", "Close Tab")
    : t("关闭窗口", "Close Window");

  return (
    <>
      {ghostBounds && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            left: ghostBounds.x,
            top: ghostBounds.y,
            width: ghostBounds.width,
            height: ghostBounds.height,
            zIndex: 8500,
            pointerEvents: "none",
          }}
        >
          <Superellipse
            radius={theme.radii.windowOuter}
            fill={
              theme.isDarkText
                ? "rgba(255, 77, 45, 0.08)"
                : "rgba(255, 85, 54, 0.13)"
            }
            rimColor={theme.accentCoral}
            rimWidth={2}
            style={{ width: "100%", height: "100%" }}
          />
        </div>
      )}

      <div
        role="region"
        aria-label={headerTitle}
        data-wasd-hud="true"
        style={{
          position: "fixed",
          bottom: TASKBAR_HEIGHT + 16,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 9200,
        }}
      >
        <SurfaceBox
          token={theme.popoverSurface}
          radius={20}
          style={{ width: hudWidth }}
          innerStyle={{
            padding: "12px 15px 13px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <span
              style={{
                fontSize: 13,
                fontWeight: 780,
                color: theme.textPrimary,
                whiteSpace: "nowrap",
              }}
            >
              {headerTitle}
            </span>
            <span
              style={{
                fontSize: 12,
                color: theme.textSecondary,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {headerHint}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "stretch", gap: 10 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(4, 1fr)",
                gap: 8,
                flex: 1,
                opacity: snapLocked ? 0.42 : 1,
                pointerEvents: snapLocked ? "none" : "auto",
              }}
            >
              {SNAP_OPTIONS.map((opt) => {
                const selected = previewSnapZone === opt.zone;
                const label = isTabMode
                  ? isEn
                    ? opt.tabDetachTitleEn
                    : opt.tabDetachTitle
                  : isEn
                    ? opt.windowTitleEn
                    : opt.windowTitle;
                return (
                  <button
                    key={opt.zone}
                    type="button"
                    disabled={snapLocked}
                    aria-label={`${label} (${opt.keysLabel})`}
                    data-wasd-zone-card={opt.zone}
                    onPointerEnter={() => {
                      setPreviewSpaceAction(false);
                      setPreviewEscAction(false);
                      setPreviewSnapZone(opt.zone);
                    }}
                    onPointerLeave={() => setPreviewSnapZone(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isTabMode && draggingAgentTabId) {
                        const tabId = draggingAgentTabId;
                        clearHudSession();
                        detachTabFromAgent(tabId, opt.zone);
                        return;
                      }
                      if (targetWin && !snapLocked) {
                        const winId = targetWin.winId;
                        clearHudSession();
                        snapWindow(winId, opt.zone);
                      }
                    }}
                    style={{
                      padding: 0,
                      cursor: snapLocked ? "default" : "pointer",
                      textAlign: "left",
                    }}
                  >
                    <SurfaceBox
                      token={{
                        fill: selected ? theme.hoverBg : theme.inputWell.fill,
                        rimStops: solidRim(
                          selected
                            ? theme.accentCoral
                            : theme.inputWell.rimStops.mid
                        ),
                        rimWidth: selected ? 1.4 : 1,
                      }}
                      radius={12}
                      style={{ height: "100%" }}
                      innerStyle={{
                        padding: "9px 10px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 7,
                      }}
                    >
                      <div
                        aria-hidden="true"
                        style={{
                          position: "relative",
                          width: "100%",
                          height: 34,
                          background: theme.tabRail.fill,
                          border: `1px solid ${theme.divider}`,
                        }}
                      >
                        <div
                          style={{
                            position: "absolute",
                            left: opt.previewRect.left,
                            top: opt.previewRect.top,
                            width: opt.previewRect.width,
                            height: opt.previewRect.height,
                            background: selected
                              ? theme.accentCoral
                              : theme.textSecondary,
                            opacity: selected ? 0.92 : 0.48,
                          }}
                        />
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 4,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 680,
                            color: theme.textPrimary,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {label}
                        </span>
                        <KeycapBadge
                          label={opt.keysLabel}
                          size="sm"
                          tone={selected ? "accent" : "neutral"}
                        />
                      </div>
                    </SurfaceBox>
                  </button>
                );
              })}
            </div>

            {showSpaceCard && (
              <>
                <div
                  aria-hidden="true"
                  style={{
                    width: 1,
                    background: theme.divider,
                    margin: "2px 0",
                    flexShrink: 0,
                  }}
                />

                <button
                  type="button"
                  aria-label={`${spaceTitle} (Space)`}
                  data-wasd-space-card="true"
                  onPointerEnter={() => {
                    setPreviewSnapZone(null);
                    setPreviewEscAction(false);
                    setPreviewSpaceAction(true);
                  }}
                  onPointerLeave={() => setPreviewSpaceAction(false)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isTabMode && draggingAgentTabId) {
                      const tabId = draggingAgentTabId;
                      clearHudSession();
                      detachTabFromAgent(tabId);
                      return;
                    }
                    if (targetWin && canAppEmbed) {
                      const winId = targetWin.winId;
                      clearHudSession();
                      attachWindowToAgent(winId);
                    }
                  }}
                  style={{
                    width: isTabMode ? 162 : 158,
                    padding: 0,
                    cursor: "pointer",
                    flexShrink: 0,
                    textAlign: "left",
                  }}
                >
                  <SurfaceBox
                    token={{
                      fill: previewSpaceAction
                        ? theme.hoverBg
                        : theme.inputWell.fill,
                      rimStops: solidRim(
                        previewSpaceAction
                          ? theme.accentCoral
                          : theme.inputWell.rimStops.mid
                      ),
                      rimWidth: previewSpaceAction ? 1.5 : 1.05,
                    }}
                    radius={12}
                    style={{ height: "100%" }}
                    innerStyle={{
                      padding: "9px 10px",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      gap: 7,
                    }}
                  >
                    <div
                      aria-hidden="true"
                      style={{
                        position: "relative",
                        width: "100%",
                        height: 34,
                        background: theme.tabRail.fill,
                        border: `1px solid ${theme.divider}`,
                      }}
                    >
                      <div
                        style={{
                          position: "absolute",
                          left: "6%",
                          top: isTabMode ? "12%" : "10%",
                          width: isTabMode ? "44%" : "40%",
                          height: isTabMode ? "76%" : "80%",
                          background: theme.textSecondary,
                          opacity: isTabMode ? 0.25 : 0.36,
                        }}
                      />
                      <div
                        style={{
                          position: "absolute",
                          left: isTabMode ? "36%" : "50%",
                          top: isTabMode ? "18%" : "10%",
                          width: isTabMode ? "52%" : "44%",
                          height: isTabMode ? "66%" : "80%",
                          background: theme.accentCoral,
                          opacity: 0.92,
                        }}
                      />
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 4,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 720,
                          color: theme.textPrimary,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {spaceTitle}
                      </span>
                      <KeycapBadge label="Space" size="sm" tone="accent" />
                    </div>
                  </SurfaceBox>
                </button>
              </>
            )}

            <div
              aria-hidden="true"
              style={{
                width: 1,
                background: theme.divider,
                margin: "2px 0",
                flexShrink: 0,
              }}
            />

            <button
              type="button"
              aria-label={`${escTitle} (Esc)`}
              data-wasd-esc-card="true"
              onPointerEnter={() => {
                setPreviewSnapZone(null);
                setPreviewSpaceAction(false);
                setPreviewEscAction(true);
              }}
              onPointerLeave={() => setPreviewEscAction(false)}
              onClick={(e) => {
                e.stopPropagation();
                if (isTabMode && draggingAgentTabId) {
                  const tabId = draggingAgentTabId;
                  clearHudSession();
                  closeAgentRightTab(tabId);
                  return;
                }
                if (targetWin) {
                  const winId = targetWin.winId;
                  clearHudSession();
                  closeWindow(winId);
                }
              }}
              style={{
                width: isTabMode ? 128 : 120,
                padding: 0,
                cursor: "pointer",
                flexShrink: 0,
                textAlign: "left",
              }}
            >
              <SurfaceBox
                token={{
                  fill: previewEscAction
                    ? theme.dangerSoftBg
                    : theme.inputWell.fill,
                  rimStops: solidRim(
                    previewEscAction
                      ? theme.dangerText
                      : theme.inputWell.rimStops.mid
                  ),
                  rimWidth: previewEscAction ? 1.5 : 1.05,
                }}
                radius={12}
                style={{ height: "100%" }}
                innerStyle={{
                  padding: "9px 10px",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  gap: 7,
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    position: "relative",
                    width: "100%",
                    height: 34,
                    background: theme.tabRail.fill,
                    border: `1px solid ${theme.divider}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: previewEscAction
                      ? theme.dangerText
                      : theme.textSecondary,
                  }}
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 4,
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 720,
                      color: previewEscAction
                        ? theme.dangerText
                        : theme.textPrimary,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {escTitle}
                  </span>
                  <KeycapBadge label="Esc" size="sm" tone="danger" />
                </div>
              </SurfaceBox>
            </button>
          </div>
        </SurfaceBox>
      </div>
    </>
  );
}
