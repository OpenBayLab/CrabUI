import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LinkBreak, X } from "@phosphor-icons/react";
import {
  AppIconBadge,
  CircleButton,
  EASE_FLUID_CSS,
  Superellipse,
  SurfaceBox,
  solidRim,
  useLiquidPill,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";
import { computeSnapBounds } from "../../state/windowHelpers";
import { VibeTitlebarControls } from "../../wm/WindowControls";
import { WindowHelpDialog } from "../../wm/WindowHelpDialog";
import {
  captureAgentRightPaneStageRect,
  consumeAgentRightPaneEntrance,
} from "../../wm/windowMotion";
import { FileManagerApp } from "../files/FileManagerApp";

export function AgentRightPane({
  winId = "win-agent-chat",
}: {
  winId?: string;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    focusedWinId,
    getWindowById,
    getWindowTitle,
    agentRightTabs,
    activeAgentRightTabId,
    setActiveAgentRightTabId,
    closeAgentRightTab,
    detachTabFromAgent,
    reorderAgentRightTabs,
    draggingAgentTabId,
    beginHudHoldSession,
  } = useShellStore();

  const paneWrapRef = useRef<HTMLDivElement | null>(null);
  const bodyWrapRef = useRef<HTMLDivElement | null>(null);
  const prevActiveTabIdRef = useRef<string | null>(null);
  const tabNodeRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [isReorderingTab, setIsReorderingTab] = useState(false);

  useEffect(() => {
    if (!draggingAgentTabId) {
      setIsReorderingTab(false);
    }
  }, [draggingAgentTabId]);

  const activeRightTab =
    agentRightTabs.find((tab) => tab.id === activeAgentRightTabId) ??
    agentRightTabs[0] ??
    null;

  const tabPill = useLiquidPill({
    activeKey: activeRightTab?.id ?? null,
    axis: "x",
    durationMs: 240,
    maxStretchPx: 22,
    immediate: isReorderingTab,
  });

  useLayoutEffect(() => {
    if (!activeRightTab) {
      prevActiveTabIdRef.current = null;
      return;
    }
    const shouldEnter = consumeAgentRightPaneEntrance();
    const wrapEl = paneWrapRef.current;
    if (shouldEnter && wrapEl && typeof wrapEl.animate === "function") {
      wrapEl.animate(
        [
          {
            opacity: 0.15,
            transform: "translate3d(14px, 0, 0) scale(0.985)",
          },
          {
            opacity: 1,
            transform: "translate3d(0, 0, 0) scale(1)",
          },
        ],
        {
          duration: 245,
          easing: EASE_FLUID_CSS,
        }
      );
      prevActiveTabIdRef.current = activeRightTab.id;
      return;
    }

    const curTabId = activeRightTab.id;
    if (
      prevActiveTabIdRef.current !== null &&
      prevActiveTabIdRef.current !== curTabId &&
      !draggingAgentTabId
    ) {
      const bodyEl = bodyWrapRef.current;
      if (bodyEl && typeof bodyEl.animate === "function") {
        bodyEl.animate(
          [
            { opacity: 0.55, transform: "translate3d(0, 4px, 0)" },
            { opacity: 1, transform: "translate3d(0, 0, 0)" },
          ],
          {
            duration: 175,
            easing: EASE_FLUID_CSS,
          }
        );
      }
    }
    prevActiveTabIdRef.current = curTabId;
  }, [activeRightTab, draggingAgentTabId]);

  if (!activeRightTab) {
    return null;
  }

  const activePanelTitle = getWindowTitle(activeRightTab.winId);
  const panelDomId = `crabui-right-panel-${activeRightTab.id}`;
  const activeTabHelpOpen = Boolean(
    getWindowById(activeRightTab.winId)?.helpOpen
  );
  const helpBounds =
    (activeTabHelpOpen ? captureAgentRightPaneStageRect() : null) ??
    getWindowById(winId)?.bounds ??
    computeSnapBounds("right");

  return (
    <div
      ref={paneWrapRef}
      data-agent-right-pane="true"
      style={{
        flex: "1.08 1 54%",
        height: "100%",
        padding: "10px 10px 10px 0",
        minWidth: 440,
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
          style={{
            height: 46,
            padding: "0 12px",
            borderBottom: `1px solid ${theme.divider}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexShrink: 0,
          }}
        >
          <div
            role="tablist"
            aria-label={t("右侧审阅标签栏", "Right Review Tabs")}
            style={{
              position: "relative",
              display: "flex",
              alignItems: "center",
              gap: 6,
              minWidth: 0,
              overflowX: "auto",
              flex: 1,
            }}
          >
            {tabPill.ready && tabPill.span > 0 && (
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  left: 0,
                  top: tabPill.crossPos,
                  width: tabPill.span,
                  height: tabPill.crossSpan || 31,
                  transform: `translate3d(${tabPill.pos}px, 0, 0)`,
                  pointerEvents: "none",
                  zIndex: 1,
                  willChange: "transform, width",
                }}
              >
                <SurfaceBox
                  token={{
                    ...theme.tabActive,
                    rimStops: solidRim(
                      draggingAgentTabId === activeRightTab.id
                        ? theme.accentCoral
                        : theme.tabActive.rimStops.mid
                    ),
                    rimWidth:
                      draggingAgentTabId === activeRightTab.id ? 1.5 : 1.05,
                  }}
                  radius={9}
                  exactSize={{
                    w: tabPill.span,
                    h: tabPill.crossSpan || 31,
                  }}
                  style={{ width: "100%", height: "100%" }}
                />
              </div>
            )}

            {agentRightTabs.map((tab) => {
              const selected = tab.id === activeRightTab.id;
              const isDraggingTab = draggingAgentTabId === tab.id;
              const displayTitle = getWindowTitle(tab.winId);
              const detachLabel = t(`解除附加 ${displayTitle}`, `Detach ${displayTitle}`);
              const showStaticActive = selected && !tabPill.ready;
              const closeLabel = t(
                `关闭标签 ${displayTitle}`,
                `Close Tab ${displayTitle}`
              );

              return (
                <div
                  key={tab.id}
                  ref={(node) => {
                    tabNodeRefs.current[tab.id] = node;
                    tabPill.registerItem(tab.id, node);
                  }}
                  style={{
                    position: "relative",
                    flexShrink: 0,
                    zIndex: selected ? 3 : 2,
                  }}
                >
                  <Superellipse
                    data-agent-right-tab={tab.id}
                    radius={9}
                    fill={
                      showStaticActive
                        ? theme.tabActive.fill
                        : selected
                          ? "transparent"
                          : theme.inputWell.fill
                    }
                    rim={!selected || showStaticActive}
                    rimStops={solidRim(
                      isDraggingTab
                        ? theme.accentCoral
                        : showStaticActive
                          ? theme.tabActive.rimStops.mid
                          : theme.divider
                    )}
                    rimWidth={isDraggingTab ? 1.5 : 1.05}
                    shadowCss={
                      showStaticActive ? theme.tabActive.shadowCss : undefined
                    }
                    style={{
                      height: 31,
                      cursor: isDraggingTab ? "grabbing" : "grab",
                    }}
                    innerStyle={{
                      padding: "0 8px 0 9px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={selected ? panelDomId : undefined}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        setActiveAgentRightTabId(tab.id);
                        beginHudHoldSession({
                          source: "agent-tab",
                          winId: tab.winId,
                          tabId: tab.id,
                          canSnap: true,
                          canSpace: true,
                          onPointerMove: (ev, actedByKey) => {
                            if (actedByKey) return;
                            for (const candidate of agentRightTabs) {
                              if (candidate.id === tab.id) continue;
                              const el = tabNodeRefs.current[candidate.id];
                              if (!el) continue;
                              const rect = el.getBoundingClientRect();
                              if (
                                ev.clientX >= rect.left &&
                                ev.clientX <= rect.right
                              ) {
                                setIsReorderingTab(true);
                                reorderAgentRightTabs(tab.id, candidate.id);
                                break;
                              }
                            }
                          },
                        });
                      }}
                      onClick={() => setActiveAgentRightTabId(tab.id)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        height: "100%",
                        padding: 0,
                        cursor: isDraggingTab ? "grabbing" : "grab",
                      }}
                    >
                      <AppIconBadge appId={tab.appId} variant="taskbar" />

                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: selected ? 730 : 590,
                          color: selected
                            ? theme.textPrimary
                            : theme.textSecondary,
                          transition: `color 180ms ${EASE_FLUID_CSS}`,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {displayTitle}
                      </span>
                    </button>

                    <CircleButton
                      size={14.5}
                      fill="#2585E6"
                      title={detachLabel}
                      aria-label={detachLabel}
                      onClick={(e) => {
                        e.stopPropagation();
                        detachTabFromAgent(tab.id);
                      }}
                      style={{ color: "#FFFFFF" }}
                    >
                      <LinkBreak size={10} weight="bold" aria-hidden="true" />
                    </CircleButton>
                    <CircleButton
                      size={17}
                      title={closeLabel}
                      aria-label={closeLabel}
                      onClick={(e) => {
                        e.stopPropagation();
                        closeAgentRightTab(tab.id);
                      }}
                      style={{ color: theme.textMuted }}
                    >
                      <X size={10} weight="bold" aria-hidden="true" />
                    </CircleButton>
                  </Superellipse>
                </div>
              );
            })}
          </div>

          <VibeTitlebarControls winId={activeRightTab.winId} />
        </div>

        <div
          ref={bodyWrapRef}
          id={panelDomId}
          role="tabpanel"
          aria-label={activePanelTitle}
          data-agent-right-body="true"
          style={{ flex: 1, minHeight: 0, overflow: "hidden" }}
        >
          {activeRightTab.appId === "files" ? (
            <FileManagerApp winId={activeRightTab.winId} embedded />
          ) : null}
        </div>

        <WindowHelpDialog
          winId={activeRightTab.winId}
          appId={activeRightTab.appId}
          isFocused={
            focusedWinId === winId && !getWindowById(winId)?.helpOpen
          }
          bounds={helpBounds}
          radius={theme.radii.windowInner}
          zIndex={50}
        />
      </SurfaceBox>
    </div>
  );
}
