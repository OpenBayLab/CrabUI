import { joinHostPath } from "../hostPath";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AppCatalogEntry,
  AppWindowLocation,
  AttachedWindowContext,
  BootstrapSnapshot,
  ChatPathAttachment,
  ChatSessionRecord,
  ExecutionEvent,
  QueueAction,
  DataRootChangedEvent,
  DataRootMigrationProgressEvent,
  DataRootMigrationStage,
  DataRootStorageOverview,
  DesktopGridCell,
  DesktopSnapshot,
  DirectoryListingResult,
  FsEntryItem,
  HarnessCliActionKey,
  HarnessConfigItem,
  HarnessesConfig,
  HostFsListResult,
  HostTransfer,
  HostTransferProgress,
  MessageArtifact,
  PermissionBlockedEvent,
  PermissionDecision,
  PermissionPromptPayload,
  PermissionsConfig,
  PersistedBinaryAccess,
  PersistedDirectoryAccess,
  PreferenceConfig,
  PreferencePatch,
  ReasoningEffortLevel,
  RecentRecordItem,
  RunningWindowInfo,
  SessionMessageRecord,
  ShellBridgeClient,
  SystemNotificationRecord,
  SystemUpdateInfo,
  VibeCloseCommentPopupPayload,
  VibeCommentItem,
  VibeOpenCommentPopupPayload,
  VibeTargetKind,
  WindowTarget,
  WorkspaceSummary,
} from "@crabui/shell-bridge";
import {
  APP_CATALOG_META,
  OPEN_SOURCE_FONT_PRESETS,
  TASKBAR_HEIGHT,
  TOPBAR_HEIGHT,
  getAppCategory,
  getAppDescription,
  getAppHelpEntries,
  getAppName,
  getFsItemDisplayName,
  getStageViewport,
  isBuiltinAppId,
  setActiveUiScaleFactor,
  type AppHelpEntry,
  type AppId,
  type FontPresetId,
  type LocaleId,
  type ThemeMode,
  type UiScalePercent,
  type WallpaperId,
} from "@crabui/ui";
import { createBrowserShellBridge } from "../bridge/shellBridge";
import {
  createIframeHostController,
  type IframeHostController,
} from "../iframe-host/iframeHostController";
import {
  captureAgentRightPaneStageRect,
  recordAgentRightPaneEntrance,
  recordRightPaneCollapseWidth,
  recordWindowEntrance,
  spawnAgentRightPaneCloseGhost,
  spawnWindowExitGhost,
} from "../wm/windowMotion";
import type { ActiveFsDrag, FsClipboardState } from "./fsDragHelpers";
import {
  useHarnessChatSlice,
} from "./useHarnessChatSlice";
import { useSystemToasts, type SystemToastItem, type ToastOptions } from "./useSystemToasts";
import {
  L2_BUILTIN_SYSTEM_APPS,
  buildInitialWindows,
  computeFixedWindowBounds,
  computeSnapBounds,
  createWindowRunId,
  findNearestFreeDesktopCell,
  getDesktopGridLimits,
  isCrabAppId,
  isL2BuiltinApp,
  resolveCrabAppForFilename,
  resolveWasdZone,
  windowHasOpenTarget,
  type AgentRightTab,
  type GridCoord,
  type OnboardingStage,
  type SettingsSection,
  type SnapZone,
  type WindowBounds,
  type WindowInstance,
  type WindowOpenOptions,
} from "./windowHelpers";

const DEFAULT_PREFERENCE: PreferenceConfig = {
  theme: "light",
  wallpaper_id: "00-starry-cosmos",
  locale: "zh-CN",
  font_preset_id: "modern-sans",
  ui_scale: 100,
  volume: 76,
  default_vibe_apps: {},
  onboarding_completed: false,
};


export type DirectoryAccessState = "unset" | PersistedDirectoryAccess;
export type BinaryAccessState = "unset" | PersistedBinaryAccess;

export interface PendingVibeDraft {
  seq: number;
  winId: string;
  appId: AppId;
  kind: VibeTargetKind;
  sourcePath?: string;
  sourceLabel: string;
  targetSummary: string;
  metadata?: Record<string, unknown>;
  anchorX: number;
  anchorY: number;
}

export interface HudHoldSessionParams {
  source: "titlebar" | "taskbar" | "agent-tab";
  winId: string;
  tabId?: string;
  keepSessionOnKeySnap?: boolean;
  canSnap?: boolean;
  canSpace?: boolean;
  onPointerMove?: (ev: PointerEvent, actedByKey: boolean) => void;
  onIdleRelease?: () => void;
  onReset?: () => void;
}

export interface DataRootMigrationState {
  fromRoot: string;
  toRoot: string;
  stage: DataRootMigrationStage;
  percent: number;
}

export interface ShellStoreValue {
  dataRoot: string;
  defaultDataRoot: string;
  storageOverview: DataRootStorageOverview | null;
  currentVersion: string;
  updateInfo: SystemUpdateInfo | null;
  requestRestart: () => void;
  cancelRestart: () => void;
  confirmRestart: () => Promise<void>;
  restartOpen: boolean;
  restarting: boolean;
  transferring: boolean;
  checkUpdates: () => Promise<string>;
  dataRootMigration: DataRootMigrationState | null;
  workspaces: WorkspaceSummary[];
  installedAppIds: string[];
  appCatalog: AppCatalogEntry[];
  permissions: PermissionsConfig;
  recentRecords: RecentRecordItem[];
  availableStartAppIds: AppId[];
  desktopItems: FsEntryItem[];
  desktopLayout: Record<string, DesktopGridCell>;
  fsChangeVersion: number;
  fsClipboard: FsClipboardState | null;
  activeFsDrag: ActiveFsDrag | null;

  iframeController: IframeHostController;

  themeMode: ThemeMode;
  wallpaperId: WallpaperId;
  locale: LocaleId;
  fontPresetId: FontPresetId;
  uiScale: UiScalePercent;
  volume: number;
  snapshotReady: boolean;
  booting: boolean;
  poweredOff: boolean;
  exitConfirmOpen: boolean;
  settingsSection: SettingsSection;
  selectedSettingsAppId: string | null;
  setSelectedSettingsAppId: (id: string | null) => void;

  windowList: WindowInstance[];
  agentRightTabs: AgentRightTab[];
  activeAgentRightTabId: string | null;
  setActiveAgentRightTabId: (tabId: string | null) => void;
  isAgentForcedMaximized: boolean;
  focusedWinId: string | null;
  focusedAppId: AppId | null;
  draggingWinId: string | null;
  resizingWinId: string | null;
  setResizingWinId: (winId: string | null) => void;
  holdingTaskbarWinId: string | null;
  draggingAgentTabId: string | null;
  previewSnapZone: SnapZone | null;
  previewSpaceAction: boolean;
  previewEscAction: boolean;
  pendingCloseGuardWinId: string | null;
  pendingInstanceCloseWinId: string | null;
  pendingPermissionPrompt: PermissionPromptPayload | null;
  pendingUninstallAppIds: string[];
  pendingVibeDraft: PendingVibeDraft | null;
  onboardingStage: OnboardingStage;
  composerFocusSeq: number;

  finishBoot: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  toggleThemeMode: () => void;
  setWallpaperId: (id: WallpaperId) => void;
  setLocale: (locale: LocaleId) => void;
  setFontPresetId: (id: FontPresetId) => void;
  setUiScale: (scale: UiScalePercent) => void;
  setVolume: (volume: number) => void;

  resolveAppTitle: (appId: AppId, loc?: LocaleId) => string;
  resolveAppDescription: (appId: AppId, loc?: LocaleId) => string;
  resolveAppCategoryLabel: (appId: AppId, loc?: LocaleId) => string;
  resolveAppHelpList: (appId: AppId, loc?: LocaleId) => AppHelpEntry[];
  isAppMultiWindow: (appId: AppId) => boolean;
  isAppAttachable: (appId: AppId) => boolean;
  isAppVibeSupported: (appId: AppId) => boolean;
  isAppDefaultVibeEnabled: (appId: AppId) => boolean;
  setAppDefaultVibeEnabled: (appId: AppId, enabled: boolean) => void;

  openApp: (appId: AppId, options?: WindowOpenOptions) => string;
  openRecentInWindow: (winId: string, recentId: string) => void;
  openSettingsTo: (
    section: SettingsSection,
    opts?: { harnessId?: string | null; appId?: string | null }
  ) => void;
  getWindowById: (winId: string) => WindowInstance | undefined;
  getWindowTitle: (winId: string) => string;
  getInstanceTitle: (winId: string) => string;
  focusWindow: (winId: string) => void;
  unfocusAllWindows: () => void;
  closeWindow: (winId: string, force?: boolean) => void;
  confirmPendingCloseGuard: () => void;
  cancelPendingCloseGuard: () => void;
  setWindowCloseGuard: (winId: string, closeGuard: boolean) => void;
  requestCloseFromInstanceList: (winId: string) => void;
  confirmPendingInstanceClose: () => void;
  cancelPendingInstanceClose: () => void;
  revealInstanceOnDesktop: (winId: string) => void;
  moveWindowToHeadless: (winId: string) => void;
  minimizeWindow: (winId: string) => void;
  toggleMaximizeWindow: (winId: string) => void;
  toggleFullscreenWindow: (winId: string) => void;
  toggleTaskbarWindow: (winId: string) => void;
  toggleMinimizeAllWindows: () => void;
  snapWindow: (winId: string, zone: SnapZone) => void;
  resetWindowLayout: () => void;
  updateWindowBounds: (
    winId: string,
    bounds: WindowBounds,
    clearSnap?: boolean
  ) => void;
  updateWindowDirPath: (winId: string, dirPath: string) => void;
  clearWindowSelectRelPath: (winId: string) => void;
  openWindowHelp: (winId: string) => void;
  closeWindowHelp: (winId: string) => void;
  attachWindowToAgent: (winId: string) => void;
  detachTabFromAgent: (tabId: string, targetSnap?: SnapZone) => void;
  closeAgentRightTab: (tabId: string) => void;
  reorderAgentRightTabs: (fromTabId: string, toTabId: string) => void;
  toggleWindowVibeMode: (winId: string) => void;
  closeVibeCommentDraft: (notifyAppClear?: boolean) => void;
  submitVibeComment: (commentText: string) => void;
  restartOnboarding: () => Promise<void>;

  resolvePendingPermissionPrompt: (
    decision: PermissionDecision
  ) => Promise<void>;
  getPersistedDirectoryState: (
    appId: AppId,
    scopeKey: string
  ) => DirectoryAccessState;
  getPersistedNetworkState: (appId: AppId) => BinaryAccessState;
  getPersistedNotificationState: (appId: AppId) => BinaryAccessState;
  setAppDirectoryPermission: (
    appId: AppId,
    scopeKey: string,
    state: DirectoryAccessState
  ) => Promise<void>;
  setAppNetworkPermission: (
    appId: AppId,
    state: BinaryAccessState
  ) => Promise<void>;
  setAppNotificationPermission: (
    appId: AppId,
    state: BinaryAccessState
  ) => Promise<void>;

  requestUninstallApp: (appId: AppId) => void;
  confirmPendingUninstall: () => Promise<void>;
  cancelPendingUninstall: () => void;
  reinstallApp: (appId: AppId) => Promise<void>;

  beginHudHoldSession: (params: HudHoldSessionParams) => void;
  clearHudSession: () => void;
  setPreviewSnapZone: (zone: SnapZone | null) => void;
  setPreviewSpaceAction: (active: boolean) => void;
  setPreviewEscAction: (active: boolean) => void;

  resolveWorkspacePhysicalPath: (ws: WorkspaceSummary) => string;
  createWorkspace: (name: string) => Promise<WorkspaceSummary>;
  mountWorkspace: (hostPath: string) => Promise<WorkspaceSummary>;
  removeWorkspace: (workspaceId: string) => Promise<void>;
  listHostDirectories: (segments?: string[], includeFiles?: boolean) => Promise<HostFsListResult>;
  transferFiles: (request: HostTransfer, signal: AbortSignal, progress: (event: HostTransferProgress) => void) => Promise<string[]>;
  refreshStorageOverview: () => Promise<void>;
  migrateDataRoot: (targetDir: string) => Promise<void>;
  resetDataRootToDefault: () => Promise<void>;

  setActiveFsDrag: (drag: ActiveFsDrag | null) => void;
  refreshDesktop: () => Promise<void>;
  listDirectory: (relDirPath: string) => Promise<DirectoryListingResult>;
  statPath: (relPath: string) => Promise<FsEntryItem>;
  createDesktopEntry: (
    kind: "file" | "folder",
    preferredGrid?: GridCoord
  ) => Promise<FsEntryItem | null>;
  createDirectoryEntry: (
    parentDirPath: string,
    kind: "file" | "folder"
  ) => Promise<FsEntryItem | null>;
  renameEntry: (relPath: string, newName: string) => Promise<FsEntryItem | null>;
  deleteEntries: (relPaths: string[]) => Promise<void>;
  copyToClipboard: (entries: FsEntryItem[]) => void;
  cutToClipboard: (entries: FsEntryItem[]) => void;
  pasteToDirectory: (
    targetDirPath: string,
    preferredGrid?: GridCoord
  ) => Promise<FsEntryItem[]>;
  moveEntriesToDirectory: (
    sourcePaths: string[],
    targetDirPath: string,
    preferredGrid?: GridCoord
  ) => Promise<FsEntryItem[]>;
  moveDesktopIconsByDelta: (
    desktopNames: string[],
    deltaCol: number,
    deltaRow: number
  ) => void;
  createDesktopShortcut: (
    kind: "app" | "workspace",
    targetId: string
  ) => Promise<FsEntryItem | null>;
  activateFsEntry: (
    entry: FsEntryItem,
    context: { surface: "desktop" } | { surface: "files"; winId: string }
  ) => void;
  pushStatusNotice: (text: string) => void;

  requestExitSystem: () => void;
  cancelExitSystem: () => void;
  confirmExitSystem: () => void;
  openExternalUrl: (url: string) => void;

  harnesses: HarnessConfigItem[];
  defaultHarnessId: string;
  selectedSettingsHarnessId: string | null;
  setSelectedSettingsHarnessId: (id: string | null) => void;
  setDefaultHarnessId: (id: string) => void;
  toggleHarnessEnabled: (id: string) => void;
  updateHarnessBinary: (harnessId: string, binary: string) => void;
  updateHarnessCliMapping: (
    harnessId: string,
    actionKey: HarnessCliActionKey,
    template: string
  ) => void;
  resetHarnessCliMappings: (harnessId: string) => Promise<void>;
  refreshHarnessModels: (harnessId: string) => Promise<void>;
  addHarnessModel: (
    harnessId: string,
    id: string,
    label: string,
    vendor: string,
    initialEfforts?: readonly string[]
  ) => void;
  removeHarnessModel: (harnessId: string, modelId: string) => void;
  toggleHarnessModelEffort: (
    harnessId: string,
    modelId: string,
    effort: string
  ) => void;
  addHarnessModelCustomEffort: (
    harnessId: string,
    modelId: string,
    effort: string
  ) => void;
  addHarnessSlashCommand: (
    harnessId: string,
    command: string,
    label: string,
    description: string
  ) => void;
  removeHarnessSlashCommand: (harnessId: string, cmdId: string) => void;
  registerCustomHarness: (
    name: string,
    binary: string,
    vendor: string
  ) => string;
  removeCustomHarness: (harnessId: string) => void;

  sessions: ChatSessionRecord[];
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;
  draftWorkspaceId: string;
  setDraftWorkspaceId: (id: string) => void;
  draftHarnessId: string;
  setDraftHarnessId: (id: string) => void;
  agentModelId: string;
  setAgentModelId: (id: string) => void;
  reasoningEffortId: ReasoningEffortLevel;
  setReasoningEffortId: (effort: ReasoningEffortLevel) => void;
  pathAttachments: ChatPathAttachment[];
  appendPathAttachments: (
    items: ReadonlyArray<Omit<ChatPathAttachment, "id">>
  ) => void;
  removePathAttachment: (id: string) => void;
  clearPathAttachments: () => void;
  vibeComments: VibeCommentItem[];
  removeVibeComment: (id: string) => void;
  clearVibeComments: () => void;
  startNewSession: (harnessId?: string, workspaceId?: string) => void;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  clearWorkspaceSessions: (workspaceId: string) => Promise<void>;
  queueAction: (session_id: string, action: QueueAction, id?: string) => Promise<void>;
  loadExecution: (session_id: string, message_id: string) => Promise<ExecutionEvent[]>;
  draftInput: string;
  setDraftInput: React.Dispatch<React.SetStateAction<string>>;
  sendUserMessage: (content: string) => Promise<void>;
  abortSession: (sessionId: string) => Promise<void>;
  openWorkspaceDirectory: (workspaceIdOrRelDir: string) => void;
  openArtifactInView: (
    artifact: MessageArtifact,
    mode: "file" | "folder"
  ) => void;

  notifications: SystemNotificationRecord[];
  markNotificationRead: (id: string) => Promise<void>;
  dismissNotification: (id: string) => Promise<void>;
  clearAllNotifications: () => Promise<void>;
  openNotificationTarget: (id: string) => void;

  systemToasts: SystemToastItem[];
  pushSystemToast: (title: string, detail?: string, opts?: ToastOptions) => void;
  dismissSystemToast: (id: string) => void;
}

const ShellStoreContext = createContext<ShellStoreValue | null>(null);

export function ShellStoreProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const bridgeRef = useRef<ShellBridgeClient | null>(null);
  const iframeControllerRef = useRef<IframeHostController | null>(null);
  if (!iframeControllerRef.current) {
    iframeControllerRef.current = createIframeHostController();
  }
  const iframeController = iframeControllerRef.current;

  const zCounterRef = useRef(20);
  const winSeqRef = useRef(1);
  const createdOrderSeqRef = useRef(10);
  const restoreSetRef = useRef<string[]>([]);
  const latestMutationSeqRef = useRef(0);
  const inFlightPatchCountRef = useRef(0);
  const { systemToasts, pushSystemToast, dismissSystemToast, pushStatusNotice, notify } = useSystemToasts();

  const [dataRoot, setDataRoot] = useState("");
  const [defaultDataRoot, setDefaultDataRoot] = useState("");
  const [storageOverview, setStorageOverview] =
    useState<DataRootStorageOverview | null>(null);
  const [currentVersion, setCurrentVersion] = useState("");
  const [restartOpen, setRestartOpen] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const restartPending = useRef(false);
  const [transferCount, setTransferCount] = useState(0);
  const transferring = transferCount > 0;
  const [updateInfo, setUpdateInfo] = useState<SystemUpdateInfo | null>(null);
  const [dataRootMigration, setDataRootMigration] =
    useState<DataRootMigrationState | null>(null);
  const [preference, setPreference] =
    useState<PreferenceConfig>(DEFAULT_PREFERENCE);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [installedAppIds, setInstalledAppIds] = useState<string[]>([]);
  const [appCatalog, setAppCatalog] = useState<AppCatalogEntry[]>([]);
  const [permissions, setPermissions] = useState<PermissionsConfig>({
    apps: {},
  });
  const [recentRecords, setRecentRecords] = useState<RecentRecordItem[]>([]);
  const [desktopItems, setDesktopItems] = useState<FsEntryItem[]>([]);
  const [desktopLayout, setDesktopLayout] = useState<
    Record<string, DesktopGridCell>
  >({});
  const [fsChangeVersion, setFsChangeVersion] = useState(0);
  const [fsClipboard, setFsClipboard] = useState<FsClipboardState | null>(null);
  const [activeFsDrag, setActiveFsDrag] = useState<ActiveFsDrag | null>(null);

  const [snapshotReady, setSnapshotReady] = useState(false);
  const [booting, setBooting] = useState(true);
  const [poweredOff, setPoweredOff] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>("appearance");
  const [selectedSettingsAppId, setSelectedSettingsAppId] = useState<
    string | null
  >(null);

  const [windowList, setWindowListState] = useState<WindowInstance[]>(() =>
    buildInitialWindows()
  );
  const [agentRightTabs, setAgentRightTabsState] = useState<AgentRightTab[]>(
    []
  );
  const [activeAgentRightTabId, setActiveAgentRightTabIdState] = useState<
    string | null
  >(null);
  const [focusedWinId, setFocusedWinIdState] = useState<string | null>(
    "win-agent-chat"
  );

  const [draggingWinId, setDraggingWinId] = useState<string | null>(null);
  const [resizingWinId, setResizingWinId] = useState<string | null>(null);
  const [holdingTaskbarWinId, setHoldingTaskbarWinId] = useState<string | null>(
    null
  );
  const [draggingAgentTabId, setDraggingAgentTabId] = useState<string | null>(
    null
  );
  const [previewSnapZone, setPreviewSnapZoneState] =
    useState<SnapZone | null>(null);
  const [previewSpaceAction, setPreviewSpaceActionState] = useState(false);
  const [previewEscAction, setPreviewEscActionState] = useState(false);
  const [pendingCloseGuardWinId, setPendingCloseGuardWinId] = useState<
    string | null
  >(null);
  const [pendingInstanceCloseWinId, setPendingInstanceCloseWinId] = useState<
    string | null
  >(null);
  const [permissionPromptQueue, setPermissionPromptQueue] = useState<
    PermissionPromptPayload[]
  >([]);
  const [pendingUninstallAppIds, setPendingUninstallAppIds] = useState<
    string[]
  >([]);
  const [pendingVibeDraft, setPendingVibeDraftState] =
    useState<PendingVibeDraft | null>(null);
  const [onboardingStage, setOnboardingStageState] =
    useState<OnboardingStage>("done");
  const [composerFocusSeq, setComposerFocusSeq] = useState(0);

  const windowListRef = useRef<WindowInstance[]>(windowList);
  windowListRef.current = windowList;
  const agentRightTabsRef = useRef<AgentRightTab[]>(agentRightTabs);
  agentRightTabsRef.current = agentRightTabs;
  const activeAgentRightTabIdRef = useRef<string | null>(activeAgentRightTabId);
  activeAgentRightTabIdRef.current = activeAgentRightTabId;
  const focusedWinIdRef = useRef<string | null>(focusedWinId);
  focusedWinIdRef.current = focusedWinId;
  const appCatalogRef = useRef<AppCatalogEntry[]>(appCatalog);
  appCatalogRef.current = appCatalog;
  const installedAppIdsRef = useRef<string[]>(installedAppIds);
  installedAppIdsRef.current = installedAppIds;
  const preferenceRef = useRef<PreferenceConfig>(preference);
  preferenceRef.current = preference;
  const pendingVibeDraftRef = useRef<PendingVibeDraft | null>(pendingVibeDraft);
  pendingVibeDraftRef.current = pendingVibeDraft;
  const onboardingStageRef = useRef<OnboardingStage>(onboardingStage);
  onboardingStageRef.current = onboardingStage;
  const vibeDraftSeqRef = useRef(1);

  const commitAgentRightTabs = useCallback(
    (
      updater:
        | AgentRightTab[]
        | ((prev: AgentRightTab[]) => AgentRightTab[])
    ): AgentRightTab[] => {
      const next =
        typeof updater === "function"
          ? updater(agentRightTabsRef.current)
          : updater;
      agentRightTabsRef.current = next;
      setAgentRightTabsState(next);
      return next;
    },
    []
  );

  const setActiveAgentRightTabId = useCallback(
    (
      updater: string | null | ((prev: string | null) => string | null)
    ): void => {
      const next =
        typeof updater === "function"
          ? updater(activeAgentRightTabIdRef.current)
          : updater;
      activeAgentRightTabIdRef.current = next;
      setActiveAgentRightTabIdState(next);
    },
    []
  );

  const setPendingVibeDraft = useCallback(
    (
      updater:
        | PendingVibeDraft
        | null
        | ((prev: PendingVibeDraft | null) => PendingVibeDraft | null)
    ): void => {
      const next =
        typeof updater === "function"
          ? updater(pendingVibeDraftRef.current)
          : updater;
      pendingVibeDraftRef.current = next;
      setPendingVibeDraftState(next);
    },
    []
  );

  const guideTurn = useRef<{ sessionId: string; turnId: string } | null>(null);
  const setOnboardingStage = useCallback((next: OnboardingStage) => {
    if (next !== "waiting") guideTurn.current = null;
    onboardingStageRef.current = next;
    setOnboardingStageState(next);
  }, []);

  const onUserTurn = useCallback((sessionId: string, turnId: string) => {
    if (onboardingStageRef.current === "done") return;
    guideTurn.current = { sessionId, turnId };
    setOnboardingStage("waiting");
  }, [setOnboardingStage]);

  const commitWindowList = useCallback(
    (
      updater:
        | WindowInstance[]
        | ((prev: WindowInstance[]) => WindowInstance[])
    ): WindowInstance[] => {
      const next =
        typeof updater === "function"
          ? updater(windowListRef.current)
          : updater;
      windowListRef.current = next;
      setWindowListState(next);
      return next;
    },
    []
  );

  const setFocusedWinId = useCallback(
    (
      updater: string | null | ((prev: string | null) => string | null)
    ): void => {
      const next =
        typeof updater === "function"
          ? updater(focusedWinIdRef.current)
          : updater;
      focusedWinIdRef.current = next;
      setFocusedWinIdState(next);
    },
    []
  );

  const hudPreviewRef = useRef<{
    zone: SnapZone | null;
    space: boolean;
    esc: boolean;
  }>({
    zone: null,
    space: false,
    esc: false,
  });
  const activeHudCleanupRef = useRef<(() => void) | null>(null);
  const harnessChatHandlersRef = useRef<{
    applyBootstrapData: (snap: BootstrapSnapshot) => void;
    handleHarnessesChanged: (next: HarnessesConfig) => void;
    handleSessionsChanged: (next: ChatSessionRecord[]) => void;
    handleStreamChunk: (evt: {
      session_id: string;
      message_id: string;
      chunk?: string;
      progress?: ExecutionEvent;
      content?: string;
    }) => void;
    handleArtifactsDelivered: (evt: {
      session_id: string;
      message_id: string;
      artifacts: MessageArtifact[];
    }) => void;
    handleTurnCompleted: (evt: {
      session_id: string;
      message: SessionMessageRecord;
      aborted: boolean;
    }) => void;
    handleNotificationsPushed: (evt: {
      notification?: SystemNotificationRecord;
      notifications?: SystemNotificationRecord[];
    }) => void;
    setSelectedSettingsHarnessId: (id: string | null) => void;
  } | null>(null);

  setActiveUiScaleFactor(preference.ui_scale / 100);

  const catalogById = useMemo(() => {
    const map = new Map<string, AppCatalogEntry>();
    for (const entry of appCatalog) {
      map.set(entry.app_id, entry);
    }
    return map;
  }, [appCatalog]);

  const resolveAppTitle = useCallback(
    (appId: AppId, loc?: LocaleId): string => {
      const targetLoc = loc ?? preferenceRef.current.locale;
      const entry = catalogById.get(appId);
      if (entry) {
        return entry.title[targetLoc] || entry.title["zh-CN"] || appId;
      }
      if (isBuiltinAppId(appId)) {
        return getAppName(appId, targetLoc);
      }
      return appId;
    },
    [catalogById]
  );

  const resolveAppDescription = useCallback(
    (appId: AppId, loc?: LocaleId): string => {
      const targetLoc = loc ?? preferenceRef.current.locale;
      const entry = catalogById.get(appId);
      if (entry) {
        return (
          entry.description[targetLoc] || entry.description["zh-CN"] || ""
        );
      }
      if (isBuiltinAppId(appId)) {
        return getAppDescription(appId, targetLoc);
      }
      return "";
    },
    [catalogById]
  );

  const resolveAppCategoryLabel = useCallback(
    (appId: AppId, loc?: LocaleId): string => {
      const targetLoc = loc ?? preferenceRef.current.locale;
      if (isL2BuiltinApp(appId)) {
        return targetLoc === "en-US" ? "System Core" : "系统核心";
      }
      const entry = catalogById.get(appId);
      if (entry) {
        if (entry.is_official) {
          return targetLoc === "en-US" ? "Official App" : "官方应用";
        }
        return targetLoc === "en-US" ? "Third-Party App" : "第三方应用";
      }
      return getAppCategory(appId, targetLoc);
    },
    [catalogById]
  );

  const resolveAppHelpList = useCallback(
    (appId: AppId, loc?: LocaleId): AppHelpEntry[] => {
      const targetLoc = loc ?? preferenceRef.current.locale;
      const entry = catalogById.get(appId);
      if (entry?.help) {
        const list = entry.help[targetLoc] ?? entry.help["zh-CN"];
        if (list && list.length > 0) {
          return list;
        }
      }
      return getAppHelpEntries(appId, targetLoc);
    },
    [catalogById]
  );

  const isAppMultiWindow = useCallback(
    (appId: AppId): boolean => {
      const entry = catalogById.get(appId);
      if (entry) {
        return entry.multi_window;
      }
      if (isBuiltinAppId(appId)) {
        return APP_CATALOG_META[appId].multiInstance;
      }
      return true;
    },
    [catalogById]
  );

  const isAppAttachable = useCallback(
    (appId: AppId): boolean => {
      if (appId === "agent-chat" || appId === "settings") {
        return false;
      }
      if (appId === "files") {
        return true;
      }
      const entry = catalogById.get(appId);
      if (entry) {
        return entry.attachable;
      }
      if (isBuiltinAppId(appId)) {
        return APP_CATALOG_META[appId].attachableToAgent;
      }
      return true;
    },
    [catalogById]
  );

  const isAppVibeSupported = useCallback(
    (appId: AppId): boolean => {
      if (isL2BuiltinApp(appId)) {
        return false;
      }
      const entry = catalogById.get(appId);
      if (entry) {
        return Boolean(entry.vibe?.supported);
      }
      if (isBuiltinAppId(appId)) {
        return APP_CATALOG_META[appId].vibeSupported;
      }
      return false;
    },
    [catalogById]
  );

  const closeVibeCommentDraft = useCallback(
    (notifyAppClear = true) => {
      const current = pendingVibeDraftRef.current;
      if (!current) return;
      setPendingVibeDraft(null);
      if (notifyAppClear && isCrabAppId(current.appId)) {
        iframeController.sendVibeSelectionClear(current.winId);
      }
    },
    [iframeController, setPendingVibeDraft]
  );

  const setPreviewSnapZone = useCallback((zone: SnapZone | null) => {
    hudPreviewRef.current.zone = zone;
    setPreviewSnapZoneState(zone);
  }, []);

  const setPreviewSpaceAction = useCallback((active: boolean) => {
    hudPreviewRef.current.space = active;
    setPreviewSpaceActionState(active);
  }, []);

  const setPreviewEscAction = useCallback((active: boolean) => {
    hudPreviewRef.current.esc = active;
    setPreviewEscActionState(active);
  }, []);

  const clearHudSession = useCallback(() => {
    if (activeHudCleanupRef.current) {
      const cleanup = activeHudCleanupRef.current;
      activeHudCleanupRef.current = null;
      cleanup();
    }
    hudPreviewRef.current = { zone: null, space: false, esc: false };
    setPreviewSnapZoneState(null);
    setPreviewSpaceActionState(false);
    setPreviewEscActionState(false);
    setDraggingWinId(null);
    setHoldingTaskbarWinId(null);
    setDraggingAgentTabId(null);
  }, []);

  const syncOpenFilesWindowsToWorkspaces = useCallback(
    (nextWorkspaces: WorkspaceSummary[]) => {
      const validNames = new Set(nextWorkspaces.map((w) => w.name));
      const fallbackDir = `workspaces/${nextWorkspaces[0]?.name ?? "desktop"}`;
      commitWindowList((prev) => {
        let mutated = false;
        const next = prev.map((w) => {
          if (w.appId !== "files" || !w.dirPath) return w;
          const parts = w.dirPath.split("/");
          const wsName = parts[1];
          if (parts[0] !== "workspaces" || !wsName || !validNames.has(wsName)) {
            mutated = true;
            return { ...w, dirPath: fallbackDir };
          }
          return w;
        });
        return mutated ? next : prev;
      });
    },
    [commitWindowList]
  );

  const focusWindow = useCallback(
    (winId: string) => {
      const hit = windowListRef.current.find((w) => w.winId === winId);
      if (!hit || !hit.isOpen || hit.isHeadless) return;
      if (hit.attachedToAgent) {
        const tabId = `tab-${winId}`;
        if (agentRightTabsRef.current.some((t) => t.id === tabId)) {
          setActiveAgentRightTabId(tabId);
        }
        const nextZ = ++zCounterRef.current;
        commitWindowList((prev) =>
          prev.map((w) => {
            if (w.winId !== "win-agent-chat") return w;
            if (w.isMinimized) {
              recordWindowEntrance("win-agent-chat", { kind: "restore" });
            }
            return {
              ...w,
              isOpen: true,
              isMinimized: false,
              snapZone: "max",
              bounds: computeSnapBounds("max"),
              zIndex: nextZ,
            };
          })
        );
        setFocusedWinId("win-agent-chat");
        return;
      }
      const nextZ = ++zCounterRef.current;
      commitWindowList((prev) =>
        prev.map((w) => {
          if (w.winId !== winId) return w;
          if (w.isMinimized) {
            recordWindowEntrance(winId, { kind: "restore" });
          }
          return { ...w, isMinimized: false, zIndex: nextZ };
        })
      );
      setFocusedWinId(winId);
    },
    [commitWindowList, setActiveAgentRightTabId, setFocusedWinId]
  );

  useEffect(() => {
    iframeController.setCallbacks({
      onToolsReadyChange: (winId, ready) => {
        commitWindowList((prev) =>
          prev.map((w) =>
            w.winId === winId ? { ...w, toolsReady: ready } : w
          )
        );
      },
      onFocusRequested: (winId) => {
        if (
          pendingVibeDraftRef.current &&
          pendingVibeDraftRef.current.winId !== winId
        ) {
          closeVibeCommentDraft(true);
        }
        focusWindow(winId);
      },
    });
  }, [closeVibeCommentDraft, commitWindowList, focusWindow, iframeController]);

  useEffect(() => {
    const onGlobalCapturePointerDown = (e: PointerEvent) => {
      if (!pendingVibeDraftRef.current) return;
      const targetEl = e.target instanceof Element ? e.target : null;
      if (targetEl?.closest('[data-vibe-modal="true"]')) return;
      closeVibeCommentDraft(true);
    };
    window.addEventListener("pointerdown", onGlobalCapturePointerDown, true);
    return () => {
      window.removeEventListener(
        "pointerdown",
        onGlobalCapturePointerDown,
        true
      );
    };
  }, [closeVibeCommentDraft]);

  useEffect(() => {
    const onParentBlur = () => {
      const winId = iframeController.findWinIdByFrameElement(
        document.activeElement
      );
      if (winId && focusedWinIdRef.current !== winId) {
        focusWindow(winId);
      }
    };
    const onParentMessage = (ev: MessageEvent) => {
      iframeController.handleWindowMessage(ev);
    };
    window.addEventListener("blur", onParentBlur);
    window.addEventListener("message", onParentMessage);
    return () => {
      window.removeEventListener("blur", onParentBlur);
      window.removeEventListener("message", onParentMessage);
    };
  }, [focusWindow, iframeController]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", preference.theme);
    document.documentElement.lang = preference.locale;
  }, [preference.locale, preference.theme]);

  useEffect(() => {
    const preset =
      OPEN_SOURCE_FONT_PRESETS.find(
        (item) => item.id === preference.font_preset_id
      ) ?? OPEN_SOURCE_FONT_PRESETS[0];
    document.documentElement.style.setProperty(
      "--crabui-font-sans",
      preset.fontFamily
    );
    document.documentElement.setAttribute("data-font-preset", preset.id);
    iframeController.broadcastSystemEnv({
      theme: preference.theme,
      locale: preference.locale,
      font_family: preset.fontFamily,
      volume: preference.volume,
    });
  }, [
    iframeController,
    preference.font_preset_id,
    preference.locale,
    preference.theme,
    preference.volume,
  ]);

  useEffect(() => {
    const onWindowResize = () => {
      const { vw, vh } = getStageViewport();
      const workH = vh - TOPBAR_HEIGHT - TASKBAR_HEIGHT;
      commitWindowList((prev) => {
        let changed = false;
        const forcedMax = agentRightTabsRef.current.length > 0;
        const next = prev.map((w) => {
          if (w.isHeadless || w.attachedToAgent) return w;
          const effectiveZone =
            w.appId === "agent-chat" && forcedMax ? "max" : w.snapZone;
          if (effectiveZone) {
            const target = computeSnapBounds(effectiveZone);
            if (
              w.bounds.x !== target.x ||
              w.bounds.y !== target.y ||
              w.bounds.width !== target.width ||
              w.bounds.height !== target.height
            ) {
              changed = true;
              return { ...w, snapZone: effectiveZone, bounds: target };
            }
            return w;
          }
          if (!w.isFullscreen) {
            const maxW = Math.max(580, vw - 20);
            const maxH = Math.max(380, workH - 16);
            const nw = Math.min(w.bounds.width, maxW);
            const nh = Math.min(w.bounds.height, maxH);
            const nx = Math.max(
              10,
              Math.min(Math.max(10, vw - nw - 10), w.bounds.x)
            );
            const ny = Math.max(
              TOPBAR_HEIGHT + 8,
              Math.min(
                Math.max(TOPBAR_HEIGHT + 8, vh - TASKBAR_HEIGHT - nh - 8),
                w.bounds.y
              )
            );
            if (
              nx !== w.bounds.x ||
              ny !== w.bounds.y ||
              nw !== w.bounds.width ||
              nh !== w.bounds.height
            ) {
              changed = true;
              return { ...w, bounds: { x: nx, y: ny, width: nw, height: nh } };
            }
          }
          return w;
        });
        return changed ? next : prev;
      });
    };
    window.addEventListener("resize", onWindowResize);
    return () => window.removeEventListener("resize", onWindowResize);
  }, [commitWindowList]);

  const pickNextFocusedWinId = useCallback(
    (list: WindowInstance[], excludeWinId: string): string | null => {
      const candidates = list
        .filter(
          (w) =>
            w.winId !== excludeWinId &&
            w.isOpen &&
            !w.isMinimized &&
            !w.isHeadless &&
            !w.attachedToAgent
        )
        .sort((a, b) => b.zIndex - a.zIndex);
      return candidates[0]?.winId ?? null;
    },
    []
  );

  const computeWindowDisplayTitle = useCallback(
    (win: WindowInstance, loc: LocaleId): string => {
      const entry = appCatalogRef.current.find((c) => c.app_id === win.appId);
      const appTitle = entry
        ? entry.title[loc] || entry.title["zh-CN"]
        : isBuiltinAppId(win.appId)
          ? getAppName(win.appId, loc)
          : win.appId;

      const formatUnsaved = (base: string) =>
        win.closeGuard
          ? `${base} · ${loc === "en-US" ? "Unsaved" : "未保存"}`
          : base;

      if (win.appId === "files") {
        const dirRel = win.dirPath ?? "workspaces/desktop";
        const shortDir = dirRel.startsWith("workspaces/")
          ? dirRel.slice("workspaces/".length)
          : dirRel;
        return formatUnsaved(`${appTitle} · ${shortDir || "desktop"}`);
      }

      if (win.customTitle) {
        return formatUnsaved(`${appTitle} · ${win.customTitle}`);
      }

      const pathStr = win.target?.path ?? win.targetPath;
      if (pathStr) {
        const basename = pathStr.split("/").filter(Boolean).pop() ?? pathStr;
        return formatUnsaved(`${appTitle} · ${basename}`);
      }

      return formatUnsaved(appTitle);
    },
    []
  );

  const performCloseWindow = useCallback(
    (winId: string) => {
      const target = windowListRef.current.find((w) => w.winId === winId);
      if (!target || !target.isOpen) return;

      if (winId === "win-agent-chat") {
        spawnWindowExitGhost(winId, "close");
        const attachedTabs = [...agentRightTabsRef.current];
        const attachedIds = new Set(attachedTabs.map((t) => t.winId));
        commitAgentRightTabs([]);
        setActiveAgentRightTabId(null);

        for (const tab of attachedTabs) {
          if (pendingVibeDraftRef.current?.winId === tab.winId) {
            setPendingVibeDraft(null);
          }
          if (isCrabAppId(tab.appId)) {
            iframeController.destroyWindow(tab.winId);
            void bridgeRef.current
              ?.call("window.didClose", { window_id: tab.winId })
              .catch(() => undefined);
          }
        }

        setPermissionPromptQueue((prev) =>
          prev.filter(
            (p) => p.window_id !== winId && !attachedIds.has(p.window_id)
          )
        );

        const next = commitWindowList((prev) =>
          prev
            .filter((w) => !attachedIds.has(w.winId))
            .map((w) =>
              w.winId === "win-agent-chat"
                ? {
                    ...w,
                    isOpen: false,
                    isMinimized: false,
                    isFullscreen: false,
                    snapZone: null,
                    closeGuard: false,
                    helpOpen: false,
                  }
                : w
            )
        );

        if (
          focusedWinIdRef.current === winId ||
          (focusedWinIdRef.current && attachedIds.has(focusedWinIdRef.current))
        ) {
          setFocusedWinId(pickNextFocusedWinId(next, winId));
        }
        setPendingCloseGuardWinId((cur) =>
          cur === winId || (cur && attachedIds.has(cur)) ? null : cur
        );
        setPendingInstanceCloseWinId((cur) =>
          cur === winId || (cur && attachedIds.has(cur)) ? null : cur
        );
        return;
      }

      if (pendingVibeDraftRef.current?.winId === winId) {
        setPendingVibeDraft(null);
      }

      const wasAttached = agentRightTabsRef.current.some(
        (t) => t.winId === winId
      );
      if (wasAttached) {
        if (agentRightTabsRef.current.length === 1) {
          recordRightPaneCollapseWidth();
          spawnAgentRightPaneCloseGhost();
        }
        const remaining = commitAgentRightTabs((prev) =>
          prev.filter((t) => t.winId !== winId)
        );
        if (activeAgentRightTabIdRef.current === `tab-${winId}`) {
          setActiveAgentRightTabId(
            remaining.length > 0 ? remaining[remaining.length - 1].id : null
          );
        }
      } else if (!target.isHeadless) {
        spawnWindowExitGhost(winId, "close");
      }

      if (isCrabAppId(target.appId)) {
        iframeController.destroyWindow(winId);
        void bridgeRef.current
          ?.call("window.didClose", { window_id: winId })
          .catch(() => undefined);
      }

      setPermissionPromptQueue((prev) =>
        prev.filter((p) => p.window_id !== winId)
      );

      const next = commitWindowList((prev) => {
        const cur = prev.find((w) => w.winId === winId);
        if (!cur) return prev;
        const removeCompletely =
          isCrabAppId(cur.appId) || cur.appId === "files";
        return removeCompletely
          ? prev.filter((w) => w.winId !== winId)
          : prev.map((w) =>
              w.winId === winId
                ? {
                    ...w,
                    isOpen: false,
                    isMinimized: false,
                    isFullscreen: false,
                    attachedToAgent: false,
                    snapZone: null,
                    closeGuard: false,
                    helpOpen: false,
                  }
                : w
            );
      });

      if (focusedWinIdRef.current === winId) {
        setFocusedWinId(pickNextFocusedWinId(next, winId));
      }
      setPendingCloseGuardWinId((cur) => (cur === winId ? null : cur));
      setPendingInstanceCloseWinId((cur) => (cur === winId ? null : cur));
    },
    [
      commitAgentRightTabs,
      commitWindowList,
      iframeController,
      pickNextFocusedWinId,
      setActiveAgentRightTabId,
      setFocusedWinId,
      setPendingVibeDraft,
    ]
  );

  const openSettingsTo = useCallback(
    (
      section: SettingsSection,
      opts?: { harnessId?: string | null; appId?: string | null }
    ) => {
      setSettingsSection(section);
      if (opts?.harnessId !== undefined) {
        harnessChatHandlersRef.current?.setSelectedSettingsHarnessId(
          opts.harnessId
        );
      } else if (section === "harness") {
        harnessChatHandlersRef.current?.setSelectedSettingsHarnessId(null);
      }
      if (opts?.appId !== undefined) {
        setSelectedSettingsAppId(opts.appId);
      } else if (section === "apps") {
        setSelectedSettingsAppId(null);
      }
      const nextZ = ++zCounterRef.current;
      commitWindowList((prev) => {
        const openCount = prev.filter(
          (w) => w.isOpen && !w.isMinimized && !w.isHeadless
        ).length;
        return prev.map((w) => {
          if (w.winId !== "win-settings") return w;
          if (!w.isOpen) {
            recordWindowEntrance("win-settings", { kind: "open" });
            const freshBounds = computeFixedWindowBounds(openCount);
            return {
              ...w,
              isOpen: true,
              isMinimized: false,
              isFullscreen: false,
              snapZone: null,
              bounds: freshBounds,
              restoreBounds: freshBounds,
              zIndex: nextZ,
            };
          }
          if (w.isMinimized) {
            recordWindowEntrance("win-settings", { kind: "restore" });
          }
          return {
            ...w,
            isOpen: true,
            isMinimized: false,
            zIndex: nextZ,
          };
        });
      });
      setFocusedWinId("win-settings");
    },
    [commitWindowList, setFocusedWinId]
  );

  const attachWindowToAgent = useCallback(
    (winId: string) => {
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen
      );
      if (!target || !isAppAttachable(target.appId)) return;
      if (
        isCrabAppId(target.appId) &&
        !installedAppIdsRef.current.includes(target.appId)
      ) {
        return;
      }

      if (!target.isHeadless && !target.attachedToAgent) {
        spawnWindowExitGhost(winId, "attach");
      }

      const tabId = `tab-${winId}`;
      commitAgentRightTabs((prev) => {
        if (prev.length === 0) {
          recordAgentRightPaneEntrance();
        }
        return prev.some((t) => t.id === tabId)
          ? prev
          : [...prev, { id: tabId, winId, appId: target.appId }];
      });
      setActiveAgentRightTabId(tabId);

      const nextZ = ++zCounterRef.current;
      commitWindowList((prev) =>
        prev.map((w) => {
          if (w.winId === winId) {
            return {
              ...w,
              attachedToAgent: true,
              isHeadless: false,
              isFullscreen: false,
              isMinimized: false,
              helpOpen: false,
            };
          }
          if (w.winId === "win-agent-chat") {
            if (!w.isOpen) {
              recordWindowEntrance("win-agent-chat", { kind: "open" });
            } else if (w.isMinimized) {
              recordWindowEntrance("win-agent-chat", { kind: "restore" });
            }
            return {
              ...w,
              isOpen: true,
              isMinimized: false,
              restoreBounds: w.snapZone === null ? w.bounds : w.restoreBounds,
              snapZone: "max",
              bounds: computeSnapBounds("max"),
              zIndex: nextZ,
            };
          }
          return w;
        })
      );
      setFocusedWinId("win-agent-chat");
    },
    [
      commitAgentRightTabs,
      commitWindowList,
      isAppAttachable,
      setActiveAgentRightTabId,
      setFocusedWinId,
    ]
  );

  const openAppInternal = useCallback(
    (
      appId: AppId,
      options?: WindowOpenOptions & { recordRecent?: boolean }
    ): string => {
      if (appId === "settings") {
        const rawSec = options?.target?.params?.section;
        const sec: SettingsSection =
          rawSec === "appearance" ||
          rawSec === "typography" ||
          rawSec === "harness" ||
          rawSec === "apps" ||
          rawSec === "storage"
            ? rawSec
            : settingsSection;
        const targetAppParam =
          typeof options?.target?.params?.app_id === "string"
            ? options.target.params.app_id
            : undefined;
        openSettingsTo(sec, { appId: targetAppParam });
        return "win-settings";
      }

      const isAllowed =
        isL2BuiltinApp(appId) || installedAppIdsRef.current.includes(appId);
      if (!isAllowed) {
        return "";
      }

      const wantHeadless =
        options?.location === "headless" && isCrabAppId(appId);
      const wantAgentRight =
        options?.location === "agent_right" && isAppAttachable(appId);
      const catEntry = appCatalogRef.current.find((c) => c.app_id === appId);
      const multiWin = catEntry
        ? catEntry.multi_window
        : isBuiltinAppId(appId)
          ? APP_CATALOG_META[appId].multiInstance
          : true;

      const resolvedTarget: WindowTarget | null =
        options?.target !== undefined
          ? options.target
          : options?.targetPath
            ? { path: options.targetPath }
            : null;
      const targetPathStr = resolvedTarget?.path ?? options?.targetPath;
      const selectRelPath =
        options?.selectRelPath ??
        (typeof resolvedTarget?.params?.select_path === "string"
          ? resolvedTarget.params.select_path
          : undefined);

      if (
        options?.recordRecent !== false &&
        isCrabAppId(appId) &&
        targetPathStr
      ) {
        void bridgeRef.current
          ?.call("recent.record", { app_id: appId, path: targetPathStr })
          .catch(() => undefined);
      }

      const defaultVibe = Boolean(
        catEntry?.vibe?.supported &&
          preferenceRef.current.default_vibe_apps[appId]
      );

      if (options?.explicitWinId) {
        const existing = windowListRef.current.find(
          (w) => w.winId === options.explicitWinId && w.isOpen
        );
        if (existing) {
          const nextZ = wantHeadless ? existing.zIndex : ++zCounterRef.current;
          const nextRunId = options.reload
            ? createWindowRunId()
            : existing.runId;
          if (options.reload && isCrabAppId(existing.appId)) {
            iframeController.resetForReload(
              existing.winId,
              existing.appId,
              nextRunId
            );
          } else if (
            resolvedTarget &&
            isCrabAppId(existing.appId) &&
            !options.reload
          ) {
            iframeController.sendOpenTarget(existing.winId, resolvedTarget);
          }

          if (wantAgentRight && isAppAttachable(existing.appId)) {
            const tabId = `tab-${existing.winId}`;
            commitAgentRightTabs((prev) => {
              if (prev.length === 0) {
                recordAgentRightPaneEntrance();
              }
              return prev.some((t) => t.id === tabId)
                ? prev
                : [...prev, { id: tabId, winId: existing.winId, appId: existing.appId }];
            });
            setActiveAgentRightTabId(tabId);
          } else if (existing.attachedToAgent) {
            const remaining = commitAgentRightTabs((prev) => {
              if (prev.length === 1 && prev[0].winId === existing.winId) {
                recordRightPaneCollapseWidth();
              }
              return prev.filter((t) => t.winId !== existing.winId);
            });
            if (activeAgentRightTabIdRef.current === `tab-${existing.winId}`) {
              setActiveAgentRightTabId(
                remaining.length > 0 ? remaining[remaining.length - 1].id : null
              );
            }
          }

          if (
            !wantHeadless &&
            !wantAgentRight &&
            (existing.isHeadless || existing.isMinimized || existing.attachedToAgent)
          ) {
            recordWindowEntrance(existing.winId, { kind: "open" });
          }

          const shouldAutoVibe =
            !windowHasOpenTarget(existing) &&
            Boolean(targetPathStr) &&
            defaultVibe;
          if (shouldAutoVibe && isCrabAppId(existing.appId) && !options.reload) {
            iframeController.sendVibeMode(existing.winId, true);
          }

          commitWindowList((prev) =>
            prev.map((w) => {
              if (w.winId === existing.winId) {
                return {
                  ...w,
                  isMinimized: false,
                  isFullscreen: wantAgentRight || wantHeadless ? false : w.isFullscreen,
                  attachedToAgent: wantAgentRight,
                  isHeadless: wantHeadless,
                  zIndex: nextZ,
                  runId: nextRunId,
                  reloadNonce: options.reload
                    ? w.reloadNonce + 1
                    : w.reloadNonce,
                  toolsReady: options.reload ? false : w.toolsReady,
                  vibeMode: shouldAutoVibe ? true : w.vibeMode,
                  target: resolvedTarget ?? w.target,
                  targetPath: targetPathStr ?? w.targetPath,
                  ...(selectRelPath !== undefined ? { selectRelPath } : {}),
                };
              }
              if (wantAgentRight && w.winId === "win-agent-chat") {
                return {
                  ...w,
                  isOpen: true,
                  isMinimized: false,
                  restoreBounds:
                    w.snapZone === null ? w.bounds : w.restoreBounds,
                  snapZone: "max",
                  bounds: computeSnapBounds("max"),
                  zIndex: nextZ,
                };
              }
              return w;
            })
          );
          if (wantAgentRight) {
            setFocusedWinId("win-agent-chat");
          } else if (!wantHeadless) {
            setFocusedWinId(existing.winId);
          } else if (focusedWinIdRef.current === existing.winId) {
            setFocusedWinId(
              pickNextFocusedWinId(windowListRef.current, existing.winId)
            );
          }
          return existing.winId;
        }
      }

      if (!multiWin && !options?.newWindow) {
        const existing = windowListRef.current.find(
          (w) => w.appId === appId && w.isOpen
        );
        if (existing) {
          const nextZ = wantHeadless ? existing.zIndex : ++zCounterRef.current;
          const nextRunId = options?.reload
            ? createWindowRunId()
            : existing.runId;
          if (options?.reload && isCrabAppId(appId)) {
            iframeController.resetForReload(existing.winId, appId, nextRunId);
          } else if (resolvedTarget && isCrabAppId(appId)) {
            iframeController.sendOpenTarget(existing.winId, resolvedTarget);
          }
          if (wantAgentRight) {
            attachWindowToAgent(existing.winId);
            if (resolvedTarget || targetPathStr || options?.reload) {
              commitWindowList((prev) =>
                prev.map((w) =>
                  w.winId === existing.winId
                    ? {
                        ...w,
                        runId: nextRunId,
                        reloadNonce: options?.reload
                          ? w.reloadNonce + 1
                          : w.reloadNonce,
                        toolsReady: options?.reload ? false : w.toolsReady,
                        target: resolvedTarget ?? w.target,
                        targetPath: targetPathStr ?? w.targetPath,
                      }
                    : w
                )
              );
            }
            return existing.winId;
          }
          if (!wantHeadless && (existing.isHeadless || existing.isMinimized)) {
            recordWindowEntrance(existing.winId, { kind: "restore" });
          }
          const forcedAgentMax =
            appId === "agent-chat" && agentRightTabsRef.current.length > 0;
          commitWindowList((prev) =>
            prev.map((w) =>
              w.winId === existing.winId
                ? {
                    ...w,
                    isOpen: true,
                    isMinimized: false,
                    isHeadless: wantHeadless,
                    ...(forcedAgentMax
                      ? {
                          snapZone: "max" as const,
                          bounds: computeSnapBounds("max"),
                        }
                      : {}),
                    zIndex: nextZ,
                    runId: nextRunId,
                    reloadNonce: options?.reload
                      ? w.reloadNonce + 1
                      : w.reloadNonce,
                    toolsReady: options?.reload ? false : w.toolsReady,
                    target: resolvedTarget ?? w.target,
                    targetPath: targetPathStr ?? w.targetPath,
                  }
                : w
            )
          );
          if (!wantHeadless) {
            setFocusedWinId(existing.winId);
          }
          return existing.winId;
        }

        if (isL2BuiltinApp(appId)) {
          const singletonId = `win-${appId}`;
          const nextZ = ++zCounterRef.current;
          const forcedAgentMax =
            appId === "agent-chat" && agentRightTabsRef.current.length > 0;
          commitWindowList((prev) => {
            const hit = prev.find((w) => w.winId === singletonId);
            const openCount = prev.filter(
              (w) =>
                w.isOpen &&
                !w.isMinimized &&
                !w.isHeadless &&
                !w.attachedToAgent
            ).length;
            const defaultBounds =
              appId === "agent-chat"
                ? computeSnapBounds("center")
                : computeFixedWindowBounds(openCount);
            const freshBounds = forcedAgentMax
              ? computeSnapBounds("max")
              : defaultBounds;
            recordWindowEntrance(singletonId, { kind: "open" });
            if (!hit) {
              return [
                ...prev,
                {
                  winId: singletonId,
                  appId,
                  isOpen: true,
                  isMinimized: false,
                  isFullscreen: false,
                  snapZone: forcedAgentMax ? "max" : null,
                  bounds: freshBounds,
                  restoreBounds: defaultBounds,
                  zIndex: nextZ,
                  createdOrder: ++createdOrderSeqRef.current,
                  runId: createWindowRunId(),
                  reloadNonce: 0,
                  targetPath: targetPathStr,
                  target: resolvedTarget,
                },
              ];
            }
            return prev.map((w) =>
              w.winId === singletonId
                ? {
                    ...w,
                    isOpen: true,
                    isMinimized: false,
                    snapZone: forcedAgentMax ? "max" : null,
                    bounds: freshBounds,
                    restoreBounds: defaultBounds,
                    zIndex: nextZ,
                    targetPath: targetPathStr ?? w.targetPath,
                    target: resolvedTarget ?? w.target,
                  }
                : w
            );
          });
          setFocusedWinId(singletonId);
          return singletonId;
        }
      }

      if (appId === "files" && wantAgentRight && !options?.newWindow) {
        const desiredDir =
          options?.dirPath ?? targetPathStr ?? "workspaces/desktop";
        const existingAttachedFiles = windowListRef.current.find(
          (w) =>
            w.isOpen &&
            w.appId === "files" &&
            w.attachedToAgent &&
            (w.dirPath ?? "workspaces/desktop") === desiredDir
        );
        if (existingAttachedFiles) {
          const nextZ = ++zCounterRef.current;
          commitWindowList((prev) =>
            prev.map((w) => {
              if (w.winId === existingAttachedFiles.winId) {
                return {
                  ...w,
                  ...(selectRelPath !== undefined ? { selectRelPath } : {}),
                };
              }
              if (w.winId === "win-agent-chat") {
                return {
                  ...w,
                  isOpen: true,
                  isMinimized: false,
                  restoreBounds:
                    w.snapZone === null ? w.bounds : w.restoreBounds,
                  snapZone: "max",
                  bounds: computeSnapBounds("max"),
                  zIndex: nextZ,
                };
              }
              return w;
            })
          );
          setActiveAgentRightTabId(`tab-${existingAttachedFiles.winId}`);
          setFocusedWinId("win-agent-chat");
          return existingAttachedFiles.winId;
        }
      }

      if (
        isCrabAppId(appId) &&
        !options?.newWindow &&
        targetPathStr &&
        !wantHeadless
      ) {
        const sameTargetWin = windowListRef.current.find(
          (w) =>
            w.isOpen &&
            w.appId === appId &&
            !w.isHeadless &&
            (w.target?.path ?? w.targetPath) === targetPathStr
        );
        if (sameTargetWin) {
          if (wantAgentRight && !sameTargetWin.attachedToAgent) {
            attachWindowToAgent(sameTargetWin.winId);
          } else {
            focusWindow(sameTargetWin.winId);
          }
          return sameTargetWin.winId;
        }
      }

      const newWinId = multiWin
        ? `win-${appId}-${winSeqRef.current++}`
        : `win-${appId}`;
      const newRunId = createWindowRunId();
      const nextZ = wantHeadless ? zCounterRef.current : ++zCounterRef.current;

      if (isCrabAppId(appId)) {
        iframeController.prepareWindow(newWinId, appId, newRunId);
      }
      if (!wantHeadless && !wantAgentRight) {
        recordWindowEntrance(newWinId, { kind: "open" });
      }

      const initialVibeMode =
        options?.forceVibeMode !== undefined
          ? options.forceVibeMode
          : Boolean(defaultVibe && targetPathStr);

      if (wantAgentRight) {
        const tabId = `tab-${newWinId}`;
        commitAgentRightTabs((prev) => {
          if (prev.length === 0) {
            recordAgentRightPaneEntrance();
          }
          return [...prev, { id: tabId, winId: newWinId, appId }];
        });
        setActiveAgentRightTabId(tabId);
      }

      commitWindowList((prev) => {
        const openCount = prev.filter(
          (w) => w.isOpen && !w.isHeadless && !w.attachedToAgent
        ).length;
        const freshBounds = computeFixedWindowBounds(openCount);
        const inst: WindowInstance = {
          winId: newWinId,
          appId,
          isOpen: true,
          isMinimized: false,
          isFullscreen: false,
          attachedToAgent: wantAgentRight,
          isHeadless: wantHeadless,
          snapZone: null,
          bounds: freshBounds,
          restoreBounds: freshBounds,
          zIndex: nextZ,
          createdOrder: ++createdOrderSeqRef.current,
          runId: newRunId,
          reloadNonce: 0,
          vibeMode: initialVibeMode,
          toolsReady: false,
          dirPath:
            appId === "files"
              ? options?.dirPath ?? targetPathStr ?? "workspaces/desktop"
              : options?.dirPath,
          targetPath: targetPathStr,
          target: resolvedTarget,
          selectRelPath,
        };
        const baseList = prev.filter((w) => w.winId !== newWinId);
        if (!wantAgentRight) {
          return [...baseList, inst];
        }
        return [
          ...baseList.map((w) => {
            if (w.winId !== "win-agent-chat") return w;
            if (!w.isOpen) {
              recordWindowEntrance("win-agent-chat", { kind: "open" });
            } else if (w.isMinimized) {
              recordWindowEntrance("win-agent-chat", { kind: "restore" });
            }
            return {
              ...w,
              isOpen: true,
              isMinimized: false,
              restoreBounds: w.snapZone === null ? w.bounds : w.restoreBounds,
              snapZone: "max" as const,
              bounds: computeSnapBounds("max"),
              zIndex: nextZ,
            };
          }),
          inst,
        ];
      });

      if (wantAgentRight) {
        setFocusedWinId("win-agent-chat");
      } else if (!wantHeadless) {
        setFocusedWinId(newWinId);
      }
      return newWinId;
    },
    [
      attachWindowToAgent,
      commitAgentRightTabs,
      commitWindowList,
      focusWindow,
      iframeController,
      isAppAttachable,
      openSettingsTo,
      pickNextFocusedWinId,
      setActiveAgentRightTabId,
      setFocusedWinId,
      settingsSection,
    ]
  );

  const openApp = useCallback(
    (appId: AppId, options?: WindowOpenOptions): string =>
      openAppInternal(appId, options),
    [openAppInternal]
  );

  const openAppInternalRef = useRef(openAppInternal);
  openAppInternalRef.current = openAppInternal;
  const performCloseWindowRef = useRef(performCloseWindow);
  performCloseWindowRef.current = performCloseWindow;
  const resolveAppTitleRef = useRef(resolveAppTitle);
  resolveAppTitleRef.current = resolveAppTitle;
  const computeWindowDisplayTitleRef = useRef(computeWindowDisplayTitle);
  computeWindowDisplayTitleRef.current = computeWindowDisplayTitle;

  useEffect(() => {
    const client = createBrowserShellBridge({
      onConnected: () => {
        void client
          .call<BootstrapSnapshot>("system.getBootstrapSnapshot")
          .then((snap) => {
            setDataRoot(snap.dataRoot);
            if (snap.defaultDataRoot) {
              setDefaultDataRoot(snap.defaultDataRoot);
            }
            if (snap.storageOverview) {
              setStorageOverview(snap.storageOverview);
            }
            setCurrentVersion(snap.currentVersion ?? snap.updateInfo?.current_version ?? "");
            setUpdateInfo(snap.updateInfo ?? null);
            setPreference(snap.preference);
            preferenceRef.current = snap.preference;
            setActiveUiScaleFactor(snap.preference.ui_scale / 100);
            if (agentRightTabsRef.current.length === 0) {
              const centeredAgentBounds = computeSnapBounds("center");
              commitWindowList((prev) =>
                prev.map((w) =>
                  w.winId === "win-agent-chat" &&
                  !w.snapZone &&
                  !w.isFullscreen
                    ? {
                        ...w,
                        bounds: centeredAgentBounds,
                        restoreBounds: centeredAgentBounds,
                      }
                    : w
                )
              );
            }
            setOnboardingStage(
              snap.preference.onboarding_completed ? "done" : "setup"
            );
            setWorkspaces(snap.workspaces);
            syncOpenFilesWindowsToWorkspaces(snap.workspaces);
            setInstalledAppIds(snap.installedApps);
            installedAppIdsRef.current = snap.installedApps;
            if (snap.appCatalog) {
              setAppCatalog(snap.appCatalog);
              appCatalogRef.current = snap.appCatalog;
            }
            if (snap.permissions) {
              setPermissions(snap.permissions);
            }
            if (snap.recentRecords) {
              setRecentRecords(snap.recentRecords);
            }
            if (snap.desktop) {
              setDesktopItems(snap.desktop.items);
              setDesktopLayout(snap.desktop.layout);
            } else {
              void client
                .call<DesktopSnapshot>("desktop.list")
                .then((desk) => {
                  setDesktopItems(desk.items);
                  setDesktopLayout(desk.layout);
                })
                .catch(() => undefined);
            }
            harnessChatHandlersRef.current?.applyBootstrapData(snap);
            setFsChangeVersion((v) => v + 1);
            setSnapshotReady(true);
          })
          .catch(() => undefined);
      },
    });

    const offPref = client.on("preference.changed", (payload) => {
      // 本地连续变更在途时忽略旧序号服务端回声，防止滑杆拖拽或高频按键被在途旧响应回滚跳变
      if (inFlightPatchCountRef.current > 0) {
        return;
      }
      if (
        payload &&
        typeof payload === "object" &&
        "preference" in payload &&
        payload.preference
      ) {
        const nextPref = payload.preference as PreferenceConfig;
        setPreference(nextPref);
        preferenceRef.current = nextPref;
        if (nextPref.onboarding_completed && onboardingStageRef.current !== "done") {
          setOnboardingStage("done");
        }
      }
    });

    const offWs = client.on("workspaces.changed", (payload) => {
      if (
        payload &&
        typeof payload === "object" &&
        "workspaces" in payload &&
        Array.isArray(payload.workspaces)
      ) {
        const nextWs = payload.workspaces as WorkspaceSummary[];
        setWorkspaces(nextWs);
        syncOpenFilesWindowsToWorkspaces(nextWs);
        setFsChangeVersion((v) => v + 1);
      }
    });

    const offDesktop = client.on("desktop.changed", (payload) => {
      if (
        payload &&
        typeof payload === "object" &&
        "desktop" in payload &&
        payload.desktop
      ) {
        const desk = payload.desktop as DesktopSnapshot;
        setDesktopItems(desk.items);
        setDesktopLayout(desk.layout);
        setFsChangeVersion((v) => v + 1);
      }
    });

    const offFs = client.on("fs.changed", () => {
      setFsChangeVersion((v) => v + 1);
    });

    const offApps = client.on("apps.changed", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as {
        installedApps?: string[];
        appCatalog?: AppCatalogEntry[];
      };
      if (Array.isArray(p.installedApps)) {
        setInstalledAppIds(p.installedApps);
        installedAppIdsRef.current = p.installedApps;
      }
      if (Array.isArray(p.appCatalog)) {
        setAppCatalog(p.appCatalog);
        appCatalogRef.current = p.appCatalog;
      }
    });

    const offPerms = client.on("permissions.changed", (payload) => {
      if (
        payload &&
        typeof payload === "object" &&
        "permissions" in payload &&
        payload.permissions
      ) {
        setPermissions(payload.permissions as PermissionsConfig);
      }
    });

    const offRecent = client.on("recent.changed", (payload) => {
      if (
        payload &&
        typeof payload === "object" &&
        "recentRecords" in payload &&
        Array.isArray(payload.recentRecords)
      ) {
        setRecentRecords(payload.recentRecords as RecentRecordItem[]);
      }
    });

    const offPermPrompt = client.on("permission.prompt", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as PermissionPromptPayload;
      if (!p.request_id || !p.app_id) return;
      setPermissionPromptQueue((prev) =>
        prev.some((item) => item.request_id === p.request_id)
          ? prev
          : [...prev, p]
      );
    });

    const offPermBlocked = client.on("permission.blocked", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const evt = payload as PermissionBlockedEvent;
      if (!evt.app_id) return;
      const loc = preferenceRef.current.locale;
      const isEn = loc === "en-US";
      const appLabel = resolveAppTitleRef.current(evt.app_id, loc);
      const title =
        evt.category === "network"
          ? isEn
            ? `Blocked "${appLabel}" network access`
            : `已阻止「${appLabel}」访问网络`
          : evt.category === "notification"
            ? isEn
              ? `Blocked "${appLabel}" notification`
              : `已阻止「${appLabel}」发送通知`
            : isEn
              ? `Blocked "${appLabel}" directory access`
              : `已阻止「${appLabel}」访问目录`;
      const detail =
        evt.category === "directory"
          ? `${evt.scope_key} · ${isEn ? "Permissions" : "点击修改权限"}`
          : isEn
            ? "Click to open permission settings"
            : "点击前往权限设置";
      pushSystemToast(title, detail, {
        tone: "warning",
        permissionAppId: evt.app_id,
        durationMs: 6500,
      });
    });

    const offWinMeta = client.on("window.setMeta", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as {
        window_id?: string;
        title?: string;
        target?: WindowTarget | null;
        close_guard?: boolean;
      };
      if (!p.window_id) return;
      let autoEnabledVibeWinId: string | null = null;
      commitWindowList((prev) =>
        prev.map((w) => {
          if (w.winId !== p.window_id) return w;
          const hadTarget = windowHasOpenTarget(w);
          const nextWin: WindowInstance = {
            ...w,
            ...(typeof p.close_guard === "boolean"
              ? { closeGuard: p.close_guard }
              : {}),
            ...(typeof p.title === "string"
              ? { customTitle: p.title.trim() || undefined }
              : {}),
            ...(p.target !== undefined
              ? {
                  target: p.target,
                  targetPath:
                    p.target === null
                      ? undefined
                      : (p.target?.path ?? w.targetPath),
                }
              : {}),
          };
          const catEntry = appCatalogRef.current.find(
            (c) => c.app_id === w.appId
          );
          if (
            !hadTarget &&
            windowHasOpenTarget(nextWin) &&
            catEntry?.vibe?.supported &&
            preferenceRef.current.default_vibe_apps[w.appId] &&
            !w.vibeMode
          ) {
            autoEnabledVibeWinId = w.winId;
            return { ...nextWin, vibeMode: true };
          }
          return nextWin;
        })
      );
      if (autoEnabledVibeWinId) {
        iframeController.sendVibeMode(autoEnabledVibeWinId, true);
      }
    });

    const offWinList = client.on("window.list", (payload) => {
      const p = (payload ?? {}) as { app_id?: string };
      const filterApp = p.app_id?.trim() || "";
      const loc = preferenceRef.current.locale;
      const windows: RunningWindowInfo[] = windowListRef.current
        .filter(
          (w) =>
            w.isOpen &&
            isCrabAppId(w.appId) &&
            (!filterApp || w.appId === filterApp)
        )
        .map((w) => ({
          window_id: w.winId,
          app_id: w.appId,
          title: computeWindowDisplayTitleRef.current(w, loc),
          location: w.isHeadless
            ? "headless"
            : w.attachedToAgent
              ? "agent_right"
              : "desktop",
          target: w.target ?? (w.targetPath ? { path: w.targetPath } : null),
          tools_ready: Boolean(w.toolsReady),
          close_guard: Boolean(w.closeGuard),
        }));
      return { windows };
    });

    const offWinOpen = client.on("window.open", (payload) => {
      const p = (payload ?? {}) as {
        window_id?: string;
        app_id?: string;
        target?: WindowTarget | null;
        location?: AppWindowLocation;
        new_window?: boolean;
        reload?: boolean;
        fallback_notice?: string;
      };
      const targetAppId = String(p.app_id ?? "").trim();
      const loc: AppWindowLocation =
        p.location === "headless"
          ? "headless"
          : p.location === "agent_right"
            ? "agent_right"
            : "desktop";

      if (p.fallback_notice) {
        const isEn = preferenceRef.current.locale === "en-US";
        if (p.fallback_notice.startsWith("uninstalled:")) {
          const missingId = p.fallback_notice.slice("uninstalled:".length);
          const missingLabel = resolveAppTitleRef.current(
            missingId,
            preferenceRef.current.locale
          );
          pushStatusNotice(
            isEn
              ? `"${missingLabel}" is not installed; opened containing folder in Files`
              : `「${missingLabel}」未安装，已回退在「文件」中打开所在目录`
          );
        } else {
          pushStatusNotice(
            isEn
              ? "Opened containing folder in Files"
              : "已回退在「文件」中打开所在目录"
          );
        }
      }

      const dirPathForFiles =
        targetAppId === "files"
          ? p.target?.path ?? "workspaces/desktop"
          : undefined;
      const selectPathForFiles =
        targetAppId === "files" &&
        typeof p.target?.params?.select_path === "string"
          ? p.target.params.select_path
          : undefined;

      const winId = openAppInternalRef.current(targetAppId, {
        explicitWinId: p.window_id,
        target: p.target ?? null,
        targetPath: p.target?.path,
        dirPath: dirPathForFiles,
        selectRelPath: selectPathForFiles,
        location: loc,
        newWindow: p.new_window,
        reload: p.reload,
        recordRecent: false,
      });
      if (!winId) {
        const err = new Error(`Unable to open app "${targetAppId}"`);
        err.name = "NotFound";
        throw err;
      }
      const created = windowListRef.current.find((w) => w.winId === winId);
      return {
        window_id: winId,
        app_id: targetAppId,
        location: created?.isHeadless
          ? "headless"
          : created?.attachedToAgent
            ? "agent_right"
            : "desktop",
      };
    });

    const offWinClose = client.on("window.close", (payload) => {
      const p = (payload ?? {}) as { window_id?: string; force?: boolean };
      const winId = String(p.window_id ?? "").trim();
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen
      );
      if (!target) {
        return { closed: false };
      }
      if (target.closeGuard && !p.force && !target.isHeadless) {
        clearHudSession();
        setPendingCloseGuardWinId(winId);
        return { closed: false };
      }
      performCloseWindowRef.current(winId);
      return { closed: true };
    });

    const offWinCloseAll = client.on("window.closeAllForApp", (payload) => {
      const p = (payload ?? {}) as { app_id?: string };
      const targetAppId = String(p.app_id ?? "").trim();
      const targets = windowListRef.current.filter(
        (w) => w.isOpen && w.appId === targetAppId
      );
      for (const item of targets) {
        performCloseWindowRef.current(item.winId);
      }
      return { closedCount: targets.length };
    });

    const offWinCallTool = client.on("window.callTool", async (payload) => {
      const p = (payload ?? {}) as {
        window_id?: string;
        tool_name?: string;
        args?: Record<string, unknown>;
        timeout_ms?: number;
        harness_label?: string;
      };
      const winId = String(p.window_id ?? "").trim();
      const toolName = String(p.tool_name ?? "").trim();
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen && isCrabAppId(w.appId)
      );
      if (!target) {
        const err = new Error(`Running Crab App window not found: ${winId}`);
        err.name = "NotFound";
        throw err;
      }

      const harnessLabel = String(p.harness_label ?? "Harness");
      commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId
            ? {
                ...w,
                activeToolCall: {
                  toolName,
                  harnessLabel,
                },
              }
            : w
        )
      );

      try {
        return await iframeController.callTool({
          winId: target.winId,
          appId: target.appId,
          runId: target.runId,
          toolName,
          args: p.args ?? {},
          timeoutMs:
            typeof p.timeout_ms === "number" && p.timeout_ms > 0
              ? p.timeout_ms
              : 60_000,
        });
      } finally {
        commitWindowList((prev) =>
          prev.map((w) =>
            w.winId === winId ? { ...w, activeToolCall: null } : w
          )
        );
      }
    });

    const offHarnesses = client.on("harnesses.changed", (payload) => {
      if (
        payload &&
        typeof payload === "object" &&
        "harnesses" in payload &&
        payload.harnesses
      ) {
        harnessChatHandlersRef.current?.handleHarnessesChanged(
          payload.harnesses as HarnessesConfig
        );
      }
    });

    const offSessions = client.on("sessions.changed", (payload) => {
      if (
        payload &&
        typeof payload === "object" &&
        "sessions" in payload &&
        Array.isArray(payload.sessions)
      ) {
        harnessChatHandlersRef.current?.handleSessionsChanged(
          payload.sessions as ChatSessionRecord[]
        );
      }
    });

    const offProgress = client.on("session.turnProgress", (payload) => {
      const p = payload as { session_id: string; message_id: string; progress: ExecutionEvent };
      if (p?.progress) harnessChatHandlersRef.current?.handleStreamChunk(p);
    });

    const offStream = client.on("session.streamChunk", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as {
        session_id?: string;
        message_id?: string;
        chunk?: string;
        content?: string;
      };
      if (p.session_id && p.message_id && typeof p.content === "string") {
        harnessChatHandlersRef.current?.handleStreamChunk({
          session_id: p.session_id,
          message_id: p.message_id,
          chunk: p.chunk ?? "",
          content: p.content,
        });
      }
    });

    const offArtifacts = client.on("session.artifactsDelivered", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as {
        session_id?: string;
        message_id?: string;
        artifacts?: MessageArtifact[];
      };
      if (p.session_id && p.message_id && Array.isArray(p.artifacts)) {
        harnessChatHandlersRef.current?.handleArtifactsDelivered({
          session_id: p.session_id,
          message_id: p.message_id,
          artifacts: p.artifacts,
        });
      }
    });

    const offTurnDone = client.on("session.turnCompleted", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as {
        session_id?: string;
        message?: SessionMessageRecord;
        turn_id?: string;
        succeeded?: boolean;
        aborted?: boolean;
      };
      if (p.session_id && p.message) {
        harnessChatHandlersRef.current?.handleTurnCompleted({
          session_id: p.session_id,
          message: p.message,
          aborted: Boolean(p.aborted),
        });
        const turn = guideTurn.current;
        if (turn && turn.sessionId === p.session_id && turn.turnId === p.turn_id) {
          if (!p.succeeded || p.aborted || !p.message.content.trim()) {
            setOnboardingStage("failed");
            return;
          }
          void client.call<{ preference: PreferenceConfig }>("preference.update", {
            onboarding_completed: true,
          }).then(({ preference }) => {
            if (guideTurn.current === turn) {
              setPreference(preference);
              setOnboardingStage("done");
            }
          }).catch(() => {
            if (guideTurn.current === turn) setOnboardingStage("failed");
          });
        }
      }
    });

    const offNotif = client.on("notifications.pushed", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const { notification } = payload as { notification?: SystemNotificationRecord };
      if (notification) notify(notification);
      harnessChatHandlersRef.current?.handleNotificationsPushed(
        payload as {
          notification?: SystemNotificationRecord;
          notifications?: SystemNotificationRecord[];
        }
      );
    });

    const offVibeOpen = client.on("vibe.openCommentPopup", (payload) => {
      if (!payload || typeof payload !== "object") return { ok: false };
      const p = payload as VibeOpenCommentPopupPayload;
      if (!p.window_id || !p.app_id || !p.kind || !p.target_summary) {
        return { ok: false };
      }
      const win = windowListRef.current.find(
        (w) => w.winId === p.window_id && w.isOpen && !w.isHeadless
      );
      if (!win) return { ok: false };

      if (
        pendingVibeDraftRef.current &&
        pendingVibeDraftRef.current.winId !== p.window_id
      ) {
        iframeController.sendVibeSelectionClear(
          pendingVibeDraftRef.current.winId
        );
      }

      const loc = preferenceRef.current.locale;
      const sourceLabel = p.source_path
        ? p.source_path.split("/").filter(Boolean).pop() ?? p.source_path
        : computeWindowDisplayTitleRef.current(win, loc);

      const frameRect = iframeController.getFrameStageRect(p.window_id);
      const baseX = frameRect?.x ?? win.bounds.x + 10;
      const baseY = frameRect?.y ?? win.bounds.y + 46;
      const selX = baseX + (p.anchor_rect?.x ?? 40);
      const selY = baseY + (p.anchor_rect?.y ?? 40);
      const selW = Math.max(0, p.anchor_rect?.width ?? 0);
      const selH = Math.max(0, p.anchor_rect?.height ?? 0);

      const modalW = 360;
      const modalH = 236;
      const { vw, vh } = getStageViewport();
      const minX = 14;
      const maxX = Math.max(minX, vw - modalW - 14);
      const minY = TOPBAR_HEIGHT + 10;
      const maxY = Math.max(minY, vh - TASKBAR_HEIGHT - modalH - 12);

      let anchorX = Math.max(
        minX,
        Math.min(maxX, Math.round(selX + selW * 0.5 - modalW * 0.5))
      );
      let anchorY: number;
      const belowY = Math.round(selY + selH + 12);
      const aboveY = Math.round(selY - modalH - 12);
      if (belowY <= maxY) {
        anchorY = Math.max(minY, belowY);
      } else if (aboveY >= minY) {
        anchorY = Math.min(maxY, aboveY);
      } else if (selX + selW + 12 + modalW <= vw - 14) {
        anchorX = Math.round(selX + selW + 12);
        anchorY = Math.max(minY, Math.min(maxY, Math.round(selY)));
      } else if (selX - modalW - 12 >= minX) {
        anchorX = Math.round(selX - modalW - 12);
        anchorY = Math.max(minY, Math.min(maxY, Math.round(selY)));
      } else {
        anchorY = maxY;
      }

      setPendingVibeDraft({
        seq: vibeDraftSeqRef.current++,
        winId: p.window_id,
        appId: p.app_id,
        kind: p.kind,
        ...(p.source_path ? { sourcePath: p.source_path } : {}),
        sourceLabel,
        targetSummary: p.target_summary,
        ...(p.metadata ? { metadata: p.metadata } : {}),
        anchorX,
        anchorY,
      });
      return { ok: true };
    });

    const offVibeClose = client.on("vibe.closeCommentPopup", (payload) => {
      if (!payload || typeof payload !== "object") return { ok: false };
      const p = payload as VibeCloseCommentPopupPayload;
      if (
        p.window_id &&
        pendingVibeDraftRef.current?.winId === p.window_id
      ) {
        setPendingVibeDraft(null);
      }
      return { ok: true };
    });

    const offMigrateProgress = client.on(
      "dataRoot.migrationProgress",
      (payload) => {
        if (!payload || typeof payload !== "object") return;
        const evt = payload as DataRootMigrationProgressEvent;
        if (typeof evt.percent !== "number" || !evt.stage) return;
        setDataRootMigration((prev) => ({
          fromRoot: evt.from_root || prev?.fromRoot || "",
          toRoot: evt.to_root || prev?.toRoot || "",
          stage: evt.stage,
          percent: Math.max(prev?.percent ?? 0, Math.min(100, evt.percent)),
        }));
      }
    );

    const offDataRootChanged = client.on("dataRoot.changed", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const evt = payload as DataRootChangedEvent;
      if (typeof evt.data_root === "string" && evt.data_root) {
        setDataRoot(evt.data_root);
      }
      if (typeof evt.default_data_root === "string" && evt.default_data_root) {
        setDefaultDataRoot(evt.default_data_root);
      }
      if (evt.storage_overview) {
        setStorageOverview(evt.storage_overview);
      }
      setFsChangeVersion((v) => v + 1);
    });

    const offExternalUrl = client.on("system.openExternalUrl", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as { url?: string };
      if (typeof p.url === "string" && p.url) {
        const isEn = preferenceRef.current.locale === "en-US";
        pushStatusNotice(
          isEn
            ? `Opened external link in system browser: ${p.url}`
            : `已在系统浏览器中打开外部链接：${p.url}`
        );
      }
    });

    const offUpdateAvailable = client.on("system.updateAvailable", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as { update_info?: SystemUpdateInfo | null };
      setUpdateInfo(p.update_info ?? null);
    });

    bridgeRef.current = client;
    client.connect();

    return () => {
      offPref();
      offWs();
      offDesktop();
      offFs();
      offApps();
      offPerms();
      offRecent();
      offPermPrompt();
      offPermBlocked();
      offWinMeta();
      offWinList();
      offWinOpen();
      offWinClose();
      offWinCloseAll();
      offWinCallTool();
      offHarnesses();
      offSessions();
      offStream();
      offProgress();
      offArtifacts();
      offTurnDone();
      offNotif();
      offVibeOpen();
      offVibeClose();
      offMigrateProgress();
      offDataRootChanged();
      offExternalUrl();
      offUpdateAvailable();
      client.close();
      bridgeRef.current = null;
    };
  }, [
    clearHudSession,
    commitWindowList,
    iframeController,
    pushStatusNotice,
    pushSystemToast,
    notify,
    setOnboardingStage,
    setPendingVibeDraft,
    syncOpenFilesWindowsToWorkspaces,
  ]);

  useEffect(() => {
    return () => {
      clearHudSession();
    };
  }, [clearHudSession]);

  const applyPreferencePatch = useCallback((patch: PreferencePatch) => {
    setPreference((prev) => ({
      ...prev,
      ...patch,
    }));
    const client = bridgeRef.current;
    if (!client) return;
    const seq = ++latestMutationSeqRef.current;
    inFlightPatchCountRef.current += 1;
    void client
      .call<{ preference: PreferenceConfig }>("preference.update", patch)
      .then((res) => {
        if (res?.preference && seq === latestMutationSeqRef.current) {
          setPreference(res.preference);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        inFlightPatchCountRef.current = Math.max(
          0,
          inFlightPatchCountRef.current - 1
        );
      });
  }, []);

  const setThemeMode = useCallback(
    (mode: ThemeMode) => applyPreferencePatch({ theme: mode }),
    [applyPreferencePatch]
  );

  const toggleThemeMode = useCallback(() => {
    setPreference((prev) => {
      const nextTheme: ThemeMode = prev.theme === "light" ? "dark" : "light";
      const client = bridgeRef.current;
      if (client) {
        const seq = ++latestMutationSeqRef.current;
        inFlightPatchCountRef.current += 1;
        void client
          .call<{ preference: PreferenceConfig }>("preference.update", {
            theme: nextTheme,
          })
          .then((res) => {
            if (res?.preference && seq === latestMutationSeqRef.current) {
              setPreference(res.preference);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            inFlightPatchCountRef.current = Math.max(
              0,
              inFlightPatchCountRef.current - 1
            );
          });
      }
      return { ...prev, theme: nextTheme };
    });
  }, []);

  const setWallpaperId = useCallback(
    (id: WallpaperId) => applyPreferencePatch({ wallpaper_id: id }),
    [applyPreferencePatch]
  );

  const setLocale = useCallback(
    (locale: LocaleId) => applyPreferencePatch({ locale }),
    [applyPreferencePatch]
  );

  const setFontPresetId = useCallback(
    (id: FontPresetId) => applyPreferencePatch({ font_preset_id: id }),
    [applyPreferencePatch]
  );

  const setUiScale = useCallback(
    (scale: UiScalePercent) => applyPreferencePatch({ ui_scale: scale }),
    [applyPreferencePatch]
  );

  const setVolume = useCallback(
    (vol: number) =>
      applyPreferencePatch({
        volume: Math.max(0, Math.min(100, Math.round(vol))),
      }),
    [applyPreferencePatch]
  );

  const isAppDefaultVibeEnabled = useCallback(
    (appId: AppId): boolean => Boolean(preference.default_vibe_apps[appId]),
    [preference.default_vibe_apps]
  );

  const setAppDefaultVibeEnabled = useCallback(
    (appId: AppId, enabled: boolean) => {
      applyPreferencePatch({
        default_vibe_apps: {
          ...preferenceRef.current.default_vibe_apps,
          [appId]: enabled,
        },
      });
    },
    [applyPreferencePatch]
  );

  const finishBoot = useCallback(() => {
    setBooting(false);
  }, []);

  const getWindowById = useCallback(
    (winId: string) => windowList.find((w) => w.winId === winId),
    [windowList]
  );

  const getWindowTitle = useCallback(
    (winId: string) => {
      const win = windowList.find((w) => w.winId === winId);
      if (!win) return "";
      return computeWindowDisplayTitle(win, preference.locale);
    },
    [computeWindowDisplayTitle, preference.locale, windowList]
  );

  const getInstanceTitle = useCallback(
    (winId: string) => getWindowTitle(winId),
    [getWindowTitle]
  );

  const unfocusAllWindows = useCallback(() => {
    setFocusedWinId(null);
  }, [setFocusedWinId]);

  const closeWindow = useCallback(
    (winId: string, force = false) => {
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen
      );
      if (!target) return;
      const hasAttachedGuard =
        winId === "win-agent-chat" &&
        agentRightTabsRef.current.some((tab) =>
          Boolean(
            windowListRef.current.find((w) => w.winId === tab.winId)?.closeGuard
          )
        );
      if (
        (target.closeGuard || hasAttachedGuard) &&
        !force &&
        !target.isHeadless
      ) {
        clearHudSession();
        setPendingCloseGuardWinId(winId);
        return;
      }
      performCloseWindow(winId);
    },
    [clearHudSession, performCloseWindow]
  );

  const confirmPendingCloseGuard = useCallback(() => {
    if (!pendingCloseGuardWinId) return;
    const targetId = pendingCloseGuardWinId;
    setPendingCloseGuardWinId(null);
    performCloseWindow(targetId);
  }, [pendingCloseGuardWinId, performCloseWindow]);

  const cancelPendingCloseGuard = useCallback(() => {
    setPendingCloseGuardWinId(null);
  }, []);

  const setWindowCloseGuard = useCallback(
    (winId: string, closeGuard: boolean) => {
      commitWindowList((prev) =>
        prev.map((w) => (w.winId === winId ? { ...w, closeGuard } : w))
      );
    },
    [commitWindowList]
  );

  const requestCloseFromInstanceList = useCallback((winId: string) => {
    setPendingInstanceCloseWinId(winId);
  }, []);

  const confirmPendingInstanceClose = useCallback(() => {
    if (!pendingInstanceCloseWinId) return;
    const targetId = pendingInstanceCloseWinId;
    setPendingInstanceCloseWinId(null);
    performCloseWindow(targetId);
  }, [pendingInstanceCloseWinId, performCloseWindow]);

  const cancelPendingInstanceClose = useCallback(() => {
    setPendingInstanceCloseWinId(null);
  }, []);

  const revealInstanceOnDesktop = useCallback(
    (winId: string) => {
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen
      );
      if (!target) return;

      const attachedTab = agentRightTabsRef.current.find(
        (t) => t.winId === winId
      );
      if (attachedTab) {
        if (agentRightTabsRef.current.length === 1) {
          recordRightPaneCollapseWidth();
        }
        const remaining = commitAgentRightTabs((prev) =>
          prev.filter((t) => t.winId !== winId)
        );
        if (activeAgentRightTabIdRef.current === attachedTab.id) {
          setActiveAgentRightTabId(
            remaining.length > 0 ? remaining[remaining.length - 1].id : null
          );
        }
      }

      const nextZ = ++zCounterRef.current;
      recordWindowEntrance(winId, { kind: "open" });
      commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId
            ? {
                ...w,
                attachedToAgent: false,
                isHeadless: false,
                isMinimized: false,
                isFullscreen: false,
                helpOpen: false,
                zIndex: nextZ,
              }
            : w
        )
      );
      setFocusedWinId(winId);
    },
    [
      commitAgentRightTabs,
      commitWindowList,
      setActiveAgentRightTabId,
      setFocusedWinId,
    ]
  );

  const moveWindowToHeadless = useCallback(
    (winId: string) => {
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen && isCrabAppId(w.appId)
      );
      if (!target) return;
      clearHudSession();
      if (pendingVibeDraftRef.current?.winId === winId) {
        closeVibeCommentDraft(true);
      }
      if (!target.attachedToAgent && !target.isHeadless && !target.isMinimized) {
        spawnWindowExitGhost(winId, "minimize");
      }

      const attachedTab = agentRightTabsRef.current.find(
        (t) => t.winId === winId
      );
      if (attachedTab) {
        if (agentRightTabsRef.current.length === 1) {
          recordRightPaneCollapseWidth();
        }
        const remaining = commitAgentRightTabs((prev) =>
          prev.filter((t) => t.winId !== winId)
        );
        if (activeAgentRightTabIdRef.current === attachedTab.id) {
          setActiveAgentRightTabId(
            remaining.length > 0 ? remaining[remaining.length - 1].id : null
          );
        }
      }

      const next = commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId
            ? {
                ...w,
                attachedToAgent: false,
                isHeadless: true,
                isFullscreen: false,
                isMinimized: false,
                helpOpen: false,
              }
            : w
        )
      );
      if (focusedWinIdRef.current === winId) {
        setFocusedWinId(pickNextFocusedWinId(next, winId));
      }
    },
    [
      clearHudSession,
      closeVibeCommentDraft,
      commitAgentRightTabs,
      commitWindowList,
      pickNextFocusedWinId,
      setActiveAgentRightTabId,
      setFocusedWinId,
    ]
  );

  const openRecentInWindow = useCallback(
    (winId: string, recentId: string) => {
      const rec = recentRecords.find((r) => r.id === recentId);
      const win = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen
      );
      if (!rec || !win) return;
      const nextTarget: WindowTarget = { path: rec.path };
      const hadTarget = windowHasOpenTarget(win);
      const shouldAutoVibe =
        !hadTarget &&
        isAppVibeSupported(win.appId) &&
        Boolean(preferenceRef.current.default_vibe_apps[win.appId]) &&
        !win.vibeMode;

      commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId
            ? {
                ...w,
                target: nextTarget,
                targetPath: rec.path,
                ...(shouldAutoVibe ? { vibeMode: true } : {}),
              }
            : w
        )
      );
      iframeController.sendOpenTarget(winId, nextTarget);
      if (shouldAutoVibe) {
        iframeController.sendVibeMode(winId, true);
      }
      void bridgeRef.current
        ?.call("recent.record", { app_id: win.appId, path: rec.path })
        .catch(() => undefined);
    },
    [commitWindowList, iframeController, isAppVibeSupported, recentRecords]
  );

  const minimizeWindow = useCallback(
    (winId: string) => {
      spawnWindowExitGhost(winId, "minimize");
      if (
        pendingVibeDraftRef.current &&
        (pendingVibeDraftRef.current.winId === winId ||
          (winId === "win-agent-chat" &&
            agentRightTabsRef.current.some(
              (t) => t.winId === pendingVibeDraftRef.current?.winId
            )))
      ) {
        closeVibeCommentDraft(true);
      }
      const next = commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId
            ? { ...w, isMinimized: true, isFullscreen: false, helpOpen: false }
            : w
        )
      );
      if (focusedWinIdRef.current === winId) {
        setFocusedWinId(pickNextFocusedWinId(next, winId));
      }
    },
    [closeVibeCommentDraft, commitWindowList, pickNextFocusedWinId, setFocusedWinId]
  );

  const toggleMaximizeWindow = useCallback(
    (winId: string) => {
      if (winId === "win-agent-chat" && agentRightTabsRef.current.length > 0) {
        return;
      }
      const nextZ = ++zCounterRef.current;
      commitWindowList((prev) =>
        prev.map((w) => {
          if (
            w.winId !== winId ||
            w.isFullscreen ||
            w.isHeadless ||
            w.attachedToAgent
          ) {
            return w;
          }
          if (w.snapZone === "max") {
            return {
              ...w,
              snapZone: null,
              bounds: w.restoreBounds,
              zIndex: nextZ,
            };
          }
          return {
            ...w,
            restoreBounds: w.snapZone === null ? w.bounds : w.restoreBounds,
            snapZone: "max",
            bounds: computeSnapBounds("max"),
            zIndex: nextZ,
          };
        })
      );
      setFocusedWinId(winId);
    },
    [commitWindowList, setFocusedWinId]
  );

  const toggleFullscreenWindow = useCallback(
    (winId: string) => {
      const nextZ = ++zCounterRef.current;
      const forcedMax = agentRightTabsRef.current.length > 0;
      commitWindowList((prev) =>
        prev.map((w) => {
          if (w.winId !== winId || w.isHeadless || w.attachedToAgent) return w;
          const entering = !w.isFullscreen;
          const lockMax = !entering && w.appId === "agent-chat" && forcedMax;
          return {
            ...w,
            isOpen: true,
            isMinimized: false,
            isFullscreen: entering,
            snapZone: lockMax ? "max" : w.snapZone,
            bounds: lockMax ? computeSnapBounds("max") : w.bounds,
            zIndex: nextZ,
          };
        })
      );
      setFocusedWinId(winId);
    },
    [commitWindowList, setFocusedWinId]
  );

  const toggleTaskbarWindow = useCallback(
    (winId: string) => {
      const target = windowListRef.current.find((w) => w.winId === winId);
      if (!target || !target.isOpen || target.isHeadless) return;
      if (target.isMinimized) {
        focusWindow(winId);
        return;
      }
      if (focusedWinIdRef.current === winId) {
        minimizeWindow(winId);
      } else {
        focusWindow(winId);
      }
    },
    [focusWindow, minimizeWindow]
  );

  const toggleMinimizeAllWindows = useCallback(() => {
    clearHudSession();
    closeVibeCommentDraft(true);
    const openWins = windowListRef.current.filter(
      (w) => w.isOpen && !w.isHeadless && !w.attachedToAgent
    );
    if (openWins.length === 0) return;
    const visibleWins = openWins.filter((w) => !w.isMinimized);

    if (visibleWins.length > 0) {
      restoreSetRef.current = visibleWins.map((w) => w.winId);
      for (const w of visibleWins) {
        spawnWindowExitGhost(w.winId, "minimize");
      }
      commitWindowList((prev) =>
        prev.map((w) =>
          w.isOpen && !w.isHeadless && !w.attachedToAgent
            ? { ...w, isMinimized: true, isFullscreen: false, helpOpen: false }
            : w
        )
      );
      setFocusedWinId(null);
      return;
    }

    const openIdSet = new Set(openWins.map((w) => w.winId));
    const validSaved = restoreSetRef.current.filter((id) => openIdSet.has(id));
    const toRestore =
      validSaved.length > 0
        ? new Set(validSaved)
        : new Set(openWins.map((w) => w.winId));
    restoreSetRef.current = [];
    for (const id of toRestore) {
      recordWindowEntrance(id, { kind: "restore" });
    }
    const next = commitWindowList((prev) =>
      prev.map((w) =>
        toRestore.has(w.winId) ? { ...w, isMinimized: false } : w
      )
    );
    const top = next
      .filter(
        (w) => w.isOpen && !w.isMinimized && !w.isHeadless && !w.attachedToAgent
      )
      .sort((a, b) => b.zIndex - a.zIndex)[0];
    setFocusedWinId(top?.winId ?? null);
  }, [clearHudSession, closeVibeCommentDraft, commitWindowList, setFocusedWinId]);

  const snapWindow = useCallback(
    (winId: string, zone: SnapZone) => {
      const forcedMax = agentRightTabsRef.current.length > 0;
      if (winId === "win-agent-chat" && forcedMax && zone !== "max") {
        return;
      }
      zCounterRef.current += 2;
      const z = zCounterRef.current;

      commitWindowList((prev) => {
        const targetBounds = computeSnapBounds(zone);
        let siblingId: string | null = null;
        if (zone === "left" || zone === "right") {
          const candidates = prev
            .filter(
              (w) =>
                w.winId !== winId &&
                w.isOpen &&
                !w.isMinimized &&
                !w.isFullscreen &&
                !w.isHeadless &&
                !w.attachedToAgent &&
                !(w.appId === "agent-chat" && forcedMax)
            )
            .sort((a, b) => b.zIndex - a.zIndex);
          if (candidates.length > 0) {
            siblingId = candidates[0].winId;
          }
        }
        const opposite: SnapZone = zone === "left" ? "right" : "left";

        return prev.map((w) => {
          if (w.winId === winId) {
            if (w.isMinimized) {
              recordWindowEntrance(winId, { kind: "restore" });
            }
            return {
              ...w,
              isOpen: true,
              isMinimized: false,
              isFullscreen: false,
              restoreBounds: w.snapZone === null ? w.bounds : w.restoreBounds,
              snapZone: zone === "center" ? null : zone,
              bounds: targetBounds,
              zIndex: z,
            };
          }
          if (siblingId && w.winId === siblingId) {
            return {
              ...w,
              restoreBounds: w.snapZone === null ? w.bounds : w.restoreBounds,
              snapZone: opposite,
              bounds: computeSnapBounds(opposite),
              zIndex: z - 1,
            };
          }
          return w;
        });
      });
      setFocusedWinId(winId);
    },
    [commitWindowList, setFocusedWinId]
  );

  const resetWindowLayout = useCallback(() => {
    clearHudSession();
    closeVibeCommentDraft(true);
    commitAgentRightTabs([]);
    setActiveAgentRightTabId(null);
    const next = commitWindowList((prev) => {
      let step = 0;
      return prev.map((w) => {
        if (!w.isOpen || w.isHeadless) return w;
        const fresh = computeFixedWindowBounds(step++);
        return {
          ...w,
          attachedToAgent: false,
          isMinimized: false,
          isFullscreen: false,
          snapZone: null,
          bounds: fresh,
          restoreBounds: fresh,
        };
      });
    });
    const top = next
      .filter((w) => w.isOpen && !w.isMinimized && !w.isHeadless)
      .sort((a, b) => b.zIndex - a.zIndex)[0];
    setFocusedWinId(top?.winId ?? null);
  }, [
    clearHudSession,
    closeVibeCommentDraft,
    commitAgentRightTabs,
    commitWindowList,
    setActiveAgentRightTabId,
    setFocusedWinId,
  ]);

  const updateWindowBounds = useCallback(
    (winId: string, bounds: WindowBounds, clearSnap = false) => {
      if (winId === "win-agent-chat" && agentRightTabsRef.current.length > 0) {
        return;
      }
      commitWindowList((prev) =>
        prev.map((w) => {
          if (
            w.winId !== winId ||
            w.isFullscreen ||
            w.isHeadless ||
            w.attachedToAgent
          ) {
            return w;
          }
          const nextSnap = clearSnap ? null : w.snapZone;
          return {
            ...w,
            bounds,
            restoreBounds: nextSnap === null ? bounds : w.restoreBounds,
            snapZone: nextSnap,
          };
        })
      );
    },
    [commitWindowList]
  );

  const reorderAgentRightTabs = useCallback(
    (fromTabId: string, toTabId: string) => {
      if (fromTabId === toTabId) return;
      commitAgentRightTabs((prev) => {
        const fromIdx = prev.findIndex((t) => t.id === fromTabId);
        const toIdx = prev.findIndex((t) => t.id === toTabId);
        if (fromIdx < 0 || toIdx < 0) return prev;
        const copy = [...prev];
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, moved);
        return copy;
      });
    },
    [commitAgentRightTabs]
  );

  const closeAgentRightTab = useCallback(
    (tabId: string) => {
      const tab = agentRightTabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      closeWindow(tab.winId);
    },
    [closeWindow]
  );

  const detachTabFromAgent = useCallback(
    (tabId: string, targetSnap?: SnapZone) => {
      const tab = agentRightTabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;

      const fromPaneRect = captureAgentRightPaneStageRect();
      if (agentRightTabsRef.current.length === 1) {
        recordRightPaneCollapseWidth();
      }
      recordWindowEntrance(
        tab.winId,
        fromPaneRect
          ? { kind: "detach", fromRect: fromPaneRect }
          : { kind: "open" }
      );

      const remaining = commitAgentRightTabs((prev) =>
        prev.filter((t) => t.id !== tabId)
      );
      if (activeAgentRightTabIdRef.current === tabId) {
        setActiveAgentRightTabId(
          remaining.length > 0 ? remaining[remaining.length - 1].id : null
        );
      }

      const nextZ = ++zCounterRef.current;
      commitWindowList((prev) =>
        prev.map((w) => {
          if (w.winId !== tab.winId) return w;
          const nextBounds = targetSnap
            ? computeSnapBounds(targetSnap)
            : w.restoreBounds;
          return {
            ...w,
            attachedToAgent: false,
            isOpen: true,
            isMinimized: false,
            isFullscreen: false,
            helpOpen: false,
            snapZone:
              targetSnap && targetSnap !== "center" ? targetSnap : null,
            bounds: nextBounds,
            zIndex: nextZ,
          };
        })
      );
      setFocusedWinId(tab.winId);
    },
    [
      commitAgentRightTabs,
      commitWindowList,
      setActiveAgentRightTabId,
      setFocusedWinId,
    ]
  );

  const toggleWindowVibeMode = useCallback(
    (winId: string) => {
      const target = windowListRef.current.find(
        (w) => w.winId === winId && w.isOpen && !w.isHeadless
      );
      if (
        !target ||
        !isAppVibeSupported(target.appId) ||
        !windowHasOpenTarget(target)
      ) {
        return;
      }
      const nextVibe = !target.vibeMode;
      commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId ? { ...w, vibeMode: nextVibe } : w
        )
      );
      iframeController.sendVibeMode(winId, nextVibe);
      if (!nextVibe && pendingVibeDraftRef.current?.winId === winId) {
        closeVibeCommentDraft(true);
      }
    },
    [
      closeVibeCommentDraft,
      commitWindowList,
      iframeController,
      isAppVibeSupported,
    ]
  );

  const updateWindowDirPath = useCallback(
    (winId: string, dirPath: string) => {
      commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId ? { ...w, dirPath, selectRelPath: undefined } : w
        )
      );
    },
    [commitWindowList]
  );

  const clearWindowSelectRelPath = useCallback(
    (winId: string) => {
      commitWindowList((prev) =>
        prev.map((w) =>
          w.winId === winId ? { ...w, selectRelPath: undefined } : w
        )
      );
    },
    [commitWindowList]
  );

  const openWindowHelp = useCallback(
    (winId: string) => {
      commitWindowList((prev) =>
        prev.map((w) => (w.winId === winId ? { ...w, helpOpen: true } : w))
      );
    },
    [commitWindowList]
  );

  const closeWindowHelp = useCallback(
    (winId: string) => {
      commitWindowList((prev) =>
        prev.map((w) => (w.winId === winId ? { ...w, helpOpen: false } : w))
      );
    },
    [commitWindowList]
  );

  const resolvePendingPermissionPrompt = useCallback(
    async (decision: PermissionDecision) => {
      const current = permissionPromptQueue[0];
      if (!current) return;
      setPermissionPromptQueue((prev) =>
        prev.filter((item) => item.request_id !== current.request_id)
      );
      const client = bridgeRef.current;
      if (!client) return;
      await client
        .call("permission.resolvePrompt", {
          request_id: current.request_id,
          decision,
        })
        .catch(() => undefined);
    },
    [permissionPromptQueue]
  );

  const getPersistedDirectoryState = useCallback(
    (appId: AppId, scopeKey: string): DirectoryAccessState => {
      return permissions.apps[appId]?.directories?.[scopeKey] ?? "unset";
    },
    [permissions]
  );

  const getPersistedNetworkState = useCallback(
    (appId: AppId): BinaryAccessState => {
      return permissions.apps[appId]?.network ?? "unset";
    },
    [permissions]
  );

  const getPersistedNotificationState = useCallback(
    (appId: AppId): BinaryAccessState => {
      return permissions.apps[appId]?.notification ?? "unset";
    },
    [permissions]
  );

  const setAppDirectoryPermission = useCallback(
    async (appId: AppId, scopeKey: string, state: DirectoryAccessState) => {
      setPermissions((prev) => {
        const curApp = prev.apps[appId] ?? {};
        const nextDirs = { ...(curApp.directories ?? {}) };
        if (state === "unset") {
          delete nextDirs[scopeKey];
        } else {
          nextDirs[scopeKey] = state;
        }
        return {
          apps: {
            ...prev.apps,
            [appId]: {
              ...curApp,
              directories: nextDirs,
            },
          },
        };
      });
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ permissions?: PermissionsConfig }>("permission.update", {
          app_id: appId,
          category: "directory",
          scope_key: scopeKey,
          state,
        })
        .catch(() => null);
      if (res?.permissions) {
        setPermissions(res.permissions);
      }
    },
    []
  );

  const setAppNetworkPermission = useCallback(
    async (appId: AppId, state: BinaryAccessState) => {
      setPermissions((prev) => {
        const curApp = prev.apps[appId] ?? {};
        const nextApp = { ...curApp };
        if (state === "unset") {
          delete nextApp.network;
        } else {
          nextApp.network = state;
        }
        return {
          apps: {
            ...prev.apps,
            [appId]: nextApp,
          },
        };
      });
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ permissions?: PermissionsConfig }>("permission.update", {
          app_id: appId,
          category: "network",
          state,
        })
        .catch(() => null);
      if (res?.permissions) {
        setPermissions(res.permissions);
      }
    },
    []
  );

  const setAppNotificationPermission = useCallback(
    async (appId: AppId, state: BinaryAccessState) => {
      setPermissions((prev) => {
        const curApp = prev.apps[appId] ?? {};
        const nextApp = { ...curApp };
        if (state === "unset") {
          delete nextApp.notification;
        } else {
          nextApp.notification = state;
        }
        return {
          apps: {
            ...prev.apps,
            [appId]: nextApp,
          },
        };
      });
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ permissions?: PermissionsConfig }>("permission.update", {
          app_id: appId,
          category: "notification",
          state,
        })
        .catch(() => null);
      if (res?.permissions) {
        setPermissions(res.permissions);
      }
    },
    []
  );

  const requestUninstallApp = useCallback((appId: AppId) => {
    if (isL2BuiltinApp(appId)) return;
    setPendingUninstallAppIds([appId]);
  }, []);

  const cancelPendingUninstall = useCallback(() => {
    setPendingUninstallAppIds([]);
  }, []);

  const confirmPendingUninstall = useCallback(async () => {
    const targets = [...pendingUninstallAppIds];
    setPendingUninstallAppIds([]);
    const client = bridgeRef.current;
    if (!client || targets.length === 0) return;

    for (const appId of targets) {
      const openWins = windowListRef.current.filter(
        (w) => w.isOpen && w.appId === appId
      );
      for (const w of openWins) {
        performCloseWindow(w.winId);
      }
      const res = await client
        .call<{
          installedApps?: string[];
          appCatalog?: AppCatalogEntry[];
        }>("app.uninstall", { app_id: appId })
        .catch(() => null);
      setPreference((prev) => {
        if (!(appId in prev.default_vibe_apps)) return prev;
        const nextVibes = { ...prev.default_vibe_apps };
        delete nextVibes[appId];
        const nextPref = { ...prev, default_vibe_apps: nextVibes };
        preferenceRef.current = nextPref;
        return nextPref;
      });
      if (res?.installedApps) {
        setInstalledAppIds(res.installedApps);
        installedAppIdsRef.current = res.installedApps;
      }
      if (res?.appCatalog) {
        setAppCatalog(res.appCatalog);
        appCatalogRef.current = res.appCatalog;
        if (!res.appCatalog.some((c) => c.app_id === appId)) {
          setSelectedSettingsAppId((cur) => (cur === appId ? null : cur));
        }
      }
    }
    const desk = await client
      .call<DesktopSnapshot>("desktop.list")
      .catch(() => null);
    if (desk) {
      setDesktopItems(desk.items);
      setDesktopLayout(desk.layout);
    }
    setFsChangeVersion((v) => v + 1);
  }, [pendingUninstallAppIds, performCloseWindow]);

  const reinstallApp = useCallback(async (appId: AppId) => {
    const client = bridgeRef.current;
    if (!client) return;
    const res = await client
      .call<{
        installedApps?: string[];
        appCatalog?: AppCatalogEntry[];
      }>("app.reinstall", { app_id: appId })
      .catch(() => null);
    if (res?.installedApps) {
      setInstalledAppIds(res.installedApps);
      installedAppIdsRef.current = res.installedApps;
    }
    if (res?.appCatalog) {
      setAppCatalog(res.appCatalog);
      appCatalogRef.current = res.appCatalog;
    }
    const permRes = await client
      .call<{ permissions?: PermissionsConfig }>("permission.getTable")
      .catch(() => null);
    if (permRes?.permissions) {
      setPermissions(permRes.permissions);
    }
  }, []);

  const closeWindowRef = useRef(closeWindow);
  closeWindowRef.current = closeWindow;
  const snapWindowRef = useRef(snapWindow);
  snapWindowRef.current = snapWindow;
  const attachWindowToAgentRef = useRef(attachWindowToAgent);
  attachWindowToAgentRef.current = attachWindowToAgent;
  const detachTabFromAgentRef = useRef(detachTabFromAgent);
  detachTabFromAgentRef.current = detachTabFromAgent;
  const closeAgentRightTabRef = useRef(closeAgentRightTab);
  closeAgentRightTabRef.current = closeAgentRightTab;
  const isAppAttachableRef = useRef(isAppAttachable);
  isAppAttachableRef.current = isAppAttachable;

  const beginHudHoldSession = useCallback(
    (params: HudHoldSessionParams) => {
      clearHudSession();
      const isTabMode = params.source === "agent-tab" && Boolean(params.tabId);
      if (isTabMode && params.tabId) {
        setDraggingAgentTabId(params.tabId);
      } else if (params.source === "titlebar") {
        setDraggingWinId(params.winId);
      } else {
        setHoldingTaskbarWinId(params.winId);
      }

      let actedByKey = false;
      const targetWin = windowListRef.current.find(
        (w) => w.winId === params.winId
      );
      const canSnap = params.canSnap ?? true;
      const canSpace =
        params.canSpace ??
        (isTabMode ||
          (targetWin ? isAppAttachableRef.current(targetWin.appId) : false));

      const detachListeners = () => {
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
      };

      const finish = () => {
        detachListeners();
        if (activeHudCleanupRef.current === detachListeners) {
          activeHudCleanupRef.current = null;
        }
        hudPreviewRef.current = { zone: null, space: false, esc: false };
        setPreviewSnapZoneState(null);
        setPreviewSpaceActionState(false);
        setPreviewEscActionState(false);
        setDraggingWinId(null);
        setHoldingTaskbarWinId(null);
        setDraggingAgentTabId(null);
        params.onReset?.();
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          actedByKey = true;
          finish();
          if (isTabMode && params.tabId) {
            closeAgentRightTabRef.current(params.tabId);
          } else {
            closeWindowRef.current(params.winId);
          }
          return;
        }
        if ((e.code === "Space" || e.key === " ") && canSpace) {
          e.preventDefault();
          actedByKey = true;
          finish();
          if (isTabMode && params.tabId) {
            detachTabFromAgentRef.current(params.tabId);
          } else {
            attachWindowToAgentRef.current(params.winId);
          }
          return;
        }
        const zone = canSnap || isTabMode ? resolveWasdZone(e.key) : null;
        if (zone) {
          e.preventDefault();
          actedByKey = true;
          if (isTabMode && params.tabId) {
            finish();
            detachTabFromAgentRef.current(params.tabId, zone);
            return;
          }
          if (params.keepSessionOnKeySnap) {
            setPreviewEscAction(false);
            setPreviewSpaceAction(false);
            setPreviewSnapZone(zone);
          } else {
            finish();
          }
          snapWindowRef.current(params.winId, zone);
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        params.onPointerMove?.(e, actedByKey);
      };

      const onPointerUp = () => {
        const { zone, space, esc } = hudPreviewRef.current;
        finish();
        if (actedByKey) return;
        if (isTabMode && params.tabId) {
          if (esc) {
            closeAgentRightTabRef.current(params.tabId);
          } else if (space) {
            detachTabFromAgentRef.current(params.tabId);
          } else if (zone) {
            detachTabFromAgentRef.current(params.tabId, zone);
          } else {
            params.onIdleRelease?.();
          }
          return;
        }
        if (esc) {
          closeWindowRef.current(params.winId);
        } else if (space && canSpace) {
          attachWindowToAgentRef.current(params.winId);
        } else if (zone && canSnap) {
          snapWindowRef.current(params.winId, zone);
        } else {
          params.onIdleRelease?.();
        }
      };

      // 必须在 pointerdown 同步帧直接绑定全局事件，防止快速点击时 pointerup 早于 React useEffect 提交
      activeHudCleanupRef.current = detachListeners;
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
    },
    [
      clearHudSession,
      setPreviewEscAction,
      setPreviewSnapZone,
      setPreviewSpaceAction,
    ]
  );

  const resolveWorkspacePhysicalPath = useCallback(
    (ws: WorkspaceSummary): string => {
      if (ws.source === "mounted" && ws.host_path) {
        return ws.host_path;
      }
      return dataRoot
        ? joinHostPath(dataRoot, "workspaces", ws.name)
        : `workspaces/${ws.name}`;
    },
    [dataRoot]
  );

  const createWorkspace = useCallback(
    async (name: string): Promise<WorkspaceSummary> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      const res = await client.call<{
        workspace: WorkspaceSummary;
        workspaces: WorkspaceSummary[];
      }>("workspace.create", { name });
      setWorkspaces(res.workspaces);
      setFsChangeVersion((v) => v + 1);
      return res.workspace;
    },
    []
  );

  const mountWorkspace = useCallback(
    async (hostPath: string): Promise<WorkspaceSummary> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      const res = await client.call<{
        workspace: WorkspaceSummary;
        workspaces: WorkspaceSummary[];
      }>("workspace.mount", { host_path: hostPath });
      setWorkspaces(res.workspaces);
      setFsChangeVersion((v) => v + 1);
      return res.workspace;
    },
    []
  );

  const removeWorkspace = useCallback(
    async (workspaceId: string): Promise<void> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      const res = await client.call<{
        removedId: string;
        workspaces: WorkspaceSummary[];
      }>("workspace.remove", { workspace_id: workspaceId });
      setWorkspaces(res.workspaces);
      syncOpenFilesWindowsToWorkspaces(res.workspaces);
      const desk = await client.call<DesktopSnapshot>("desktop.list");
      setDesktopItems(desk.items);
      setDesktopLayout(desk.layout);
      setFsChangeVersion((v) => v + 1);
    },
    [syncOpenFilesWindowsToWorkspaces]
  );

  const transferFiles = useCallback(async (
    request: HostTransfer, signal: AbortSignal, progress: (event: HostTransferProgress) => void
  ) => {
    const client = bridgeRef.current;
    if (!client) throw new Error("ShellBridge unavailable");
    signal.throwIfAborted();
    const off = client.on("hostFs.progress", (payload) => {
      const event = payload as HostTransferProgress;
      if (event.id === request.id) progress(event);
    });
    const cancel = () => void client.call("hostFs.cancel", { id: request.id }).catch(() => undefined);
    signal.addEventListener("abort", cancel, { once: true });
    setTransferCount(n => n + 1);
    try {
      return await client.call<string[]>("hostFs.transfer", request);
    } finally {
      setTransferCount(n => n - 1);
      signal.removeEventListener("abort", cancel);
      off();
      setFsChangeVersion(v => v + 1);
      if (request.direction === "import" && request.workspaceDir === "workspaces/desktop") {
        void client.call<DesktopSnapshot>("desktop.list").then(desk => {
          setDesktopItems(desk.items);
          setDesktopLayout(desk.layout);
        }).catch(() => undefined);
      }
    }
  }, []);

  const listHostDirectories = useCallback(
    async (segments?: string[], includeFiles = false): Promise<HostFsListResult> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      return client.call<HostFsListResult>("hostFs.listDirectories", {
        segments, includeFiles,
      });
    },
    []
  );

  const refreshStorageOverview = useCallback(async (): Promise<void> => {
    const client = bridgeRef.current;
    if (!client) return;
    const res = await client
      .call<{
        data_root?: string;
        default_data_root?: string;
        storage_overview?: DataRootStorageOverview;
      }>("system.getStorageOverview")
      .catch(() => null);
    if (!res) return;
    if (res.data_root) setDataRoot(res.data_root);
    if (res.default_data_root) setDefaultDataRoot(res.default_data_root);
    if (res.storage_overview) setStorageOverview(res.storage_overview);
  }, []);

  const applyPostMigrationSnapshot = useCallback(
    async (client: ShellBridgeClient) => {
      const snap = await client
        .call<BootstrapSnapshot>("system.getBootstrapSnapshot")
        .catch(() => null);
      if (!snap) return;
      setDataRoot(snap.dataRoot);
      if (snap.defaultDataRoot) {
        setDefaultDataRoot(snap.defaultDataRoot);
      }
      if (snap.storageOverview) {
        setStorageOverview(snap.storageOverview);
      }
      setPreference(snap.preference);
      preferenceRef.current = snap.preference;
      setWorkspaces(snap.workspaces);
      syncOpenFilesWindowsToWorkspaces(snap.workspaces);
      setInstalledAppIds(snap.installedApps);
      installedAppIdsRef.current = snap.installedApps;
      if (snap.appCatalog) {
        setAppCatalog(snap.appCatalog);
        appCatalogRef.current = snap.appCatalog;
      }
      if (snap.permissions) {
        setPermissions(snap.permissions);
      }
      if (snap.recentRecords) {
        setRecentRecords(snap.recentRecords);
      }
      if (snap.desktop) {
        setDesktopItems(snap.desktop.items);
        setDesktopLayout(snap.desktop.layout);
      }
      harnessChatHandlersRef.current?.applyBootstrapData(snap);
      setFsChangeVersion((v) => v + 1);
    },
    [syncOpenFilesWindowsToWorkspaces]
  );

  const migrateDataRoot = useCallback(
    async (targetDir: string): Promise<void> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      const cleanTarget = targetDir.trim();
      if (!cleanTarget) {
        throw new Error("Target directory is required");
      }

      clearHudSession();
      setDataRootMigration({
        fromRoot: dataRoot,
        toRoot: cleanTarget,
        stage: "quiescing",
        percent: 6,
      });

      try {
        const res = await client.call<{
          data_root: string;
          default_data_root: string;
          storage_overview: DataRootStorageOverview;
        }>("system.migrateDataRoot", {
          target_dir: cleanTarget,
        });
        setDataRoot(res.data_root);
        setDefaultDataRoot(res.default_data_root);
        setStorageOverview(res.storage_overview);
        await applyPostMigrationSnapshot(client);
        setDataRootMigration(null);

      } catch (err) {
        setDataRootMigration(null);
        const isEn = preferenceRef.current.locale === "en-US";
        const msg = err instanceof Error ? err.message : String(err);
        pushSystemToast(
          isEn ? "Data root migration failed" : "数据根目录迁移失败",
          msg,
          { tone: "warning", durationMs: 5200 }
        );
        throw err;
      }
    },
    [applyPostMigrationSnapshot, clearHudSession, dataRoot, pushSystemToast]
  );

  const resetDataRootToDefault = useCallback(async (): Promise<void> => {
    const client = bridgeRef.current;
    if (!client) throw new Error("ShellBridge unavailable");
    if (!defaultDataRoot || dataRoot === defaultDataRoot) return;

    clearHudSession();
    setDataRootMigration({
      fromRoot: dataRoot,
      toRoot: defaultDataRoot,
      stage: "quiescing",
      percent: 6,
    });

    try {
      const res = await client.call<{
        data_root: string;
        default_data_root: string;
        storage_overview: DataRootStorageOverview;
      }>("system.resetDataRoot");
      setDataRoot(res.data_root);
      setDefaultDataRoot(res.default_data_root);
      setStorageOverview(res.storage_overview);
      await applyPostMigrationSnapshot(client);
      setDataRootMigration(null);

    } catch (err) {
      setDataRootMigration(null);
      const isEn = preferenceRef.current.locale === "en-US";
      const msg = err instanceof Error ? err.message : String(err);
      pushSystemToast(
        isEn ? "Failed to restore default data root" : "恢复默认数据根目录失败",
        msg,
        { tone: "warning", durationMs: 5200 }
      );
      throw err;
    }
  }, [applyPostMigrationSnapshot, clearHudSession, dataRoot, defaultDataRoot, pushSystemToast]);

  const refreshDesktop = useCallback(async () => {
    const client = bridgeRef.current;
    if (!client) return;
    const desk = await client.call<DesktopSnapshot>("desktop.list");
    setDesktopItems(desk.items);
    setDesktopLayout(desk.layout);
    setFsChangeVersion((v) => v + 1);
  }, []);

  const listDirectory = useCallback(
    async (relDirPath: string): Promise<DirectoryListingResult> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      return client.call<DirectoryListingResult>("fs.listDirectory", {
        path: relDirPath,
      });
    },
    []
  );

  const statPath = useCallback(
    async (relPath: string): Promise<FsEntryItem> => {
      const client = bridgeRef.current;
      if (!client) throw new Error("ShellBridge unavailable");
      const res = await client.call<{ entry: FsEntryItem }>("fs.statPath", {
        path: relPath,
      });
      return res.entry;
    },
    []
  );

  const createDesktopEntry = useCallback(
    async (
      kind: "file" | "folder",
      preferredGrid?: GridCoord
    ): Promise<FsEntryItem | null> => {
      const client = bridgeRef.current;
      if (!client) return null;
      const res = await client.call<{
        entry: FsEntryItem;
        desktop: DesktopSnapshot;
      }>("desktop.createEntry", {
        kind,
        locale: preference.locale,
        preferred_grid: preferredGrid,
      });
      setDesktopItems(res.desktop.items);
      setDesktopLayout(res.desktop.layout);
      setFsChangeVersion((v) => v + 1);
      return res.entry;
    },
    [preference.locale]
  );

  const createDirectoryEntry = useCallback(
    async (
      parentDirPath: string,
      kind: "file" | "folder"
    ): Promise<FsEntryItem | null> => {
      if (parentDirPath === "workspaces/desktop") {
        return createDesktopEntry(kind);
      }
      const client = bridgeRef.current;
      if (!client) return null;
      const res = await client.call<{ entry: FsEntryItem }>("fs.createEntry", {
        parent_path: parentDirPath,
        kind,
        locale: preference.locale,
      });
      setFsChangeVersion((v) => v + 1);
      return res.entry;
    },
    [createDesktopEntry, preference.locale]
  );

  const renameEntry = useCallback(
    async (relPath: string, newName: string): Promise<FsEntryItem | null> => {
      const client = bridgeRef.current;
      if (!client) return null;
      const parentRel = relPath.split("/").slice(0, -1).join("/");
      if (parentRel === "workspaces/desktop") {
        const res = await client.call<{
          entry: FsEntryItem;
          desktop: DesktopSnapshot;
        }>("desktop.renameEntry", {
          path: relPath,
          new_name: newName,
        });
        setDesktopItems(res.desktop.items);
        setDesktopLayout(res.desktop.layout);
        setFsChangeVersion((v) => v + 1);
        return res.entry;
      }
      const res = await client.call<{ entry: FsEntryItem }>("fs.renameEntry", {
        path: relPath,
        new_name: newName,
      });
      setFsChangeVersion((v) => v + 1);
      return res.entry;
    },
    []
  );

  const deleteEntries = useCallback(async (relPaths: string[]) => {
    const client = bridgeRef.current;
    if (!client || relPaths.length === 0) return;
    const allDesktopTop = relPaths.every(
      (p) => p.split("/").slice(0, -1).join("/") === "workspaces/desktop"
    );
    if (allDesktopTop) {
      const res = await client.call<{
        deletedPaths: string[];
        desktop: DesktopSnapshot;
      }>("desktop.deleteEntries", { paths: relPaths });
      setDesktopItems(res.desktop.items);
      setDesktopLayout(res.desktop.layout);
    } else {
      await client.call("fs.deleteEntries", { paths: relPaths });
      if (relPaths.some((p) => p.startsWith("workspaces/desktop/"))) {
        const desk = await client.call<DesktopSnapshot>("desktop.list");
        setDesktopItems(desk.items);
        setDesktopLayout(desk.layout);
      }
    }
    setFsClipboard((cur) => {
      if (!cur) return null;
      const deletedSet = new Set(relPaths);
      return cur.sourcePaths.some((p) => deletedSet.has(p)) ? null : cur;
    });
    setFsChangeVersion((v) => v + 1);
  }, []);

  const copyToClipboard = useCallback(
    (entries: FsEntryItem[]) => {
      if (entries.length === 0) return;
      const displayName = getFsItemDisplayName(
        entries[0],
        preference.locale,
        resolveAppTitle
      );
      setFsClipboard({
        mode: "copy",
        sourcePaths: entries.map((e) => e.relPath),
        displayName,
      });
    },
    [preference.locale, resolveAppTitle]
  );

  const cutToClipboard = useCallback(
    (entries: FsEntryItem[]) => {
      if (entries.length === 0) return;
      const displayName = getFsItemDisplayName(
        entries[0],
        preference.locale,
        resolveAppTitle
      );
      setFsClipboard({
        mode: "cut",
        sourcePaths: entries.map((e) => e.relPath),
        displayName,
      });
    },
    [preference.locale, resolveAppTitle]
  );

  const pasteToDirectory = useCallback(
    async (
      targetDirPath: string,
      preferredGrid?: GridCoord
    ): Promise<FsEntryItem[]> => {
      const client = bridgeRef.current;
      if (!client || !fsClipboard || fsClipboard.sourcePaths.length === 0) {
        return [];
      }
      const { mode, sourcePaths } = fsClipboard;

      if (targetDirPath === "workspaces/desktop") {
        const method =
          mode === "cut" ? "desktop.moveEntries" : "desktop.copyEntries";
        const res = await client.call<{
          entries: FsEntryItem[];
          desktop: DesktopSnapshot;
        }>(method, {
          source_paths: sourcePaths,
          target_dir: "workspaces/desktop",
          locale: preference.locale,
          preferred_grid: preferredGrid,
        });
        setDesktopItems(res.desktop.items);
        setDesktopLayout(res.desktop.layout);
        if (mode === "cut") {
          setFsClipboard(null);
        }
        setFsChangeVersion((v) => v + 1);
        return res.entries;
      }

      const method = mode === "cut" ? "fs.moveEntries" : "fs.copyEntries";
      const res = await client.call<{ entries: FsEntryItem[] }>(method, {
        source_paths: sourcePaths,
        target_dir: targetDirPath,
        locale: preference.locale,
      });
      if (
        mode === "cut" &&
        sourcePaths.some(
          (p) => p.split("/").slice(0, -1).join("/") === "workspaces/desktop"
        )
      ) {
        const desk = await client.call<DesktopSnapshot>("desktop.list");
        setDesktopItems(desk.items);
        setDesktopLayout(desk.layout);
      }
      if (mode === "cut") {
        setFsClipboard(null);
      }
      setFsChangeVersion((v) => v + 1);
      return res.entries;
    },
    [fsClipboard, preference.locale]
  );

  const moveEntriesToDirectory = useCallback(
    async (
      sourcePaths: string[],
      targetDirPath: string,
      preferredGrid?: GridCoord
    ): Promise<FsEntryItem[]> => {
      const client = bridgeRef.current;
      if (!client || sourcePaths.length === 0) return [];

      const touchesDesktop =
        targetDirPath === "workspaces/desktop" ||
        sourcePaths.some(
          (p) => p.split("/").slice(0, -1).join("/") === "workspaces/desktop"
        );

      if (touchesDesktop) {
        const res = await client.call<{
          entries: FsEntryItem[];
          desktop: DesktopSnapshot;
        }>("desktop.moveEntries", {
          source_paths: sourcePaths,
          target_dir: targetDirPath,
          locale: preference.locale,
          preferred_grid: preferredGrid,
        });
        setDesktopItems(res.desktop.items);
        setDesktopLayout(res.desktop.layout);
        setFsChangeVersion((v) => v + 1);
        return res.entries;
      }

      const res = await client.call<{ entries: FsEntryItem[] }>(
        "fs.moveEntries",
        {
          source_paths: sourcePaths,
          target_dir: targetDirPath,
          locale: preference.locale,
          preferred_grid: preferredGrid,
        }
      );
      setFsChangeVersion((v) => v + 1);
      return res.entries;
    },
    [preference.locale]
  );

  const moveDesktopIconsByDelta = useCallback(
    (desktopNames: string[], deltaCol: number, deltaRow: number) => {
      if (desktopNames.length === 0 || (deltaCol === 0 && deltaRow === 0)) {
        return;
      }
      const { cols, rows } = getDesktopGridLimits();
      const activeNames = new Set(desktopItems.map((i) => i.name));
      const nextLayout: Record<string, DesktopGridCell> = { ...desktopLayout };

      if (desktopNames.length === 1) {
        const name = desktopNames[0];
        const origin = desktopLayout[name] ?? { col: 0, row: 0 };
        const targetCol = Math.max(0, Math.min(cols - 1, origin.col + deltaCol));
        const targetRow = Math.max(0, Math.min(rows - 1, origin.row + deltaRow));
        if (origin.col === targetCol && origin.row === targetRow) return;

        const occupantName = Array.from(activeNames).find(
          (other) =>
            other !== name &&
            desktopLayout[other]?.col === targetCol &&
            desktopLayout[other]?.row === targetRow
        );

        nextLayout[name] = { col: targetCol, row: targetRow, pinned: true };
        if (occupantName) {
          nextLayout[occupantName] = {
            col: origin.col,
            row: origin.row,
            pinned: true,
          };
        }
      } else {
        const movingSet = new Set(
          desktopNames.filter((n) => activeNames.has(n))
        );
        if (movingSet.size === 0) return;

        const placedNames = new Set<string>();
        const tempMap: Record<string, DesktopGridCell> = {};
        activeNames.forEach((n) => {
          if (!movingSet.has(n) && desktopLayout[n]) {
            tempMap[n] = desktopLayout[n];
            placedNames.add(n);
          }
        });

        const sortedMoving = Array.from(movingSet).sort((a, b) => {
          const pa = desktopLayout[a] ?? { col: 0, row: 0 };
          const pb = desktopLayout[b] ?? { col: 0, row: 0 };
          return pa.col !== pb.col ? pa.col - pb.col : pa.row - pb.row;
        });

        for (const n of sortedMoving) {
          const origin = desktopLayout[n] ?? { col: 0, row: 0 };
          const cell = findNearestFreeDesktopCell(
            tempMap,
            placedNames,
            origin.col + deltaCol,
            origin.row + deltaRow
          );
          tempMap[n] = { ...cell, pinned: true };
          nextLayout[n] = { ...cell, pinned: true };
          placedNames.add(n);
        }
      }

      setDesktopLayout(nextLayout);
      const client = bridgeRef.current;
      if (client) {
        void client
          .call<{ desktop: DesktopSnapshot }>("desktop.updateGridPositions", {
            positions: nextLayout,
          })
          .then((res) => {
            if (res?.desktop) {
              setDesktopLayout(res.desktop.layout);
            }
          })
          .catch(() => undefined);
      }
    },
    [desktopItems, desktopLayout]
  );

  const createDesktopShortcut = useCallback(
    async (
      kind: "app" | "workspace",
      targetId: string
    ): Promise<FsEntryItem | null> => {
      const client = bridgeRef.current;
      if (!client) return null;
      const res = await client.call<{
        entry: FsEntryItem;
        desktop: DesktopSnapshot;
      }>("desktop.createShortcut", {
        kind,
        target_id: targetId,
        locale: preference.locale,
      });
      setDesktopItems(res.desktop.items);
      setDesktopLayout(res.desktop.layout);
      setFsChangeVersion((v) => v + 1);
      return res.entry;
    },
    [preference.locale]
  );

  const activateFsEntry = useCallback(
    (
      entry: FsEntryItem,
      context: { surface: "desktop" } | { surface: "files"; winId: string }
    ) => {
      const isEn = preference.locale === "en-US";
      if (entry.crablink?.kind === "app") {
        const appId = entry.crablink.target_id as AppId;
        if (
          (isL2BuiltinApp(appId) && L2_BUILTIN_SYSTEM_APPS.includes(appId)) ||
          installedAppIds.includes(appId)
        ) {
          openApp(appId);
        } else {
          const appLabel = resolveAppTitle(appId, preference.locale);
          pushStatusNotice(
            isEn
              ? `App "${appLabel}" is not installed`
              : `应用「${appLabel}」尚未安装`
          );
        }
        return;
      }

      if (entry.crablink?.kind === "workspace") {
        const ws = workspaces.find(
          (w) =>
            w.id === entry.crablink?.target_id ||
            w.name === entry.crablink?.target_id
        );
        if (!ws) {
          pushStatusNotice(
            isEn ? "Target workspace no longer exists" : "目标工作区已不存在"
          );
          return;
        }
        const targetDir = `workspaces/${ws.name}`;
        if (context.surface === "files") {
          updateWindowDirPath(context.winId, targetDir);
        } else {
          openApp("files", { dirPath: targetDir });
        }
        return;
      }

      if (entry.isDirectory) {
        if (context.surface === "files") {
          updateWindowDirPath(context.winId, entry.relPath);
        } else {
          openApp("files", { dirPath: entry.relPath });
        }
        return;
      }

      const routedApp = resolveCrabAppForFilename(entry.name, appCatalog);
      const callerFilesWin =
        context.surface === "files"
          ? windowListRef.current.find((w) => w.winId === context.winId)
          : undefined;
      const openLocation = callerFilesWin?.attachedToAgent
        ? ("agent_right" as const)
        : ("desktop" as const);
      if (routedApp && installedAppIds.includes(routedApp)) {
        openApp(routedApp, {
          targetPath: entry.relPath,
          location: openLocation,
        });
        return;
      }

      const appLabel = routedApp
        ? resolveAppTitle(routedApp, preference.locale)
        : isEn
          ? "Viewer"
          : "对应应用";

      if (context.surface === "desktop") {
        const parentRel = entry.relPath.split("/").slice(0, -1).join("/");
        openApp("files", {
          dirPath: parentRel || "workspaces/desktop",
          selectRelPath: entry.relPath,
        });
        pushStatusNotice(
          isEn
            ? `"${appLabel}" is not installed; opened containing folder in Files`
            : `「${appLabel}」未安装，已回退在「文件」中打开所在目录`
        );
      } else {
        commitWindowList((prev) =>
          prev.map((w) =>
            w.winId === context.winId
              ? { ...w, selectRelPath: entry.relPath }
              : w
          )
        );
        pushStatusNotice(
          isEn
            ? `"${appLabel}" is not installed; staying in current directory`
            : `「${appLabel}」未安装，已保持在当前目录`
        );
      }
    },
    [
      appCatalog,
      commitWindowList,
      installedAppIds,
      openApp,
      preference.locale,
      pushStatusNotice,
      resolveAppTitle,
      updateWindowDirPath,
      workspaces,
    ]
  );

  const requestExitSystem = useCallback(() => {
    setExitConfirmOpen(true);
  }, []);

  const cancelExitSystem = useCallback(() => {
    setExitConfirmOpen(false);
  }, []);

  const confirmExitSystem = useCallback(() => {
    const client = bridgeRef.current;
    setExitConfirmOpen(false);
    if (!client) {
      setPoweredOff(true);
      return;
    }
    void client
      .call("system.quit")
      .catch(() => undefined)
      .finally(() => {
        client.close();
        setPoweredOff(true);
      });
  }, []);

  const openExternalUrl = useCallback(
    (rawUrl: string) => {
      const targetUrl = rawUrl.trim();
      if (!targetUrl) return;
      const client = bridgeRef.current;
      if (!client) {
        window.open(targetUrl, "_blank", "noopener,noreferrer");
        return;
      }
      void client
        .call("system.openExternalUrl", { url: targetUrl })
        .catch((err: unknown) => {
          // windowFeatures 传 noopener 时浏览器按规范恒返回 null，无法判断是否成功打开新标签页
          const fallbackWin = window.open(targetUrl, "_blank");
          if (fallbackWin) {
            fallbackWin.opener = null;
            return;
          }
          const isEn = preferenceRef.current.locale === "en-US";
          pushStatusNotice(
            isEn
              ? `Failed to open external link: ${err instanceof Error ? err.message : String(err)}`
              : `打开外部链接失败：${err instanceof Error ? err.message : String(err)}`
          );
        });
    },
    [pushStatusNotice]
  );

  const openArtifactFileInAgentRight = useCallback(
    (filePath: string, dirPath: string) => {
      const filename = filePath.split("/").filter(Boolean).pop() ?? filePath;
      const routedApp = resolveCrabAppForFilename(
        filename,
        appCatalogRef.current
      );
      if (routedApp && installedAppIdsRef.current.includes(routedApp)) {
        openApp(routedApp, {
          targetPath: filePath,
          location: "agent_right",
        });
        return;
      }
      const isEn = preferenceRef.current.locale === "en-US";
      const appLabel = routedApp
        ? resolveAppTitle(routedApp, preferenceRef.current.locale)
        : isEn
          ? "Viewer"
          : "对应应用";
      openApp("files", {
        dirPath: dirPath || "workspaces/desktop",
        selectRelPath: filePath,
        location: "agent_right",
      });
      pushStatusNotice(
        isEn
          ? `"${appLabel}" is not installed; opened containing folder in Files`
          : `「${appLabel}」未安装，已回退在「文件」中打开所在目录`
      );
    },
    [openApp, pushStatusNotice, resolveAppTitle]
  );

  const getAttachedAgentWindows = useCallback((): AttachedWindowContext[] => {
    const tabs = agentRightTabsRef.current;
    if (tabs.length === 0) return [];
    const activeTabId =
      tabs.find((t) => t.id === activeAgentRightTabIdRef.current)?.id ??
      tabs[0]?.id ??
      null;
    const loc = preferenceRef.current.locale;
    const items: AttachedWindowContext[] = [];
    for (const tab of tabs) {
      const win = windowListRef.current.find(
        (w) =>
          w.winId === tab.winId &&
          w.isOpen &&
          w.attachedToAgent &&
          !w.isHeadless
      );
      if (!win) continue;
      const appName = resolveAppTitle(win.appId, loc);
      const contentPath =
        win.appId === "files"
          ? (win.dirPath ?? "workspaces/desktop")
          : (win.target?.path ?? win.targetPath);
      items.push({
        app_id: win.appId,
        app_name: appName,
        ...(contentPath ? { path: contentPath } : {}),
        active: tab.id === activeTabId,
      });
    }
    return items;
  }, [resolveAppTitle]);

  const harnessChat = useHarnessChatSlice({
    bridgeRef,
    locale: preference.locale,
    workspaces,
    openApp,
    openSettingsInternal: openSettingsTo,
    onUserTurn,
    statPath,
    activateFsEntry,
    openArtifactFileInAgentRight,
    getAttachedAgentWindows,
  });

  const requestRestart = useCallback(() => {
    if (updateInfo?.mode !== "ready") return;
    if (updateInfo.can_restart) setRestartOpen(true);
    else pushStatusNotice(preferenceRef.current.locale === "en-US"
      ? "Quit and reopen CrabUI to apply the update" : "退出并重新打开 CrabUI 即可应用更新");
  }, [updateInfo, pushStatusNotice]);
  const cancelRestart = useCallback(() => {
    if (!restartPending.current) setRestartOpen(false);
  }, []);
  const confirmRestart = useCallback(async () => {
    if (restartPending.current || !restartOpen || updateInfo?.mode !== "ready" || !updateInfo.can_restart ||
        transferring || dataRootMigration || windowListRef.current.some(w => w.isOpen && w.closeGuard) ||
        harnessChat.sessions.some(s => s.running)) return;
    restartPending.current = true;
    setRestarting(true);
    const result = await bridgeRef.current?.call<{ restarting: boolean }>("system.restartForUpdate", {
      version: updateInfo.latest_version,
    }).catch(() => undefined);
    if (result?.restarting) return;
    restartPending.current = false;
    setRestarting(false);
    pushSystemToast(preferenceRef.current.locale === "en-US" ? "Unable to restart. Check active tasks and the update." :
      "暂时无法重启，请检查运行中的任务和更新状态。", undefined, { tone: "error" });
  }, [dataRootMigration, harnessChat.sessions, pushSystemToast, restartOpen, transferring, updateInfo]);

  const checkUpdates = useCallback(async () => {
    const result = await bridgeRef.current?.call<{ status: string; update_info: SystemUpdateInfo | null }>("system.checkUpdates", {});
    if (result) setUpdateInfo(result.update_info);
    return result?.status ?? "offline";
  }, []);

  const queueAction = useCallback(async (session_id: string, action: QueueAction, id?: string) => {
    try {
      const sess = harnessChat.sessions.find(s => s.id === session_id);
      const turn_id = sess?.running ? sess.messages.at(-1)?.turn_id : null;
      await bridgeRef.current?.call("session.queueAction", { session_id, action, id, turn_id });
    } catch (error) {
      pushStatusNotice(String(error));
    }
  }, [pushStatusNotice, harnessChat.sessions]);

  const loadExecution = useCallback(async (session_id: string, message_id: string) => {
    return bridgeRef.current?.call<ExecutionEvent[]>("session.execution", { session_id, message_id }) ?? [];
  }, []);

  const sendUserMessage = useCallback(async (content: string) => {
    try {
      await harnessChat.sendUserMessage(content);
    } catch (err) {
      if (onboardingStageRef.current !== "done") setOnboardingStage("failed");
      throw err;
    }
  }, [harnessChat.sendUserMessage, pushStatusNotice, setOnboardingStage]);

  const submitVibeComment = useCallback(
    (commentText: string) => {
      const draft = pendingVibeDraftRef.current;
      const trimmed = commentText.trim();
      if (!draft || !trimmed) return;

      harnessChat.appendVibeComment({
        kind: draft.kind,
        ...(draft.sourcePath ? { source_path: draft.sourcePath } : {}),
        source_label: draft.sourceLabel,
        target_summary: draft.targetSummary,
        comment: trimmed,
        ...(draft.metadata ? { metadata: draft.metadata } : {}),
      });

      setPendingVibeDraft(null);
      if (isCrabAppId(draft.appId)) {
        iframeController.sendVibeSelectionClear(draft.winId);
      }
      const source = windowListRef.current.find(w => w.winId === draft.winId);
      if (source?.isFullscreen && !source.attachedToAgent) {
        toggleFullscreenWindow(source.winId);
      }

      const agentWin = windowListRef.current.find(
        (w) => w.winId === "win-agent-chat"
      );
      if (!agentWin?.isOpen || agentWin.isMinimized) {
        openApp("agent-chat");
      } else {
        focusWindow("win-agent-chat");
      }
      setComposerFocusSeq((seq) => seq + 1);

      const isEn = preferenceRef.current.locale === "en-US";
      pushSystemToast(
        isEn
          ? "Vibe note sent to Agent Chat input"
          : "批注已发送至 Agent 会话输入框",
        draft.sourceLabel,
        { tone: "success", action: "chat" }
      );
    },
    [
      focusWindow,
      harnessChat,
      pushSystemToast,
      iframeController,
      openApp,
      setPendingVibeDraft,
      toggleFullscreenWindow,
    ]
  );

  const restartOnboarding = useCallback(async () => {
    setOnboardingStage("setup");
    applyPreferencePatch({ onboarding_completed: false });
    openSettingsTo("harness");
  }, [applyPreferencePatch, openSettingsTo, setOnboardingStage]);

  harnessChatHandlersRef.current = {
    applyBootstrapData: harnessChat.applyBootstrapData,
    handleHarnessesChanged: harnessChat.handleHarnessesChanged,
    handleSessionsChanged: harnessChat.handleSessionsChanged,
    handleStreamChunk: harnessChat.handleStreamChunk,
    handleArtifactsDelivered: harnessChat.handleArtifactsDelivered,
    handleTurnCompleted: harnessChat.handleTurnCompleted,
    handleNotificationsPushed: harnessChat.handleNotificationsPushed,
    setSelectedSettingsHarnessId: harnessChat.setSelectedSettingsHarnessId,
  };

  const availableStartAppIds = useMemo<AppId[]>(() => {
    const set = new Set<AppId>(L2_BUILTIN_SYSTEM_APPS);
    for (const id of installedAppIds) {
      set.add(id);
    }
    return Array.from(set);
  }, [installedAppIds]);

  const focusedWindow = focusedWinId
    ? windowList.find(
        (w) =>
          w.winId === focusedWinId &&
          w.isOpen &&
          !w.isMinimized &&
          !w.isHeadless &&
          !w.attachedToAgent
      )
    : undefined;

  const isAgentForcedMaximized = agentRightTabs.length > 0;
  const pendingPermissionPrompt = permissionPromptQueue[0] ?? null;

  const value = useMemo<ShellStoreValue>(
    () => ({
      dataRoot,
      defaultDataRoot,
      storageOverview,
      updateInfo,
      checkUpdates,
      currentVersion,
      requestRestart,
      cancelRestart,
      confirmRestart,
      restartOpen,
      restarting,
      transferring,
      dataRootMigration,
      workspaces,
      installedAppIds,
      appCatalog,
      permissions,
      recentRecords,
      availableStartAppIds,
      desktopItems,
      desktopLayout,
      fsChangeVersion,
      fsClipboard,
      activeFsDrag,

      iframeController,

      themeMode: preference.theme,
      wallpaperId: preference.wallpaper_id,
      locale: preference.locale,
      fontPresetId: preference.font_preset_id,
      uiScale: preference.ui_scale,
      volume: preference.volume,
      snapshotReady,
      booting,
      poweredOff,
      exitConfirmOpen,
      settingsSection,
      selectedSettingsAppId,
      setSelectedSettingsAppId,

      windowList,
      agentRightTabs,
      activeAgentRightTabId,
      setActiveAgentRightTabId,
      isAgentForcedMaximized,
      focusedWinId: focusedWindow?.winId ?? null,
      focusedAppId: focusedWindow?.appId ?? null,
      draggingWinId,
      resizingWinId,
      setResizingWinId,
      holdingTaskbarWinId,
      draggingAgentTabId,
      previewSnapZone,
      previewSpaceAction,
      previewEscAction,
      pendingCloseGuardWinId,
      pendingInstanceCloseWinId,
      pendingPermissionPrompt,
      pendingUninstallAppIds,
      pendingVibeDraft,
      onboardingStage,
      composerFocusSeq,

      finishBoot,
      setThemeMode,
      toggleThemeMode,
      setWallpaperId,
      setLocale,
      setFontPresetId,
      setUiScale,
      setVolume,

      resolveAppTitle,
      resolveAppDescription,
      resolveAppCategoryLabel,
      resolveAppHelpList,
      isAppMultiWindow,
      isAppAttachable,
      isAppVibeSupported,
      isAppDefaultVibeEnabled,
      setAppDefaultVibeEnabled,

      openApp,
      openRecentInWindow,
      openSettingsTo,
      getWindowById,
      getWindowTitle,
      getInstanceTitle,
      focusWindow,
      unfocusAllWindows,
      closeWindow,
      confirmPendingCloseGuard,
      cancelPendingCloseGuard,
      setWindowCloseGuard,
      requestCloseFromInstanceList,
      confirmPendingInstanceClose,
      cancelPendingInstanceClose,
      revealInstanceOnDesktop,
      moveWindowToHeadless,
      minimizeWindow,
      toggleMaximizeWindow,
      toggleFullscreenWindow,
      toggleTaskbarWindow,
      toggleMinimizeAllWindows,
      snapWindow,
      resetWindowLayout,
      updateWindowBounds,
      updateWindowDirPath,
      clearWindowSelectRelPath,
      openWindowHelp,
      closeWindowHelp,
      attachWindowToAgent,
      detachTabFromAgent,
      closeAgentRightTab,
      reorderAgentRightTabs,
      toggleWindowVibeMode,
      closeVibeCommentDraft,
      submitVibeComment,
      restartOnboarding,

      resolvePendingPermissionPrompt,
      getPersistedDirectoryState,
      getPersistedNetworkState,
      getPersistedNotificationState,
      setAppDirectoryPermission,
      setAppNetworkPermission,
      setAppNotificationPermission,

      requestUninstallApp,
      confirmPendingUninstall,
      cancelPendingUninstall,
      reinstallApp,

      beginHudHoldSession,
      clearHudSession,
      setPreviewSnapZone,
      setPreviewSpaceAction,
      setPreviewEscAction,

      resolveWorkspacePhysicalPath,
      createWorkspace,
      mountWorkspace,
      removeWorkspace,
      listHostDirectories,
      transferFiles,
      refreshStorageOverview,
      migrateDataRoot,
      resetDataRootToDefault,

      setActiveFsDrag,
      refreshDesktop,
      listDirectory,
      statPath,
      createDesktopEntry,
      createDirectoryEntry,
      renameEntry,
      deleteEntries,
      copyToClipboard,
      cutToClipboard,
      pasteToDirectory,
      moveEntriesToDirectory,
      moveDesktopIconsByDelta,
      createDesktopShortcut,
      activateFsEntry,
      pushStatusNotice,

      requestExitSystem,
      cancelExitSystem,
      confirmExitSystem,

      harnesses: harnessChat.harnesses,
      defaultHarnessId: harnessChat.defaultHarnessId,
      selectedSettingsHarnessId: harnessChat.selectedSettingsHarnessId,
      setSelectedSettingsHarnessId: harnessChat.setSelectedSettingsHarnessId,
      setDefaultHarnessId: harnessChat.setDefaultHarnessId,
      toggleHarnessEnabled: harnessChat.toggleHarnessEnabled,
      updateHarnessBinary: harnessChat.updateHarnessBinary,
      updateHarnessCliMapping: harnessChat.updateHarnessCliMapping,
      resetHarnessCliMappings: harnessChat.resetHarnessCliMappings,
      refreshHarnessModels: harnessChat.refreshHarnessModels,
      addHarnessModel: harnessChat.addHarnessModel,
      removeHarnessModel: harnessChat.removeHarnessModel,
      toggleHarnessModelEffort: harnessChat.toggleHarnessModelEffort,
      addHarnessModelCustomEffort: harnessChat.addHarnessModelCustomEffort,
      addHarnessSlashCommand: harnessChat.addHarnessSlashCommand,
      removeHarnessSlashCommand: harnessChat.removeHarnessSlashCommand,
      registerCustomHarness: harnessChat.registerCustomHarness,
      removeCustomHarness: harnessChat.removeCustomHarness,

      sessions: harnessChat.sessions,
      activeSessionId: harnessChat.activeSessionId,
      setActiveSessionId: harnessChat.setActiveSessionId,
      draftWorkspaceId: harnessChat.draftWorkspaceId,
      setDraftWorkspaceId: harnessChat.setDraftWorkspaceId,
      draftHarnessId: harnessChat.draftHarnessId,
      setDraftHarnessId: harnessChat.setDraftHarnessId,
      agentModelId: harnessChat.agentModelId,
      setAgentModelId: harnessChat.setAgentModelId,
      reasoningEffortId: harnessChat.reasoningEffortId,
      setReasoningEffortId: harnessChat.setReasoningEffortId,
      pathAttachments: harnessChat.pathAttachments,
      appendPathAttachments: harnessChat.appendPathAttachments,
      removePathAttachment: harnessChat.removePathAttachment,
      clearPathAttachments: harnessChat.clearPathAttachments,
      vibeComments: harnessChat.vibeComments,
      removeVibeComment: harnessChat.removeVibeComment,
      clearVibeComments: harnessChat.clearVibeComments,
      startNewSession: harnessChat.startNewSession,
      renameSession: harnessChat.renameSession,
      deleteSession: harnessChat.deleteSession,
      clearWorkspaceSessions: harnessChat.clearWorkspaceSessions,
      draftInput: harnessChat.draftInput,
      setDraftInput: harnessChat.setDraftInput,
      sendUserMessage,
      queueAction,
      loadExecution,
      abortSession: harnessChat.abortSession,
      openWorkspaceDirectory: harnessChat.openWorkspaceDirectory,
      openArtifactInView: harnessChat.openArtifactInView,

      notifications: harnessChat.notifications,
      markNotificationRead: harnessChat.markNotificationRead,
      dismissNotification: harnessChat.dismissNotification,
      clearAllNotifications: harnessChat.clearAllNotifications,
      openNotificationTarget: harnessChat.openNotificationTarget,

      systemToasts,
      pushSystemToast,
      dismissSystemToast,
      openExternalUrl,
    }),
    [
      activateFsEntry,
      activeAgentRightTabId,
      activeFsDrag,
      systemToasts,
      dismissSystemToast,
      pushSystemToast,
      agentRightTabs,
      appCatalog,
      attachWindowToAgent,
      availableStartAppIds,
      beginHudHoldSession,
      booting,
      cancelExitSystem,
      cancelPendingCloseGuard,
      cancelPendingInstanceClose,
      cancelPendingUninstall,
      clearHudSession,
      clearWindowSelectRelPath,
      closeAgentRightTab,
      closeVibeCommentDraft,
      closeWindow,
      closeWindowHelp,
      composerFocusSeq,
      confirmExitSystem,
      confirmPendingCloseGuard,
      confirmPendingInstanceClose,
      confirmPendingUninstall,
      copyToClipboard,
      createDesktopEntry,
      createDesktopShortcut,
      createDirectoryEntry,
      createWorkspace,
      cutToClipboard,
      dataRoot,
      dataRootMigration,
      defaultDataRoot,
      deleteEntries,
      desktopItems,
      desktopLayout,
      detachTabFromAgent,
      draggingAgentTabId,
      draggingWinId,
      exitConfirmOpen,
      finishBoot,
      focusWindow,
      focusedWindow?.appId,
      focusedWindow?.winId,
      fsChangeVersion,
      fsClipboard,
      getInstanceTitle,
      getPersistedDirectoryState,
      getPersistedNetworkState,
      getPersistedNotificationState,
      getWindowById,
      getWindowTitle,
      harnessChat,
      sendUserMessage,
      queueAction,
      loadExecution,
      holdingTaskbarWinId,
      iframeController,
      installedAppIds,
      isAgentForcedMaximized,
      isAppAttachable,
      isAppDefaultVibeEnabled,
      isAppMultiWindow,
      isAppVibeSupported,
      listDirectory,
      listHostDirectories,
      transferFiles,
      migrateDataRoot,
      minimizeWindow,
      mountWorkspace,
      moveDesktopIconsByDelta,
      moveEntriesToDirectory,
      moveWindowToHeadless,
      onboardingStage,
      openApp,
      openExternalUrl,
      openRecentInWindow,
      openSettingsTo,
      openWindowHelp,
      pasteToDirectory,
      pendingCloseGuardWinId,
      pendingInstanceCloseWinId,
      pendingPermissionPrompt,
      pendingUninstallAppIds,
      pendingVibeDraft,
      permissions,
      poweredOff,
      preference.font_preset_id,
      preference.locale,
      preference.theme,
      preference.ui_scale,
      preference.volume,
      preference.wallpaper_id,
      previewEscAction,
      previewSnapZone,
      previewSpaceAction,
      pushStatusNotice,
      recentRecords,
      refreshDesktop,
      refreshStorageOverview,
      reinstallApp,
      removeWorkspace,
      renameEntry,
      reorderAgentRightTabs,
      requestCloseFromInstanceList,
      requestExitSystem,
      requestUninstallApp,
      resetDataRootToDefault,
      resetWindowLayout,
      resizingWinId,
      resolveAppCategoryLabel,
      resolveAppDescription,
      resolveAppHelpList,
      resolveAppTitle,
      resolvePendingPermissionPrompt,
      resolveWorkspacePhysicalPath,
      restartOnboarding,
      revealInstanceOnDesktop,
      selectedSettingsAppId,
      setActiveAgentRightTabId,
      setAppDefaultVibeEnabled,
      setAppDirectoryPermission,
      setAppNetworkPermission,
      setAppNotificationPermission,
      setFontPresetId,
      setLocale,
      setPreviewEscAction,
      setPreviewSnapZone,
      setPreviewSpaceAction,
      setThemeMode,
      setUiScale,
      setVolume,
      setWallpaperId,
      setWindowCloseGuard,
      settingsSection,
      snapWindow,
      snapshotReady,
      statPath,
      storageOverview,
      submitVibeComment,
      toggleFullscreenWindow,
      toggleMaximizeWindow,
      toggleMinimizeAllWindows,
      toggleTaskbarWindow,
      toggleThemeMode,
      toggleWindowVibeMode,
      unfocusAllWindows,
      updateInfo,
      checkUpdates,
      currentVersion,
      requestRestart,
      cancelRestart,
      confirmRestart,
      restartOpen,
      restarting,
      transferring,
      updateWindowBounds,
      updateWindowDirPath,
      windowList,
      workspaces,
    ]
  );

  return (
    <ShellStoreContext.Provider value={value}>
      {children}
    </ShellStoreContext.Provider>
  );
}

export function useShellStore(): ShellStoreValue {
  const ctx = useContext(ShellStoreContext);
  if (!ctx) {
    throw new Error("useShellStore must be used inside ShellStoreProvider");
  }
  return ctx;
}

export function useI18n() {
  const { locale, setLocale } = useShellStore();
  const isEn = locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (locale === "en-US" ? en : zh),
    [locale]
  );
  return { locale, isEn, t, setLocale };
}
