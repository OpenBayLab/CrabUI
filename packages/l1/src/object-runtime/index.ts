export { transferHostEntries } from "./host-transfer";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  AppCatalogEntry,
  CrablinkData,
  DataRootMigrationProgressEvent,
  DataRootStorageOverview,
  DesktopGridCell,
  DesktopSnapshot,
  DirectoryListingResult,
  FsEntryItem,
  HostFsListResult,
  PreferenceLocale,
  RecentRecordItem,
} from "@crabui/shell-bridge";
import chokidar, { type FSWatcher } from "chokidar";
import YAML from "yaml";
import {
  OFFICIAL_CRAB_APP_IDS,
  appendAppConsoleLinesOnDisk,
  buildRecentRecordItemsOnDisk,
  createAppConsoleFileOnDisk,
  isValidCrabAppId,
  openFileReadStreamOnDisk,
  parseValidAppPackageDir,
  prepareStreamTargetOnDisk,
  readAppIconSvgOnDisk,
  readBundledSdkJsOnDisk,
  recordInterceptedExternalUrlOnDisk,
  reinstallPreinstalledAppOnDisk,
  scanAppCatalogOnDisk,
  syncPreinstalledAppsOnDisk,
  toolCopyPathOnDisk,
  toolCreateDirectoryOnDisk,
  toolDeletePathOnDisk,
  toolGlobOnDisk,
  toolGrepOnDisk,
  toolListDirectoryOnDisk,
  toolMovePathOnDisk,
  toolReadFileOnDisk,
  toolStatPathOnDisk,
  toolWaitPathChangeOnDisk,
  toolWriteFileOnDisk,
  uninstallAppDirAndShortcutsOnDisk,
  writeFileFromStreamOnDisk,
} from "./app-fs-tools";
import {
  buildFsEntryItem,
  findNearestFreeGridCell,
  formatCopyFilename,
  formatUntitledName,
  getLocalizedAppDisplayName,
  isIgnoredInternalFilename,
  listHostDirectories,
  movePathAcrossDevices,
  packDesktopLayout,
  readCrablinkIfValid,
  safeCopyRecursive,
  sanitizeSingleEntryName,
  sanitizeWorkspaceFolderName,
} from "./fs-helpers";
import {
  appendSessionMessageOnDisk,
  appendToolAuditLogOnDisk,
  canonicalHarnessesJson,
  clearAllNotificationsOnDisk,
  createNotificationOnDisk,
  deleteSessionOnDisk,
  dismissNotificationOnDisk,
  listNotificationsOnDisk,
  loadAllSessionsOnDisk,
  markNotificationReadOnDisk,
  normalizeHarnessesConfig,
  resolveHostPathToWorkspaceRelPathOnDisk,
  saveSessionMetaOnDisk,
  upsertSessionMessageOnDisk,
} from "./l0-objects";
import {
  computeStorageOverviewOnDisk,
  executePluralDirsMigrationOnDisk,
  validateDataRootMigrationTarget,
} from "./migration";
import {
  PathOutOfBoundsError,
  PermissionConfigProtectedError,
  isMountableHostDirectory,
  resolveDataRelativePath,
  type ResolvedDataPath,
} from "./path-fence";
import {
  AppManifestSchema,
  BootstrapPointerSchema,
  CrablinkSchema,
  DesktopLayoutSchema,
  HarnessesConfigSchema,
  L0_PLURAL_DIRS,
  PermissionsConfigSchema,
  PreferencePatchSchema,
  PreferenceSchema,
  RecentConfigSchema,
  SessionMessageRecordSchema,
  SessionMetaRecordSchema,
  SystemNotificationRecordSchema,
  UpdateCheckCacheSchema,
  WorkspacesConfigSchema,
  type AppManifestData,
  type HarnessCliMappingsData,
  type HarnessConfigItemData,
  type HarnessesConfigData,
  type PermissionsConfigData,
  type PreferenceData,
  type PreferencePatchData,
  type RecentConfigData,
  type SessionMessageRecordData,
  type SessionMetaRecordData,
  type SystemNotificationRecordData,
  type UpdateCheckCacheData,
  type WorkspaceEntryData,
} from "./schemas";
import { KeyedSerialQueue } from "./serial-lock";
export { KeyedSerialQueue };
export { readExecution, recordExecution, restoreQueue, saveQueue, snapshot } from "./session-activity";
import {
  syncAllWorkspacesCrabuiFilesOnDisk,
  syncWorkspaceCrabuiFilesOnDisk,
} from "./workspace-skills";

export {
  AppManifestSchema,
  BootstrapPointerSchema,
  CrablinkSchema,
  DesktopLayoutSchema,
  HarnessesConfigSchema,
  OFFICIAL_CRAB_APP_IDS,
  PathOutOfBoundsError,
  PermissionConfigProtectedError,
  PermissionsConfigSchema,
  PreferencePatchSchema,
  PreferenceSchema,
  SessionMessageRecordSchema,
  SessionMetaRecordSchema,
  SystemNotificationRecordSchema,
  UpdateCheckCacheSchema,
  WorkspacesConfigSchema,
  isValidCrabAppId,
  type AppManifestData,
  type HarnessCliMappingsData,
  type HarnessConfigItemData,
  type HarnessesConfigData,
  type PermissionsConfigData,
  type PreferenceData,
  type PreferencePatchData,
  type RecentConfigData,
  type ResolvedDataPath,
  type SessionMessageRecordData,
  type SessionMetaRecordData,
  type SystemNotificationRecordData,
  type WorkspaceEntryData,
};

let atomicTempSeq = 1;

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function pathExists(targetPath: string): Promise<boolean> {
  return fileExists(targetPath);
}

async function lstatExists(filePath: string): Promise<boolean> {
  try {
    await fs.lstat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function atomicWriteTextFile(
  targetPath: string,
  content: string
): Promise<void> {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tempPath = path.join(
    dir,
    `.${base}.${process.pid}.${atomicTempSeq++}.tmp`
  );
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(tempPath, content, "utf8");
  await fs.rename(tempPath, targetPath);
}

function canonicalPreferenceJson(pref: PreferenceData): string {
  const sortedVibeApps = Object.keys(pref.default_vibe_apps)
    .sort()
    .reduce<Record<string, boolean>>((acc, key) => {
      acc[key] = pref.default_vibe_apps[key];
      return acc;
    }, {});
  return JSON.stringify({
    theme: pref.theme,
    wallpaper_id: pref.wallpaper_id,
    locale: pref.locale,
    font_preset_id: pref.font_preset_id,
    ui_scale: pref.ui_scale,
    volume: pref.volume,
    default_vibe_apps: sortedVibeApps,
    onboarding_completed: pref.onboarding_completed,
  });
}

function canonicalWorkspacesJson(list: WorkspaceEntryData[]): string {
  return JSON.stringify(
    list.map((w) => ({
      id: w.id,
      name: w.name,
      source: w.source,
      locked: w.locked ?? undefined,
      host_path: w.host_path ?? undefined,
    }))
  );
}

export async function resolveBootstrapDataRoot(options?: {
  explicitDataDir?: string;
  homedir?: string;
}): Promise<{
  dataRoot: string;
  bootstrapPointerPath: string;
  isExplicitOverride: boolean;
}> {
  const home = path.resolve(options?.homedir ?? os.homedir());
  const bootstrapPointerPath = path.join(home, ".crabui_bootstrap.json");

  if (options?.explicitDataDir) {
    return {
      dataRoot: path.resolve(options.explicitDataDir),
      bootstrapPointerPath,
      isExplicitOverride: true,
    };
  }

  if (await fileExists(bootstrapPointerPath)) {
    try {
      const raw = await fs.readFile(bootstrapPointerPath, "utf8");
      const parsed = BootstrapPointerSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        return {
          dataRoot: path.resolve(parsed.data.data_root),
          bootstrapPointerPath,
          isExplicitOverride: false,
        };
      }
    } catch {
      // 引导指针损坏时回退至默认 ~/.crabui_data，避免阻断桌面启动
    }
  }

  return {
    dataRoot: path.join(home, ".crabui_data"),
    bootstrapPointerPath,
    isExplicitOverride: false,
  };
}

export async function readStaticFileWithinRoot(
  rootDir: string,
  relativeRequestPath: string
): Promise<{ content: Buffer; mtimeMs: number } | null> {
  if (!relativeRequestPath || relativeRequestPath.includes("\0")) {
    return null;
  }
  const cleanRel = relativeRequestPath.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(rootDir);
  const candidate = path.resolve(resolvedRoot, cleanRel);

  if (
    candidate !== resolvedRoot &&
    !candidate.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    return null;
  }

  try {
    const realRoot = await fs.realpath(resolvedRoot);
    const realCandidate = await fs.realpath(candidate);
    if (
      realCandidate !== realRoot &&
      !realCandidate.startsWith(`${realRoot}${path.sep}`)
    ) {
      return null;
    }
    const stat = await fs.stat(realCandidate);
    if (!stat.isFile()) {
      return null;
    }
    const content = await fs.readFile(realCandidate);
    return { content, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

export interface ObjectRuntimeOptions {
  dataRoot: string;
  assetsRoot: string;
  homedir?: string;
}

export interface DataRootMigrationResult {
  previousDataRoot: string;
  dataRoot: string;
  defaultDataRoot: string;
  notification: SystemNotificationRecordData;
  storageOverview: DataRootStorageOverview;
}

export interface ObjectRuntime {
  readonly dataRoot: string;
  readonly defaultDataRoot: string;
  readonly assetsRoot: string;
  init(): Promise<void>;
  isMigrating(): boolean;
  waitForMigrationFence(signal?: AbortSignal): Promise<void>;
  getStorageOverview(): Promise<DataRootStorageOverview>;
  migrateDataRoot(params: {
    targetDir: string;
    forceCrossDeviceCopy?: boolean;
    onBeforeMove?: () => Promise<void>;
    onProgress?: (
      event: DataRootMigrationProgressEvent
    ) => void | Promise<void>;
  }): Promise<DataRootMigrationResult>;
  resetDataRoot(params?: {
    forceCrossDeviceCopy?: boolean;
    onBeforeMove?: () => Promise<void>;
    onProgress?: (
      event: DataRootMigrationProgressEvent
    ) => void | Promise<void>;
  }): Promise<DataRootMigrationResult>;
  getPreference(): PreferenceData;
  updatePreference(patch: unknown): Promise<PreferenceData>;
  ensureOnboardingGuideFile(): Promise<{ path: string; restored: boolean }>;
  onPreferenceChanged(listener: (pref: PreferenceData) => void): () => void;

  getWorkspaces(): WorkspaceEntryData[];
  createWorkspace(name: string): Promise<WorkspaceEntryData>;
  mountWorkspace(hostPath: string): Promise<WorkspaceEntryData>;
  removeWorkspace(workspaceId: string): Promise<void>;
  onWorkspacesChanged(
    listener: (workspaces: WorkspaceEntryData[]) => void
  ): () => void;
  listHostDirectories(segments?: string[], includeFiles?: boolean): Promise<HostFsListResult>;

  resolveDataPath(relPath: string): Promise<ResolvedDataPath>;
  listDirectory(relPath: string): Promise<DirectoryListingResult>;
  statPath(relPath: string): Promise<FsEntryItem>;
  readFileBytes(relPath: string): Promise<Buffer>;
  writeFileBytes(
    relPath: string,
    data: Buffer | Uint8Array | string,
    options?: { forbidPermissionsConfig?: boolean }
  ): Promise<void>;
  createEntry(params: {
    parentPath: string;
    kind: "file" | "folder";
    name?: string;
    locale?: PreferenceLocale;
    content?: string;
    preferredGrid?: { col: number; row: number };
  }): Promise<FsEntryItem>;
  renameEntry(params: { path: string; newName: string }): Promise<FsEntryItem>;
  copyEntries(params: {
    sourcePaths: string[];
    targetDir: string;
    locale?: PreferenceLocale;
    preferredGrid?: { col: number; row: number };
  }): Promise<FsEntryItem[]>;
  moveEntries(params: {
    sourcePaths: string[];
    targetDir: string;
    locale?: PreferenceLocale;
    preferredGrid?: { col: number; row: number };
  }): Promise<FsEntryItem[]>;
  deleteEntries(paths: string[]): Promise<string[]>;

  getDesktopSnapshot(): Promise<DesktopSnapshot>;
  updateDesktopGridPositions(
    positions: Record<string, DesktopGridCell>
  ): Promise<DesktopSnapshot>;
  createDesktopShortcut(params: {
    kind: "app" | "workspace";
    targetId: string;
    locale?: PreferenceLocale;
    preferredGrid?: { col: number; row: number };
  }): Promise<{ entry: FsEntryItem; desktop: DesktopSnapshot }>;
  onDesktopChanged(listener: (desktop: DesktopSnapshot) => void): () => void;
  onFsChanged(listener: (event: { paths: string[] }) => void): () => void;

  getHarnessesConfig(): HarnessesConfigData;
  saveHarnessesConfig(next: unknown): Promise<HarnessesConfigData>;
  readBuiltinHarnessesTemplate(): Promise<HarnessesConfigData | null>;
  onHarnessesChanged(
    listener: (harnesses: HarnessesConfigData) => void
  ): () => void;

  resolveHostPathToWorkspaceRelPath(hostAbsPath: string): Promise<{
    relPath: string;
    entry: FsEntryItem;
    workspace: WorkspaceEntryData;
  }>;
  ensureWorkspaceCrabuiMd(
    workspaceIdOrName: string,
    appCatalog?: AppCatalogEntry[]
  ): Promise<{
    workspace: WorkspaceEntryData;
    workspaceHostRoot: string;
    crabuiMdPath: string;
    created: boolean;
    changed: boolean;
  }>;
  syncAllWorkspacesCrabuiFiles(
    appCatalog?: AppCatalogEntry[]
  ): Promise<{ changedWorkspaceNames: string[] }>;

  loadAllSessions(): Promise<
    Array<{
      meta: SessionMetaRecordData;
      messages: SessionMessageRecordData[];
    }>
  >;
  saveSessionMeta(meta: SessionMetaRecordData): Promise<SessionMetaRecordData>;
  appendSessionMessage(
    sessionId: string,
    message: SessionMessageRecordData
  ): Promise<SessionMessageRecordData>;
  upsertSessionMessage(
    sessionId: string,
    message: SessionMessageRecordData
  ): Promise<SessionMessageRecordData>;
  deleteSessionRecord(sessionId: string): Promise<void>;

  listNotifications(): Promise<SystemNotificationRecordData[]>;
  createNotification(input: {
    id?: string;
    sender_app_id: string;
    source?: { harness_id: string; session_id: string };
    target_app_id?: string;
    title: string;
    detail: string;
    timestamp?: string;
    read?: boolean;
    target?: { path?: string; params?: Record<string, unknown> };
  }): Promise<SystemNotificationRecordData>;
  markNotificationRead(
    notificationId: string
  ): Promise<SystemNotificationRecordData | null>;
  dismissNotification(notificationId: string): Promise<boolean>;
  clearAllNotifications(): Promise<void>;
  onNotificationsChanged(
    listener: (notifications: SystemNotificationRecordData[]) => void
  ): () => void;

  appendToolAuditLog(params: {
    callerKind: "app" | "harness";
    callerId: string;
    entry: Record<string, unknown>;
  }): Promise<void>;

  getPermissionsConfig(): PermissionsConfigData;
  savePermissionsConfig(
    next: PermissionsConfigData
  ): Promise<PermissionsConfigData>;
  onPermissionsChanged(
    listener: (permissions: PermissionsConfigData) => void
  ): () => void;

  listRecentRecords(appId?: string): Promise<RecentRecordItem[]>;
  recordRecentOpen(appId: string, relPath: string): Promise<RecentRecordItem[]>;
  onRecentChanged(
    listener: (records: RecentRecordItem[]) => void
  ): () => void;

  readUpdateCheckCache(): Promise<UpdateCheckCacheData>;
  writeUpdateCheckCache(cache: UpdateCheckCacheData): Promise<void>;

  scanAppCatalog(): Promise<AppCatalogEntry[]>;
  readAppDistFile(
    appId: string,
    relPath: string
  ): Promise<{ content: Buffer; mtimeMs: number } | null>;
  readAppIconSvg(
    appId: string,
    theme: "light" | "dark"
  ): Promise<Buffer | null>;
  readBundledSdkJs(): Promise<Buffer | null>;
  createAppConsoleFile(appId: string, runId: string): Promise<string | null>;
  appendAppConsoleLines(
    appId: string,
    filename: string,
    linesText: string
  ): Promise<void>;
  uninstallApp(appId: string): Promise<{ removed: boolean }>;
  reinstallOfficialApp(appId: string): Promise<void>;
  onAppsDirChanged(listener: () => void): () => void;

  prepareStreamTarget(
    relPath: string,
    subRelPath?: string
  ): Promise<{
    absPath: string;
    size: number;
    mtimeMs: number;
    ext: string;
    createStream: (range?: {
      start: number;
      end: number;
    }) => NodeJS.ReadableStream;
  }>;
  openFileReadStream(relPath: string): Promise<{
    normalizedRelPath: string;
    filename: string;
    size: number;
    mtimeMs: number;
    createStream: () => NodeJS.ReadableStream;
  }>;
  writeFileFromStream(params: {
    path: string;
    stream: NodeJS.ReadableStream;
    overwrite?: boolean;
    create_parents?: boolean;
    ensure_app_private_dir?: string;
    signal?: AbortSignal;
  }): Promise<{
    path: string;
    bytes_written: number;
  }>;
  recordInterceptedExternalUrl(
    logFilePath: string,
    entry: Record<string, unknown>
  ): Promise<void>;

  toolStatPath(relPath: string): Promise<{
    path: string;
    name: string;
    kind: "file" | "directory";
    is_directory: boolean;
    size: number;
    mtime_ms: number;
    updated_at: string;
    crablink?: CrablinkData;
  }>;
  toolListDirectory(params: {
    path: string;
    recursive?: boolean;
    max_results?: number;
  }): Promise<{
    path: string;
    entries: Array<{
      path: string;
      name: string;
      kind: "file" | "directory";
      is_directory: boolean;
      size: number;
      mtime_ms: number;
    }>;
    truncated: boolean;
  }>;
  toolReadFile(params: {
    path: string;
    encoding?: "utf8" | "base64";
    offset_bytes?: number;
    limit_bytes?: number;
  }): Promise<{
    content: string;
    encoding: "utf8" | "base64";
    size: number;
    bytes_read: number;
    eof: boolean;
  }>;
  toolGlob(params: {
    path: string;
    pattern: string;
    max_results?: number;
  }): Promise<{
    path: string;
    matches: string[];
    truncated: boolean;
  }>;
  toolGrep(params: {
    path: string;
    pattern: string;
    fixed_strings?: boolean;
    glob?: string;
    case_insensitive?: boolean;
    max_results?: number;
  }): Promise<{
    path: string;
    matches: Array<{ path: string; line: number; text: string }>;
    truncated: boolean;
  }>;
  toolWaitPathChange(params: {
    path: string;
    recursive?: boolean;
    timeoutMs: number;
    signal?: AbortSignal;
  }): Promise<
    { changed: true; path: string; kind: string } | { changed: false }
  >;
  toolWriteFile(params: {
    path: string;
    content: string;
    encoding?: "utf8" | "base64";
    append?: boolean;
    create_parents?: boolean;
    ensure_app_private_dir?: string;
  }): Promise<{
    path: string;
    bytes_written: number;
  }>;
  toolCreateDirectory(params: {
    path: string;
    create_parents?: boolean;
  }): Promise<{
    path: string;
    created: boolean;
  }>;
  toolMovePath(params: {
    from: string;
    to: string;
    overwrite?: boolean;
    create_parents?: boolean;
  }): Promise<{
    from: string;
    to: string;
  }>;
  toolCopyPath(params: {
    from: string;
    to: string;
    recursive?: boolean;
    overwrite?: boolean;
    create_parents?: boolean;
  }): Promise<{
    from: string;
    to: string;
  }>;
  toolDeletePath(params: {
    path: string;
    recursive?: boolean;
    ignore_missing?: boolean;
  }): Promise<{
    path: string;
    deleted: boolean;
  }>;

  listInstalledAppIds(): Promise<string[]>;
  close(): Promise<void>;
}

const DEFAULT_DESKTOP_WORKSPACE: WorkspaceEntryData = {
  id: "ws-desktop",
  name: "desktop",
  source: "crabui",
  locked: true,
};

const DEFAULT_WORKSPACES_CONFIG = {
  workspaces: [DEFAULT_DESKTOP_WORKSPACE],
};

const DEFAULT_HARNESSES_YAML = 'default_harness_id: ""\nitems: []\n';
const DEFAULT_PERMISSIONS_YAML = "apps: {}\n";
const ONBOARDING_GUIDE_FILENAME = "CrabUI 快速上手指南.md";
const INITIAL_L2_SHORTCUT_APP_IDS = [
  "agent-chat",
  "files",
  "settings",
] as const;

function isHiddenFromDesktopCanvas(entryName: string): boolean {
  return entryName === ".crabui" || entryName === "CRABUI.md";
}

function filterDesktopCanvasEntries(entries: FsEntryItem[]): FsEntryItem[] {
  return entries.filter((entry) => !isHiddenFromDesktopCanvas(entry.name));
}

function normalizeWorkspacesList(
  rawList: WorkspaceEntryData[]
): WorkspaceEntryData[] {
  const result: WorkspaceEntryData[] = [{ ...DEFAULT_DESKTOP_WORKSPACE }];
  const seenLower = new Set<string>(["desktop"]);

  for (const item of rawList) {
    const key = item.name.toLowerCase();
    if (item.id === "ws-desktop" || key === "desktop") continue;
    if (seenLower.has(key)) continue;
    if (item.source === "mounted" && !item.host_path) continue;
    seenLower.add(key);
    result.push({
      id: item.id,
      name: item.name,
      source: item.source,
      ...(item.locked ? { locked: item.locked } : {}),
      ...(item.host_path ? { host_path: item.host_path } : {}),
    });
  }
  return result;
}

export function createObjectRuntime(
  options: ObjectRuntimeOptions
): ObjectRuntime {
  let dataRoot = path.resolve(options.dataRoot);
  const assetsRoot = path.resolve(options.assetsRoot);
  const effectiveHomedir = options.homedir
    ? path.resolve(options.homedir)
    : undefined;
  const resolvedHomeAbs = path.resolve(effectiveHomedir ?? os.homedir());
  const defaultDataRoot = path.join(resolvedHomeAbs, ".crabui_data");

  let configsDir = path.join(dataRoot, "configs");
  let workspacesDir = path.join(dataRoot, "workspaces");
  let desktopWorkspaceDir = path.join(workspacesDir, "desktop");
  let appsDir = path.join(dataRoot, "apps");
  let sessionsDir = path.join(dataRoot, "sessions");
  let notificationsDir = path.join(dataRoot, "notifications");
  let logsDir = path.join(dataRoot, "logs");
  let preferencePath = path.join(configsDir, "preference.yaml");
  let workspacesConfigPath = path.join(configsDir, "workspaces.yaml");
  let harnessesConfigPath = path.join(configsDir, "harnesses.yaml");
  let permissionsConfigPath = path.join(configsDir, "permissions.yaml");
  let desktopLayoutPath = path.join(configsDir, "desktop_layout.json");
  let recentConfigPath = path.join(configsDir, "recent.json");
  let updateCheckCachePath = path.join(configsDir, "update_check.json");

  function setActiveDataRootPaths(nextRoot: string): void {
    dataRoot = path.resolve(nextRoot);
    configsDir = path.join(dataRoot, "configs");
    workspacesDir = path.join(dataRoot, "workspaces");
    desktopWorkspaceDir = path.join(workspacesDir, "desktop");
    appsDir = path.join(dataRoot, "apps");
    sessionsDir = path.join(dataRoot, "sessions");
    notificationsDir = path.join(dataRoot, "notifications");
    logsDir = path.join(dataRoot, "logs");
    preferencePath = path.join(configsDir, "preference.yaml");
    workspacesConfigPath = path.join(configsDir, "workspaces.yaml");
    harnessesConfigPath = path.join(configsDir, "harnesses.yaml");
    permissionsConfigPath = path.join(configsDir, "permissions.yaml");
    desktopLayoutPath = path.join(configsDir, "desktop_layout.json");
    recentConfigPath = path.join(configsDir, "recent.json");
    updateCheckCachePath = path.join(configsDir, "update_check.json");
  }

  const serialQueue = new KeyedSerialQueue();
  const prefListeners = new Set<(pref: PreferenceData) => void>();
  const wsListeners = new Set<(workspaces: WorkspaceEntryData[]) => void>();
  const harnessListeners = new Set<(harnesses: HarnessesConfigData) => void>();
  const permListeners = new Set<(perms: PermissionsConfigData) => void>();
  const recentListeners = new Set<(records: RecentRecordItem[]) => void>();
  const appsDirListeners = new Set<() => void>();
  const notifListeners = new Set<
    (notifications: SystemNotificationRecordData[]) => void
  >();
  const desktopListeners = new Set<(desktop: DesktopSnapshot) => void>();
  const fsListeners = new Set<(event: { paths: string[] }) => void>();

  let preference: PreferenceData = PreferenceSchema.parse({});
  let preferenceCanonical = canonicalPreferenceJson(preference);
  let workspaces: WorkspaceEntryData[] = [
    ...DEFAULT_WORKSPACES_CONFIG.workspaces,
  ];
  let workspacesCanonical = canonicalWorkspacesJson(workspaces);
  let harnessesConfig: HarnessesConfigData = {
    default_harness_id: "",
    items: [],
  };
  let harnessesCanonical = canonicalHarnessesJson(harnessesConfig);
  let permissionsConfig: PermissionsConfigData = { apps: {} };
  let permissionsCanonical = JSON.stringify(permissionsConfig);
  let recentConfig: RecentConfigData = { items: [] };
  let recentCanonical = JSON.stringify(recentConfig);

  let configsWatcher: FSWatcher | null = null;
  let workspacesWatcher: FSWatcher | null = null;
  let notificationsWatcher: FSWatcher | null = null;
  let appsWatcher: FSWatcher | null = null;
  const mountedWatchers = new Map<string, FSWatcher>();

  let prefReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let wsReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let harnessReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let permReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let recentReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let appsReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let notifReloadTimer: ReturnType<typeof setTimeout> | null = null;
  let fsNotifyTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingFsNotifyPaths = new Set<string>();
  let pendingDesktopNotify = false;
  let closed = false;

  let migrating = false;
  let migrationFencePromise: Promise<void> | null = null;
  let releaseMigrationFenceFn: (() => void) | null = null;
  const activePathWaiters = new Set<() => void>();

  async function waitForMigrationFenceInternal(
    signal?: AbortSignal
  ): Promise<void> {
    if (!migrating || !migrationFencePromise) return;
    if (!signal) {
      await migrationFencePromise;
      return;
    }
    if (signal.aborted) {
      const err = new Error("Aborted while waiting for data root migration fence");
      err.name = "Timeout";
      throw err;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const err = new Error(
          "Timed out while waiting for data root migration fence"
        );
        err.name = "Timeout";
        reject(err);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      migrationFencePromise!.finally(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  }

  async function ensureDesktopWorkspaceDir(): Promise<void> {
    try {
      const st = await fs.lstat(desktopWorkspaceDir);
      if (!st.isDirectory()) {
        throw new PathOutOfBoundsError(
          "Desktop workspace path is not a directory"
        );
      }
    } catch (err) {
      if (err instanceof PathOutOfBoundsError) throw err;
      await fs.mkdir(desktopWorkspaceDir, { recursive: true });
    }
  }

  async function seedFileFromTemplateOrDefault(
    destPath: string,
    templateRelPath: string,
    fallbackContent: string
  ): Promise<void> {
    if (await fileExists(destPath)) return;
    const templateAbs = path.join(assetsRoot, templateRelPath);
    if (await fileExists(templateAbs)) {
      const tpl = await fs.readFile(templateAbs, "utf8");
      await atomicWriteTextFile(destPath, tpl);
    } else {
      await atomicWriteTextFile(destPath, fallbackContent);
    }
  }

  async function loadPreferenceFromDisk(): Promise<PreferenceData | null> {
    try {
      const raw = await fs.readFile(preferencePath, "utf8");
      const parsedYaml: unknown = YAML.parse(raw);
      const validated = PreferenceSchema.safeParse(parsedYaml ?? {});
      if (!validated.success) {
        return null;
      }
      return validated.data;
    } catch {
      return null;
    }
  }

  async function loadWorkspacesFromDisk(): Promise<WorkspaceEntryData[]> {
    try {
      const raw = await fs.readFile(workspacesConfigPath, "utf8");
      const parsedYaml: unknown = YAML.parse(raw);
      const validated = WorkspacesConfigSchema.safeParse(parsedYaml);
      if (validated.success) {
        return normalizeWorkspacesList(validated.data.workspaces);
      }
    } catch {
      // 配置损坏时回退至默认锁定 desktop 工作区
    }
    return normalizeWorkspacesList(DEFAULT_WORKSPACES_CONFIG.workspaces);
  }

  async function loadHarnessesFromDisk(): Promise<HarnessesConfigData | null> {
    try {
      const raw = await fs.readFile(harnessesConfigPath, "utf8");
      const parsedYaml: unknown = YAML.parse(raw);
      const validated = HarnessesConfigSchema.safeParse(parsedYaml);
      if (validated.success) {
        return normalizeHarnessesConfig(validated.data);
      }
      return null;
    } catch {
      return null;
    }
  }

  function cloneHarnessesConfig(cfg: HarnessesConfigData): HarnessesConfigData {
    return {
      default_harness_id: cfg.default_harness_id,
      items: cfg.items.map((item) => ({
        ...item,
        models: item.models.map((m) => ({
          ...m,
          ...(Array.isArray(m.efforts) ? { efforts: [...m.efforts] } : {}),
        })),
        cli_mappings: { ...item.cli_mappings },
        slash_commands: item.slash_commands.map((c) => ({ ...c })),
      })),
    };
  }

  function emitHarnessesChanged(): void {
    if (closed) return;
    const snap = cloneHarnessesConfig(harnessesConfig);
    for (const listener of harnessListeners) {
      listener(snap);
    }
  }

  function scheduleExternalHarnessesReload(): void {
    if (closed) return;
    if (harnessReloadTimer !== null) {
      clearTimeout(harnessReloadTimer);
    }
    harnessReloadTimer = setTimeout(() => {
      harnessReloadTimer = null;
      if (closed) return;
      void serialQueue.run(harnessesConfigPath, async () => {
        if (closed) return;
        const next = await loadHarnessesFromDisk();
        if (!next) return;
        const nextCanonical = canonicalHarnessesJson(next);
        if (nextCanonical === harnessesCanonical) {
          return;
        }
        harnessesConfig = next;
        harnessesCanonical = nextCanonical;
        emitHarnessesChanged();
      });
    }, 35);
  }

  function normalizePermissionsConfig(
    raw: PermissionsConfigData
  ): PermissionsConfigData {
    const cleanApps: PermissionsConfigData["apps"] = {};
    for (const appId of Object.keys(raw.apps).sort()) {
      const rec = raw.apps[appId];
      if (!rec) continue;
      const dirs: Record<string, "denied" | "read" | "read_write"> = {};
      if (rec.directories) {
        for (const k of Object.keys(rec.directories).sort()) {
          const val = rec.directories[k];
          if (val === "denied" || val === "read" || val === "read_write") {
            dirs[k] = val;
          }
        }
      }
      const upgrades: Record<string, true> = {};
      if (rec.write_upgrade_denied) {
        for (const k of Object.keys(rec.write_upgrade_denied).sort()) {
          if (rec.write_upgrade_denied[k] === true && dirs[k] === "read") {
            upgrades[k] = true;
          }
        }
      }
      const hasDirs = Object.keys(dirs).length > 0;
      const hasUpgrades = Object.keys(upgrades).length > 0;
      const net = rec.network;
      const notif = rec.notification;
      if (!hasDirs && !hasUpgrades && !net && !notif) continue;
      cleanApps[appId] = {
        ...(hasDirs ? { directories: dirs } : {}),
        ...(hasUpgrades ? { write_upgrade_denied: upgrades } : {}),
        ...(net ? { network: net } : {}),
        ...(notif ? { notification: notif } : {}),
      };
    }
    return { apps: cleanApps };
  }

  function clonePermissionsConfig(
    cfg: PermissionsConfigData
  ): PermissionsConfigData {
    const apps: PermissionsConfigData["apps"] = {};
    for (const [appId, rec] of Object.entries(cfg.apps)) {
      apps[appId] = {
        ...(rec.directories ? { directories: { ...rec.directories } } : {}),
        ...(rec.write_upgrade_denied
          ? { write_upgrade_denied: { ...rec.write_upgrade_denied } }
          : {}),
        ...(rec.network ? { network: rec.network } : {}),
        ...(rec.notification ? { notification: rec.notification } : {}),
      };
    }
    return { apps };
  }

  async function loadPermissionsFromDisk(): Promise<PermissionsConfigData | null> {
    try {
      const raw = await fs.readFile(permissionsConfigPath, "utf8");
      const parsedYaml: unknown = YAML.parse(raw);
      const validated = PermissionsConfigSchema.safeParse(parsedYaml ?? {});
      if (!validated.success) return null;
      return normalizePermissionsConfig(validated.data);
    } catch {
      return null;
    }
  }

  function emitPermissionsChanged(): void {
    if (closed) return;
    const snap = clonePermissionsConfig(permissionsConfig);
    for (const listener of permListeners) {
      listener(snap);
    }
  }

  function scheduleExternalPermissionsReload(): void {
    if (closed) return;
    if (permReloadTimer !== null) {
      clearTimeout(permReloadTimer);
    }
    permReloadTimer = setTimeout(() => {
      permReloadTimer = null;
      if (closed) return;
      void serialQueue.run(permissionsConfigPath, async () => {
        if (closed) return;
        const next = await loadPermissionsFromDisk();
        if (!next) return;
        const nextCanonical = JSON.stringify(next);
        if (nextCanonical === permissionsCanonical) return;
        permissionsConfig = next;
        permissionsCanonical = nextCanonical;
        emitPermissionsChanged();
      });
    }, 35);
  }

  async function loadRecentFromDisk(): Promise<RecentConfigData> {
    try {
      const raw = await fs.readFile(recentConfigPath, "utf8");
      const validated = RecentConfigSchema.safeParse(JSON.parse(raw));
      if (validated.success) {
        return {
          items: validated.data.items.map((i) => ({ ...i })),
        };
      }
    } catch {
      // ignore corrupted recent.json
    }
    return { items: [] };
  }

  async function saveRecentToDisk(next: RecentConfigData): Promise<void> {
    await atomicWriteTextFile(
      recentConfigPath,
      `${JSON.stringify(next, null, 2)}\n`
    );
    recentConfig = {
      items: next.items.map((i) => ({ ...i })),
    };
    recentCanonical = JSON.stringify(recentConfig);
  }

  async function emitRecentChangedNow(): Promise<RecentRecordItem[]> {
    const built = await buildRecentRecordItemsOnDisk({
      items: recentConfig.items,
      resolvePath: resolveDataPathInternal,
    });
    if (built.pruned) {
      await serialQueue.run(recentConfigPath, async () => {
        await saveRecentToDisk({ items: built.validItems });
      });
    }
    if (!closed) {
      for (const listener of recentListeners) {
        listener(built.records);
      }
    }
    return built.records;
  }

  function scheduleExternalRecentReload(): void {
    if (closed) return;
    if (recentReloadTimer !== null) {
      clearTimeout(recentReloadTimer);
    }
    recentReloadTimer = setTimeout(() => {
      recentReloadTimer = null;
      if (closed) return;
      void serialQueue
        .run(recentConfigPath, async () => {
          const next = await loadRecentFromDisk();
          const nextCanonical = JSON.stringify(next);
          if (nextCanonical === recentCanonical) return false;
          recentConfig = next;
          recentCanonical = nextCanonical;
          return true;
        })
        .then((changed) => (changed ? emitRecentChangedNow() : undefined))
        .catch(() => undefined);
    }, 35);
  }

  async function remapRecentPathPrefix(
    oldPrefix: string,
    newPrefix: string
  ): Promise<void> {
    if (oldPrefix === newPrefix) return;
    let mutated = false;
    await serialQueue.run(recentConfigPath, async () => {
      const nextItems = recentConfig.items.map((item) => {
        if (item.path === oldPrefix) {
          mutated = true;
          return { ...item, path: newPrefix };
        }
        if (item.path.startsWith(`${oldPrefix}/`)) {
          mutated = true;
          return {
            ...item,
            path: `${newPrefix}${item.path.slice(oldPrefix.length)}`,
          };
        }
        return item;
      });
      if (mutated) {
        await saveRecentToDisk({ items: nextItems });
      }
    });
    if (mutated) {
      await emitRecentChangedNow();
    }
  }

  function scheduleAppsDirChanged(): void {
    if (closed) return;
    if (appsReloadTimer !== null) {
      clearTimeout(appsReloadTimer);
    }
    appsReloadTimer = setTimeout(() => {
      appsReloadTimer = null;
      if (closed) return;
      for (const listener of appsDirListeners) {
        listener();
      }
    }, 55);
  }

  async function emitNotificationsChangedNow(): Promise<
    SystemNotificationRecordData[]
  > {
    const list = await listNotificationsOnDisk(notificationsDir);
    if (!closed) {
      for (const listener of notifListeners) {
        listener(list);
      }
    }
    return list;
  }

  function scheduleExternalNotificationsReload(): void {
    if (closed) return;
    if (notifReloadTimer !== null) {
      clearTimeout(notifReloadTimer);
    }
    notifReloadTimer = setTimeout(() => {
      notifReloadTimer = null;
      if (closed) return;
      void emitNotificationsChangedNow();
    }, 35);
  }

  async function loadDesktopLayoutFromDisk(): Promise<
    Record<string, DesktopGridCell>
  > {
    try {
      const raw = await fs.readFile(desktopLayoutPath, "utf8");
      const parsed = DesktopLayoutSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        return { ...parsed.data.positions };
      }
    } catch {
      // ignore corrupted layout and repack
    }
    return {};
  }

  async function saveDesktopLayoutToDisk(
    positions: Record<string, DesktopGridCell>
  ): Promise<void> {
    await atomicWriteTextFile(
      desktopLayoutPath,
      `${JSON.stringify({ positions }, null, 2)}\n`
    );
  }

  function emitWorkspacesChanged(): void {
    if (closed) return;
    const snapshot = workspaces.map((w) => ({ ...w }));
    for (const listener of wsListeners) {
      listener(snapshot);
    }
  }

  async function emitDesktopChangedNow(): Promise<DesktopSnapshot | null> {
    if (closed) return null;
    try {
      const snap = await readAndSyncDesktopSnapshot();
      if (!closed) {
        for (const listener of desktopListeners) {
          listener(snap);
        }
      }
      return snap;
    } catch {
      return null;
    }
  }

  function scheduleFsAndDesktopNotify(
    relDirPath: string,
    alsoDesktop = false
  ): void {
    if (closed) return;
    pendingFsNotifyPaths.add(relDirPath);
    if (
      alsoDesktop ||
      relDirPath === "workspaces/desktop" ||
      relDirPath.startsWith("workspaces/desktop/")
    ) {
      pendingDesktopNotify = true;
    }
    if (fsNotifyTimer !== null) {
      clearTimeout(fsNotifyTimer);
    }
    fsNotifyTimer = setTimeout(() => {
      fsNotifyTimer = null;
      if (closed) return;
      const paths = Array.from(pendingFsNotifyPaths);
      const shouldDesktop = pendingDesktopNotify;
      pendingFsNotifyPaths.clear();
      pendingDesktopNotify = false;

      if (paths.length > 0) {
        for (const listener of fsListeners) {
          listener({ paths });
        }
      }
      if (shouldDesktop && !migrating) {
        void emitDesktopChangedNow();
      }
    }, 45);
  }

  function syncMountedWatchers(): void {
    if (closed) return;
    const desired = new Map<string, WorkspaceEntryData>();
    for (const ws of workspaces) {
      if (ws.source === "mounted" && ws.host_path) {
        desired.set(`${ws.id}:${path.resolve(ws.host_path)}`, ws);
      }
    }

    for (const [key, watcher] of mountedWatchers.entries()) {
      if (!desired.has(key)) {
        mountedWatchers.delete(key);
        void watcher.close();
      }
    }

    for (const [key, ws] of desired.entries()) {
      if (mountedWatchers.has(key) || !ws.host_path) continue;
      const rootAbs = path.resolve(ws.host_path);
      const watcher = chokidar.watch(rootAbs, {
        ignoreInitial: true,
        depth: 3,
        ignored: (targetPath: string) => {
          const base = path.basename(targetPath);
          return (
            base === ".git" ||
            base === "node_modules" ||
            isIgnoredInternalFilename(base)
          );
        },
      });

      const onMountedFsEvent = (changedAbs: string) => {
        if (closed) return;
        const base = path.basename(changedAbs);
        if (isIgnoredInternalFilename(base)) return;
        const parentAbs = path.dirname(path.resolve(changedAbs));
        const relParent = path.relative(rootAbs, parentAbs);
        if (relParent.startsWith("..")) return;
        const posixSub = relParent
          ? relParent.split(path.sep).filter(Boolean).join("/")
          : "";
        const relDir = posixSub
          ? `workspaces/${ws.name}/${posixSub}`
          : `workspaces/${ws.name}`;
        scheduleFsAndDesktopNotify(relDir, false);
      };

      watcher.on("add", onMountedFsEvent);
      watcher.on("change", onMountedFsEvent);
      watcher.on("unlink", onMountedFsEvent);
      watcher.on("addDir", onMountedFsEvent);
      watcher.on("unlinkDir", onMountedFsEvent);
      watcher.on("error", () => undefined);
      mountedWatchers.set(key, watcher);
    }
  }

  function scheduleExternalPreferenceReload(): void {
    if (closed) return;
    if (prefReloadTimer !== null) {
      clearTimeout(prefReloadTimer);
    }
    prefReloadTimer = setTimeout(() => {
      prefReloadTimer = null;
      if (closed) return;
      void serialQueue.run(preferencePath, async () => {
        if (closed) return;
        const next = await loadPreferenceFromDisk();
        if (!next) return;
        const nextCanonical = canonicalPreferenceJson(next);
        if (nextCanonical === preferenceCanonical) {
          return;
        }
        preference = next;
        preferenceCanonical = nextCanonical;
        for (const listener of prefListeners) {
          listener(preference);
        }
      });
    }, 35);
  }

  function scheduleExternalWorkspacesReload(): void {
    if (closed) return;
    if (wsReloadTimer !== null) {
      clearTimeout(wsReloadTimer);
    }
    wsReloadTimer = setTimeout(() => {
      wsReloadTimer = null;
      if (closed) return;
      void serialQueue.run(workspacesConfigPath, async () => {
        if (closed) return;
        const next = await loadWorkspacesFromDisk();
        const nextCanonical = canonicalWorkspacesJson(next);
        if (nextCanonical === workspacesCanonical) {
          return;
        }
        workspaces = next;
        workspacesCanonical = nextCanonical;
        syncMountedWatchers();
        await syncAllWorkspacesCrabuiFilesOnDisk({
          dataRoot,
          appsDir,
          assetsRoot,
          workspaces: next,
          ensureDesktopDir: ensureDesktopWorkspaceDir,
          serialQueue,
        });
        emitWorkspacesChanged();
      });
    }, 35);
  }

  async function resolveDataPathInternal(
    relPath: string
  ): Promise<ResolvedDataPath> {
    return resolveDataRelativePath({
      dataRoot,
      workspaces,
      relPath,
      ensureDesktopDir: ensureDesktopWorkspaceDir,
    });
  }

  async function listDirectoryInternal(
    relPath: string
  ): Promise<DirectoryListingResult> {
    const resolved = await resolveDataPathInternal(relPath);
    const stat = await fs.stat(resolved.targetPath);
    if (!stat.isDirectory()) {
      const err = new Error(`Target is not a directory: ${relPath}`);
      err.name = "NotADirectory";
      throw err;
    }

    const rawNames = await fs.readdir(resolved.targetPath);
    const filtered = rawNames.filter((n) => !isIgnoredInternalFilename(n));
    const items: FsEntryItem[] = [];

    for (const entryName of filtered) {
      const childAbs = path.join(resolved.targetPath, entryName);
      const childRel = `${resolved.normalizedRelPath}/${entryName}`;
      try {
        const built = await buildFsEntryItem({
          absPath: childAbs,
          relPath: childRel,
          name: entryName,
          realRoot: resolved.realRoot,
        });
        items.push(built);
      } catch {
        // skip concurrently unlinked transient entries
      }
    }

    items.sort((a, b) => {
      const aFolderLike = a.isDirectory || a.crablink?.kind === "workspace";
      const bFolderLike = b.isDirectory || b.crablink?.kind === "workspace";
      if (aFolderLike !== bFolderLike) {
        return aFolderLike ? -1 : 1;
      }
      return a.displayName.localeCompare(b.displayName);
    });

    return {
      path: resolved.normalizedRelPath,
      hostPath: resolved.targetPath,
      entries: items,
    };
  }

  async function readAndSyncDesktopSnapshot(): Promise<DesktopSnapshot> {
    // Migration must drain directory enumeration too, before a late layout write recreates the old root.
    return serialQueue.run(desktopLayoutPath, async () => {
      await ensureDesktopWorkspaceDir();
      const listing = await listDirectoryInternal("workspaces/desktop");
      const desktopEntries = filterDesktopCanvasEntries(listing.entries);
      const existing = await loadDesktopLayoutFromDisk();
      const packed = packDesktopLayout(desktopEntries, existing);
      const changed = JSON.stringify(existing) !== JSON.stringify(packed);
      if (changed) {
        await saveDesktopLayoutToDisk(packed);
      }
      return {
        items: desktopEntries,
        layout: packed,
      };
    });
  }

  async function removeWorkspaceShortcutsFromDir(
    dirAbs: string,
    workspaceId: string,
    workspaceName: string,
    depth = 0
  ): Promise<string[]> {
    if (depth > 3) return [];
    const removedFilenames: string[] = [];
    let dirents;
    try {
      dirents = await fs.readdir(dirAbs, { withFileTypes: true });
    } catch {
      return [];
    }

    for (const d of dirents) {
      if (isIgnoredInternalFilename(d.name) || d.isSymbolicLink()) continue;
      const fullPath = path.join(dirAbs, d.name);
      if (d.isDirectory()) {
        await removeWorkspaceShortcutsFromDir(
          fullPath,
          workspaceId,
          workspaceName,
          depth + 1
        );
      } else if (d.isFile() && d.name.toLowerCase().endsWith(".crablink")) {
        const link = await readCrablinkIfValid(fullPath);
        if (
          link?.kind === "workspace" &&
          (link.target_id === workspaceId || link.target_id === workspaceName)
        ) {
          await fs.rm(fullPath, { force: true });
          if (depth === 0) {
            removedFilenames.push(d.name);
          }
        }
      }
    }
    return removedFilenames;
  }

  async function cleanWorkspaceFromPermissions(
    workspaceName: string
  ): Promise<void> {
    const scopeKey = `workspaces/${workspaceName}`;
    let didMutate = false;
    await serialQueue.run(permissionsConfigPath, async () => {
      const nextApps = clonePermissionsConfig(permissionsConfig).apps;
      for (const [appName, rec] of Object.entries(nextApps)) {
        let recChanged = false;
        const nextDirs = rec.directories ? { ...rec.directories } : undefined;
        const nextDenied = rec.write_upgrade_denied
          ? { ...rec.write_upgrade_denied }
          : undefined;
        if (nextDirs && scopeKey in nextDirs) {
          delete nextDirs[scopeKey];
          recChanged = true;
        }
        if (nextDenied && scopeKey in nextDenied) {
          delete nextDenied[scopeKey];
          recChanged = true;
        }
        if (recChanged) {
          didMutate = true;
          nextApps[appName] = {
            ...rec,
            directories: nextDirs,
            write_upgrade_denied: nextDenied,
          };
        }
      }
      if (didMutate) {
        const normalized = normalizePermissionsConfig({ apps: nextApps });
        await atomicWriteTextFile(
          permissionsConfigPath,
          YAML.stringify(normalized)
        );
        permissionsConfig = normalized;
        permissionsCanonical = JSON.stringify(normalized);
      }
    });
    if (didMutate) {
      emitPermissionsChanged();
    }
  }

  async function seedInitialL2DesktopShortcutsInternal(
    locale: PreferenceData["locale"]
  ): Promise<void> {
    await ensureDesktopWorkspaceDir();
    const existingNames = await fs.readdir(desktopWorkspaceDir);
    const existingAppTargets = new Set<string>();
    for (const name of existingNames) {
      if (!name.toLowerCase().endsWith(".crablink")) continue;
      const link = await readCrablinkIfValid(
        path.join(desktopWorkspaceDir, name)
      );
      if (link?.kind === "app") {
        existingAppTargets.add(link.target_id);
      }
    }

    for (const appId of INITIAL_L2_SHORTCUT_APP_IDS) {
      if (existingAppTargets.has(appId)) continue;
      const baseLabel = sanitizeSingleEntryName(
        getLocalizedAppDisplayName(appId, locale)
      );
      const filename = `${baseLabel}.crablink`;
      const fileAbs = path.join(desktopWorkspaceDir, filename);
      if (await lstatExists(fileAbs)) continue;
      const payload: CrablinkData = {
        version: 1,
        kind: "app",
        target_id: appId,
        custom_named: false,
      };
      await atomicWriteTextFile(
        fileAbs,
        `${JSON.stringify(payload, null, 2)}\n`
      );
    }
  }

  async function ensureOnboardingGuideInternal(
    emitEvents: boolean
  ): Promise<{ path: string; restored: boolean }> {
    await ensureDesktopWorkspaceDir();
    const relPath = `workspaces/desktop/${ONBOARDING_GUIDE_FILENAME}`;
    const onboardingDest = path.join(
      desktopWorkspaceDir,
      ONBOARDING_GUIDE_FILENAME
    );
    if (await fileExists(onboardingDest)) {
      return { path: relPath, restored: false };
    }
    const onboardingSrc = path.join(
      assetsRoot,
      "onboarding-template",
      ONBOARDING_GUIDE_FILENAME
    );
    const guideText = (await fileExists(onboardingSrc))
      ? await fs.readFile(onboardingSrc, "utf8")
      : "# CrabUI 快速上手指南\n\n欢迎体验 CrabUI 同屏审阅与 Vibe 批注交互流程。\n";
    await atomicWriteTextFile(onboardingDest, guideText);
    if (emitEvents) {
      await emitDesktopChangedNow();
      for (const listener of fsListeners) {
        listener({ paths: ["workspaces/desktop"] });
      }
    }
    return { path: relPath, restored: true };
  }

  function startWatchers(): void {
    if (closed) return;

    // 原子 rename 会替换目标文件 inode，监听父目录 configsDir 才能稳定捕获外部原子覆盖与直接改写
    configsWatcher = chokidar.watch(configsDir, {
      ignoreInitial: true,
      depth: 0,
    });

    const onConfigFsEvent = (changedPath: string) => {
      if (migrating || closed) return;
      const base = path.basename(changedPath);
      if (base.startsWith(".") || base.endsWith(".tmp")) {
        return;
      }
      if (base === "preference.yaml") {
        scheduleExternalPreferenceReload();
      } else if (base === "workspaces.yaml") {
        scheduleExternalWorkspacesReload();
      } else if (base === "harnesses.yaml") {
        scheduleExternalHarnessesReload();
      } else if (base === "permissions.yaml") {
        scheduleExternalPermissionsReload();
      } else if (base === "recent.json") {
        scheduleExternalRecentReload();
      } else if (base === "desktop_layout.json") {
        scheduleFsAndDesktopNotify("workspaces/desktop", true);
      }
    };

    configsWatcher.on("add", onConfigFsEvent);
    configsWatcher.on("change", onConfigFsEvent);

    // 必须忽略私有 data/、运行期 console/ 及 dist/ 下除入口 index.html 外的海量静态子资源（如 cmaps/wasm），避免应用写日志死循环与初始化扫描阻塞热发现
    appsWatcher = chokidar.watch(appsDir, {
      ignoreInitial: true,
      depth: 3,
      ignored: (targetPath: string) => {
        const base = path.basename(targetPath);
        if (isIgnoredInternalFilename(base)) return true;
        const rel = path.relative(appsDir, path.resolve(targetPath));
        if (!rel || rel.startsWith("..")) return false;
        const segs = rel.split(path.sep);
        if (
          segs.length >= 2 &&
          (segs[1] === "data" || segs[1] === "console")
        ) {
          return true;
        }
        return (
          segs.length >= 3 && segs[1] === "dist" && segs[2] !== "index.html"
        );
      },
    });
    appsWatcher.on("add", scheduleAppsDirChanged);
    appsWatcher.on("change", scheduleAppsDirChanged);
    appsWatcher.on("unlink", scheduleAppsDirChanged);
    appsWatcher.on("addDir", scheduleAppsDirChanged);
    appsWatcher.on("unlinkDir", scheduleAppsDirChanged);
    appsWatcher.on("error", () => undefined);

    notificationsWatcher = chokidar.watch(notificationsDir, {
      ignoreInitial: true,
      depth: 0,
    });
    const onNotifFsEvent = (changedPath: string) => {
      if (migrating || closed) return;
      const base = path.basename(changedPath);
      if (base.startsWith(".") || !base.endsWith(".json")) return;
      scheduleExternalNotificationsReload();
    };
    notificationsWatcher.on("add", onNotifFsEvent);
    notificationsWatcher.on("change", onNotifFsEvent);
    notificationsWatcher.on("unlink", onNotifFsEvent);

    workspacesWatcher = chokidar.watch(workspacesDir, {
      ignoreInitial: true,
      depth: 4,
      ignored: (targetPath: string) =>
        isIgnoredInternalFilename(path.basename(targetPath)),
    });

    const onManagedWorkspaceFsEvent = (changedAbs: string) => {
      if (closed || migrating) return;
      const resolvedChanged = path.resolve(changedAbs);
      if (resolvedChanged === workspacesDir) return;
      if (isIgnoredInternalFilename(path.basename(resolvedChanged))) return;

      const relFromWorkspaces = path.relative(workspacesDir, resolvedChanged);
      if (!relFromWorkspaces || relFromWorkspaces.startsWith("..")) return;
      const parts = relFromWorkspaces.split(path.sep).filter(Boolean);
      if (parts.length === 0) return;
      const wsName = parts[0];
      if (!workspaces.some((w) => w.name === wsName)) return;

      const parentParts =
        parts.length <= 1 ? [wsName] : parts.slice(0, parts.length - 1);
      const relDir = `workspaces/${parentParts.join("/")}`;
      const isHiddenDesktopMeta =
        wsName === "desktop" &&
        (parts[1] === ".crabui" ||
          (parts.length === 2 && parts[1] === "CRABUI.md"));
      scheduleFsAndDesktopNotify(
        relDir,
        wsName === "desktop" && !isHiddenDesktopMeta
      );
    };

    workspacesWatcher.on("add", onManagedWorkspaceFsEvent);
    workspacesWatcher.on("change", onManagedWorkspaceFsEvent);
    workspacesWatcher.on("unlink", onManagedWorkspaceFsEvent);
    workspacesWatcher.on("addDir", onManagedWorkspaceFsEvent);
    workspacesWatcher.on("unlinkDir", (removedPath) => {
      if (closed || migrating) return;
      if (path.resolve(removedPath) === desktopWorkspaceDir) {
        void ensureDesktopWorkspaceDir().then(() => {
          scheduleFsAndDesktopNotify("workspaces/desktop", true);
        });
        return;
      }
      onManagedWorkspaceFsEvent(removedPath);
    });

    syncMountedWatchers();
  }

  async function stopWatchers(): Promise<void> {
    if (prefReloadTimer !== null) {
      clearTimeout(prefReloadTimer);
      prefReloadTimer = null;
    }
    if (wsReloadTimer !== null) {
      clearTimeout(wsReloadTimer);
      wsReloadTimer = null;
    }
    if (harnessReloadTimer !== null) {
      clearTimeout(harnessReloadTimer);
      harnessReloadTimer = null;
    }
    if (permReloadTimer !== null) {
      clearTimeout(permReloadTimer);
      permReloadTimer = null;
    }
    if (recentReloadTimer !== null) {
      clearTimeout(recentReloadTimer);
      recentReloadTimer = null;
    }
    if (appsReloadTimer !== null) {
      clearTimeout(appsReloadTimer);
      appsReloadTimer = null;
    }
    if (notifReloadTimer !== null) {
      clearTimeout(notifReloadTimer);
      notifReloadTimer = null;
    }
    if (fsNotifyTimer !== null) {
      clearTimeout(fsNotifyTimer);
      fsNotifyTimer = null;
    }
    pendingFsNotifyPaths.clear();
    pendingDesktopNotify = false;

    const closePromises: Promise<unknown>[] = [];
    if (configsWatcher) {
      closePromises.push(configsWatcher.close());
      configsWatcher = null;
    }
    if (workspacesWatcher) {
      closePromises.push(workspacesWatcher.close());
      workspacesWatcher = null;
    }
    if (notificationsWatcher) {
      closePromises.push(notificationsWatcher.close());
      notificationsWatcher = null;
    }
    if (appsWatcher) {
      closePromises.push(appsWatcher.close());
      appsWatcher = null;
    }
    for (const watcher of mountedWatchers.values()) {
      closePromises.push(watcher.close());
    }
    mountedWatchers.clear();
    await Promise.allSettled(closePromises);
  }

  async function performMigrateDataRootInternal(params: {
    targetDir: string;
    forceCrossDeviceCopy?: boolean;
    onBeforeMove?: () => Promise<void>;
    onProgress?: (
      event: DataRootMigrationProgressEvent
    ) => void | Promise<void>;
  }): Promise<DataRootMigrationResult> {
    if (migrating) {
      const err = new Error("A DATA_ROOT migration is already in progress");
      err.name = "InvalidArgs";
      throw err;
    }

    const validated = await validateDataRootMigrationTarget({
      rawTargetDir: params.targetDir,
      currentDataRoot: dataRoot,
      homedir: resolvedHomeAbs,
      workspaces,
    });

    const oldDataRoot = dataRoot;
    const newDataRoot = validated.targetAbs;

    migrating = true;
    migrationFencePromise = new Promise<void>((resolve) => {
      releaseMigrationFenceFn = resolve;
    });

    try {
      await params.onProgress?.({
        from_root: oldDataRoot,
        to_root: newDataRoot,
        stage: "quiescing",
        percent: 10,
      });

      for (const abortWaiter of Array.from(activePathWaiters)) {
        abortWaiter();
      }
      activePathWaiters.clear();

      await params.onBeforeMove?.();
      await stopWatchers();
      await serialQueue.flushAll();

      try {
        await executePluralDirsMigrationOnDisk({
          oldDataRoot,
          newDataRoot,
          homeAbs: resolvedHomeAbs,
          defaultDataRoot,
          forceCrossDeviceCopy: params.forceCrossDeviceCopy,
          onProgress: params.onProgress,
        });
      } catch (moveErr) {
        startWatchers();
        throw moveErr;
      }

      setActiveDataRootPaths(newDataRoot);

      await params.onProgress?.({
        from_root: oldDataRoot,
        to_root: newDataRoot,
        stage: "reloading",
        percent: 95,
      });

      await ensureDesktopWorkspaceDir();
      const loadedPref = await loadPreferenceFromDisk();
      if (loadedPref) {
        preference = loadedPref;
        preferenceCanonical = canonicalPreferenceJson(loadedPref);
      }
      workspaces = await loadWorkspacesFromDisk();
      workspacesCanonical = canonicalWorkspacesJson(workspaces);
      await syncAllWorkspacesCrabuiFilesOnDisk({
        dataRoot,
        appsDir,
        assetsRoot,
        workspaces,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
      });
      const loadedHarnesses = await loadHarnessesFromDisk();
      if (loadedHarnesses) {
        harnessesConfig = loadedHarnesses;
        harnessesCanonical = canonicalHarnessesJson(loadedHarnesses);
      }
      const loadedPerms = await loadPermissionsFromDisk();
      if (loadedPerms) {
        permissionsConfig = loadedPerms;
        permissionsCanonical = JSON.stringify(loadedPerms);
      }
      recentConfig = await loadRecentFromDisk();
      recentCanonical = JSON.stringify(recentConfig);
      await readAndSyncDesktopSnapshot();

      startWatchers();
    } finally {
      migrating = false;
      const release = releaseMigrationFenceFn;
      releaseMigrationFenceFn = null;
      migrationFencePromise = null;
      release?.();
    }

    const isEn = preference.locale === "en-US";
    const notification = await createNotificationOnDisk(
      notificationsDir,
      serialQueue,
      {
        sender_app_id: "settings",
        target_app_id: "settings",
        title: isEn ? "Data Root Migrated" : "CrabUI 数据目录已完成自动迁移",
        detail: isEn
          ? `All local CrabUI data has been migrated to ${newDataRoot}.`
          : `CrabUI 本地配置、托管工作区、应用与历史会话已迁移至 ${newDataRoot}。`,
        target: {
          params: {
            section: "storage",
          },
        },
      }
    );

    const storageOverview = await computeStorageOverviewOnDisk(dataRoot);

    await params.onProgress?.({
      from_root: oldDataRoot,
      to_root: newDataRoot,
      stage: "completed",
      percent: 100,
    });

    return {
      previousDataRoot: oldDataRoot,
      dataRoot,
      defaultDataRoot,
      notification,
      storageOverview,
    };
  }

  return {
    get dataRoot(): string {
      return dataRoot;
    },
    get defaultDataRoot(): string {
      return defaultDataRoot;
    },
    assetsRoot,

    isMigrating(): boolean {
      return migrating;
    },

    async waitForMigrationFence(signal?: AbortSignal): Promise<void> {
      await waitForMigrationFenceInternal(signal);
    },

    async getStorageOverview(): Promise<DataRootStorageOverview> {
      await waitForMigrationFenceInternal();
      return computeStorageOverviewOnDisk(dataRoot);
    },

    async migrateDataRoot(params): Promise<DataRootMigrationResult> {
      return performMigrateDataRootInternal(params);
    },

    async resetDataRoot(params): Promise<DataRootMigrationResult> {
      return performMigrateDataRootInternal({
        targetDir: defaultDataRoot,
        forceCrossDeviceCopy: params?.forceCrossDeviceCopy,
        onBeforeMove: params?.onBeforeMove,
        onProgress: params?.onProgress,
      });
    },

    async init(): Promise<void> {
      const pendingInstall = path.join(configsDir, ".installing");
      // Configs are created before the bundled apps. A failed copy must not look like a completed install.
      const isFirstBoot = await fileExists(pendingInstall) ||
        (!(await fileExists(desktopLayoutPath)) &&
          (!(await fileExists(preferencePath)) || !(await fileExists(workspacesConfigPath))));
      if (isFirstBoot) await atomicWriteTextFile(pendingInstall, "1");

      for (const dirName of L0_PLURAL_DIRS) {
        await fs.mkdir(path.join(dataRoot, dirName), { recursive: true });
      }
      await ensureDesktopWorkspaceDir();

      await seedFileFromTemplateOrDefault(
        preferencePath,
        path.join("configs-template", "preference.yaml"),
        YAML.stringify(PreferenceSchema.parse({}))
      );
      await seedFileFromTemplateOrDefault(
        workspacesConfigPath,
        path.join("configs-template", "workspaces.yaml"),
        YAML.stringify(DEFAULT_WORKSPACES_CONFIG)
      );
      await seedFileFromTemplateOrDefault(
        harnessesConfigPath,
        path.join("configs-template", "harnesses.yaml"),
        DEFAULT_HARNESSES_YAML
      );
      await seedFileFromTemplateOrDefault(
        permissionsConfigPath,
        path.join("configs-template", "permissions.yaml"),
        DEFAULT_PERMISSIONS_YAML
      );

      if (!(await fileExists(desktopLayoutPath))) {
        await atomicWriteTextFile(
          desktopLayoutPath,
          `${JSON.stringify(DesktopLayoutSchema.parse({}), null, 2)}\n`
        );
      }
      if (!(await fileExists(recentConfigPath))) {
        await atomicWriteTextFile(
          recentConfigPath,
          `${JSON.stringify(RecentConfigSchema.parse({}), null, 2)}\n`
        );
      }

      const initialPref = await loadPreferenceFromDisk();
      if (initialPref) {
        preference = initialPref;
        preferenceCanonical = canonicalPreferenceJson(initialPref);
      }

      await syncPreinstalledAppsOnDisk({ dataRoot, assetsRoot, isFirstBoot });
      if (isFirstBoot) {
        await seedInitialL2DesktopShortcutsInternal(preference.locale);
        await ensureOnboardingGuideInternal(false);
      }

      if (!preference.onboarding_completed) {
        await ensureOnboardingGuideInternal(false);
      }
      workspaces = await loadWorkspacesFromDisk();
      workspacesCanonical = canonicalWorkspacesJson(workspaces);
      await syncAllWorkspacesCrabuiFilesOnDisk({
        dataRoot,
        appsDir,
        assetsRoot,
        workspaces,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
      });
      const initialHarnesses = await loadHarnessesFromDisk();
      if (initialHarnesses) {
        harnessesConfig = initialHarnesses;
        harnessesCanonical = canonicalHarnessesJson(initialHarnesses);
      }
      const initialPermissions = await loadPermissionsFromDisk();
      if (initialPermissions) {
        permissionsConfig = initialPermissions;
        permissionsCanonical = JSON.stringify(initialPermissions);
      }
      recentConfig = await loadRecentFromDisk();
      recentCanonical = JSON.stringify(recentConfig);
      await readAndSyncDesktopSnapshot();
      if (isFirstBoot) await fs.rm(pendingInstall, { force: true });

      startWatchers();
    },

    getPreference(): PreferenceData {
      return {
        ...preference,
        default_vibe_apps: { ...preference.default_vibe_apps },
      };
    },

    async updatePreference(rawPatch: unknown): Promise<PreferenceData> {
      const patch: PreferencePatchData = PreferencePatchSchema.parse(rawPatch);
      if (patch.onboarding_completed === false) {
        await ensureOnboardingGuideInternal(true);
      }
      return serialQueue.run(preferencePath, async () => {
        const merged = PreferenceSchema.parse({
          ...preference,
          ...patch,
          default_vibe_apps: patch.default_vibe_apps
            ? { ...patch.default_vibe_apps }
            : { ...preference.default_vibe_apps },
        });
        await atomicWriteTextFile(preferencePath, YAML.stringify(merged));
        preference = merged;
        preferenceCanonical = canonicalPreferenceJson(merged);
        return {
          ...preference,
          default_vibe_apps: { ...preference.default_vibe_apps },
        };
      });
    },

    async ensureOnboardingGuideFile(): Promise<{
      path: string;
      restored: boolean;
    }> {
      return ensureOnboardingGuideInternal(true);
    },

    onPreferenceChanged(listener: (pref: PreferenceData) => void): () => void {
      prefListeners.add(listener);
      return () => {
        prefListeners.delete(listener);
      };
    },

    getWorkspaces(): WorkspaceEntryData[] {
      return workspaces.map((ws) => ({ ...ws }));
    },

    async createWorkspace(rawName: string): Promise<WorkspaceEntryData> {
      const cleanName = sanitizeWorkspaceFolderName(rawName);
      const created = await serialQueue.run(workspacesConfigPath, async () => {
        const lower = cleanName.toLowerCase();
        if (workspaces.some((w) => w.name.toLowerCase() === lower)) {
          const err = new Error(`Workspace already exists: ${cleanName}`);
          err.name = "WorkspaceAlreadyExists";
          throw err;
        }

        const wsDir = path.join(workspacesDir, cleanName);
        await fs.mkdir(wsDir, { recursive: true });

        const entry: WorkspaceEntryData = {
          id: `ws-${crypto.randomUUID().slice(0, 8)}`,
          name: cleanName,
          source: "crabui",
        };
        const nextList = [...workspaces, entry];
        await atomicWriteTextFile(
          workspacesConfigPath,
          YAML.stringify({ workspaces: nextList })
        );
        workspaces = nextList;
        workspacesCanonical = canonicalWorkspacesJson(nextList);
        return { ...entry };
      });
      await syncWorkspaceCrabuiFilesOnDisk({
        dataRoot,
        appsDir,
        assetsRoot,
        workspaces,
        workspaceIdOrName: created.id,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
      });
      emitWorkspacesChanged();
      return created;
    },

    async mountWorkspace(rawHostPath: string): Promise<WorkspaceEntryData> {
      if (typeof rawHostPath !== "string" || !rawHostPath.trim()) {
        const err = new Error("host_path must be a non-empty string");
        err.name = "InvalidArgs";
        throw err;
      }
      const home = effectiveHomedir ?? os.homedir();
      const expanded =
        rawHostPath === "~"
          ? home
          : rawHostPath.startsWith("~/")
            ? path.join(home, rawHostPath.slice(2))
            : rawHostPath;
      const resolvedHost = path.resolve(expanded);

      let stat;
      try {
        stat = await fs.stat(resolvedHost);
      } catch {
        const err = new Error(`Mount target does not exist: ${resolvedHost}`);
        err.name = "NotFound";
        throw err;
      }
      if (!stat.isDirectory()) {
        const err = new Error(
          `Mount target is not a directory: ${resolvedHost}`
        );
        err.name = "NotADirectory";
        throw err;
      }

      const mountable = await isMountableHostDirectory({
        candidatePath: resolvedHost,
        dataRoot,
        homedir: home,
      });
      if (!mountable) {
        throw new PathOutOfBoundsError(
          `Directory is forbidden from workspace mounting: ${resolvedHost}`
        );
      }

      const realTarget = await fs.realpath(resolvedHost);

      const mounted = await serialQueue.run(workspacesConfigPath, async () => {
        for (const existing of workspaces) {
          if (existing.source === "mounted" && existing.host_path) {
            try {
              const existingReal = await fs.realpath(existing.host_path);
              if (existingReal === realTarget) {
                return { ...existing };
              }
            } catch {
              if (path.resolve(existing.host_path) === resolvedHost) {
                return { ...existing };
              }
            }
          }
        }

        const baseFolderName = sanitizeWorkspaceFolderName(
          path.basename(resolvedHost)
        );
        const existingLower = new Set(
          workspaces.map((w) => w.name.toLowerCase())
        );

        let uniqueName = baseFolderName;
        if (existingLower.has(uniqueName.toLowerCase())) {
          let seq = 2;
          while (
            existingLower.has(`${baseFolderName}-${seq}`.toLowerCase())
          ) {
            seq++;
          }
          uniqueName = `${baseFolderName}-${seq}`;
        }

        const entry: WorkspaceEntryData = {
          id: `ws-${crypto.randomUUID().slice(0, 8)}`,
          name: uniqueName,
          source: "mounted",
          host_path: resolvedHost,
        };
        const nextList = [...workspaces, entry];
        await atomicWriteTextFile(
          workspacesConfigPath,
          YAML.stringify({ workspaces: nextList })
        );
        workspaces = nextList;
        workspacesCanonical = canonicalWorkspacesJson(nextList);
        await syncWorkspaceCrabuiFilesOnDisk({
          dataRoot,
          appsDir,
          assetsRoot,
          workspaces,
          workspaceIdOrName: entry.id,
          ensureDesktopDir: ensureDesktopWorkspaceDir,
          serialQueue,
        });
        syncMountedWatchers();
        return { ...entry };
      });

      await syncWorkspaceCrabuiFilesOnDisk({
        dataRoot,
        appsDir,
        assetsRoot,
        workspaces,
        workspaceIdOrName: mounted.id,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
      });
      emitWorkspacesChanged();
      return mounted;
    },

    async removeWorkspace(workspaceId: string): Promise<void> {
      const removed = await serialQueue.run(workspacesConfigPath, async () => {
        const target = workspaces.find((w) => w.id === workspaceId);
        if (!target) {
          const err = new Error(`Workspace not found: ${workspaceId}`);
          err.name = "NotFound";
          throw err;
        }
        if (
          target.locked ||
          target.id === "ws-desktop" ||
          target.name.toLowerCase() === "desktop"
        ) {
          const err = new Error("Locked desktop workspace cannot be removed");
          err.name = "Forbidden";
          throw err;
        }

        const nextList = workspaces.filter((w) => w.id !== workspaceId);
        await atomicWriteTextFile(
          workspacesConfigPath,
          YAML.stringify({ workspaces: nextList })
        );
        workspaces = nextList;
        workspacesCanonical = canonicalWorkspacesJson(nextList);
        syncMountedWatchers();
        return target;
      });

      if (removed.source === "crabui") {
        const managedAbs = path.join(workspacesDir, removed.name);
        try {
          const st = await fs.lstat(managedAbs);
          if (!st.isSymbolicLink()) {
            const realManaged = await fs.realpath(managedAbs);
            const realWsParent = await fs.realpath(workspacesDir);
            if (realManaged.startsWith(`${realWsParent}${path.sep}`)) {
              await fs.rm(managedAbs, { recursive: true, force: true });
            }
          }
        } catch {
          // already removed
        }
      }

      await cleanWorkspaceFromPermissions(removed.name);

      await ensureDesktopWorkspaceDir();
      const removedDesktopLinks = await removeWorkspaceShortcutsFromDir(
        desktopWorkspaceDir,
        removed.id,
        removed.name
      );
      for (const ws of workspaces) {
        if (ws.source === "crabui" && ws.name !== "desktop") {
          await removeWorkspaceShortcutsFromDir(
            path.join(workspacesDir, ws.name),
            removed.id,
            removed.name
          );
        }
      }

      if (removedDesktopLinks.length > 0) {
        await serialQueue.run(desktopLayoutPath, async () => {
          const curLayout = await loadDesktopLayoutFromDisk();
          for (const linkName of removedDesktopLinks) {
            delete curLayout[linkName];
          }
          await saveDesktopLayoutToDisk(curLayout);
        });
      }

      emitWorkspacesChanged();
      await emitDesktopChangedNow();
      for (const listener of fsListeners) {
        listener({ paths: ["workspaces/desktop"] });
      }
    },

    onWorkspacesChanged(
      listener: (nextWorkspaces: WorkspaceEntryData[]) => void
    ): () => void {
      wsListeners.add(listener);
      return () => {
        wsListeners.delete(listener);
      };
    },

    async listHostDirectories(segments?: string[], includeFiles?: boolean): Promise<HostFsListResult> {
      return listHostDirectories({
        segments,
        includeFiles,
        dataRoot,
        homedir: effectiveHomedir,
      });
    },

    async resolveDataPath(relPath: string): Promise<ResolvedDataPath> {
      return resolveDataPathInternal(relPath);
    },

    async listDirectory(relPath: string): Promise<DirectoryListingResult> {
      return listDirectoryInternal(relPath);
    },

    async statPath(relPath: string): Promise<FsEntryItem> {
      const resolved = await resolveDataPathInternal(relPath);
      if (!(await lstatExists(resolved.targetPath))) {
        const err = new Error(`Path does not exist: ${relPath}`);
        err.name = "NotFound";
        throw err;
      }
      return buildFsEntryItem({
        absPath: resolved.targetPath,
        relPath: resolved.normalizedRelPath,
        name: path.basename(resolved.targetPath),
        realRoot: resolved.realRoot,
      });
    },

    async readFileBytes(relPath: string): Promise<Buffer> {
      const resolved = await resolveDataPathInternal(relPath);
      const stat = await fs.stat(resolved.targetPath);
      if (!stat.isFile()) {
        const err = new Error(`Path is not a regular file: ${relPath}`);
        err.name = "NotAFile";
        throw err;
      }
      return fs.readFile(resolved.targetPath);
    },

    async writeFileBytes(
      relPath: string,
      data: Buffer | Uint8Array | string,
      writeOpts?: { forbidPermissionsConfig?: boolean }
    ): Promise<void> {
      const resolved = await resolveDataPathInternal(relPath);
      if (
        writeOpts?.forbidPermissionsConfig !== false &&
        resolved.normalizedRelPath === "configs/permissions.yaml"
      ) {
        throw new PermissionConfigProtectedError();
      }
      if (resolved.isScopeRoot) {
        throw new PathOutOfBoundsError(
          `Cannot overwrite scope root as file: ${relPath}`
        );
      }

      await serialQueue.run(resolved.targetPath, async () => {
        await fs.mkdir(path.dirname(resolved.targetPath), { recursive: true });
        const parentResolved = await resolveDataPathInternal(
          resolved.normalizedRelPath.split("/").slice(0, -1).join("/")
        );
        void parentResolved;
        if (typeof data === "string") {
          await atomicWriteTextFile(resolved.targetPath, data);
        } else {
          const dir = path.dirname(resolved.targetPath);
          const base = path.basename(resolved.targetPath);
          const tmp = path.join(
            dir,
            `.${base}.${process.pid}.${atomicTempSeq++}.tmp`
          );
          await fs.writeFile(tmp, data);
          await fs.rename(tmp, resolved.targetPath);
        }
      });

      const parentRel = resolved.normalizedRelPath
        .split("/")
        .slice(0, -1)
        .join("/");
      scheduleFsAndDesktopNotify(parentRel);
    },

    async createEntry(params): Promise<FsEntryItem> {
      const locale = params.locale ?? preference.locale;
      const parentResolved = await resolveDataPathInternal(params.parentPath);
      const parentStat = await fs.stat(parentResolved.targetPath);
      if (!parentStat.isDirectory()) {
        const err = new Error(
          `Parent path is not a directory: ${params.parentPath}`
        );
        err.name = "NotADirectory";
        throw err;
      }

      let finalName: string;
      if (params.name && params.name.trim()) {
        finalName = sanitizeSingleEntryName(params.name);
        if (await lstatExists(path.join(parentResolved.targetPath, finalName))) {
          const err = new Error(`Entry already exists: ${finalName}`);
          err.name = "AlreadyExists";
          throw err;
        }
      } else {
        let idx = 1;
        while (true) {
          const candidate = formatUntitledName(params.kind, idx, locale);
          if (
            !(await lstatExists(
              path.join(parentResolved.targetPath, candidate)
            ))
          ) {
            finalName = candidate;
            break;
          }
          idx++;
        }
      }

      const childRel = `${parentResolved.normalizedRelPath}/${finalName}`;
      const childResolved = await resolveDataPathInternal(childRel);

      if (params.kind === "folder") {
        await fs.mkdir(childResolved.targetPath, { recursive: false });
      } else {
        await atomicWriteTextFile(
          childResolved.targetPath,
          params.content ?? ""
        );
      }

      const built = await buildFsEntryItem({
        absPath: childResolved.targetPath,
        relPath: childResolved.normalizedRelPath,
        name: finalName,
        realRoot: childResolved.realRoot,
      });

      if (parentResolved.normalizedRelPath === "workspaces/desktop") {
        await serialQueue.run(desktopLayoutPath, async () => {
          const listing = await listDirectoryInternal("workspaces/desktop");
          const desktopEntries = filterDesktopCanvasEntries(listing.entries);
          const existing = await loadDesktopLayoutFromDisk();
          const packed = packDesktopLayout(
            desktopEntries.filter((e) => e.name !== finalName),
            existing
          );
          if (!isHiddenFromDesktopCanvas(finalName)) {
            const activeNames = new Set(Object.keys(packed));
            packed[finalName] = params.preferredGrid
              ? findNearestFreeGridCell(
                  packed,
                  activeNames,
                  params.preferredGrid.col,
                  params.preferredGrid.row
                )
              : packDesktopLayout(desktopEntries, packed)[finalName];
          }
          await saveDesktopLayoutToDisk(packed);
        });
        await emitDesktopChangedNow();
      }

      for (const listener of fsListeners) {
        listener({ paths: [parentResolved.normalizedRelPath] });
      }
      return built;
    },

    async renameEntry(params): Promise<FsEntryItem> {
      const srcResolved = await resolveDataPathInternal(params.path);
      if (srcResolved.isScopeRoot) {
        const err = new Error("Cannot rename workspace or scope root");
        err.name = "Forbidden";
        throw err;
      }
      if (!(await lstatExists(srcResolved.targetPath))) {
        const err = new Error(`Entry not found: ${params.path}`);
        err.name = "NotFound";
        throw err;
      }

      const oldName = path.basename(srcResolved.targetPath);
      const trimmedDraft = params.newName.trim();
      if (!trimmedDraft) {
        return buildFsEntryItem({
          absPath: srcResolved.targetPath,
          relPath: srcResolved.normalizedRelPath,
          name: oldName,
          realRoot: srcResolved.realRoot,
        });
      }

      const cleanDraft = sanitizeSingleEntryName(trimmedDraft);
      const isCrablink = oldName.toLowerCase().endsWith(".crablink");
      const finalNewName =
        isCrablink && !cleanDraft.toLowerCase().endsWith(".crablink")
          ? `${cleanDraft}.crablink`
          : cleanDraft;

      const parentParts = srcResolved.normalizedRelPath.split("/").slice(0, -1);
      const parentRel = parentParts.join("/");
      const destRel = `${parentRel}/${finalNewName}`;

      if (finalNewName === oldName) {
        return buildFsEntryItem({
          absPath: srcResolved.targetPath,
          relPath: srcResolved.normalizedRelPath,
          name: oldName,
          realRoot: srcResolved.realRoot,
        });
      }

      const destResolved = await resolveDataPathInternal(destRel);
      if (await lstatExists(destResolved.targetPath)) {
        const [srcStat, dstStat] = await Promise.all([
          fs.lstat(srcResolved.targetPath),
          fs.lstat(destResolved.targetPath),
        ]);
        if (srcStat.ino !== dstStat.ino) {
          const err = new Error(`Target name already exists: ${finalNewName}`);
          err.name = "AlreadyExists";
          throw err;
        }
      }

      await fs.rename(srcResolved.targetPath, destResolved.targetPath);

      if (isCrablink) {
        const link = await readCrablinkIfValid(destResolved.targetPath);
        if (link) {
          const updatedLink: CrablinkData = {
            ...link,
            custom_named: true,
          };
          await atomicWriteTextFile(
            destResolved.targetPath,
            `${JSON.stringify(updatedLink, null, 2)}\n`
          );
        }
      }

      if (parentRel === "workspaces/desktop") {
        await serialQueue.run(desktopLayoutPath, async () => {
          const layout = await loadDesktopLayoutFromDisk();
          if (layout[oldName]) {
            layout[finalNewName] = layout[oldName];
            delete layout[oldName];
            await saveDesktopLayoutToDisk(layout);
          }
        });
        await emitDesktopChangedNow();
      }

      await remapRecentPathPrefix(
        srcResolved.normalizedRelPath,
        destResolved.normalizedRelPath
      );

      for (const listener of fsListeners) {
        listener({ paths: [parentRel] });
      }

      return buildFsEntryItem({
        absPath: destResolved.targetPath,
        relPath: destResolved.normalizedRelPath,
        name: finalNewName,
        realRoot: destResolved.realRoot,
      });
    },

    async copyEntries(params): Promise<FsEntryItem[]> {
      const locale = params.locale ?? preference.locale;
      const targetDirResolved = await resolveDataPathInternal(params.targetDir);
      const targetDirStat = await fs.stat(targetDirResolved.targetPath);
      if (!targetDirStat.isDirectory()) {
        const err = new Error(
          `Target directory is not a folder: ${params.targetDir}`
        );
        err.name = "NotADirectory";
        throw err;
      }

      const createdEntries: FsEntryItem[] = [];
      const createdDesktopNames: string[] = [];

      for (const srcRel of params.sourcePaths) {
        const srcResolved = await resolveDataPathInternal(srcRel);
        if (!(await lstatExists(srcResolved.targetPath))) {
          const err = new Error(`Source entry not found: ${srcRel}`);
          err.name = "NotFound";
          throw err;
        }
        const origName = path.basename(srcResolved.targetPath);
        let destName = origName;
        let renamedCopy = false;

        if (
          await lstatExists(path.join(targetDirResolved.targetPath, destName))
        ) {
          renamedCopy = true;
          let attempt = 1;
          while (true) {
            const candidate = formatCopyFilename(origName, attempt, locale);
            if (
              !(await lstatExists(
                path.join(targetDirResolved.targetPath, candidate)
              ))
            ) {
              destName = candidate;
              break;
            }
            attempt++;
          }
        }

        const destRel = `${targetDirResolved.normalizedRelPath}/${destName}`;
        const destResolved = await resolveDataPathInternal(destRel);

        await safeCopyRecursive(
          srcResolved.targetPath,
          srcResolved.realRoot,
          destResolved.targetPath
        );

        if (renamedCopy && destName.toLowerCase().endsWith(".crablink")) {
          const link = await readCrablinkIfValid(destResolved.targetPath);
          if (link && !link.custom_named) {
            await atomicWriteTextFile(
              destResolved.targetPath,
              `${JSON.stringify({ ...link, custom_named: true }, null, 2)}\n`
            );
          }
        }

        const built = await buildFsEntryItem({
          absPath: destResolved.targetPath,
          relPath: destResolved.normalizedRelPath,
          name: destName,
          realRoot: destResolved.realRoot,
        });
        createdEntries.push(built);
        createdDesktopNames.push(destName);
      }

      if (
        targetDirResolved.normalizedRelPath === "workspaces/desktop" &&
        createdDesktopNames.length > 0
      ) {
        await serialQueue.run(desktopLayoutPath, async () => {
          const listing = await listDirectoryInternal("workspaces/desktop");
          const desktopEntries = filterDesktopCanvasEntries(listing.entries);
          const existing = await loadDesktopLayoutFromDisk();
          const visibleCreated = createdDesktopNames.filter(
            (n) => !isHiddenFromDesktopCanvas(n)
          );
          const newSet = new Set(visibleCreated);
          const packed = packDesktopLayout(
            desktopEntries.filter((e) => !newSet.has(e.name)),
            existing
          );
          if (params.preferredGrid) {
            const activeNames = new Set(Object.keys(packed));
            for (const name of visibleCreated) {
              const cell = findNearestFreeGridCell(
                packed,
                activeNames,
                params.preferredGrid.col,
                params.preferredGrid.row
              );
              packed[name] = cell;
              activeNames.add(name);
            }
          } else {
            Object.assign(packed, packDesktopLayout(desktopEntries, packed));
          }
          await saveDesktopLayoutToDisk(packed);
        });
        await emitDesktopChangedNow();
      }

      for (const listener of fsListeners) {
        listener({ paths: [targetDirResolved.normalizedRelPath] });
      }
      return createdEntries;
    },

    async moveEntries(params): Promise<FsEntryItem[]> {
      const locale = params.locale ?? preference.locale;
      const targetDirResolved = await resolveDataPathInternal(params.targetDir);
      const targetDirStat = await fs.stat(targetDirResolved.targetPath);
      if (!targetDirStat.isDirectory()) {
        const err = new Error(
          `Target directory is not a folder: ${params.targetDir}`
        );
        err.name = "NotADirectory";
        throw err;
      }

      const movedEntries: FsEntryItem[] = [];
      const affectedDirs = new Set<string>([
        targetDirResolved.normalizedRelPath,
      ]);
      const removedFromDesktop: string[] = [];
      const placedOnDesktop: string[] = [];

      for (const srcRel of params.sourcePaths) {
        const srcResolved = await resolveDataPathInternal(srcRel);
        if (srcResolved.isScopeRoot) {
          const err = new Error("Cannot move workspace root");
          err.name = "Forbidden";
          throw err;
        }
        if (!(await lstatExists(srcResolved.targetPath))) {
          const err = new Error(`Source entry not found: ${srcRel}`);
          err.name = "NotFound";
          throw err;
        }

        const srcParentRel = srcResolved.normalizedRelPath
          .split("/")
          .slice(0, -1)
          .join("/");
        affectedDirs.add(srcParentRel);
        const origName = path.basename(srcResolved.targetPath);

        if (srcParentRel === targetDirResolved.normalizedRelPath) {
          const sameEntry = await buildFsEntryItem({
            absPath: srcResolved.targetPath,
            relPath: srcResolved.normalizedRelPath,
            name: origName,
            realRoot: srcResolved.realRoot,
          });
          movedEntries.push(sameEntry);
          if (srcParentRel === "workspaces/desktop") {
            placedOnDesktop.push(origName);
          }
          continue;
        }

        let destName = origName;
        if (
          await lstatExists(path.join(targetDirResolved.targetPath, destName))
        ) {
          let attempt = 1;
          while (true) {
            const candidate = formatCopyFilename(origName, attempt, locale);
            if (
              !(await lstatExists(
                path.join(targetDirResolved.targetPath, candidate)
              ))
            ) {
              destName = candidate;
              break;
            }
            attempt++;
          }
        }

        const destRel = `${targetDirResolved.normalizedRelPath}/${destName}`;
        const destResolved = await resolveDataPathInternal(destRel);

        await movePathAcrossDevices(
          srcResolved.targetPath,
          srcResolved.realRoot,
          destResolved.targetPath
        );
        await remapRecentPathPrefix(
          srcResolved.normalizedRelPath,
          destResolved.normalizedRelPath
        );

        if (srcParentRel === "workspaces/desktop") {
          removedFromDesktop.push(origName);
        }
        if (targetDirResolved.normalizedRelPath === "workspaces/desktop") {
          placedOnDesktop.push(destName);
        }

        const built = await buildFsEntryItem({
          absPath: destResolved.targetPath,
          relPath: destResolved.normalizedRelPath,
          name: destName,
          realRoot: destResolved.realRoot,
        });
        movedEntries.push(built);
      }

      if (removedFromDesktop.length > 0 || placedOnDesktop.length > 0) {
        await serialQueue.run(desktopLayoutPath, async () => {
          const listing = await listDirectoryInternal("workspaces/desktop");
          const desktopEntries = filterDesktopCanvasEntries(listing.entries);
          const existing = await loadDesktopLayoutFromDisk();
          for (const oldName of removedFromDesktop) {
            delete existing[oldName];
          }
          const visiblePlaced = placedOnDesktop.filter(
            (n) => !isHiddenFromDesktopCanvas(n)
          );
          const placedSet = new Set(visiblePlaced);
          const packed = packDesktopLayout(
            desktopEntries.filter((e) => !placedSet.has(e.name)),
            existing
          );
          if (params.preferredGrid) {
            const activeNames = new Set(Object.keys(packed));
            for (const name of visiblePlaced) {
              const cell = findNearestFreeGridCell(
                packed,
                activeNames,
                params.preferredGrid.col,
                params.preferredGrid.row
              );
              packed[name] = cell;
              activeNames.add(name);
            }
          } else {
            Object.assign(packed, packDesktopLayout(desktopEntries, packed));
          }
          await saveDesktopLayoutToDisk(packed);
        });
        await emitDesktopChangedNow();
      }

      const dirList = Array.from(affectedDirs);
      for (const listener of fsListeners) {
        listener({ paths: dirList });
      }
      return movedEntries;
    },

    async deleteEntries(paths: string[]): Promise<string[]> {
      const deleted: string[] = [];
      const affectedDirs = new Set<string>();
      const removedDesktopNames: string[] = [];

      for (const rel of paths) {
        const resolved = await resolveDataPathInternal(rel);
        if (resolved.isScopeRoot) {
          const err = new Error("Cannot delete workspace or scope root");
          err.name = "Forbidden";
          throw err;
        }
        if (!(await lstatExists(resolved.targetPath))) {
          continue;
        }
        await fs.rm(resolved.targetPath, { recursive: true, force: true });
        deleted.push(resolved.normalizedRelPath);

        const parentRel = resolved.normalizedRelPath
          .split("/")
          .slice(0, -1)
          .join("/");
        affectedDirs.add(parentRel);
        if (parentRel === "workspaces/desktop") {
          removedDesktopNames.push(path.basename(resolved.targetPath));
        }
      }

      if (removedDesktopNames.length > 0) {
        await serialQueue.run(desktopLayoutPath, async () => {
          const layout = await loadDesktopLayoutFromDisk();
          for (const name of removedDesktopNames) {
            delete layout[name];
          }
          await saveDesktopLayoutToDisk(layout);
        });
        await emitDesktopChangedNow();
      }

      if (affectedDirs.size > 0) {
        const dirList = Array.from(affectedDirs);
        for (const listener of fsListeners) {
          listener({ paths: dirList });
        }
      }
      return deleted;
    },

    async getDesktopSnapshot(): Promise<DesktopSnapshot> {
      return readAndSyncDesktopSnapshot();
    },

    async updateDesktopGridPositions(
      positions: Record<string, DesktopGridCell>
    ): Promise<DesktopSnapshot> {
      await ensureDesktopWorkspaceDir();
      const listing = await listDirectoryInternal("workspaces/desktop");
      const desktopEntries = filterDesktopCanvasEntries(listing.entries);
      const snap = await serialQueue.run(desktopLayoutPath, async () => {
        const existing = await loadDesktopLayoutFromDisk();
        const merged: Record<string, DesktopGridCell> = { ...existing };
        for (const [name, cell] of Object.entries(positions)) {
          if (isHiddenFromDesktopCanvas(name)) continue;
          merged[name] = {
            col: Math.max(0, Math.round(cell.col)),
            row: Math.max(0, Math.round(cell.row)),
            pinned: cell.pinned ?? true,
          };
        }
        const packed = packDesktopLayout(desktopEntries, merged);
        await saveDesktopLayoutToDisk(packed);
        return {
          items: desktopEntries,
          layout: packed,
        };
      });
      for (const listener of desktopListeners) {
        listener(snap);
      }
      return snap;
    },

    async createDesktopShortcut(params): Promise<{
      entry: FsEntryItem;
      desktop: DesktopSnapshot;
    }> {
      const locale = params.locale ?? preference.locale;
      await ensureDesktopWorkspaceDir();

      let baseLabel: string;
      let resolvedTargetId: string;

      if (params.kind === "app") {
        resolvedTargetId = params.targetId.trim();
        if (!resolvedTargetId) {
          const err = new Error("target_id is required");
          err.name = "InvalidArgs";
          throw err;
        }
        let rawLabel = getLocalizedAppDisplayName(resolvedTargetId, locale);
        if (rawLabel === resolvedTargetId) {
          const manifestCandidate = path.join(
            dataRoot,
            "apps",
            resolvedTargetId,
            "manifest.yaml"
          );
          try {
            const rawYaml = await fs.readFile(manifestCandidate, "utf8");
            const parsed = AppManifestSchema.safeParse(YAML.parse(rawYaml));
            if (parsed.success) {
              rawLabel = parsed.data.title[locale] || rawLabel;
            }
          } catch {
            // fallback to appId
          }
        }
        baseLabel = sanitizeSingleEntryName(rawLabel);
      } else {
        const ws = workspaces.find(
          (w) => w.id === params.targetId || w.name === params.targetId
        );
        if (!ws) {
          const err = new Error(`Workspace not found: ${params.targetId}`);
          err.name = "NotFound";
          throw err;
        }
        if (ws.locked || ws.id === "ws-desktop") {
          const err = new Error(
            "Cannot create workspace shortcut to locked desktop"
          );
          err.name = "Forbidden";
          throw err;
        }
        resolvedTargetId = ws.id;
        baseLabel = sanitizeSingleEntryName(ws.name);
      }

      const existingDesktopNames = await fs.readdir(desktopWorkspaceDir);
      for (const candidateName of existingDesktopNames) {
        if (!candidateName.toLowerCase().endsWith(".crablink")) continue;
        const candidateAbs = path.join(desktopWorkspaceDir, candidateName);
        const existingLink = await readCrablinkIfValid(candidateAbs);
        if (
          existingLink?.kind === params.kind &&
          existingLink.target_id === resolvedTargetId
        ) {
          const existingResolved = await resolveDataPathInternal(
            `workspaces/desktop/${candidateName}`
          );
          const existingEntry = await buildFsEntryItem({
            absPath: existingResolved.targetPath,
            relPath: existingResolved.normalizedRelPath,
            name: candidateName,
            realRoot: existingResolved.realRoot,
          });
          const desktop = await readAndSyncDesktopSnapshot();
          return { entry: existingEntry, desktop };
        }
      }

      let filename = `${baseLabel}.crablink`;
      let customNamed = false;
      if (await lstatExists(path.join(desktopWorkspaceDir, filename))) {
        customNamed = true;
        let idx = 2;
        while (
          await lstatExists(
            path.join(desktopWorkspaceDir, `${baseLabel} (${idx}).crablink`)
          )
        ) {
          idx++;
        }
        filename = `${baseLabel} (${idx}).crablink`;
      }

      const payload: CrablinkData = {
        version: 1,
        kind: params.kind,
        target_id: resolvedTargetId,
        custom_named: customNamed,
      };
      const fileAbs = path.join(desktopWorkspaceDir, filename);
      await atomicWriteTextFile(
        fileAbs,
        `${JSON.stringify(payload, null, 2)}\n`
      );

      const desktopResolved = await resolveDataPathInternal(
        `workspaces/desktop/${filename}`
      );
      const entry = await buildFsEntryItem({
        absPath: desktopResolved.targetPath,
        relPath: desktopResolved.normalizedRelPath,
        name: filename,
        realRoot: desktopResolved.realRoot,
      });

      const desktop = await serialQueue.run(desktopLayoutPath, async () => {
        const listing = await listDirectoryInternal("workspaces/desktop");
        const desktopEntries = filterDesktopCanvasEntries(listing.entries);
        const existing = await loadDesktopLayoutFromDisk();
        const packed = packDesktopLayout(
          desktopEntries.filter((e) => e.name !== filename),
          existing
        );
        if (params.preferredGrid) {
          packed[filename] = findNearestFreeGridCell(
            packed,
            new Set(Object.keys(packed)),
            params.preferredGrid.col,
            params.preferredGrid.row
          );
        } else {
          Object.assign(packed, packDesktopLayout(desktopEntries, packed));
        }
        await saveDesktopLayoutToDisk(packed);
        return {
          items: desktopEntries,
          layout: packed,
        };
      });

      for (const listener of desktopListeners) {
        listener(desktop);
      }
      for (const listener of fsListeners) {
        listener({ paths: ["workspaces/desktop"] });
      }
      return { entry, desktop };
    },

    onDesktopChanged(listener: (desktop: DesktopSnapshot) => void): () => void {
      desktopListeners.add(listener);
      return () => {
        desktopListeners.delete(listener);
      };
    },

    onFsChanged(
      listener: (event: { paths: string[] }) => void
    ): () => void {
      fsListeners.add(listener);
      return () => {
        fsListeners.delete(listener);
      };
    },

    getHarnessesConfig(): HarnessesConfigData {
      return cloneHarnessesConfig(harnessesConfig);
    },

    async saveHarnessesConfig(rawNext: unknown): Promise<HarnessesConfigData> {
      const normalized = normalizeHarnessesConfig(
        HarnessesConfigSchema.parse(rawNext)
      );
      const saved = await serialQueue.run(harnessesConfigPath, async () => {
        await atomicWriteTextFile(
          harnessesConfigPath,
          YAML.stringify(normalized)
        );
        harnessesConfig = normalized;
        harnessesCanonical = canonicalHarnessesJson(normalized);
        return cloneHarnessesConfig(normalized);
      });
      emitHarnessesChanged();
      return saved;
    },

    async readBuiltinHarnessesTemplate(): Promise<HarnessesConfigData | null> {
      const tplPath = path.join(assetsRoot, "configs-template", "harnesses.yaml");
      if (!(await fileExists(tplPath))) return null;
      try {
        const raw = await fs.readFile(tplPath, "utf8");
        const parsed = HarnessesConfigSchema.safeParse(YAML.parse(raw));
        return parsed.success ? normalizeHarnessesConfig(parsed.data) : null;
      } catch {
        return null;
      }
    },

    onHarnessesChanged(
      listener: (harnesses: HarnessesConfigData) => void
    ): () => void {
      harnessListeners.add(listener);
      return () => {
        harnessListeners.delete(listener);
      };
    },

    async resolveHostPathToWorkspaceRelPath(hostAbsPath: string) {
      return resolveHostPathToWorkspaceRelPathOnDisk({
        dataRoot,
        workspaces,
        hostAbsPath,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        statPath: async (rel) => {
          const resolved = await resolveDataPathInternal(rel);
          if (!(await lstatExists(resolved.targetPath))) {
            throw new PathOutOfBoundsError(`Target path missing: ${rel}`);
          }
          return buildFsEntryItem({
            absPath: resolved.targetPath,
            relPath: resolved.normalizedRelPath,
            name: path.basename(resolved.targetPath),
            realRoot: resolved.realRoot,
          });
        },
      });
    },

    async ensureWorkspaceCrabuiMd(
      workspaceIdOrName: string,
      appCatalog?: AppCatalogEntry[]
    ) {
      const res = await syncWorkspaceCrabuiFilesOnDisk({
        dataRoot,
        appsDir,
        assetsRoot,
        workspaces,
        workspaceIdOrName,
        appCatalog,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
      });
      if (res.changed) {
        scheduleFsAndDesktopNotify(`workspaces/${res.workspace.name}`, false);
      }
      return res;
    },

    async syncAllWorkspacesCrabuiFiles(appCatalog?: AppCatalogEntry[]) {
      const res = await syncAllWorkspacesCrabuiFilesOnDisk({
        dataRoot,
        appsDir,
        assetsRoot,
        workspaces,
        appCatalog,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
      });
      for (const wsName of res.changedWorkspaceNames) {
        scheduleFsAndDesktopNotify(`workspaces/${wsName}`, false);
      }
      return res;
    },

    async loadAllSessions() {
      return loadAllSessionsOnDisk(sessionsDir, serialQueue);
    },

    async saveSessionMeta(meta: SessionMetaRecordData) {
      return saveSessionMetaOnDisk(sessionsDir, serialQueue, meta);
    },

    async appendSessionMessage(
      sessionId: string,
      message: SessionMessageRecordData
    ) {
      return appendSessionMessageOnDisk(
        sessionsDir,
        serialQueue,
        sessionId,
        message
      );
    },

    async upsertSessionMessage(
      sessionId: string,
      message: SessionMessageRecordData
    ) {
      return upsertSessionMessageOnDisk(
        sessionsDir,
        serialQueue,
        sessionId,
        message
      );
    },

    async deleteSessionRecord(sessionId: string) {
      return deleteSessionOnDisk(sessionsDir, serialQueue, sessionId);
    },

    async listNotifications() {
      return listNotificationsOnDisk(notificationsDir);
    },

    async createNotification(input) {
      const created = await createNotificationOnDisk(
        notificationsDir,
        serialQueue,
        input
      );
      await emitNotificationsChangedNow();
      return created;
    },

    async markNotificationRead(notificationId: string) {
      const updated = await markNotificationReadOnDisk(
        notificationsDir,
        serialQueue,
        notificationId
      );
      if (updated) {
        await emitNotificationsChangedNow();
      }
      return updated;
    },

    async dismissNotification(notificationId: string) {
      const removed = await dismissNotificationOnDisk(
        notificationsDir,
        serialQueue,
        notificationId
      );
      if (removed) {
        await emitNotificationsChangedNow();
      }
      return removed;
    },

    async clearAllNotifications() {
      await clearAllNotificationsOnDisk(notificationsDir, serialQueue);
      await emitNotificationsChangedNow();
    },

    onNotificationsChanged(
      listener: (notifications: SystemNotificationRecordData[]) => void
    ): () => void {
      notifListeners.add(listener);
      return () => {
        notifListeners.delete(listener);
      };
    },

    async appendToolAuditLog(params) {
      await waitForMigrationFenceInternal();
      return appendToolAuditLogOnDisk(logsDir, serialQueue, params);
    },

    getPermissionsConfig(): PermissionsConfigData {
      return clonePermissionsConfig(permissionsConfig);
    },

    async savePermissionsConfig(
      next: PermissionsConfigData
    ): Promise<PermissionsConfigData> {
      const normalized = normalizePermissionsConfig(
        PermissionsConfigSchema.parse(next)
      );
      const saved = await serialQueue.run(permissionsConfigPath, async () => {
        await atomicWriteTextFile(
          permissionsConfigPath,
          YAML.stringify(normalized)
        );
        permissionsConfig = normalized;
        permissionsCanonical = JSON.stringify(normalized);
        return clonePermissionsConfig(normalized);
      });
      emitPermissionsChanged();
      return saved;
    },

    onPermissionsChanged(
      listener: (permissions: PermissionsConfigData) => void
    ): () => void {
      permListeners.add(listener);
      return () => {
        permListeners.delete(listener);
      };
    },

    async listRecentRecords(appId?: string): Promise<RecentRecordItem[]> {
      const all = await emitRecentChangedNow();
      return appId ? all.filter((r) => r.app_id === appId) : all;
    },

    async recordRecentOpen(
      appId: string,
      relPath: string
    ): Promise<RecentRecordItem[]> {
      const resolved = await resolveDataPathInternal(relPath);
      const st = await fs.stat(resolved.targetPath);
      if (!st.isFile()) {
        return this.listRecentRecords();
      }
      const nowIso = new Date().toISOString();
      await serialQueue.run(recentConfigPath, async () => {
        const filtered = recentConfig.items.filter(
          (item) =>
            !(
              item.app_id === appId &&
              item.path === resolved.normalizedRelPath
            )
        );
        const perAppCounts: Record<string, number> = { [appId]: 1 };
        const trimmed: RecentConfigData["items"] = [
          {
            app_id: appId,
            path: resolved.normalizedRelPath,
            opened_at: nowIso,
          },
        ];
        for (const item of filtered) {
          const count = perAppCounts[item.app_id] ?? 0;
          if (count >= 20) continue;
          perAppCounts[item.app_id] = count + 1;
          trimmed.push(item);
        }
        await saveRecentToDisk({ items: trimmed });
      });
      return emitRecentChangedNow();
    },

    onRecentChanged(
      listener: (records: RecentRecordItem[]) => void
    ): () => void {
      recentListeners.add(listener);
      return () => {
        recentListeners.delete(listener);
      };
    },

    async scanAppCatalog(): Promise<AppCatalogEntry[]> {
      return scanAppCatalogOnDisk({ dataRoot, assetsRoot });
    },

    async readAppDistFile(
      appId: string,
      relPath: string
    ): Promise<{ content: Buffer; mtimeMs: number } | null> {
      if (!isValidCrabAppId(appId)) return null;
      const distRoot = path.join(appsDir, appId, "dist");
      return readStaticFileWithinRoot(distRoot, relPath);
    },

    async readAppIconSvg(
      appId: string,
      theme: "light" | "dark"
    ): Promise<Buffer | null> {
      return readAppIconSvgOnDisk({
        dataRoot,
        assetsRoot,
        appId,
        theme,
      });
    },

    async readBundledSdkJs(): Promise<Buffer | null> {
      return readBundledSdkJsOnDisk({ assetsRoot });
    },

    async createAppConsoleFile(
      appId: string,
      runId: string
    ): Promise<string | null> {
      await waitForMigrationFenceInternal();
      return createAppConsoleFileOnDisk({ dataRoot, appId, runId });
    },

    async appendAppConsoleLines(
      appId: string,
      filename: string,
      linesText: string
    ): Promise<void> {
      await waitForMigrationFenceInternal();
      return appendAppConsoleLinesOnDisk({
        dataRoot,
        appId,
        filename,
        linesText,
        serialQueue,
      });
    },

    async uninstallApp(appId: string): Promise<{ removed: boolean }> {
      const res = await uninstallAppDirAndShortcutsOnDisk({
        dataRoot,
        workspaces,
        appId,
        loadDesktopLayout: loadDesktopLayoutFromDisk,
        saveDesktopLayout: saveDesktopLayoutToDisk,
        desktopLayoutPath,
        serialQueue,
      });

      let permMutated = false;
      await serialQueue.run(permissionsConfigPath, async () => {
        if (appId in permissionsConfig.apps) {
          const nextApps = clonePermissionsConfig(permissionsConfig).apps;
          delete nextApps[appId];
          const normalized = normalizePermissionsConfig({ apps: nextApps });
          await atomicWriteTextFile(
            permissionsConfigPath,
            YAML.stringify(normalized)
          );
          permissionsConfig = normalized;
          permissionsCanonical = JSON.stringify(normalized);
          permMutated = true;
        }
      });
      if (permMutated) {
        emitPermissionsChanged();
      }

      if (appId in preference.default_vibe_apps) {
        await serialQueue.run(preferencePath, async () => {
          const nextVibeApps = { ...preference.default_vibe_apps };
          delete nextVibeApps[appId];
          const merged = PreferenceSchema.parse({
            ...preference,
            default_vibe_apps: nextVibeApps,
          });
          await atomicWriteTextFile(preferencePath, YAML.stringify(merged));
          preference = merged;
          preferenceCanonical = canonicalPreferenceJson(merged);
        });
        for (const listener of prefListeners) {
          listener(this.getPreference());
        }
      }

      let recentMutated = false;
      await serialQueue.run(recentConfigPath, async () => {
        const remaining = recentConfig.items.filter((i) => i.app_id !== appId);
        if (remaining.length !== recentConfig.items.length) {
          recentMutated = true;
          await saveRecentToDisk({ items: remaining });
        }
      });
      if (recentMutated) {
        await emitRecentChangedNow();
      }

      await emitDesktopChangedNow();
      for (const listener of fsListeners) {
        listener({ paths: ["workspaces/desktop"] });
      }
      scheduleAppsDirChanged();
      return res;
    },

    async reinstallOfficialApp(appId: string): Promise<void> {
      const { desktopDefaultAccess } = await reinstallPreinstalledAppOnDisk({
        dataRoot,
        assetsRoot,
        appId,
      });

      await serialQueue.run(permissionsConfigPath, async () => {
        const nextApps = clonePermissionsConfig(permissionsConfig).apps;
        const cur = nextApps[appId] ?? {};
        nextApps[appId] = {
          ...cur,
          directories: {
            ...(cur.directories ?? {}),
            "workspaces/desktop": desktopDefaultAccess,
          },
        };
        const normalized = normalizePermissionsConfig({ apps: nextApps });
        await atomicWriteTextFile(
          permissionsConfigPath,
          YAML.stringify(normalized)
        );
        permissionsConfig = normalized;
        permissionsCanonical = JSON.stringify(normalized);
      });
      emitPermissionsChanged();
      scheduleAppsDirChanged();
    },

    onAppsDirChanged(listener: () => void): () => void {
      appsDirListeners.add(listener);
      return () => {
        appsDirListeners.delete(listener);
      };
    },

    async prepareStreamTarget(relPath: string, subRelPath?: string) {
      await waitForMigrationFenceInternal();
      const resolvedRoot = await resolveDataPathInternal(relPath);
      return prepareStreamTargetOnDisk({ resolvedRoot, subRelPath });
    },

    async openFileReadStream(relPath: string) {
      await waitForMigrationFenceInternal();
      const resolved = await resolveDataPathInternal(relPath);
      return openFileReadStreamOnDisk(resolved);
    },

    async writeFileFromStream(params) {
      await waitForMigrationFenceInternal(params.signal);
      if (params.ensure_app_private_dir) {
        await fs.mkdir(
          path.join(appsDir, params.ensure_app_private_dir, "data"),
          { recursive: true }
        );
      }
      const res = await writeFileFromStreamOnDisk({
        dataRoot,
        workspaces,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
        relPath: params.path,
        stream: params.stream,
        overwrite: params.overwrite,
        createParents: params.create_parents,
        signal: params.signal,
      });
      const parentRel = res.path.split("/").slice(0, -1).join("/");
      if (parentRel.startsWith("workspaces/")) {
        scheduleFsAndDesktopNotify(parentRel);
      }
      const pathSegs = res.path.split("/");
      if (
        pathSegs[0] === "apps" &&
        pathSegs.length >= 3 &&
        pathSegs[2] !== "data" &&
        pathSegs[2] !== "console"
      ) {
        scheduleAppsDirChanged();
      }
      return res;
    },

    async recordInterceptedExternalUrl(logFilePath, entry) {
      await recordInterceptedExternalUrlOnDisk(logFilePath, entry);
    },

    async toolStatPath(relPath: string) {
      const resolved = await resolveDataPathInternal(relPath);
      return toolStatPathOnDisk(resolved);
    },

    async toolListDirectory(params) {
      const resolved = await resolveDataPathInternal(params.path);
      return toolListDirectoryOnDisk({
        resolved,
        recursive: params.recursive,
        maxResults: params.max_results,
      });
    },

    async toolReadFile(params) {
      const resolved = await resolveDataPathInternal(params.path);
      return toolReadFileOnDisk({
        resolved,
        encoding: params.encoding,
        offsetBytes: params.offset_bytes,
        limitBytes: params.limit_bytes,
      });
    },

    async toolGlob(params) {
      const resolved = await resolveDataPathInternal(params.path);
      return toolGlobOnDisk({
        resolved,
        pattern: params.pattern,
        maxResults: params.max_results,
      });
    },

    async toolGrep(params) {
      const resolved = await resolveDataPathInternal(params.path);
      return toolGrepOnDisk({
        resolved,
        pattern: params.pattern,
        fixedStrings: params.fixed_strings,
        glob: params.glob,
        caseInsensitive: params.case_insensitive,
        maxResults: params.max_results,
      });
    },

    async toolWaitPathChange(params) {
      await waitForMigrationFenceInternal(params.signal);
      const resolved = await resolveDataPathInternal(params.path);
      return toolWaitPathChangeOnDisk({
        resolved,
        recursive: params.recursive,
        timeoutMs: params.timeoutMs,
        signal: params.signal,
        registerWaiter: (abortFn) => {
          activePathWaiters.add(abortFn);
          return () => {
            activePathWaiters.delete(abortFn);
          };
        },
      });
    },

    async toolWriteFile(params) {
      await waitForMigrationFenceInternal();
      if (params.ensure_app_private_dir) {
        await fs.mkdir(
          path.join(appsDir, params.ensure_app_private_dir, "data"),
          { recursive: true }
        );
      }
      const res = await toolWriteFileOnDisk({
        dataRoot,
        workspaces,
        ensureDesktopDir: ensureDesktopWorkspaceDir,
        serialQueue,
        relPath: params.path,
        content: params.content,
        encoding: params.encoding,
        append: params.append,
        createParents: params.create_parents,
      });
      const parentRel = res.path.split("/").slice(0, -1).join("/");
      if (parentRel.startsWith("workspaces/")) {
        scheduleFsAndDesktopNotify(parentRel);
      }
      const pathSegs = res.path.split("/");
      if (
        pathSegs[0] === "apps" &&
        pathSegs.length >= 3 &&
        pathSegs[2] !== "data" &&
        pathSegs[2] !== "console"
      ) {
        scheduleAppsDirChanged();
      }
      return res;
    },

    async toolCreateDirectory(params) {
      await waitForMigrationFenceInternal();
      const resolved = await resolveDataPathInternal(params.path);
      const res = await toolCreateDirectoryOnDisk({
        resolved,
        createParents: params.create_parents,
      });
      const parentRel = res.path.split("/").slice(0, -1).join("/");
      if (parentRel.startsWith("workspaces/")) {
        scheduleFsAndDesktopNotify(parentRel);
      }
      const pathSegs = res.path.split("/");
      if (
        pathSegs[0] === "apps" &&
        pathSegs.length >= 3 &&
        pathSegs[2] !== "data" &&
        pathSegs[2] !== "console"
      ) {
        scheduleAppsDirChanged();
      }
      return res;
    },

    async toolMovePath(params) {
      await waitForMigrationFenceInternal();
      const fromResolved = await resolveDataPathInternal(params.from);
      const toResolved = await resolveDataPathInternal(params.to);
      const res = await toolMovePathOnDisk({
        fromResolved,
        toResolved,
        overwrite: params.overwrite,
        createParents: params.create_parents,
      });
      await remapRecentPathPrefix(res.from, res.to);
      const fromParent = res.from.split("/").slice(0, -1).join("/");
      const toParent = res.to.split("/").slice(0, -1).join("/");
      if (fromParent.startsWith("workspaces/")) {
        scheduleFsAndDesktopNotify(fromParent);
      }
      if (toParent.startsWith("workspaces/") && toParent !== fromParent) {
        scheduleFsAndDesktopNotify(toParent);
      }
      return res;
    },

    async toolCopyPath(params) {
      await waitForMigrationFenceInternal();
      const fromResolved = await resolveDataPathInternal(params.from);
      const toResolved = await resolveDataPathInternal(params.to);
      const res = await toolCopyPathOnDisk({
        fromResolved,
        toResolved,
        recursive: params.recursive,
        overwrite: params.overwrite,
        createParents: params.create_parents,
      });
      const toParent = res.to.split("/").slice(0, -1).join("/");
      if (toParent.startsWith("workspaces/")) {
        scheduleFsAndDesktopNotify(toParent);
      }
      return res;
    },

    async toolDeletePath(params) {
      await waitForMigrationFenceInternal();
      const resolved = await resolveDataPathInternal(params.path);
      const res = await toolDeletePathOnDisk({
        resolved,
        recursive: params.recursive,
        ignoreMissing: params.ignore_missing,
      });
      if (res.deleted) {
        await emitRecentChangedNow();
        const parentRel = res.path.split("/").slice(0, -1).join("/");
        if (parentRel.startsWith("workspaces/")) {
          scheduleFsAndDesktopNotify(parentRel);
        }
      }
      return res;
    },

    async listInstalledAppIds(): Promise<string[]> {
      try {
        const entries = await fs.readdir(appsDir, { withFileTypes: true });
        const result: string[] = [];
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const parsed = await parseValidAppPackageDir(
            path.join(appsDir, entry.name),
            entry.name
          );
          if (parsed) {
            result.push(entry.name);
          }
        }
        return result.sort();
      } catch {
        return [];
      }
    },

    async readUpdateCheckCache(): Promise<UpdateCheckCacheData> {
      const targetPath = updateCheckCachePath;
      return serialQueue.run(targetPath, async () => {
        try {
          const raw = await fs.readFile(targetPath, "utf8");
          const parsed = UpdateCheckCacheSchema.safeParse(JSON.parse(raw));
          return parsed.success ? parsed.data : {};
        } catch {
          return {};
        }
      });
    },

    async writeUpdateCheckCache(cache: UpdateCheckCacheData): Promise<void> {
      if (closed || migrating) return;
      const validated = UpdateCheckCacheSchema.parse(cache);
      const targetPath = updateCheckCachePath;
      await serialQueue.run(targetPath, async () => {
        if (closed || migrating) return;
        await atomicWriteTextFile(
          targetPath,
          `${JSON.stringify(validated, null, 2)}\n`
        );
      });
    },

    async close(): Promise<void> {
      closed = true;
      for (const abortWaiter of Array.from(activePathWaiters)) {
        abortWaiter();
      }
      activePathWaiters.clear();
      await stopWatchers();
      await serialQueue.flushAll();
    },
  };
}
