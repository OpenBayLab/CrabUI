import crypto from "node:crypto";
import type {
  AppWindowLocation,
  PermissionBlockedEvent,
  PermissionDecision,
  PermissionPromptPayload,
  PermissionsConfig,
  PersistedBinaryAccess,
  PersistedDirectoryAccess,
  VibeAnchorRect,
  VibeTargetKind,
  WindowTarget,
} from "@crabui/shell-bridge";
import { z } from "zod";
import {
  PathOutOfBoundsError,
  PermissionConfigProtectedError,
  isValidCrabAppId,
  type ObjectRuntime,
  type ResolvedDataPath,
} from "../object-runtime/index";
import type { SshRuntime } from "../ssh-runtime/index";
import {
  executeDownloadFile,
  executeFetchUrl,
  executeOpenExternalUrl,
  executeUploadFile,
  parseAndAssertExternalBrowserUrl,
  parseAndAssertSafeOutboundUrl,
  type NetworkToolErrorMaker,
} from "./network-tools";

export type ToolErrorCode =
  | "UnknownTool"
  | "InvalidArgs"
  | "PermissionDenied"
  | "PathOutOfBounds"
  | "NotFound"
  | "AlreadyExists"
  | "Timeout"
  | "RemoteError"
  | "AppExecutionError";

export class ToolInvokeError extends Error {
  readonly code: ToolErrorCode;

  constructor(code: ToolErrorCode, message: string) {
    super(message);
    this.name = code;
    this.code = code;
  }
}

const VALID_TOOL_CODES = new Set<ToolErrorCode>([
  "UnknownTool",
  "InvalidArgs",
  "PermissionDenied",
  "PathOutOfBounds",
  "NotFound",
  "AlreadyExists",
  "Timeout",
  "RemoteError",
  "AppExecutionError",
]);

export function normalizeToToolError(err: unknown): ToolInvokeError {
  if (err instanceof ToolInvokeError) return err;
  if (err instanceof PathOutOfBoundsError) {
    return new ToolInvokeError("PathOutOfBounds", err.message);
  }
  if (err instanceof PermissionConfigProtectedError) {
    return new ToolInvokeError("PermissionDenied", err.message);
  }
  if (err instanceof Error) {
    if (VALID_TOOL_CODES.has(err.name as ToolErrorCode)) {
      return new ToolInvokeError(err.name as ToolErrorCode, err.message);
    }
    const maybeCode = (err as { code?: unknown }).code;
    if (
      typeof maybeCode === "string" &&
      VALID_TOOL_CODES.has(maybeCode as ToolErrorCode)
    ) {
      return new ToolInvokeError(maybeCode as ToolErrorCode, err.message);
    }
    return new ToolInvokeError("InvalidArgs", err.message);
  }
  return new ToolInvokeError("InvalidArgs", String(err));
}

const SENSITIVE_ARG_KEYS = new Set([
  "password",
  "private_key",
  "privatekey",
  "passphrase",
  "token",
  "authorization",
  "secret",
  "api_key",
  "apikey",
]);

const NO_AUDIT_TOOLS = new Set([
  "WriteSshShell",
  "ReadSshShell",
  "ResizeSshShell",
]);

export function redactAuditArgs(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[Truncated]";
  if (typeof value === "string") {
    return value.length > 512
      ? `${value.slice(0, 512)}...[+${value.length - 512} chars]`
      : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactAuditArgs(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_ARG_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactAuditArgs(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

const TimeoutFieldSchema = {
  timeout_seconds: z.number().positive().max(600).optional(),
};

const WindowTargetArgSchema = z
  .object({
    path: z.string().min(1).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const StatPathArgsSchema = z
  .object({
    path: z.string().min(1),
    ...TimeoutFieldSchema,
  })
  .strict();

const ListDirectoryArgsSchema = z
  .object({
    path: z.string().min(1),
    recursive: z.boolean().optional(),
    max_results: z.number().int().positive().max(10000).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const ReadFileArgsSchema = z
  .object({
    path: z.string().min(1),
    encoding: z.enum(["utf8", "base64"]).optional(),
    offset_bytes: z.number().int().min(0).optional(),
    limit_bytes: z.number().int().min(0).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const GetFileStreamUrlArgsSchema = z
  .object({
    path: z.string().min(1),
    ...TimeoutFieldSchema,
  })
  .strict();

const GlobArgsSchema = z
  .object({
    pattern: z.string().min(1),
    path: z.string().min(1),
    max_results: z.number().int().positive().max(10000).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const GrepArgsSchema = z
  .object({
    pattern: z.string().min(1),
    path: z.string().min(1),
    fixed_strings: z.boolean().optional(),
    glob: z.string().min(1).optional(),
    case_insensitive: z.boolean().optional(),
    max_results: z.number().int().positive().max(5000).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const WaitPathChangeArgsSchema = z
  .object({
    path: z.string().min(1),
    recursive: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const WriteFileArgsSchema = z
  .object({
    path: z.string().min(1),
    content: z.string(),
    encoding: z.enum(["utf8", "base64"]).optional(),
    append: z.boolean().optional(),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const CreateDirectoryArgsSchema = z
  .object({
    path: z.string().min(1),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const MovePathArgsSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
    overwrite: z.boolean().optional(),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const CopyPathArgsSchema = z
  .object({
    from: z.string().min(1),
    to: z.string().min(1),
    recursive: z.boolean().optional(),
    overwrite: z.boolean().optional(),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const DeletePathArgsSchema = z
  .object({
    path: z.string().min(1),
    recursive: z.boolean().optional(),
    ignore_missing: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const EmptyToolArgsSchema = z
  .object({
    ...TimeoutFieldSchema,
  })
  .strict();

const SetAppWindowStateArgsSchema = z
  .object({
    title: z.string().optional(),
    target: WindowTargetArgSchema.nullable().optional(),
    close_guard: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const OpenAppWindowArgsSchema = z
  .object({
    app_id: z.string().min(1).optional(),
    target: WindowTargetArgSchema.optional(),
    location: z.enum(["desktop", "agent_right"]).optional(),
    new_window: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const CloseAppWindowArgsSchema = z
  .object({
    force: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const SendNotificationArgsSchema = z
  .object({
    title: z.string().min(1),
    detail: z.string(),
    target_app_id: z.string().min(1).optional(),
    target: WindowTargetArgSchema.optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const VibeAnchorRectArgsSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().min(0),
    height: z.number().finite().min(0),
  })
  .strict();

const OpenVibeCommentArgsSchema = z
  .object({
    kind: z.string().min(1),
    source_path: z.string().min(1).optional(),
    target_summary: z.string().min(1),
    anchor_rect: VibeAnchorRectArgsSchema,
    metadata: z.record(z.string(), z.unknown()).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const FetchUrlArgsSchema = z
  .object({
    url: z.string().min(1),
    method: z.string().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().optional(),
    body_encoding: z.enum(["utf8", "base64"]).optional(),
    response_encoding: z.enum(["utf8", "base64"]).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const DownloadFileArgsSchema = z
  .object({
    url: z.string().min(1),
    local_path: z.string().min(1),
    method: z.string().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().optional(),
    overwrite: z.boolean().optional(),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const MultipartUploadSchema = z
  .object({
    file_field: z.string().min(1),
    fields: z.record(z.string(), z.string()).optional(),
    filename: z.string().min(1).optional(),
    content_type: z.string().min(1).optional(),
  })
  .strict();

const UploadFileArgsSchema = z
  .object({
    url: z.string().min(1),
    local_path: z.string().min(1),
    method: z.string().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    multipart: MultipartUploadSchema.optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const OpenExternalUrlArgsSchema = z
  .object({
    url: z.string().min(1),
    ...TimeoutFieldSchema,
  })
  .strict();

const SshPasswordAuthArgsSchema = z
  .object({
    kind: z.literal("password"),
    password: z.string(),
  })
  .strict();

const SshPrivateKeyAuthArgsSchema = z
  .object({
    kind: z.literal("private_key"),
    private_key: z.string().min(1).optional(),
    private_key_path: z.string().min(1).optional(),
    passphrase: z.string().optional(),
  })
  .strict();

const ConnectSshArgsSchema = z
  .object({
    host: z.string().min(1),
    port: z.number().int().min(1).max(65535).optional(),
    user: z.string().min(1),
    auth: z.discriminatedUnion("kind", [
      SshPasswordAuthArgsSchema,
      SshPrivateKeyAuthArgsSchema,
    ]),
    default_workdir: z.string().min(1).optional(),
    connect_timeout_seconds: z.number().positive().max(600).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const DisconnectSshArgsSchema = z
  .object({
    connection_id: z.string().min(1),
    ...TimeoutFieldSchema,
  })
  .strict();

const ExecSshCommandArgsSchema = z
  .object({
    connection_id: z.string().min(1),
    command: z.string().min(1),
    cwd: z.string().min(1).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const OpenSshShellArgsSchema = z
  .object({
    connection_id: z.string().min(1),
    cols: z.number().int().min(1).max(1000).optional(),
    rows: z.number().int().min(1).max(1000).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const WriteSshShellArgsSchema = z
  .object({
    shell_id: z.string().min(1),
    data: z.string(),
    ...TimeoutFieldSchema,
  })
  .strict();

const ReadSshShellArgsSchema = z
  .object({
    shell_id: z.string().min(1),
    offset: z.number().int().min(0).optional(),
    wait_ms: z.number().int().min(0).max(600_000).optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const ResizeSshShellArgsSchema = z
  .object({
    shell_id: z.string().min(1),
    cols: z.number().int().min(1).max(1000),
    rows: z.number().int().min(1).max(1000),
    ...TimeoutFieldSchema,
  })
  .strict();

const CloseSshShellArgsSchema = z
  .object({
    shell_id: z.string().min(1),
    ...TimeoutFieldSchema,
  })
  .strict();

const UploadSshFileArgsSchema = z
  .object({
    connection_id: z.string().min(1),
    local_path: z.string().min(1),
    remote_path: z.string().min(1),
    recursive: z.boolean().optional(),
    overwrite: z.boolean().optional(),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

const DownloadSshFileArgsSchema = z
  .object({
    connection_id: z.string().min(1),
    remote_path: z.string().min(1),
    local_path: z.string().min(1),
    recursive: z.boolean().optional(),
    overwrite: z.boolean().optional(),
    create_parents: z.boolean().optional(),
    ...TimeoutFieldSchema,
  })
  .strict();

interface WindowSessionGrantBucket {
  directories: Map<string, "read" | "read_write">;
  network?: "allowed";
  notification?: "allowed";
}

interface PendingPromptEntry {
  requestId: string;
  windowId: string;
  appId: string;
  coalesceKey: string;
  payload: PermissionPromptPayload;
  promise: Promise<PermissionDecision>;
  resolve: (decision: PermissionDecision) => void;
}

export interface ToolRuntimeAppBridge {
  createStreamUrl(params: {
    appId: string;
    windowId: string;
    relPath: string;
    isDirectory: boolean;
  }): { url: string; token: string; is_directory: boolean };
  setAppWindowState(params: {
    appId: string;
    windowId: string;
    title?: string;
    target?: WindowTarget | null;
    closeGuard?: boolean;
  }): Promise<{ ok: boolean }>;
  openWindowFromApp(params: {
    callerAppId: string;
    callerWindowId: string;
    appId?: string;
    target?: WindowTarget;
    location?: Exclude<AppWindowLocation, "headless">;
    newWindow?: boolean;
  }): Promise<{ window_id: string; app_id: string; location: AppWindowLocation }>;
  closeWindowFromApp(params: {
    callerAppId: string;
    callerWindowId: string;
    force: boolean;
  }): Promise<{ closed: boolean }>;
  openVibeComment(params: {
    appId: string;
    windowId: string;
    kind: VibeTargetKind;
    sourcePath?: string;
    targetSummary: string;
    anchorRect: VibeAnchorRect;
    metadata?: Record<string, unknown>;
  }): Promise<{ ok: boolean }>;
  closeVibeComment(params: {
    appId: string;
    windowId: string;
  }): Promise<{ ok: boolean }>;
}

export interface ToolRuntimeOptions {
  objectRuntime: ObjectRuntime;
  sshRuntime?: SshRuntime;
  selfLoopbackPort?: number;
  onPromptPermission: (
    payload: PermissionPromptPayload
  ) => void | Promise<PermissionDecision | void>;
  onPermissionBlocked?: (event: PermissionBlockedEvent) => void;
  onOpenExternalUrl?: (url: string) => void | Promise<void>;
  onNotifyShellExternalUrl?: (payload: {
    url: string;
    intercepted: boolean;
  }) => void;
}

export interface ToolRuntime {
  attachAppBridge(bridge: ToolRuntimeAppBridge): void;
  attachSshRuntime(ssh: SshRuntime): void;
  setSelfLoopbackPort(port: number): void;
  openExternalUrlFromShell(
    url: string
  ): Promise<{ url: string; opened: true; intercepted?: boolean }>;
  invokeFromApp(params: {
    appId: string;
    windowId: string;
    runId?: string;
    toolName: string;
    args: unknown;
  }): Promise<unknown>;
  ensurePermission(params: {
    appId: string;
    windowId: string;
    category: "directory" | "network" | "notification";
    scopeKey: string;
    requiredAccess: "read" | "read_write" | "allowed";
    signal?: AbortSignal;
  }): Promise<void>;
  getEffectiveWorkspaceAccess(
    appId: string,
    windowId: string,
    workspaceName: string
  ): "unset" | "denied" | "read" | "read_write";
  resolvePermissionPrompt(
    requestId: string,
    decision: PermissionDecision
  ): Promise<boolean>;
  updatePermissionSetting(params: {
    appId: string;
    category: "directory" | "network" | "notification";
    scopeKey?: string;
    state: "unset" | PersistedDirectoryAccess | PersistedBinaryAccess;
  }): Promise<PermissionsConfig>;
  clearWindowSessionGrants(windowId: string): void;
  close(): void;
}

function parseSchemaOrThrow<T>(schema: z.ZodType<T>, rawArgs: unknown): T {
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join(".") || "args"}: ${firstIssue.message}`
      : "Invalid arguments";
    throw new ToolInvokeError("InvalidArgs", detail);
  }
  return parsed.data;
}

function isOwnPrivateDataPath(appId: string, normalizedRelPath: string): boolean {
  const root = `apps/${appId}/data`;
  return normalizedRelPath === root || normalizedRelPath.startsWith(`${root}/`);
}

function isOwnConsolePath(appId: string, normalizedRelPath: string): boolean {
  const root = `apps/${appId}/console`;
  return normalizedRelPath === root || normalizedRelPath.startsWith(`${root}/`);
}

export function createToolRuntime(options: ToolRuntimeOptions): ToolRuntime {
  const { objectRuntime, onPromptPermission, onPermissionBlocked } = options;
  let appBridge: ToolRuntimeAppBridge | null = null;
  let sshRuntime: SshRuntime | null = options.sshRuntime ?? null;
  let selfLoopbackPort: number | null =
    typeof options.selfLoopbackPort === "number" && options.selfLoopbackPort > 0
      ? options.selfLoopbackPort
      : null;
  let closed = false;

  const makeNetworkToolError: NetworkToolErrorMaker = (code, message) =>
    new ToolInvokeError(code, message);

  const sessionGrants = new Map<string, WindowSessionGrantBucket>();
  const pendingPromptsById = new Map<string, PendingPromptEntry>();
  const pendingPromptsByKey = new Map<string, PendingPromptEntry>();

  function getGrantBucket(
    windowId: string,
    appId: string,
    createIfMissing = false
  ): WindowSessionGrantBucket | undefined {
    const key = `${windowId}::${appId}`;
    let bucket = sessionGrants.get(key);
    if (!bucket && createIfMissing) {
      bucket = { directories: new Map() };
      sessionGrants.set(key, bucket);
    }
    return bucket;
  }

  function emitBlocked(event: PermissionBlockedEvent): void {
    if (!closed) {
      onPermissionBlocked?.(event);
    }
  }

  function getEffectiveDirectoryAccess(
    appId: string,
    windowId: string,
    scopeKey: string
  ): {
    effective: "unset" | "denied" | "read" | "read_write";
    persisted: PersistedDirectoryAccess | undefined;
    upgradeDenied: boolean;
  } {
    const table = objectRuntime.getPermissionsConfig();
    const rec = table.apps[appId];
    const persisted = rec?.directories?.[scopeKey];
    const upgradeDenied = Boolean(rec?.write_upgrade_denied?.[scopeKey]);

    if (persisted === "denied") {
      return { effective: "denied", persisted, upgradeDenied };
    }

    const temp = getGrantBucket(windowId, appId)?.directories.get(scopeKey);
    if (persisted === "read_write" || temp === "read_write") {
      return { effective: "read_write", persisted, upgradeDenied };
    }
    if (persisted === "read" || temp === "read") {
      return { effective: "read", persisted, upgradeDenied };
    }
    return { effective: "unset", persisted, upgradeDenied };
  }

  async function applyPromptDecision(
    payload: PermissionPromptPayload,
    decision: PermissionDecision
  ): Promise<void> {
    const { app_id: appId, window_id: windowId, category, scope_key: scopeKey, required_access: requiredAccess } =
      payload;

    if (decision === "allow_once") {
      const bucket = getGrantBucket(windowId, appId, true)!;
      if (category === "network") {
        bucket.network = "allowed";
      } else if (category === "notification") {
        bucket.notification = "allowed";
      } else {
        const prev = bucket.directories.get(scopeKey);
        const nextLevel =
          requiredAccess === "read_write" || prev === "read_write"
            ? "read_write"
            : "read";
        bucket.directories.set(scopeKey, nextLevel);
      }
      return;
    }

    const currentTable = objectRuntime.getPermissionsConfig();
    const appRec = { ...(currentTable.apps[appId] ?? {}) };

    if (decision === "always_allow") {
      if (category === "network") {
        appRec.network = "allowed";
      } else if (category === "notification") {
        appRec.notification = "allowed";
      } else {
        const nextDirs = { ...(appRec.directories ?? {}) };
        const nextUpgrades = { ...(appRec.write_upgrade_denied ?? {}) };
        nextDirs[scopeKey] =
          requiredAccess === "read_write" ? "read_write" : "read";
        delete nextUpgrades[scopeKey];
        appRec.directories = nextDirs;
        appRec.write_upgrade_denied = nextUpgrades;
      }
      await objectRuntime.savePermissionsConfig({
        apps: {
          ...currentTable.apps,
          [appId]: appRec,
        },
      });
      return;
    }

    if (category === "network") {
      appRec.network = "denied";
    } else if (category === "notification") {
      appRec.notification = "denied";
    } else {
      const nextDirs = { ...(appRec.directories ?? {}) };
      const nextUpgrades = { ...(appRec.write_upgrade_denied ?? {}) };
      if (requiredAccess === "read_write" && nextDirs[scopeKey] === "read") {
        nextUpgrades[scopeKey] = true;
      } else {
        nextDirs[scopeKey] = "denied";
        delete nextUpgrades[scopeKey];
      }
      appRec.directories = nextDirs;
      appRec.write_upgrade_denied = nextUpgrades;
    }

    await objectRuntime.savePermissionsConfig({
      apps: {
        ...currentTable.apps,
        [appId]: appRec,
      },
    });
    emitBlocked({
      app_id: appId,
      window_id: windowId,
      category,
      scope_key: scopeKey,
      required_access: requiredAccess,
    });
    throw new ToolInvokeError(
      "PermissionDenied",
      `Permission denied for ${category} (${scopeKey})`
    );
  }

  async function waitForUserPromptDecision(
    payload: PermissionPromptPayload,
    signal?: AbortSignal
  ): Promise<PermissionDecision> {
    const coalesceKey = `${payload.window_id}::${payload.app_id}::${payload.category}::${payload.scope_key}::${payload.required_access}`;
    const existing = pendingPromptsByKey.get(coalesceKey);
    if (existing) {
      return existing.promise;
    }

    let resolveFn!: (d: PermissionDecision) => void;
    const promise = new Promise<PermissionDecision>((resolve) => {
      resolveFn = resolve;
    });

    const entry: PendingPromptEntry = {
      requestId: payload.request_id,
      windowId: payload.window_id,
      appId: payload.app_id,
      coalesceKey,
      payload,
      promise,
      resolve: resolveFn,
    };

    pendingPromptsById.set(entry.requestId, entry);
    pendingPromptsByKey.set(coalesceKey, entry);

    const cleanup = () => {
      pendingPromptsById.delete(entry.requestId);
      if (pendingPromptsByKey.get(coalesceKey) === entry) {
        pendingPromptsByKey.delete(coalesceKey);
      }
    };

    if (signal) {
      const onAbort = () => {
        if (pendingPromptsById.has(entry.requestId)) {
          cleanup();
          entry.resolve("deny");
        }
      };
      if (signal.aborted) {
        cleanup();
        throw new ToolInvokeError("Timeout", "Permission prompt timed out");
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      const maybeDirectDecision = await onPromptPermission(payload);
      if (
        maybeDirectDecision === "deny" ||
        maybeDirectDecision === "allow_once" ||
        maybeDirectDecision === "always_allow"
      ) {
        if (pendingPromptsById.has(entry.requestId)) {
          cleanup();
          entry.resolve(maybeDirectDecision);
        }
      }
    } catch {
      cleanup();
      throw new ToolInvokeError(
        "PermissionDenied",
        "Unable to display permission prompt in Shell"
      );
    }

    const decision = await promise;
    cleanup();
    if (signal?.aborted) {
      throw new ToolInvokeError("Timeout", "Permission prompt timed out");
    }
    return decision;
  }

  async function ensurePermission(params: {
    appId: string;
    windowId: string;
    category: "directory" | "network" | "notification";
    scopeKey: string;
    requiredAccess: "read" | "read_write" | "allowed";
    signal?: AbortSignal;
  }): Promise<void> {
    const { appId, windowId, category, scopeKey, requiredAccess, signal } =
      params;

    if (category === "network" || category === "notification") {
      const table = objectRuntime.getPermissionsConfig();
      const persisted = table.apps[appId]?.[category];
      if (persisted === "denied") {
        emitBlocked({
          app_id: appId,
          window_id: windowId,
          category,
          scope_key: scopeKey,
          required_access: "allowed",
        });
        throw new ToolInvokeError(
          "PermissionDenied",
          `App "${appId}" is denied ${category} access`
        );
      }
      const temp = getGrantBucket(windowId, appId)?.[category];
      if (persisted === "allowed" || temp === "allowed") {
        return;
      }

      const promptPayload: PermissionPromptPayload = {
        request_id: `perm-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
        window_id: windowId,
        app_id: appId,
        category,
        scope_key: scopeKey,
        required_access: "allowed",
      };
      const decision = await waitForUserPromptDecision(promptPayload, signal);
      await applyPromptDecision(promptPayload, decision);
      return;
    }

    const dirReq: "read" | "read_write" =
      requiredAccess === "read_write" ? "read_write" : "read";
    const { effective, upgradeDenied } = getEffectiveDirectoryAccess(
      appId,
      windowId,
      scopeKey
    );

    if (
      effective === "read_write" ||
      (dirReq === "read" && effective === "read")
    ) {
      return;
    }

    if (
      effective === "denied" ||
      (dirReq === "read_write" && effective === "read" && upgradeDenied)
    ) {
      emitBlocked({
        app_id: appId,
        window_id: windowId,
        category: "directory",
        scope_key: scopeKey,
        required_access: dirReq,
      });
      throw new ToolInvokeError(
        "PermissionDenied",
        `App "${appId}" is denied ${dirReq} access to "${scopeKey}"`
      );
    }

    const promptPayload: PermissionPromptPayload = {
      request_id: `perm-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      window_id: windowId,
      app_id: appId,
      category: "directory",
      scope_key: scopeKey,
      required_access: dirReq,
    };
    const decision = await waitForUserPromptDecision(promptPayload, signal);
    await applyPromptDecision(promptPayload, decision);
  }

  async function resolveAndAuthorizePath(params: {
    appId: string;
    windowId: string;
    relPath: string;
    requiredAccess: "read" | "read_write";
    signal?: AbortSignal;
  }): Promise<{ resolved: ResolvedDataPath; isOwnPrivateData: boolean }> {
    const resolved = await objectRuntime.resolveDataPath(params.relPath);

    if (
      params.requiredAccess === "read_write" &&
      resolved.normalizedRelPath === "configs/permissions.yaml"
    ) {
      throw new ToolInvokeError(
        "PermissionDenied",
        "Writing configs/permissions.yaml directly is forbidden"
      );
    }

    if (isOwnPrivateDataPath(params.appId, resolved.normalizedRelPath)) {
      return { resolved, isOwnPrivateData: true };
    }
    if (
      params.requiredAccess === "read" &&
      isOwnConsolePath(params.appId, resolved.normalizedRelPath)
    ) {
      return { resolved, isOwnPrivateData: false };
    }

    await ensurePermission({
      appId: params.appId,
      windowId: params.windowId,
      category: "directory",
      scopeKey: resolved.scopeKey,
      requiredAccess: params.requiredAccess,
      signal: params.signal,
    });
    return { resolved, isOwnPrivateData: false };
  }

  async function resolveAndAuthorizeDualPaths(params: {
    appId: string;
    windowId: string;
    fromPath: string;
    fromAccess: "read" | "read_write";
    toPath: string;
    toAccess: "read_write";
    signal?: AbortSignal;
  }): Promise<{ fromResolved: ResolvedDataPath; toResolved: ResolvedDataPath }> {
    const fromResolved = await objectRuntime.resolveDataPath(params.fromPath);
    const toResolved = await objectRuntime.resolveDataPath(params.toPath);

    if (
      (params.fromAccess === "read_write" &&
        fromResolved.normalizedRelPath === "configs/permissions.yaml") ||
      toResolved.normalizedRelPath === "configs/permissions.yaml"
    ) {
      throw new ToolInvokeError(
        "PermissionDenied",
        "Modifying configs/permissions.yaml directly is forbidden"
      );
    }

    const fromExempt =
      isOwnPrivateDataPath(params.appId, fromResolved.normalizedRelPath) ||
      (params.fromAccess === "read" &&
        isOwnConsolePath(params.appId, fromResolved.normalizedRelPath));
    const toExempt = isOwnPrivateDataPath(
      params.appId,
      toResolved.normalizedRelPath
    );

    if (
      !fromExempt &&
      !toExempt &&
      fromResolved.scopeKey === toResolved.scopeKey
    ) {
      await ensurePermission({
        appId: params.appId,
        windowId: params.windowId,
        category: "directory",
        scopeKey: fromResolved.scopeKey,
        requiredAccess: "read_write",
        signal: params.signal,
      });
      return { fromResolved, toResolved };
    }

    if (!fromExempt) {
      await ensurePermission({
        appId: params.appId,
        windowId: params.windowId,
        category: "directory",
        scopeKey: fromResolved.scopeKey,
        requiredAccess: params.fromAccess,
        signal: params.signal,
      });
    }
    if (!toExempt) {
      await ensurePermission({
        appId: params.appId,
        windowId: params.windowId,
        category: "directory",
        scopeKey: toResolved.scopeKey,
        requiredAccess: params.toAccess,
        signal: params.signal,
      });
    }

    return { fromResolved, toResolved };
  }

  function extractTimeoutMs(rawArgs: unknown): number {
    if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
      return 60_000;
    }
    const candidate = (rawArgs as { timeout_seconds?: unknown }).timeout_seconds;
    if (candidate === undefined) return 60_000;
    if (
      typeof candidate !== "number" ||
      !Number.isFinite(candidate) ||
      candidate <= 0 ||
      candidate > 600
    ) {
      throw new ToolInvokeError(
        "InvalidArgs",
        "timeout_seconds must be a number between 0 (exclusive) and 600"
      );
    }
    return Math.round(candidate * 1000);
  }

  async function executeWithTimeout<T>(
    timeoutMs: number,
    isLongPoll: boolean,
    fn: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    if (isLongPoll) {
      const controller = new AbortController();
      return fn(controller.signal);
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new ToolInvokeError(
            "Timeout",
            `Tool execution exceeded timeout of ${Math.round(timeoutMs / 1000)}s`
          )
        );
      }, timeoutMs);
    });

    try {
      return await Promise.race([fn(controller.signal), timeoutPromise]);
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  }

  async function dispatchTool(params: {
    appId: string;
    windowId: string;
    runId?: string;
    toolName: string;
    rawArgs: unknown;
    timeoutMs: number;
    signal: AbortSignal;
  }): Promise<unknown> {
    const { appId, windowId, runId, toolName, rawArgs, timeoutMs, signal } =
      params;

    switch (toolName) {
      case "StatPath": {
        const args = parseSchemaOrThrow(StatPathArgsSchema, rawArgs);
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        return objectRuntime.toolStatPath(resolved.normalizedRelPath);
      }

      case "ListDirectory": {
        const args = parseSchemaOrThrow(ListDirectoryArgsSchema, rawArgs);
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        return objectRuntime.toolListDirectory({
          path: resolved.normalizedRelPath,
          recursive: args.recursive,
          max_results: args.max_results,
        });
      }

      case "ReadFile": {
        const args = parseSchemaOrThrow(ReadFileArgsSchema, rawArgs);
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        return objectRuntime.toolReadFile({
          path: resolved.normalizedRelPath,
          encoding: args.encoding,
          offset_bytes: args.offset_bytes,
          limit_bytes: args.limit_bytes,
        });
      }

      case "GetFileStreamUrl": {
        const args = parseSchemaOrThrow(GetFileStreamUrlArgsSchema, rawArgs);
        if (!appBridge) {
          throw new ToolInvokeError("RemoteError", "App runtime bridge not ready");
        }
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        const stat = await objectRuntime.toolStatPath(resolved.normalizedRelPath);
        return appBridge.createStreamUrl({
          appId,
          windowId,
          relPath: resolved.normalizedRelPath,
          isDirectory: stat.is_directory,
        });
      }

      case "Glob": {
        const args = parseSchemaOrThrow(GlobArgsSchema, rawArgs);
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        return objectRuntime.toolGlob({
          path: resolved.normalizedRelPath,
          pattern: args.pattern,
          max_results: args.max_results,
        });
      }

      case "Grep": {
        const args = parseSchemaOrThrow(GrepArgsSchema, rawArgs);
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        return objectRuntime.toolGrep({
          path: resolved.normalizedRelPath,
          pattern: args.pattern,
          fixed_strings: args.fixed_strings,
          glob: args.glob,
          case_insensitive: args.case_insensitive,
          max_results: args.max_results,
        });
      }

      case "WaitPathChange": {
        const args = parseSchemaOrThrow(WaitPathChangeArgsSchema, rawArgs);
        const started = Date.now();
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read",
          signal,
        });
        const remainingMs = Math.max(20, timeoutMs - (Date.now() - started));
        return objectRuntime.toolWaitPathChange({
          path: resolved.normalizedRelPath,
          recursive: args.recursive,
          timeoutMs: remainingMs,
          signal,
        });
      }

      case "WriteFile": {
        const args = parseSchemaOrThrow(WriteFileArgsSchema, rawArgs);
        const { resolved, isOwnPrivateData } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read_write",
          signal,
        });
        return objectRuntime.toolWriteFile({
          path: resolved.normalizedRelPath,
          content: args.content,
          encoding: args.encoding,
          append: args.append,
          create_parents: isOwnPrivateData ? args.create_parents ?? true : args.create_parents,
          ensure_app_private_dir: isOwnPrivateData ? appId : undefined,
        });
      }

      case "CreateDirectory": {
        const args = parseSchemaOrThrow(CreateDirectoryArgsSchema, rawArgs);
        const { resolved, isOwnPrivateData } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read_write",
          signal,
        });
        return objectRuntime.toolCreateDirectory({
          path: resolved.normalizedRelPath,
          create_parents: isOwnPrivateData ? true : args.create_parents,
        });
      }

      case "MovePath": {
        const args = parseSchemaOrThrow(MovePathArgsSchema, rawArgs);
        const { fromResolved, toResolved } = await resolveAndAuthorizeDualPaths({
          appId,
          windowId,
          fromPath: args.from,
          fromAccess: "read_write",
          toPath: args.to,
          toAccess: "read_write",
          signal,
        });
        return objectRuntime.toolMovePath({
          from: fromResolved.normalizedRelPath,
          to: toResolved.normalizedRelPath,
          overwrite: args.overwrite,
          create_parents: args.create_parents,
        });
      }

      case "CopyPath": {
        const args = parseSchemaOrThrow(CopyPathArgsSchema, rawArgs);
        const { fromResolved, toResolved } = await resolveAndAuthorizeDualPaths({
          appId,
          windowId,
          fromPath: args.from,
          fromAccess: "read",
          toPath: args.to,
          toAccess: "read_write",
          signal,
        });
        return objectRuntime.toolCopyPath({
          from: fromResolved.normalizedRelPath,
          to: toResolved.normalizedRelPath,
          recursive: args.recursive,
          overwrite: args.overwrite,
          create_parents: args.create_parents,
        });
      }

      case "DeletePath": {
        const args = parseSchemaOrThrow(DeletePathArgsSchema, rawArgs);
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.path,
          requiredAccess: "read_write",
          signal,
        });
        return objectRuntime.toolDeletePath({
          path: resolved.normalizedRelPath,
          recursive: args.recursive,
          ignore_missing: args.ignore_missing,
        });
      }

      case "ListWorkspaces": {
        parseSchemaOrThrow(EmptyToolArgsSchema, rawArgs);
        const list = objectRuntime.getWorkspaces();
        return {
          workspaces: list.map((ws) => ({
            name: ws.name,
            path: `workspaces/${ws.name}`,
            source: ws.source,
            locked: Boolean(ws.locked),
            access: getEffectiveDirectoryAccess(
              appId,
              windowId,
              `workspaces/${ws.name}`
            ).effective,
          })),
        };
      }

      case "SetAppWindowState": {
        const args = parseSchemaOrThrow(SetAppWindowStateArgsSchema, rawArgs);
        if (!appBridge) {
          throw new ToolInvokeError("RemoteError", "App runtime bridge not ready");
        }
        let normalizedTarget: WindowTarget | null | undefined = args.target;
        if (args.target?.path !== undefined) {
          const resolved = await objectRuntime.resolveDataPath(args.target.path);
          normalizedTarget = {
            path: resolved.normalizedRelPath,
            ...(args.target.params ? { params: args.target.params } : {}),
          };
          await objectRuntime
            .recordRecentOpen(appId, resolved.normalizedRelPath)
            .catch(() => undefined);
        }
        return appBridge.setAppWindowState({
          appId,
          windowId,
          title: args.title,
          target: normalizedTarget,
          closeGuard: args.close_guard,
        });
      }

      case "OpenAppWindow": {
        const args = parseSchemaOrThrow(OpenAppWindowArgsSchema, rawArgs);
        if (!appBridge) {
          throw new ToolInvokeError("RemoteError", "App runtime bridge not ready");
        }
        if (!args.app_id && !args.target?.path) {
          throw new ToolInvokeError(
            "InvalidArgs",
            "OpenAppWindow requires at least app_id or target.path"
          );
        }
        let normalizedTarget: WindowTarget | undefined = args.target;
        if (args.target?.path !== undefined) {
          const resolved = await objectRuntime.resolveDataPath(args.target.path);
          normalizedTarget = {
            path: resolved.normalizedRelPath,
            ...(args.target.params ? { params: args.target.params } : {}),
          };
        }
        return appBridge.openWindowFromApp({
          callerAppId: appId,
          callerWindowId: windowId,
          appId: args.app_id,
          target: normalizedTarget,
          location: args.location,
          newWindow: args.new_window,
        });
      }

      case "CloseAppWindow": {
        const args = parseSchemaOrThrow(CloseAppWindowArgsSchema, rawArgs);
        if (!appBridge) {
          throw new ToolInvokeError("RemoteError", "App runtime bridge not ready");
        }
        return appBridge.closeWindowFromApp({
          callerAppId: appId,
          callerWindowId: windowId,
          force: Boolean(args.force),
        });
      }

      case "SendNotification": {
        const args = parseSchemaOrThrow(SendNotificationArgsSchema, rawArgs);
        let normalizedTarget: WindowTarget | undefined = args.target;
        if (args.target?.path !== undefined) {
          const resolved = await objectRuntime.resolveDataPath(args.target.path);
          normalizedTarget = {
            path: resolved.normalizedRelPath,
            ...(args.target.params ? { params: args.target.params } : {}),
          };
        }
        await ensurePermission({
          appId,
          windowId,
          category: "notification",
          scopeKey: "notification",
          requiredAccess: "allowed",
          signal,
        });
        const notification = await objectRuntime.createNotification({
          sender_app_id: appId,
          ...(args.target_app_id ? { target_app_id: args.target_app_id } : {}),
          title: args.title.trim(),
          detail: args.detail,
          ...(normalizedTarget ? { target: normalizedTarget } : {}),
        });
        return { notification };
      }

      case "ListRecentRecords": {
        parseSchemaOrThrow(EmptyToolArgsSchema, rawArgs);
        const records = await objectRuntime.listRecentRecords(appId);
        return { records };
      }

      case "OpenVibeComment": {
        const args = parseSchemaOrThrow(OpenVibeCommentArgsSchema, rawArgs);
        if (!appBridge) {
          throw new ToolInvokeError("RemoteError", "App runtime bridge not ready");
        }
        let normalizedSourcePath: string | undefined;
        if (args.source_path !== undefined) {
          const resolved = await objectRuntime.resolveDataPath(args.source_path);
          normalizedSourcePath = resolved.normalizedRelPath;
        }
        return appBridge.openVibeComment({
          appId,
          windowId,
          kind: args.kind,
          sourcePath: normalizedSourcePath,
          targetSummary: args.target_summary,
          anchorRect: args.anchor_rect,
          metadata: args.metadata,
        });
      }

      case "CloseVibeComment": {
        parseSchemaOrThrow(EmptyToolArgsSchema, rawArgs);
        if (!appBridge) {
          throw new ToolInvokeError("RemoteError", "App runtime bridge not ready");
        }
        return appBridge.closeVibeComment({
          appId,
          windowId,
        });
      }

      case "FetchUrl": {
        const args = parseSchemaOrThrow(FetchUrlArgsSchema, rawArgs);
        parseAndAssertSafeOutboundUrl(
          args.url,
          selfLoopbackPort,
          makeNetworkToolError
        );
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return executeFetchUrl({
          url: args.url,
          method: args.method,
          headers: args.headers,
          body: args.body,
          bodyEncoding: args.body_encoding,
          responseEncoding: args.response_encoding,
          selfLoopbackPort,
          signal,
          makeError: makeNetworkToolError,
        });
      }

      case "DownloadFile": {
        const args = parseSchemaOrThrow(DownloadFileArgsSchema, rawArgs);
        parseAndAssertSafeOutboundUrl(
          args.url,
          selfLoopbackPort,
          makeNetworkToolError
        );
        const preResolved = await objectRuntime.resolveDataPath(args.local_path);
        if (preResolved.normalizedRelPath === "configs/permissions.yaml") {
          throw new ToolInvokeError(
            "PermissionDenied",
            "Writing configs/permissions.yaml directly is forbidden"
          );
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        const { resolved, isOwnPrivateData } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.local_path,
          requiredAccess: "read_write",
          signal,
        });
        return executeDownloadFile({
          objectRuntime,
          url: args.url,
          normalizedRelPath: resolved.normalizedRelPath,
          method: args.method,
          headers: args.headers,
          body: args.body,
          overwrite: args.overwrite,
          createParents: isOwnPrivateData
            ? args.create_parents ?? true
            : args.create_parents,
          ensureAppPrivateDir: isOwnPrivateData ? appId : undefined,
          selfLoopbackPort,
          signal,
          makeError: makeNetworkToolError,
        });
      }

      case "UploadFile": {
        const args = parseSchemaOrThrow(UploadFileArgsSchema, rawArgs);
        parseAndAssertSafeOutboundUrl(
          args.url,
          selfLoopbackPort,
          makeNetworkToolError
        );
        await objectRuntime.resolveDataPath(args.local_path);
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.local_path,
          requiredAccess: "read",
          signal,
        });
        return executeUploadFile({
          objectRuntime,
          url: args.url,
          normalizedRelPath: resolved.normalizedRelPath,
          method: args.method,
          headers: args.headers,
          multipart: args.multipart,
          selfLoopbackPort,
          signal,
          makeError: makeNetworkToolError,
        });
      }

      case "OpenExternalUrl": {
        const args = parseSchemaOrThrow(OpenExternalUrlArgsSchema, rawArgs);
        parseAndAssertExternalBrowserUrl(args.url, makeNetworkToolError);
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return executeOpenExternalUrl({
          objectRuntime,
          appId,
          windowId,
          url: args.url,
          onOpenExternalUrlOverride: options.onOpenExternalUrl,
          onNotifyShell: options.onNotifyShellExternalUrl,
          makeError: makeNetworkToolError,
        });
      }

      case "ConnectSsh": {
        const args = parseSchemaOrThrow(ConnectSshArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        if (
          args.auth.kind === "private_key" &&
          !args.auth.private_key &&
          !args.auth.private_key_path
        ) {
          throw new ToolInvokeError(
            "InvalidArgs",
            "ConnectSsh private_key auth requires private_key or private_key_path"
          );
        }
        if (args.auth.kind === "private_key" && args.auth.private_key_path) {
          await objectRuntime.resolveDataPath(args.auth.private_key_path);
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });

        let resolvedAuth:
          | { kind: "password"; password: string }
          | {
              kind: "private_key";
              privateKeyContent: string;
              passphrase?: string;
            };

        if (args.auth.kind === "password") {
          resolvedAuth = {
            kind: "password",
            password: args.auth.password,
          };
        } else {
          let privateKeyContent = args.auth.private_key ?? "";
          if (args.auth.private_key_path) {
            const { resolved } = await resolveAndAuthorizePath({
              appId,
              windowId,
              relPath: args.auth.private_key_path,
              requiredAccess: "read",
              signal,
            });
            if (!privateKeyContent) {
              const readRes = await objectRuntime.toolReadFile({
                path: resolved.normalizedRelPath,
                encoding: "utf8",
              });
              privateKeyContent = readRes.content;
            }
          }
          resolvedAuth = {
            kind: "private_key",
            privateKeyContent,
            ...(args.auth.passphrase !== undefined
              ? { passphrase: args.auth.passphrase }
              : {}),
          };
        }

        const connectTimeoutMs =
          args.connect_timeout_seconds !== undefined
            ? Math.min(
                timeoutMs,
                Math.max(50, Math.round(args.connect_timeout_seconds * 1000))
              )
            : Math.min(timeoutMs, 20_000);

        return sshRuntime.connect({
          appId,
          windowId,
          runId: runId || "run-default",
          host: args.host.trim(),
          port: args.port,
          user: args.user,
          auth: resolvedAuth,
          defaultWorkdir: args.default_workdir,
          connectTimeoutMs,
          signal,
        });
      }

      case "DisconnectSsh": {
        const args = parseSchemaOrThrow(DisconnectSshArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return sshRuntime.disconnect({
          appId,
          windowId,
          runId,
          connectionId: args.connection_id,
        });
      }

      case "ExecSshCommand": {
        const args = parseSchemaOrThrow(ExecSshCommandArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return sshRuntime.execCommand({
          appId,
          windowId,
          runId,
          connectionId: args.connection_id,
          command: args.command,
          cwd: args.cwd,
          signal,
        });
      }

      case "OpenSshShell": {
        const args = parseSchemaOrThrow(OpenSshShellArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return sshRuntime.openShell({
          appId,
          windowId,
          runId,
          connectionId: args.connection_id,
          cols: args.cols,
          rows: args.rows,
          signal,
        });
      }

      case "WriteSshShell": {
        const args = parseSchemaOrThrow(WriteSshShellArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return sshRuntime.writeShell({
          appId,
          windowId,
          runId,
          shellId: args.shell_id,
          data: args.data,
        });
      }

      case "ReadSshShell": {
        const args = parseSchemaOrThrow(ReadSshShellArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        const started = Date.now();
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        const remainingMs = Math.max(0, timeoutMs - (Date.now() - started));
        const waitMs =
          args.wait_ms !== undefined
            ? Math.min(args.wait_ms, remainingMs)
            : remainingMs;
        return sshRuntime.readShell({
          appId,
          windowId,
          runId,
          shellId: args.shell_id,
          offset: args.offset,
          waitMs,
          signal,
        });
      }

      case "ResizeSshShell": {
        const args = parseSchemaOrThrow(ResizeSshShellArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return sshRuntime.resizeShell({
          appId,
          windowId,
          runId,
          shellId: args.shell_id,
          cols: args.cols,
          rows: args.rows,
        });
      }

      case "CloseSshShell": {
        const args = parseSchemaOrThrow(CloseSshShellArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        return sshRuntime.closeShell({
          appId,
          windowId,
          runId,
          shellId: args.shell_id,
        });
      }

      case "UploadSshFile": {
        const args = parseSchemaOrThrow(UploadSshFileArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        await objectRuntime.resolveDataPath(args.local_path);
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        const { resolved } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.local_path,
          requiredAccess: "read",
          signal,
        });
        return sshRuntime.uploadFile({
          appId,
          windowId,
          runId,
          connectionId: args.connection_id,
          normalizedLocalPath: resolved.normalizedRelPath,
          remotePath: args.remote_path,
          recursive: args.recursive,
          overwrite: args.overwrite,
          createParents: args.create_parents,
          signal,
        });
      }

      case "DownloadSshFile": {
        const args = parseSchemaOrThrow(DownloadSshFileArgsSchema, rawArgs);
        if (!sshRuntime) {
          throw new ToolInvokeError("RemoteError", "SSH runtime not ready");
        }
        const preResolved = await objectRuntime.resolveDataPath(args.local_path);
        if (preResolved.normalizedRelPath === "configs/permissions.yaml") {
          throw new ToolInvokeError(
            "PermissionDenied",
            "Writing configs/permissions.yaml directly is forbidden"
          );
        }
        await ensurePermission({
          appId,
          windowId,
          category: "network",
          scopeKey: "network",
          requiredAccess: "allowed",
          signal,
        });
        const { resolved, isOwnPrivateData } = await resolveAndAuthorizePath({
          appId,
          windowId,
          relPath: args.local_path,
          requiredAccess: "read_write",
          signal,
        });
        return sshRuntime.downloadFile({
          appId,
          windowId,
          runId,
          connectionId: args.connection_id,
          remotePath: args.remote_path,
          normalizedLocalPath: resolved.normalizedRelPath,
          recursive: args.recursive,
          overwrite: args.overwrite,
          createParents: isOwnPrivateData
            ? args.create_parents ?? true
            : args.create_parents,
          ensureAppPrivateDir: isOwnPrivateData ? appId : undefined,
          signal,
        });
      }

      default:
        throw new ToolInvokeError(
          "UnknownTool",
          `Unknown system tool: ${toolName}`
        );
    }
  }

  return {
    attachAppBridge(bridge: ToolRuntimeAppBridge): void {
      appBridge = bridge;
    },

    attachSshRuntime(ssh: SshRuntime): void {
      sshRuntime = ssh;
    },

    setSelfLoopbackPort(port: number): void {
      selfLoopbackPort = port > 0 ? port : null;
    },

    ensurePermission,

    getEffectiveWorkspaceAccess(
      appId: string,
      windowId: string,
      workspaceName: string
    ) {
      return getEffectiveDirectoryAccess(
        appId,
        windowId,
        `workspaces/${workspaceName}`
      ).effective;
    },

    async openExternalUrlFromShell(url: string) {
      return executeOpenExternalUrl({
        objectRuntime,
        appId: "settings",
        windowId: "l2-shell",
        url,
        onOpenExternalUrlOverride: options.onOpenExternalUrl,
        onNotifyShell: options.onNotifyShellExternalUrl,
        makeError: makeNetworkToolError,
      });
    },

    async invokeFromApp(params): Promise<unknown> {
      const { appId, windowId, runId, toolName, args } = params;
      if (!isValidCrabAppId(appId)) {
        throw new ToolInvokeError(
          "PermissionDenied",
          `Invalid Crab App identity: ${appId}`
        );
      }

      const startedAt = Date.now();
      const safeArgsObj =
        args && typeof args === "object" && !Array.isArray(args) ? args : {};

      try {
        const timeoutMs = extractTimeoutMs(safeArgsObj);
        const isLongPoll =
          toolName === "WaitPathChange" || toolName === "ReadSshShell";
        const result = await executeWithTimeout(
          timeoutMs,
          isLongPoll,
          (signal) =>
            dispatchTool({
              appId,
              windowId: windowId || "win-unknown",
              runId,
              toolName,
              rawArgs: safeArgsObj,
              timeoutMs,
              signal,
            })
        );

        if (!NO_AUDIT_TOOLS.has(toolName)) {
          await objectRuntime
            .appendToolAuditLog({
              callerKind: "app",
              callerId: appId,
              entry: {
                window_id: windowId || "win-unknown",
                ...(runId ? { run_id: runId } : {}),
                tool_name: toolName,
                args: redactAuditArgs(safeArgsObj),
                status: "ok",
                duration_ms: Date.now() - startedAt,
              },
            })
            .catch(() => undefined);
        }

        return result;
      } catch (rawErr) {
        const toolErr = normalizeToToolError(rawErr);
        if (!NO_AUDIT_TOOLS.has(toolName)) {
          await objectRuntime
            .appendToolAuditLog({
              callerKind: "app",
              callerId: appId,
              entry: {
                window_id: windowId || "win-unknown",
                ...(runId ? { run_id: runId } : {}),
                tool_name: toolName,
                args: redactAuditArgs(safeArgsObj),
                status: "error",
                error_code: toolErr.code,
                error_message: toolErr.message,
                duration_ms: Date.now() - startedAt,
              },
            })
            .catch(() => undefined);
        }
        throw toolErr;
      }
    },

    async resolvePermissionPrompt(
      requestId: string,
      decision: PermissionDecision
    ): Promise<boolean> {
      const entry = pendingPromptsById.get(requestId);
      if (!entry) return false;
      pendingPromptsById.delete(requestId);
      if (pendingPromptsByKey.get(entry.coalesceKey) === entry) {
        pendingPromptsByKey.delete(entry.coalesceKey);
      }
      entry.resolve(decision);
      return true;
    },

    async updatePermissionSetting(params): Promise<PermissionsConfig> {
      const { appId, category, scopeKey, state } = params;
      if (!isValidCrabAppId(appId)) {
        throw new ToolInvokeError(
          "InvalidArgs",
          `Cannot modify sandbox permissions for system app: ${appId}`
        );
      }
      const current = objectRuntime.getPermissionsConfig();
      const appRec = { ...(current.apps[appId] ?? {}) };

      if (category === "network") {
        if (state === "unset") {
          delete appRec.network;
        } else if (state === "denied" || state === "allowed") {
          appRec.network = state;
        } else {
          throw new ToolInvokeError("InvalidArgs", `Invalid network state: ${state}`);
        }
      } else if (category === "notification") {
        if (state === "unset") {
          delete appRec.notification;
        } else if (state === "denied" || state === "allowed") {
          appRec.notification = state;
        } else {
          throw new ToolInvokeError(
            "InvalidArgs",
            `Invalid notification state: ${state}`
          );
        }
      } else {
        if (!scopeKey) {
          throw new ToolInvokeError(
            "InvalidArgs",
            "Directory permission update requires scope_key"
          );
        }
        const nextDirs = { ...(appRec.directories ?? {}) };
        const nextUpgrades = { ...(appRec.write_upgrade_denied ?? {}) };
        delete nextUpgrades[scopeKey];
        if (state === "unset") {
          delete nextDirs[scopeKey];
        } else if (
          state === "denied" ||
          state === "read" ||
          state === "read_write"
        ) {
          nextDirs[scopeKey] = state;
        } else {
          throw new ToolInvokeError(
            "InvalidArgs",
            `Invalid directory state: ${state}`
          );
        }
        appRec.directories = nextDirs;
        appRec.write_upgrade_denied = nextUpgrades;
      }

      return objectRuntime.savePermissionsConfig({
        apps: {
          ...current.apps,
          [appId]: appRec,
        },
      });
    },

    clearWindowSessionGrants(windowId: string): void {
      if (!windowId) return;
      const prefix = `${windowId}::`;
      for (const key of Array.from(sessionGrants.keys())) {
        if (key.startsWith(prefix)) {
          sessionGrants.delete(key);
        }
      }
      for (const [reqId, entry] of Array.from(pendingPromptsById.entries())) {
        if (entry.windowId === windowId) {
          pendingPromptsById.delete(reqId);
          pendingPromptsByKey.delete(entry.coalesceKey);
          entry.resolve("deny");
        }
      }
    },

    close(): void {
      closed = true;
      sessionGrants.clear();
      for (const entry of pendingPromptsById.values()) {
        entry.resolve("deny");
      }
      pendingPromptsById.clear();
      pendingPromptsByKey.clear();
    },
  };
}
