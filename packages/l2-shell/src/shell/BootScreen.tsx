import { joinHostPath } from "../hostPath";
import { useEffect, useRef, useState } from "react";
import {
  ArrowClockwise,
  ArrowRight,
  CircleNotch,
  HardDrives,
  Power,
} from "@phosphor-icons/react";
import type { DataRootMigrationStage } from "@crabui/shell-bridge";
import {
  Button,
  CrabBrandLogo,
  ModalDialog,
  Superellipse,
  SurfaceBox,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../state/shellStore";

export function BootScreen() {
  const theme = useTheme();
  const { t } = useI18n();
  const { snapshotReady, finishBoot } = useShellStore();
  const [progress, setProgress] = useState(8);
  const snapshotReadyRef = useRef(snapshotReady);
  snapshotReadyRef.current = snapshotReady;

  const bootSteps = [
    t("加载桌面窗口合成器...", "Loading desktop compositor..."),
    t("挂载本地 Harness 通信桥...", "Mounting local Harness bridge..."),
    t("初始化内置应用沙箱环境...", "Initializing app runtime sandboxes..."),
    t("就绪", "Ready"),
  ];

  useEffect(() => {
    const start = performance.now();
    const minDuration = 520;
    let rafId = 0;
    let doneTimer: ReturnType<typeof setTimeout> | null = null;

    const tick = (now: number) => {
      const ratio = Math.min(1, (now - start) / minDuration);
      const eased = 1 - Math.pow(1 - ratio, 3.2);
      if (!snapshotReadyRef.current) {
        const capped = Math.min(92, Math.round(8 + eased * 84));
        setProgress(capped);
        rafId = requestAnimationFrame(tick);
        return;
      }

      const pct = Math.min(100, Math.round(8 + eased * 92));
      setProgress(pct);
      if (ratio < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        doneTimer = setTimeout(() => {
          finishBoot();
        }, 45);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      if (doneTimer !== null) clearTimeout(doneTimer);
    };
  }, [finishBoot]);

  const stepIdx =
    progress < 32 ? 0 : progress < 68 ? 1 : progress < 95 ? 2 : 3;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        background: theme.id === "dark" ? "#0E1015" : "#F3F5F9",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 26,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 14,
        }}
      >
        <CrabBrandLogo theme={theme.id} size={78} />
        <div
          style={{
            fontSize: 21,
            fontWeight: 820,
            letterSpacing: "-0.025em",
            color: theme.textPrimary,
          }}
        >
          Crab<span style={{ color: theme.accentCoral }}>UI</span>
        </div>
      </div>

      <div
        style={{
          width: 248,
          display: "flex",
          flexDirection: "column",
          gap: 9,
        }}
      >
        <div
          role="progressbar"
          aria-label={t("系统启动进度", "System Boot Progress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-valuetext={`${bootSteps[stepIdx]} (${progress}%)`}
        >
          <Superellipse
            radius={4}
            fill={theme.id === "dark" ? "#222632" : "#DFE4EE"}
            rim={false}
            style={{ width: "100%", height: 7 }}
          >
            <div
              style={{
                width: `${progress}%`,
                height: "100%",
                background: theme.accentCoral,
              }}
            />
          </Superellipse>
        </div>

        <div
          aria-hidden="true"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 12,
            fontWeight: 600,
            color: theme.textMuted,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span>{bootSteps[stepIdx]}</span>
          <span>{progress}%</span>
        </div>
      </div>
    </div>
  );
}

export function RestartConfirmModal() {
  const theme = useTheme();
  const { t } = useI18n();
  const { updateInfo, restartOpen, restarting, cancelRestart, confirmRestart, windowList,
    sessions, transferring, dataRootMigration } = useShellStore();
  if (!restartOpen) return null;
  const reasons = [
    updateInfo?.mode !== "ready" && t("请等待更新就绪。", "Wait for the update to be ready."),
    windowList.some(w => w.isOpen && w.closeGuard) && t("请先保存未保存的更改。", "Save your changes first."),
    sessions.some(s => s.running) && t("请等待 Agent 完成或手动停止任务。", "Wait for the Agent or stop the task."),
    (transferring || dataRootMigration) && t("请等待文件传输或迁移完成。", "Wait for transfers or migration to finish."),
  ].filter(Boolean);
  const blocked = restarting || reasons.length > 0;
  return (
    <ModalDialog role="alertdialog" title={t("重启以更新", "Restart to update")}
      closeLabel={t("关闭", "Close")} width={392} zIndex={9660} onClose={cancelRestart}
      onEnterConfirm={blocked ? undefined : confirmRestart}
      footer={<>
        <Button variant="secondary" size="md" disabled={restarting} onClick={cancelRestart}>{t("稍后", "Later")}</Button>
        <Button variant="primary" size="md" disabled={blocked} onClick={confirmRestart}
          icon={<ArrowClockwise size={14} weight="bold" />}>
          {restarting ? t("正在重启…", "Restarting…") : t("立即重启", "Restart now")}
        </Button>
      </>}>
      <div style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 1.6 }}>
        {t("重启 CrabUI 以应用版本", "Restart CrabUI to apply version")} {updateInfo?.latest_version}
        {sessions.some(s => s.queue?.length) && <div>{t("待发消息会保留，重启后需手动继续。", "Queued messages will be saved and paused.")}</div>}
        {reasons.map(reason => <div key={String(reason)} style={{ color: theme.dangerText }}>{reason}</div>)}
      </div>
    </ModalDialog>
  );
}

export function ExitConfirmModal() {
  const theme = useTheme();
  const { t } = useI18n();
  const { exitConfirmOpen, cancelExitSystem, confirmExitSystem, windowList } =
    useShellStore();

  if (!exitConfirmOpen) return null;

  const hasUnsavedWindows = windowList.some((w) => w.isOpen && w.closeGuard);

  return (
    <ModalDialog
      role="alertdialog"
      title={t("退出 CrabUI", "Exit CrabUI")}
      closeLabel={t("关闭", "Close")}
      width={368}
      zIndex={9660}
      onClose={cancelExitSystem}
      onEnterConfirm={confirmExitSystem}
      backdropProps={{ "data-exit-modal-backdrop": "true" }}
      cardWrapperProps={{ "data-exit-modal": "true" }}
      footer={
        <>
          <Button
            data-exit-cancel="true"
            variant="secondary"
            size="md"
            onClick={cancelExitSystem}
          >
            {t("取消", "Cancel")}
          </Button>
          <Button
            data-autofocus="true"
            data-exit-confirm="true"
            variant="danger"
            size="md"
            icon={<Power size={13.5} weight="bold" aria-hidden="true" />}
            onClick={confirmExitSystem}
          >
            {t("确认退出", "Exit")}
          </Button>
        </>
      }
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          fontSize: 12.6,
          lineHeight: 1.6,
          color: theme.textSecondary,
        }}
      >
        <div>
          {t(
            "退出后将安全停止本地运行时服务、断开活动连接并关闭桌面宿主环境。",
            "Exiting will safely stop the local runtime service, close active connections, and quit the desktop host."
          )}
        </div>
        {hasUnsavedWindows && (
          <div
            style={{
              fontSize: 12.2,
              fontWeight: 680,
              color: theme.accentCoral,
            }}
          >
            {t(
              "当前有窗口包含未保存的更改，退出后这些修改将会丢失。",
              "Open windows have unsaved changes that will be lost upon exit."
            )}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}

export function PowerOffScreen() {
  const theme = useTheme();
  const { t } = useI18n();

  return (
    <div
      role="status"
      aria-live="polite"
      data-poweroff-screen="true"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10010,
        background: theme.id === "dark" ? "#0E1015" : "#F3F5F9",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 22,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 12,
        }}
      >
        <CrabBrandLogo theme={theme.id} size={74} />
        <div
          style={{
            fontSize: 20,
            fontWeight: 820,
            letterSpacing: "-0.025em",
            color: theme.textPrimary,
          }}
        >
          Crab<span style={{ color: theme.accentCoral }}>UI</span>
        </div>
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 600,
            color: theme.textMuted,
          }}
        >
          {t(
            "CrabUI 本地服务已安全退出",
            "CrabUI local runtime has safely exited"
          )}
        </div>
      </div>
    </div>
  );
}

export function DataRootMigrationOverlay() {
  const theme = useTheme();
  const { t } = useI18n();
  const { dataRootMigration } = useShellStore();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isActive = Boolean(dataRootMigration);

  useEffect(() => {
    if (!isActive) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const rafId = requestAnimationFrame(() => {
      dialogRef.current?.focus();
    });

    const trapFocusAndKeys = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        dialogRef.current?.focus();
      }
    };
    window.addEventListener("keydown", trapFocusAndKeys, true);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", trapFocusAndKeys, true);
      const prev = previousFocusRef.current;
      if (prev && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [isActive]);

  if (!dataRootMigration) return null;

  const getStageLabel = (stage: DataRootMigrationStage): string => {
    switch (stage) {
      case "quiescing":
        return t(
          "暂停目录监听与在途会话任务...",
          "Pausing watchers and active tasks..."
        );
      case "configs_sessions":
        return t(
          "迁移系统配置、历史会话与通知日志...",
          "Migrating configs, sessions, and logs..."
        );
      case "workspaces_apps":
        return t(
          "迁移托管工作区与已安装应用包...",
          "Migrating managed workspaces and apps..."
        );
      case "pointer":
        return t(
          "重写路径引用并更新引导指针...",
          "Rewriting path references and pointer..."
        );
      case "reloading":
        return t(
          "重载运行时并恢复桌面环境...",
          "Reloading runtimes and restoring desktop..."
        );
      case "completed":
      default:
        return t("迁移已完成，正在刷新桌面...", "Migration completed...");
    }
  };

  const progress = Math.max(
    0,
    Math.min(100, Math.round(dataRootMigration.percent))
  );
  const stageText = getStageLabel(dataRootMigration.stage);

  return (
    <div
      data-dataroot-migration-overlay="true"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9950,
        background: theme.isDarkText
          ? "rgba(15, 20, 30, 0.34)"
          : "rgba(6, 8, 13, 0.62)",
        backdropFilter: "blur(5px)",
        WebkitBackdropFilter: "blur(5px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="crabui-dataroot-migration-title"
        aria-describedby="crabui-dataroot-migration-desc"
        tabIndex={-1}
        style={{ outline: "none" }}
      >
        <SurfaceBox
          token={theme.popoverSurface}
          radius={22}
          style={{ width: 428 }}
          innerStyle={{
            padding: "20px 22px 19px",
            display: "flex",
            flexDirection: "column",
            gap: 15,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
            <SurfaceBox
              token={theme.inputWell}
              radius={12}
              style={{ width: 38, height: 38, flexShrink: 0 }}
              innerStyle={{
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                position: "relative",
              }}
            >
              <CircleNotch
                size={22}
                weight="bold"
                aria-hidden="true"
                color={theme.accentCoral}
                style={{
                  animation: "crabui-spin 0.85s linear infinite",
                }}
              />
            </SurfaceBox>

            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                id="crabui-dataroot-migration-title"
                style={{
                  fontSize: 13.8,
                  fontWeight: 780,
                  color: theme.textPrimary,
                }}
              >
                {t(
                  "正在迁移数据存储根目录...",
                  "Migrating Data Storage Root..."
                )}
              </div>
              <div
                id="crabui-dataroot-migration-desc"
                style={{
                  fontSize: 12,
                  color: theme.textMuted,
                  marginTop: 2,
                }}
              >
                {t(
                  "迁移期间已暂停文件读写与后台任务，请稍候",
                  "File I/O and background tasks are paused during migration"
                )}
              </div>
            </div>
          </div>

          <SurfaceBox
            token={theme.inputWell}
            radius={12}
            innerStyle={{
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                fontFamily: "var(--crabui-font-mono)",
                color: theme.textMuted,
              }}
            >
              <HardDrives
                size={13.5}
                weight="duotone"
                aria-hidden="true"
                style={{ flexShrink: 0 }}
              />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {joinHostPath(dataRootMigration.fromRoot, "")}
              </span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                fontWeight: 730,
                fontFamily: "var(--crabui-font-mono)",
                color: theme.accentCoral,
              }}
            >
              <ArrowRight
                size={13.5}
                weight="bold"
                aria-hidden="true"
                style={{ flexShrink: 0 }}
              />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {joinHostPath(dataRootMigration.toRoot, "")}
              </span>
            </div>
          </SurfaceBox>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div
              role="progressbar"
              aria-label={t("数据目录迁移进度", "Data Root Migration Progress")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-valuetext={`${stageText} (${progress}%)`}
            >
              <Superellipse
                radius={4}
                fill={theme.id === "dark" ? "#222632" : "#DFE4EE"}
                rim={false}
                style={{ width: "100%", height: 7 }}
              >
                <div
                  data-dataroot-migration-bar="true"
                  style={{
                    width: `${progress}%`,
                    height: "100%",
                    background: theme.accentCoral,
                  }}
                />
              </Superellipse>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                fontSize: 12,
                fontWeight: 620,
                color: theme.textSecondary,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {stageText}
              </span>
              <span
                style={{
                  color: theme.textPrimary,
                  fontWeight: 740,
                  flexShrink: 0,
                }}
              >
                {progress}%
              </span>
            </div>
          </div>
        </SurfaceBox>
      </div>
    </div>
  );
}
