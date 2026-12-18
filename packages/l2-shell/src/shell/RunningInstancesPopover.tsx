import {
  AppWindow as AppWindowIcon,
  Cpu,
  EyeSlash,
  X,
} from "@phosphor-icons/react";
import {
  AppIconBadge,
  Button,
  CircleButton,
  CircleDot,
  SurfaceBox,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";
import { isCrabAppId } from "../state/windowHelpers";

export function RunningInstancesPopover() {
  const theme = useTheme();
  const { t } = useI18n();
  const {
    windowList,
    installedAppIds,
    getInstanceTitle,
    requestCloseFromInstanceList,
    revealInstanceOnDesktop,
    moveWindowToHeadless,
  } = useShellStore();

  const installedSet = new Set(installedAppIds);
  const runningInstances = windowList
    .filter(
      (w) => w.isOpen && isCrabAppId(w.appId) && installedSet.has(w.appId)
    )
    .sort((a, b) => {
      const aRank = a.isHeadless ? 0 : 1;
      const bRank = b.isHeadless ? 0 : 1;
      return aRank !== bRank ? aRank - bRank : b.zIndex - a.zIndex;
    });

  const headlessCount = runningInstances.filter((w) => w.isHeadless).length;

  return (
    <div
      role="dialog"
      aria-label={t("应用运行实例列表", "Running App Instances")}
      data-running-instances-popover="true"
      style={{
        position: "absolute",
        top: "calc(100% + 8px)",
        right: 64,
        zIndex: 880,
      }}
    >
      <SurfaceBox
        token={theme.popoverSurface}
        radius={18}
        style={{ width: 376 }}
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
              {t("应用运行实例列表", "Running App Instances")}
            </span>
            {runningInstances.length > 0 && (
              <SurfaceBox
                token={theme.pillControl}
                radius={6}
                style={{ height: 22 }}
                innerStyle={{
                  padding: "0 7px",
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: 11.8,
                  fontWeight: 720,
                  color:
                    headlessCount > 0 ? theme.accentCoral : theme.textSecondary,
                }}
              >
                {headlessCount > 0
                  ? t(
                      `${headlessCount} 后台 · ${runningInstances.length} 实例`,
                      `${headlessCount} Background · ${runningInstances.length} Total`
                    )
                  : t(
                      `${runningInstances.length} 实例`,
                      `${runningInstances.length} Active`
                    )}
              </SurfaceBox>
            )}
          </div>
        </div>

        {runningInstances.length === 0 ? (
          <SurfaceBox
            token={theme.inputWell}
            radius={13}
            innerStyle={{
              padding: "26px 16px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              color: theme.textMuted,
            }}
          >
            <Cpu size={22} weight="duotone" aria-hidden="true" />
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              {t("暂无运行中的应用实例", "No running app instances")}
            </span>
          </SurfaceBox>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 7,
              maxHeight: 420,
              overflowY: "auto",
            }}
          >
            {runningInstances.map((w) => {
              const title = getInstanceTitle(w.winId);

              return (
                <SurfaceBox
                  key={w.winId}
                  data-instance-card={w.winId}
                  token={w.isHeadless ? theme.pillControl : theme.inputWell}
                  radius={13}
                  innerStyle={{
                    padding: "9px 11px",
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
                      flex: 1,
                    }}
                  >
                    <AppIconBadge appId={w.appId} variant="taskbar" />
                    <div
                      style={{
                        minWidth: 0,
                        flex: 1,
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12.5,
                          fontWeight: 720,
                          color: theme.textPrimary,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {title}
                      </span>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 5,
                          fontSize: 11.2,
                          color: w.isHeadless
                            ? theme.accentCoral
                            : theme.textMuted,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        <span>
                          {w.isHeadless
                            ? t("后台 (Headless)", "Background")
                            : w.attachedToAgent
                              ? t("会话右侧内嵌", "Embedded Right")
                              : t("前台", "Foreground")}
                        </span>
                        {w.activeToolCall && (
                          <>
                            <span>·</span>
                            <CircleDot size={5.5} fill="#10B981" />
                            <span
                              style={{
                                fontFamily: "var(--crabui-font-mono)",
                                color: theme.textSecondary,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {w.activeToolCall.toolName}()
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexShrink: 0,
                    }}
                  >
                    <Button
                      data-instance-toggle-mode={w.winId}
                      variant={w.isHeadless ? "secondary" : "ghost"}
                      size="sm"
                      icon={
                        w.isHeadless ? (
                          <AppWindowIcon
                            size={12}
                            weight="duotone"
                            aria-hidden="true"
                          />
                        ) : (
                          <EyeSlash
                            size={12}
                            weight="duotone"
                            aria-hidden="true"
                          />
                        )
                      }
                      onClick={() =>
                        w.isHeadless
                          ? revealInstanceOnDesktop(w.winId)
                          : moveWindowToHeadless(w.winId)
                      }
                    >
                      {w.isHeadless
                        ? t("切至前台", "Foreground")
                        : t("转入后台", "Background")}
                    </Button>

                    <CircleButton
                      data-instance-kill={w.winId}
                      size={22}
                      title={t("关闭实例", "Close instance")}
                      aria-label={t(`关闭 ${title}`, `Close ${title}`)}
                      onClick={() => requestCloseFromInstanceList(w.winId)}
                      style={{ color: theme.textMuted }}
                    >
                      <X size={10.5} weight="bold" aria-hidden="true" />
                    </CircleButton>
                  </div>
                </SurfaceBox>
              );
            })}
          </div>
        )}
      </SurfaceBox>
    </div>
  );
}
