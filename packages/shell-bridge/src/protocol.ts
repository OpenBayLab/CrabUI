export type BridgeDirection = "l2ToL1" | "l1ToL2";

export interface BridgeRequestFrame {
  jsonrpc: "2.0";
  id: string;
  dir: BridgeDirection;
  method: string;
  params?: unknown;
}

export interface BridgeErrorPayload {
  code: string;
  message: string;
  data?: unknown;
}

export interface BridgeResponseFrame {
  jsonrpc: "2.0";
  id: string;
  ok: boolean;
  result?: unknown;
  error?: BridgeErrorPayload;
}

export type BridgeFrame = BridgeRequestFrame | BridgeResponseFrame;

export type PreferenceTheme = "light" | "dark";
export type PreferenceLocale = "zh-CN" | "en-US";
export type PreferenceUiScale = 90 | 100 | 110 | 125 | 150;
export type PreferenceWallpaperId =
  | "00-starry-cosmos"
  | "01-ceramic-flow"
  | "02-mist-ridges"
  | "03-squircle-prism"
  | "04-coral-dunes"
  | "05-aurora-silk";
export type PreferenceFontPresetId =
  | "modern-sans"
  | "warm-rounded"
  | "humanist-serif"
  | "classic-xiaowei"
  | "wenkai-calligraphy"
  | "engineer-mono";

export interface PreferenceConfig {
  theme: PreferenceTheme;
  wallpaper_id: PreferenceWallpaperId;
  locale: PreferenceLocale;
  font_preset_id: PreferenceFontPresetId;
  ui_scale: PreferenceUiScale;
  volume: number;
  default_vibe_apps: Record<string, boolean>;
  onboarding_completed: boolean;
}

export type PreferencePatch = Partial<PreferenceConfig>;

export interface WorkspaceSummary {
  id: string;
  name: string;
  source: "crabui" | "mounted";
  locked?: boolean;
  host_path?: string;
}

export type FsVisualKind =
  | "shortcut"
  | "folder"
  | "image"
  | "video"
  | "audio"
  | "code"
  | "doc"
  | "word"
  | "pdf"
  | "slide"
  | "sheet"
  | "canvas"
  | "model3d"
  | "html";

export interface CrablinkData {
  version: 1;
  kind: "app" | "workspace";
  target_id: string;
  custom_named?: boolean;
}

export interface DesktopGridCell {
  col: number;
  row: number;
  pinned?: boolean;
}

export interface FsEntryItem {
  name: string;
  displayName: string;
  relPath: string;
  hostPath: string;
  isDirectory: boolean;
  visualKind: FsVisualKind;
  sizeBytes: number;
  childCount?: number;
  mtimeMs: number;
  updatedAtIso: string;
  crablink?: CrablinkData;
}

export interface DesktopSnapshot {
  items: FsEntryItem[];
  layout: Record<string, DesktopGridCell>;
}

export interface DirectoryListingResult {
  path: string;
  hostPath: string;
  entries: FsEntryItem[];
}

export interface HostFsLocation {
  id: string;
  kind: "home" | "projects" | "desktop" | "documents" | "downloads" | "root";
  name: string;
  segments: string[];
  hostPath: string;
}

export interface HostFsDirEntry {
  isFile?: boolean;
  name: string;
  segments: string[];
  hostPath: string;
  hasSubdirectories: boolean;
  subDirCount: number;
  mountable: boolean;
}

export interface HostFsListResult {
  segments: string[];
  hostPath: string;
  mountable: boolean;
  entries: HostFsDirEntry[];
  locations: HostFsLocation[];
}

export interface HostTransfer {
  id: string;
  direction: "import" | "export";
  hostSegments: string[];
  workspaceDir: string;
  names: string[];
}

export interface HostTransferProgress {
  id: string;
  completed: number;
  total: number;
  bytes: number;
  current: string;
}

export type HarnessCliActionKey =
  | "listModels"
  | "selectModel"
  | "setReasoningEffort"
  | "listSessions"
  | "createSession"
  | "resumeSession"
  | "renameSession"
  | "deleteSession"
  | "sendFirstMessage"
  | "sendMessage"
  | "stopExecution";

export type HarnessCliMappings = Record<HarnessCliActionKey, string>;

export interface HarnessSlashCommand {
  id: string;
  command: string;
  label: string;
  description: string;
}

export interface HarnessModelOption {
  id: string;
  label: string;
  vendor: string;
  efforts?: string[];
}

export interface HarnessConfigItem {
  id: string;
  name: string;
  vendor: string;
  binary: string;
  website?: string;
  description: string;
  enabled: boolean;
  is_custom: boolean;
  models: HarnessModelOption[];
  cli_mappings: HarnessCliMappings;
  slash_commands: HarnessSlashCommand[];
}

export interface HarnessesConfig {
  default_harness_id: string;
  items: HarnessConfigItem[];
}

export type StandardReasoningEffortId =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type ReasoningEffortLevel =
  | StandardReasoningEffortId
  | (string & {});

export interface ChatPathAttachment {
  id: string;
  kind: "file" | "folder";
  name: string;
  path: string;
}

export interface AttachedWindowContext {
  app_id: string;
  app_name: string;
  path?: string;
  active?: boolean;
}

export type KnownVibeTargetKind =
  | "text"
  | "pdf-text"
  | "image-region"
  | "dom-element"
  | "doc-block"
  | "slide-element"
  | "sheet-cell"
  | "canvas-node"
  | "mesh-part"
  | "rig-joint"
  | "anim-range"
  | "video-frame"
  | "video-range"
  | "audio-range";

export type VibeTargetKind = KnownVibeTargetKind | (string & {});

export interface VibeAnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VibeOpenCommentPopupPayload {
  window_id: string;
  app_id: string;
  kind: VibeTargetKind;
  source_path?: string;
  target_summary: string;
  anchor_rect: VibeAnchorRect;
  metadata?: Record<string, unknown>;
}

export interface VibeCloseCommentPopupPayload {
  window_id: string;
  app_id: string;
}

export interface VibeCommentItem {
  id: string;
  kind: VibeTargetKind;
  source_path?: string;
  source_label: string;
  target_summary: string;
  comment: string;
  metadata?: Record<string, unknown>;
}

export interface MessageArtifact {
  path: string;
  dir_path: string;
  name: string;
  dir_label: string;
  kind: FsVisualKind;
}

export interface ExecutionEvent {
  kind: "running" | "thinking" | "tool" | "tool_done" | "writing" | "completed" | "aborted" | "failed";
  elapsed_ms: number;
  text?: string;
}

export interface QueuedMessage {
  id: string;
  content: string;
  model_id?: string;
  reasoning_effort?: ReasoningEffortLevel;
  attached_windows?: AttachedWindowContext[];
  path_attachments?: ChatPathAttachment[];
  vibe_comments?: VibeCommentItem[];
}

export type QueueAction = "sendNow" | "remove" | "resume" | "continue";

export type TurnFailure = "harness" | "launch" | "native_session" | "output_limit" | "exit" | "incomplete" | "empty" | "storage";

export interface SessionMessageRecord {
  request_id?: string;
  duration_ms?: number;
  failure_code?: TurnFailure;
  model_id?: string;
  reasoning_effort?: ReasoningEffortLevel;
  turn_id?: string;
  progress?: ExecutionEvent;
  id: string;
  role: "user" | "agent";
  timestamp: string;
  content: string;
  harness_name?: string;
  meta_badge?: string;
  path_attachments?: ChatPathAttachment[];
  vibe_comments?: VibeCommentItem[];
  artifacts?: MessageArtifact[];
  aborted?: boolean;
  failure?: string;
}

export interface SessionMetaRecord {
  id: string;
  title: string;
  workspace_id: string;
  harness_id: string;
  external_session_id: string;
  created_at: string;
  updated_at: string;
}

export interface ChatSessionRecord extends SessionMetaRecord {
  queue?: QueuedMessage[];
  queue_paused?: boolean;
  queue_error?: boolean;
  messages: SessionMessageRecord[];
  running?: boolean;
}

export interface WindowTarget {
  path?: string;
  params?: Record<string, unknown>;
}

export interface AppToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface AppHelpItem {
  title: string;
  body: string;
}

export interface AppVibeTips {
  idle: string;
  active: string;
}

export interface AppVibeConfig {
  supported: boolean;
  tips?: {
    "zh-CN"?: AppVibeTips;
    "en-US"?: AppVibeTips;
  };
}

export interface AppCatalogEntry {
  app_id: string;
  is_official: boolean;
  installed: boolean;
  can_reinstall: boolean;
  installed_at_ms?: number;
  version: string;
  title: {
    "zh-CN": string;
    "en-US": string;
  };
  description: {
    "zh-CN": string;
    "en-US": string;
  };
  attachable: boolean;
  multi_window: boolean;
  file_extensions: string[];
  vibe?: AppVibeConfig;
  help?: {
    "zh-CN": AppHelpItem[];
    "en-US": AppHelpItem[];
  };
  tools: AppToolDefinition[];
}

export type PersistedDirectoryAccess = "denied" | "read" | "read_write";
export type PersistedBinaryAccess = "denied" | "allowed";
export type PermissionDecision = "deny" | "allow_once" | "always_allow";

export interface AppPermissionEntry {
  directories?: Record<string, PersistedDirectoryAccess>;
  write_upgrade_denied?: Record<string, true>;
  network?: PersistedBinaryAccess;
  notification?: PersistedBinaryAccess;
}

export interface PermissionsConfig {
  apps: Record<string, AppPermissionEntry>;
}

export interface PermissionPromptPayload {
  request_id: string;
  window_id: string;
  app_id: string;
  category: "directory" | "network" | "notification";
  scope_key: string;
  required_access: "read" | "read_write" | "allowed";
}

export interface PermissionBlockedEvent {
  app_id: string;
  window_id?: string;
  category: "directory" | "network" | "notification";
  scope_key: string;
  required_access: "read" | "read_write" | "allowed";
}

export interface RecentRecordItem {
  id: string;
  app_id: string;
  path: string;
  name: string;
  dir_label: string;
  visual_kind: FsVisualKind;
  opened_at: string;
}

export type AppWindowLocation = "desktop" | "agent_right" | "headless";

export interface RunningWindowInfo {
  window_id: string;
  app_id: string;
  title: string;
  location: AppWindowLocation;
  target: WindowTarget | null;
  tools_ready: boolean;
  close_guard?: boolean;
}

export interface NotificationSource {
  harness_id: string;
  session_id: string;
}

export interface SystemNotificationRecord {
  id: string;
  sender_app_id: string;
  source?: NotificationSource;
  target_app_id?: string;
  title: string;
  detail: string;
  timestamp: string;
  read: boolean;
  target?: WindowTarget;
}

export type L0PluralDirName =
  | "configs"
  | "workspaces"
  | "apps"
  | "sessions"
  | "notifications"
  | "logs";

export interface L0SubdirStorageItem {
  dir: L0PluralDirName;
  size_bytes: number;
  file_count: number;
}

export interface DataRootStorageOverview {
  total_bytes: number;
  items: L0SubdirStorageItem[];
}

export type DataRootMigrationStage =
  | "quiescing"
  | "configs_sessions"
  | "workspaces_apps"
  | "pointer"
  | "reloading"
  | "completed";

export interface DataRootMigrationProgressEvent {
  from_root: string;
  to_root: string;
  stage: DataRootMigrationStage;
  percent: number;
}

export interface DataRootChangedEvent {
  previous_data_root: string;
  data_root: string;
  default_data_root: string;
  storage_overview: DataRootStorageOverview;
}

export interface SystemUpdateInfo {
  can_restart?: boolean;
  error?: "download" | "validation" | "storage";
  mode?: "desktop" | "downloading" | "failed" | "ready";
  current_version: string;
  latest_version: string;
  release_url: string;
}

export interface BootstrapSnapshot {
  currentVersion?: string;
  dataRoot: string;
  defaultDataRoot?: string;
  storageOverview?: DataRootStorageOverview;
  updateInfo?: SystemUpdateInfo | null;
  preference: PreferenceConfig;
  workspaces: WorkspaceSummary[];
  installedApps: string[];
  appCatalog?: AppCatalogEntry[];
  permissions?: PermissionsConfig;
  recentRecords?: RecentRecordItem[];
  desktop?: DesktopSnapshot;
  harnesses?: HarnessesConfig;
  sessions?: ChatSessionRecord[];
  notifications?: SystemNotificationRecord[];
}

export const RECONNECT_BACKOFF_MS = [200, 500, 1000, 3000] as const;

export function computeReconnectDelayMs(attemptIndex: number): number {
  const idx = Math.max(
    0,
    Math.min(RECONNECT_BACKOFF_MS.length - 1, attemptIndex)
  );
  return RECONNECT_BACKOFF_MS[idx];
}

export function isBridgeRequestFrame(
  frame: unknown
): frame is BridgeRequestFrame {
  if (!frame || typeof frame !== "object") return false;
  const candidate = frame as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    (candidate.dir === "l2ToL1" || candidate.dir === "l1ToL2") &&
    typeof candidate.method === "string"
  );
}

export function isBridgeResponseFrame(
  frame: unknown
): frame is BridgeResponseFrame {
  if (!frame || typeof frame !== "object") return false;
  const candidate = frame as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.ok === "boolean" &&
    !("method" in candidate)
  );
}

export function parseBridgeFrame(raw: string): BridgeFrame | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isBridgeRequestFrame(parsed) || isBridgeResponseFrame(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}
