import { DeletionProvider } from "./shell/DeletionProvider";
import { useEffect } from "react";
import {
  FsEntryIcon,
  SurfaceBox,
  THEME_MAP,
  TOPBAR_HEIGHT,
  ThemeContext,
  solidRim,
  useTheme,
} from "@crabui/ui";
import { AgentChatApp } from "./apps/agent-chat/AgentChatApp";
import { FileManagerApp } from "./apps/files/FileManagerApp";
import { SettingsApp } from "./apps/settings/SettingsApp";
import { IframeHostLayer } from "./iframe-host/IframeHostLayer";
import { AppPermissionPromptModal } from "./shell/AppPermissionPromptModal";
import {
  BootScreen,
  DataRootMigrationOverlay,
  ExitConfirmModal,
  PowerOffScreen,
} from "./shell/BootScreen";
import { DesktopCanvas } from "./shell/DesktopCanvas";
import { OnboardingGuide } from "./shell/OnboardingGuide";
import { SystemToastHost } from "./shell/SystemToastHost";
import { Taskbar } from "./shell/Taskbar";
import { TopBar } from "./shell/TopBar";
import { UninstallConfirmModal } from "./shell/UninstallConfirmModal";
import { VibeCommentWindow } from "./shell/VibeCommentWindow";
import {
  InstanceCloseConfirmModal,
  WindowCloseGuardModal,
} from "./shell/WindowCloseGuardModal";
import { ShellStoreProvider, useShellStore } from "./state/shellStore";
import { AppWindow } from "./wm/AppWindow";
import { WasdSnapOverlay } from "./wm/WasdSnapOverlay";
import { markDesktopMotionReady } from "./wm/windowMotion";

function FsDragOverlay() {
  const theme = useTheme();
  const { activeFsDrag } = useShellStore();
  if (!activeFsDrag) return null;

  return (
    <div
      aria-hidden="true"
      data-fs-drag-overlay="true"
      style={{
        position: "fixed",
        left: activeFsDrag.stageX + 12,
        top: activeFsDrag.stageY + 10,
        zIndex: 9850,
        pointerEvents: "none",
      }}
    >
      <SurfaceBox
        token={{
          fill: theme.popoverSurface.fill,
          rimStops: solidRim(theme.accentCoral),
          rimWidth: 1.3,
          shadowCss: theme.popoverSurface.shadowCss,
        }}
        radius={10}
        style={{ height: 32 }}
        innerStyle={{
          padding: "0 11px",
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          fontSize: 12,
          fontWeight: 720,
          color: theme.textPrimary,
          whiteSpace: "nowrap",
        }}
      >
        <FsEntryIcon
          kind={activeFsDrag.kind}
          shortcutAppId={activeFsDrag.shortcutAppId}
          isShortcut={activeFsDrag.isShortcut}
          appVariant="taskbar"
          fileSize={15}
        />
        <span>
          {activeFsDrag.name}
          {activeFsDrag.count > 1 ? ` (+${activeFsDrag.count - 1})` : ""}
        </span>
      </SurfaceBox>
    </div>
  );
}

function StatusNoticeToast() {
  const theme = useTheme();
  const { statusNotice } = useShellStore();
  if (!statusNotice) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        top: TOPBAR_HEIGHT + 12,
        right: 16,
        zIndex: 9600,
        pointerEvents: "none",
      }}
    >
      <SurfaceBox
        token={theme.popoverSurface}
        radius={12}
        innerStyle={{
          padding: "9px 14px",
          fontSize: 12.5,
          fontWeight: 680,
          color: theme.textPrimary,
        }}
      >
        {statusNotice.text}
      </SurfaceBox>
    </div>
  );
}

function DesktopRoot() {
  const {
    themeMode,
    booting,
    poweredOff,
    uiScale,
    windowList,
    activeFsDrag,
    draggingWinId,
    resizingWinId,
  } = useShellStore();
  const theme = THEME_MAP[themeMode];
  const scaleFactor = uiScale / 100;
  const isPointerDragActive = Boolean(
    activeFsDrag || draggingWinId || resizingWinId
  );

  useEffect(() => {
    if (!booting) {
      markDesktopMotionReady();
    }
  }, [booting]);

  useEffect(() => {
    const blockNativeContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    window.addEventListener("contextmenu", blockNativeContextMenu, true);
    return () => {
      window.removeEventListener("contextmenu", blockNativeContextMenu, true);
    };
  }, []);

  return (
    <ThemeContext.Provider value={theme}>
      <div
        style={{
          position: "relative",
          width: "100vw",
          height: "100vh",
          overflow: "hidden",
        }}
      >
        <div
          id="crabui-stage"
          data-crabui-dragging={isPointerDragActive ? "true" : undefined}
          style={
            uiScale === 100
              ? {
                  position: "relative",
                  width: "100%",
                  height: "100%",
                  overflow: "hidden",
                }
              : {
                  position: "relative",
                  width: `${100 / scaleFactor}vw`,
                  height: `${100 / scaleFactor}vh`,
                  transform: `scale(${scaleFactor})`,
                  transformOrigin: "0 0",
                  overflow: "hidden",
                }
          }
        >
          <DeletionProvider>
          <TopBar />
          <DesktopCanvas />

          {windowList.map((win) => (
            <AppWindow key={win.winId} winId={win.winId}>
              {win.appId === "agent-chat" ? (
                <AgentChatApp winId={win.winId} />
              ) : win.appId === "settings" ? (
                <SettingsApp winId={win.winId} />
              ) : win.appId === "files" ? (
                <FileManagerApp winId={win.winId} />
              ) : null}
            </AppWindow>
          ))}

          <IframeHostLayer />

          <VibeCommentWindow />
          <OnboardingGuide />
          <WasdSnapOverlay />
          <StatusNoticeToast />
          <SystemToastHost />
          <WindowCloseGuardModal />
          <InstanceCloseConfirmModal />
          <AppPermissionPromptModal />
          <UninstallConfirmModal />
          <ExitConfirmModal />
          <DataRootMigrationOverlay />
          <FsDragOverlay />
          <Taskbar />
          </DeletionProvider>

          {booting && <BootScreen />}
          {poweredOff && <PowerOffScreen />}
        </div>
      </div>
    </ThemeContext.Provider>
  );
}

export function App() {
  return (
    <ShellStoreProvider>
      <DesktopRoot />
    </ShellStoreProvider>
  );
}
