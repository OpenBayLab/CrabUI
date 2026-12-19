import crypto from "node:crypto";
import http from "node:http";
import type net from "node:net";
import path from "node:path";
import {
  ShellBridgeServerHub,
  type AppWindowLocation,
  type AttachedWindowContext,
  type BootstrapSnapshot,
  type HostTransfer,
  type ChatPathAttachment,
  type DesktopGridCell,
  type PermissionDecision,
  type PersistedBinaryAccess,
  type PersistedDirectoryAccess,
  type PreferenceLocale,
  type ReasoningEffortLevel,
  type RunningWindowInfo,
  type QueueAction,
  type SystemUpdateInfo,
  type VibeCommentItem,
} from "@crabui/shell-bridge";
import { WebSocketServer, type WebSocket } from "ws";
import type { AppRuntime } from "../app-runtime/index";
import {
  sanitizeEffortToken,
  type HarnessRuntime,
} from "../harness-runtime/index";
import {
  isValidCrabAppId,
  readStaticFileWithinRoot,
  transferHostEntries,
  type DataRootMigrationResult,
  type ObjectRuntime,
} from "../object-runtime/index";
import type { SshRuntime } from "../ssh-runtime/index";
import type { ToolRuntime } from "../tool-runtime/index";
import { compareSemver, createReleaseUpdateChecker } from "./update-checker";

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

function resolveMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? "application/octet-stream";
}

function verifyBootToken(candidate: string | null, expected: string): boolean {
  if (!candidate) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function injectBootTokenIntoHtml(rawHtml: string, bootToken: string): string {
  const scriptTag = `<script>window.__CRABUI_BOOT_TOKEN__=${JSON.stringify(bootToken)};</script>`;
  if (rawHtml.includes("</head>")) {
    return rawHtml.replace("</head>", `${scriptTag}</head>`);
  }
  return `${scriptTag}${rawHtml}`;
}

const FALLBACK_APP_ICON_LIGHT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="6" y="6" width="52" height="52" rx="16" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="2"/><rect x="18" y="20" width="28" height="24" rx="6" fill="#FF5536" fill-opacity="0.16" stroke="#FF5536" stroke-width="2.2"/><circle cx="26" cy="32" r="3" fill="#FF5536"/><circle cx="38" cy="32" r="3" fill="#FF5536"/></svg>`;
const FALLBACK_APP_ICON_DARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="6" y="6" width="52" height="52" rx="16" fill="#1E2433" stroke="#334155" stroke-width="2"/><rect x="18" y="20" width="28" height="24" rx="6" fill="#FF6B4F" fill-opacity="0.2" stroke="#FF6B4F" stroke-width="2.2"/><circle cx="26" cy="32" r="3" fill="#FF6B4F"/><circle cx="38" cy="32" r="3" fill="#FF6B4F"/></svg>`;

export interface StartL1ServerOptions {
  port?: number;
  explicitPort?: boolean;
  objectRuntime: ObjectRuntime;
  toolRuntime: ToolRuntime;
  appRuntime: AppRuntime;
  harnessRuntime: HarnessRuntime;
  sshRuntime?: SshRuntime;
  l2DistDir?: string;
  onUpdate?: (info: SystemUpdateInfo, done: (info: SystemUpdateInfo) => void) => void;
  currentVersion?: string;
  onRestartForUpdate?: (version: string) => Promise<boolean>;
  onSystemQuit?: (restart?: boolean) => void | Promise<void>;
}

export interface L1ServerHandle {
  readonly port: number;
  readonly url: string;
  readonly hub: ShellBridgeServerHub;
  close(): Promise<void>;
}

function listenOnce(
  server: http.Server,
  port: number
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to resolve bound TCP address"));
        return;
      }
      resolve(addr.port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

export async function startL1Server(
  options: StartL1ServerOptions
): Promise<L1ServerHandle> {
  const {
    objectRuntime,
    toolRuntime,
    appRuntime,
    harnessRuntime,
    sshRuntime,
    l2DistDir,
    onSystemQuit,
  } = options;
  const shellBootToken = crypto.randomBytes(32).toString("base64url");
  const fontsDir = path.join(objectRuntime.assetsRoot, "fonts");
  const hub = new ShellBridgeServerHub();
  const transfers = new Map<string, { abort: AbortController; owner: object }>();
  const requireIdleTransfers = () => {
    if (quitting || transfers.size) throw new Error("File transfer in progress");
  };
  let updateInfo: SystemUpdateInfo | null = null;
  const publishUpdate = (info: SystemUpdateInfo | null) => {
    updateInfo = info;
    hub.broadcast("system.updateAvailable", { update_info: info });
  };
  const prepareUpdate = (info: SystemUpdateInfo | null) => {
    if ((updateInfo?.mode === "ready" || updateInfo?.mode === "downloading") &&
        (!info || compareSemver(info.latest_version, updateInfo.latest_version) <= 0)) return;
    if (!info || !options.onUpdate) return publishUpdate(info);
    if (info.latest_version === updateInfo?.latest_version && updateInfo.mode !== "failed") return;
    publishUpdate({ ...info, mode: "downloading" });
    options.onUpdate(info, result => {
      if (updateInfo?.mode !== "downloading") return;
      // After a failed upgrade the Host may still have a newer Core staged than the release feed reports.
      if (result.latest_version === updateInfo.latest_version ||
          (result.mode === "ready" && compareSemver(result.latest_version, updateInfo.latest_version) > 0)) {
        publishUpdate(result);
      }
    });
  };
  const updateChecker = createReleaseUpdateChecker({ objectRuntime, currentVersion: options.currentVersion, onUpdateInfoChanged: prepareUpdate });
  await updateChecker.init();
  prepareUpdate(updateChecker.getUpdateInfo());
  hub.register("system.checkUpdates", async () => {
    const status = await updateChecker.checkManual();
    if (status === "available" && updateInfo?.mode === "failed") prepareUpdate(updateChecker.getUpdateInfo());
    return { status, update_info: updateInfo };
  });

  let actualPort = 0;
  let quitting = false;

  appRuntime.attachShellController({
    async listWindows(appId?: string): Promise<RunningWindowInfo[]> {
      if (!hub.hasActivePeer()) return [];
      const res = await hub.callActivePeer<{ windows?: RunningWindowInfo[] }>(
        "window.list",
        appId ? { app_id: appId } : {}
      );
      return Array.isArray(res?.windows) ? res.windows : [];
    },
    async openWindow(params) {
      return hub.callActivePeer<{
        window_id: string;
        app_id: string;
        location: AppWindowLocation;
      }>("window.open", params);
    },
    async closeWindow(params) {
      const res = await hub.callActivePeer<{ closed?: boolean }>(
        "window.close",
        params
      );
      if (res?.closed) {
        appRuntime.notifyWindowClosed(params.window_id);
      }
      return { closed: Boolean(res?.closed) };
    },
    async closeAllForApp(appId: string) {
      if (!hub.hasActivePeer()) return;
      await hub
        .callActivePeer("window.closeAllForApp", { app_id: appId })
        .catch(() => undefined);
    },
    async setWindowMeta(params) {
      hub.broadcast("window.setMeta", params);
    },
    async callWindowTool(params) {
      return hub.callActivePeer<{ result: unknown }>("window.callTool", params);
    },
    async openVibeCommentPopup(payload) {
      await hub.callActivePeer("vibe.openCommentPopup", payload);
    },
    async closeVibeCommentPopup(payload) {
      await hub.callActivePeer("vibe.closeCommentPopup", payload);
    },
  });

  hub.register("system.getBootstrapSnapshot", async (): Promise<BootstrapSnapshot> => {
    const [desktop, notifications, recentRecords, storageOverview] =
      await Promise.all([
        objectRuntime.getDesktopSnapshot(),
        objectRuntime.listNotifications(),
        objectRuntime.listRecentRecords(),
        objectRuntime.getStorageOverview(),
      ]);
    return {
      dataRoot: objectRuntime.dataRoot,
      defaultDataRoot: objectRuntime.defaultDataRoot,
      storageOverview,
      updateInfo,
      currentVersion: updateChecker.currentVersion,
      preference: objectRuntime.getPreference(),
      workspaces: objectRuntime.getWorkspaces(),
      installedApps: appRuntime.listInstalledAppIds(),
      appCatalog: appRuntime.listCatalog(),
      permissions: objectRuntime.getPermissionsConfig(),
      recentRecords,
      desktop,
      harnesses: harnessRuntime.getHarnessesConfig(),
      sessions: harnessRuntime.listSessions(),
      notifications,
    };
  });

  hub.register("system.getStorageOverview", async () => {
    const storageOverview = await objectRuntime.getStorageOverview();
    return {
      data_root: objectRuntime.dataRoot,
      default_data_root: objectRuntime.defaultDataRoot,
      storage_overview: storageOverview,
    };
  });

  async function finalizeAndBroadcastMigration(res: DataRootMigrationResult) {
    await appRuntime.reloadCatalogNow();
    await objectRuntime.syncAllWorkspacesCrabuiFiles(appRuntime.listCatalog());
    await harnessRuntime.reloadSessionsFromDisk();
    await updateChecker.reloadFromCache();
    const [desktop, notifications, recentRecords] = await Promise.all([
      objectRuntime.getDesktopSnapshot(),
      objectRuntime.listNotifications(),
      objectRuntime.listRecentRecords(),
    ]);

    hub.broadcast("dataRoot.changed", {
      previous_data_root: res.previousDataRoot,
      data_root: res.dataRoot,
      default_data_root: res.defaultDataRoot,
      storage_overview: res.storageOverview,
    });
    hub.broadcast("workspaces.changed", {
      workspaces: objectRuntime.getWorkspaces(),
    });
    hub.broadcast("desktop.changed", { desktop });
    hub.broadcast("apps.changed", {
      installedApps: appRuntime.listInstalledAppIds(),
      appCatalog: appRuntime.listCatalog(),
    });
    hub.broadcast("recent.changed", { recentRecords });
    hub.broadcast("notifications.pushed", {
      notification: res.notification,
      notifications,
    });

    return {
      previous_data_root: res.previousDataRoot,
      data_root: res.dataRoot,
      default_data_root: res.defaultDataRoot,
      storage_overview: res.storageOverview,
      notification: res.notification,
    };
  }

  const quiesceBeforeDataRootMove = async (): Promise<void> => {
    appRuntime.closeActiveStreams();
    await harnessRuntime.abortAllRunningTurns();
    if (sshRuntime) {
      await sshRuntime.closeAll();
    }
  };

  hub.register("system.migrateDataRoot", async (params) => {
    requireIdleTransfers();
    const p = (params ?? {}) as { target_dir?: string };
    const targetDir = String(p.target_dir ?? "").trim();
    const res = await objectRuntime.migrateDataRoot({
      targetDir,
      onBeforeMove: quiesceBeforeDataRootMove,
      onProgress: async (evt) => {
        hub.broadcast("dataRoot.migrationProgress", evt);
        if (hub.hasActivePeer() && evt.percent < 100) {
          await new Promise((resolve) => setTimeout(resolve, 65));
        }
      },
    });
    return finalizeAndBroadcastMigration(res);
  });

  hub.register("system.resetDataRoot", async () => {
    requireIdleTransfers();
    const res = await objectRuntime.resetDataRoot({
      onBeforeMove: quiesceBeforeDataRootMove,
      onProgress: async (evt) => {
        hub.broadcast("dataRoot.migrationProgress", evt);
        if (hub.hasActivePeer() && evt.percent < 100) {
          await new Promise((resolve) => setTimeout(resolve, 65));
        }
      },
    });
    return finalizeAndBroadcastMigration(res);
  });

  hub.register("system.openExternalUrl", async (params) => {
    const p = (params ?? {}) as { url?: unknown };
    return toolRuntime.openExternalUrlFromShell(String(p.url ?? ""));
  });

  hub.register("preference.update", async (params) => {
    const raw = (params ?? {}) as { onboarding_completed?: unknown };
    if (
      raw.onboarding_completed === false &&
      !appRuntime.listInstalledAppIds().includes("editor") &&
      appRuntime.listCatalog().some((c) => c.app_id === "editor" && c.can_reinstall)
    ) {
      await appRuntime.reinstallApp("editor");
    }
    const updated = await objectRuntime.updatePreference(params ?? {});
    hub.broadcast("preference.changed", { preference: updated });
    return { preference: updated };
  });

  hub.register("workspace.create", async (params) => {
    const p = (params ?? {}) as { name?: string };
    const workspace = await objectRuntime.createWorkspace(String(p.name ?? ""));
    return { workspace, workspaces: objectRuntime.getWorkspaces() };
  });

  hub.register("workspace.mount", async (params) => {
    const p = (params ?? {}) as { host_path?: string };
    const workspace = await objectRuntime.mountWorkspace(
      String(p.host_path ?? "")
    );
    return { workspace, workspaces: objectRuntime.getWorkspaces() };
  });

  hub.register("workspace.remove", async (params) => {
    requireIdleTransfers();
    const p = (params ?? {}) as { workspace_id?: string };
    const id = String(p.workspace_id ?? "");
    await harnessRuntime.clearSessionsByWorkspace(id);
    await objectRuntime.removeWorkspace(id);
    return {
      removedId: id,
      workspaces: objectRuntime.getWorkspaces(),
      sessions: harnessRuntime.listSessions(),
    };
  });

  hub.register("hostFs.listDirectories", async (params) => {
    const p = (params ?? {}) as { segments?: string[]; includeFiles?: boolean };
    const segs = Array.isArray(p.segments)
      ? p.segments.map((s) => String(s))
      : undefined;
    return objectRuntime.listHostDirectories(segs, p.includeFiles === true);
  });

  hub.register("hostFs.transfer", async (params, peer) => {
    const request = params as HostTransfer;
    if (quitting || !request?.id || transfers.has(request.id) || objectRuntime.isMigrating()) {
      throw new Error("Invalid transfer or data migration in progress");
    }
    const abort = new AbortController();
    transfers.set(request.id, { abort, owner: peer });
    try {
      return await transferHostEntries(objectRuntime, request, abort.signal, (event) => {
        if (!peer.isOpen) abort.abort();
        else peer.notify("hostFs.progress", event);
      });
    } finally {
      transfers.delete(request.id);
    }
  });

  hub.register("hostFs.cancel", (params, peer) => {
    const task = transfers.get((params as { id: string }).id);
    if (task?.owner === peer) task.abort.abort();
    return {};
  });

  hub.register("desktop.list", async () => {
    return objectRuntime.getDesktopSnapshot();
  });

  hub.register("desktop.createEntry", async (params) => {
    const p = (params ?? {}) as {
      kind?: "file" | "folder";
      name?: string;
      locale?: PreferenceLocale;
      preferred_grid?: { col: number; row: number };
    };
    const kind = p.kind === "folder" ? "folder" : "file";
    const entry = await objectRuntime.createEntry({
      parentPath: "workspaces/desktop",
      kind,
      name: p.name,
      locale: p.locale,
      preferredGrid: p.preferred_grid,
    });
    const desktop = await objectRuntime.getDesktopSnapshot();
    return { entry, desktop };
  });

  hub.register("desktop.renameEntry", async (params) => {
    const p = (params ?? {}) as {
      path?: string;
      name?: string;
      new_name?: string;
    };
    const targetRel = p.path ?? `workspaces/desktop/${String(p.name ?? "")}`;
    const entry = await objectRuntime.renameEntry({
      path: targetRel,
      newName: String(p.new_name ?? ""),
    });
    const desktop = await objectRuntime.getDesktopSnapshot();
    return { entry, desktop };
  });

  hub.register("desktop.copyEntries", async (params) => {
    const p = (params ?? {}) as {
      source_paths?: string[];
      names?: string[];
      locale?: PreferenceLocale;
      preferred_grid?: { col: number; row: number };
    };
    const sourcePaths =
      p.source_paths ??
      (p.names ?? []).map((name) => `workspaces/desktop/${name}`);
    const entries = await objectRuntime.copyEntries({
      sourcePaths,
      targetDir: "workspaces/desktop",
      locale: p.locale,
      preferredGrid: p.preferred_grid,
    });
    const desktop = await objectRuntime.getDesktopSnapshot();
    return { entries, desktop };
  });

  hub.register("desktop.moveEntries", async (params) => {
    const p = (params ?? {}) as {
      source_paths?: string[];
      names?: string[];
      target_dir?: string;
      locale?: PreferenceLocale;
      preferred_grid?: { col: number; row: number };
    };
    const sourcePaths =
      p.source_paths ??
      (p.names ?? []).map((name) => `workspaces/desktop/${name}`);
    const entries = await objectRuntime.moveEntries({
      sourcePaths,
      targetDir: p.target_dir ?? "workspaces/desktop",
      locale: p.locale,
      preferredGrid: p.preferred_grid,
    });
    const desktop = await objectRuntime.getDesktopSnapshot();
    return { entries, desktop };
  });

  hub.register("desktop.deleteEntries", async (params) => {
    const p = (params ?? {}) as { paths?: string[]; names?: string[] };
    const paths =
      p.paths ?? (p.names ?? []).map((name) => `workspaces/desktop/${name}`);
    const deletedPaths = await objectRuntime.deleteEntries(paths);
    const desktop = await objectRuntime.getDesktopSnapshot();
    return { deletedPaths, desktop };
  });

  hub.register("desktop.updateGridPositions", async (params) => {
    const p = (params ?? {}) as {
      positions?: Record<string, DesktopGridCell>;
    };
    const desktop = await objectRuntime.updateDesktopGridPositions(
      p.positions ?? {}
    );
    return { desktop };
  });

  hub.register("desktop.createShortcut", async (params) => {
    const p = (params ?? {}) as {
      kind?: "app" | "workspace";
      target_id?: string;
      locale?: PreferenceLocale;
      preferred_grid?: { col: number; row: number };
    };
    const kind = p.kind === "workspace" ? "workspace" : "app";
    return objectRuntime.createDesktopShortcut({
      kind,
      targetId: String(p.target_id ?? ""),
      locale: p.locale,
      preferredGrid: p.preferred_grid,
    });
  });

  hub.register("fs.listDirectory", async (params) => {
    const p = (params ?? {}) as { path?: string };
    return objectRuntime.listDirectory(String(p.path ?? ""));
  });

  hub.register("fs.statPath", async (params) => {
    const p = (params ?? {}) as { path?: string };
    const entry = await objectRuntime.statPath(String(p.path ?? ""));
    return { entry };
  });

  hub.register("fs.createEntry", async (params) => {
    const p = (params ?? {}) as {
      parent_path?: string;
      path?: string;
      kind?: "file" | "folder";
      name?: string;
      locale?: PreferenceLocale;
      content?: string;
    };
    const entry = await objectRuntime.createEntry({
      parentPath: String(p.parent_path ?? p.path ?? ""),
      kind: p.kind === "folder" ? "folder" : "file",
      name: p.name,
      locale: p.locale,
      content: p.content,
    });
    return { entry };
  });

  hub.register("fs.renameEntry", async (params) => {
    const p = (params ?? {}) as { path?: string; new_name?: string };
    const entry = await objectRuntime.renameEntry({
      path: String(p.path ?? ""),
      newName: String(p.new_name ?? ""),
    });
    return { entry };
  });

  hub.register("fs.copyEntries", async (params) => {
    const p = (params ?? {}) as {
      source_paths?: string[];
      target_dir?: string;
      locale?: PreferenceLocale;
      preferred_grid?: { col: number; row: number };
    };
    const entries = await objectRuntime.copyEntries({
      sourcePaths: Array.isArray(p.source_paths)
        ? p.source_paths.map(String)
        : [],
      targetDir: String(p.target_dir ?? ""),
      locale: p.locale,
      preferredGrid: p.preferred_grid,
    });
    return { entries };
  });

  hub.register("fs.moveEntries", async (params) => {
    const p = (params ?? {}) as {
      source_paths?: string[];
      target_dir?: string;
      locale?: PreferenceLocale;
      preferred_grid?: { col: number; row: number };
    };
    const entries = await objectRuntime.moveEntries({
      sourcePaths: Array.isArray(p.source_paths)
        ? p.source_paths.map(String)
        : [],
      targetDir: String(p.target_dir ?? ""),
      locale: p.locale,
      preferredGrid: p.preferred_grid,
    });
    return { entries };
  });

  hub.register("fs.deleteEntries", async (params) => {
    const p = (params ?? {}) as { paths?: string[] };
    const deletedPaths = await objectRuntime.deleteEntries(
      Array.isArray(p.paths) ? p.paths.map(String) : []
    );
    return { deletedPaths };
  });

  hub.register("harness.saveConfig", async (params) => {
    const p = (params ?? {}) as { config?: unknown };
    const payload = "config" in p && p.config !== undefined ? p.config : params;
    const harnesses = await harnessRuntime.saveConfig(payload);
    return { harnesses };
  });

  hub.register("harness.resetCliMappings", async (params) => {
    const p = (params ?? {}) as { harness_id?: string };
    const harnesses = await harnessRuntime.resetCliMappings(
      String(p.harness_id ?? "")
    );
    return { harnesses };
  });

  hub.register("harness.refreshModels", async (params) => {
    const p = (params ?? {}) as { harness_id?: string };
    return harnessRuntime.refreshModels(String(p.harness_id ?? ""));
  });

  hub.register("session.list", () => {
    return { sessions: harnessRuntime.listSessions() };
  });

  hub.register("session.activate", async (params) => {
    const p = (params ?? {}) as { session_id?: string };
    const session = await harnessRuntime.activateSession(
      String(p.session_id ?? "")
    );
    return { session };
  });

  hub.register("session.selectModel", async (params) => {
    const p = (params ?? {}) as { session_id?: string; model_id?: string };
    return harnessRuntime.selectSessionModel(
      String(p.session_id ?? ""),
      String(p.model_id ?? "")
    );
  });

  hub.register("session.setReasoningEffort", async (params) => {
    const p = (params ?? {}) as {
      session_id?: string;
      reasoning_effort?: ReasoningEffortLevel;
    };
    const effort =
      typeof p.reasoning_effort === "string"
        ? sanitizeEffortToken(p.reasoning_effort)
        : "";
    return harnessRuntime.setSessionReasoningEffort(
      String(p.session_id ?? ""),
      effort
    );
  });

  hub.register("session.rename", async (params) => {
    const p = (params ?? {}) as { session_id?: string; title?: string };
    const session = await harnessRuntime.renameSession(
      String(p.session_id ?? ""),
      String(p.title ?? "")
    );
    return { session, sessions: harnessRuntime.listSessions() };
  });

  hub.register("session.delete", async (params) => {
    const p = (params ?? {}) as { session_id?: string };
    const deleted = await harnessRuntime.deleteSession(
      String(p.session_id ?? "")
    );
    return { deleted, sessions: harnessRuntime.listSessions() };
  });

  hub.register("session.clearByWorkspace", async (params) => {
    const p = (params ?? {}) as { workspace_id?: string };
    const clearedCount = await harnessRuntime.clearSessionsByWorkspace(
      String(p.workspace_id ?? "")
    );
    return { clearedCount, sessions: harnessRuntime.listSessions() };
  });

  hub.register("session.sendMessage", async (params) => {
    if (quitting) throw new Error("System is shutting down");
    const p = (params ?? {}) as {
      request_id?: string;
      session_id?: string;
      workspace_id?: string;
      harness_id?: string;
      content?: string;
      model_id?: string;
      reasoning_effort?: ReasoningEffortLevel;
      attached_windows?: AttachedWindowContext[];
      path_attachments?: ChatPathAttachment[];
      vibe_comments?: VibeCommentItem[];
    };
    const res = await harnessRuntime.submitMessage({
      request_id: p.request_id,
      session_id: p.session_id ? String(p.session_id) : undefined,
      workspace_id: String(p.workspace_id ?? ""),
      harness_id: String(p.harness_id ?? ""),
      content: String(p.content ?? ""),
      model_id: p.model_id ? String(p.model_id) : undefined,
      reasoning_effort:
        typeof p.reasoning_effort === "string"
          ? sanitizeEffortToken(p.reasoning_effort)
          : undefined,
      attached_windows: p.attached_windows,
      path_attachments: p.path_attachments,
      vibe_comments: p.vibe_comments,
    });
    return {
      session: res.session,
      turn_id: res.turn_id,
      user_message: res.user_message,
      agent_message: res.agent_message,
    };
  });

  hub.register("session.queueAction", async (params) => {
    if (quitting) throw new Error("System is shutting down");
    const p = params as { session_id: string; action: QueueAction; id?: string; turn_id?: string | null };
    await harnessRuntime.queueAction(String(p.session_id), p.action, String(p.id ?? ""), p.turn_id);
    return { ok: true };
  });

  hub.register("session.execution", async (params) => {
    const p = params as { session_id: string; message_id: string };
    return harnessRuntime.execution(String(p.session_id), String(p.message_id));
  });

  hub.register("session.abort", async (params) => {
    const p = (params ?? {}) as { session_id?: string; turn_id?: string };
    const aborted = await harnessRuntime.abortSession(
      String(p.session_id ?? ""), p.turn_id
    );
    return { aborted, sessions: harnessRuntime.listSessions() };
  });

  hub.register("notification.list", async () => {
    const notifications = await objectRuntime.listNotifications();
    return { notifications };
  });

  hub.register("notification.markRead", async (params) => {
    const p = (params ?? {}) as { id?: string };
    const notification = await objectRuntime.markNotificationRead(
      String(p.id ?? "")
    );
    const notifications = await objectRuntime.listNotifications();
    return { notification, notifications };
  });

  hub.register("notification.dismiss", async (params) => {
    const p = (params ?? {}) as { id?: string };
    const id = String(p.id ?? "");
    const removed = await objectRuntime.dismissNotification(id);
    const notifications = await objectRuntime.listNotifications();
    return { removed, removedId: id, notifications };
  });

  hub.register("notification.clearAll", async () => {
    await objectRuntime.clearAllNotifications();
    return { notifications: [] };
  });

  hub.register("app.listCatalog", () => {
    return {
      installedApps: appRuntime.listInstalledAppIds(),
      appCatalog: appRuntime.listCatalog(),
    };
  });

  hub.register("app.uninstall", async (params) => {
    const p = (params ?? {}) as { app_id?: string };
    return appRuntime.uninstallApp(String(p.app_id ?? ""));
  });

  hub.register("app.reinstall", async (params) => {
    const p = (params ?? {}) as { app_id?: string };
    return appRuntime.reinstallApp(String(p.app_id ?? ""));
  });

  hub.register("permission.getTable", () => {
    return { permissions: objectRuntime.getPermissionsConfig() };
  });

  hub.register("permission.update", async (params) => {
    const p = (params ?? {}) as {
      app_id?: string;
      category?: "directory" | "network" | "notification";
      scope_key?: string;
      state?: "unset" | PersistedDirectoryAccess | PersistedBinaryAccess;
    };
    const category =
      p.category === "network" || p.category === "notification"
        ? p.category
        : "directory";
    const permissions = await toolRuntime.updatePermissionSetting({
      appId: String(p.app_id ?? ""),
      category,
      scopeKey: p.scope_key ? String(p.scope_key) : undefined,
      state: p.state ?? "unset",
    });
    return { permissions };
  });

  hub.register("permission.resolvePrompt", async (params) => {
    const p = (params ?? {}) as {
      request_id?: string;
      decision?: PermissionDecision;
    };
    const decision: PermissionDecision =
      p.decision === "allow_once" || p.decision === "always_allow"
        ? p.decision
        : "deny";
    const resolved = await toolRuntime.resolvePermissionPrompt(
      String(p.request_id ?? ""),
      decision
    );
    return { resolved };
  });

  hub.register("window.didClose", (params) => {
    const p = (params ?? {}) as { window_id?: string };
    const winId = String(p.window_id ?? "").trim();
    if (winId) {
      appRuntime.notifyWindowClosed(winId);
    }
    return { ok: true };
  });

  hub.register("recent.record", async (params) => {
    const p = (params ?? {}) as { app_id?: string; path?: string };
    const recentRecords = await objectRuntime.recordRecentOpen(
      String(p.app_id ?? ""),
      String(p.path ?? "")
    );
    return { recentRecords };
  });

  hub.register("recent.list", async (params) => {
    const p = (params ?? {}) as { app_id?: string };
    const appId = p.app_id ? String(p.app_id) : undefined;
    const recentRecords = await objectRuntime.listRecentRecords(appId);
    return { recentRecords };
  });

  hub.register("system.restartForUpdate", async (params, peer) => {
    const version = (params as { version?: string })?.version;
    const ready = updateInfo;
    if (!ready?.can_restart || ready.mode !== "ready" || !options.onRestartForUpdate ||
        !version || version !== ready.latest_version || quitting) return { restarting: false };
    const busy = () => transfers.size > 0 || objectRuntime.isMigrating() || harnessRuntime.isBusy();
    if (busy()) return { restarting: false };
    quitting = true;
    let accepted = false;
    try {
      const windows = await peer.call<{ windows: RunningWindowInfo[] }>("window.list", {});
      if (!windows?.windows || windows.windows.some(w => w.close_guard) || busy() || ready !== updateInfo) {
        return { restarting: false };
      }
      accepted = await options.onRestartForUpdate(version);
      if (accepted) setTimeout(() => void onSystemQuit?.(true), 50);
      return { restarting: accepted };
    } finally {
      if (!accepted) quitting = false;
    }
  });

  hub.register("system.quit", () => {
    if (!quitting) {
      quitting = true;
      setTimeout(() => {
        void onSystemQuit?.();
      }, 25);
    }
    return { quitting: true };
  });

  const unsubscribePref = objectRuntime.onPreferenceChanged((preference) => {
    hub.broadcast("preference.changed", { preference });
  });
  const unsubscribeWs = objectRuntime.onWorkspacesChanged((workspaces) => {
    hub.broadcast("workspaces.changed", { workspaces });
  });
  const unsubscribeDesktop = objectRuntime.onDesktopChanged((desktop) => {
    hub.broadcast("desktop.changed", { desktop });
  });
  const unsubscribeFs = objectRuntime.onFsChanged((evt) => {
    hub.broadcast("fs.changed", evt);
  });
  const unsubscribeNotif = objectRuntime.onNotificationsChanged(
    (notifications) => {
      hub.broadcast("notifications.pushed", { notifications });
    }
  );
  const unsubscribePerm = objectRuntime.onPermissionsChanged((permissions) => {
    hub.broadcast("permissions.changed", { permissions });
  });
  const unsubscribeRecent = objectRuntime.onRecentChanged((recentRecords) => {
    hub.broadcast("recent.changed", { recentRecords });
  });

  const httpServer = http.createServer(async (req, res) => {
    const rawHost = typeof req.headers.host === "string" ? req.headers.host : "";
    const appSubdomainMatch = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.localhost:(\d+)$/.exec(
      rawHost
    );
    if (appSubdomainMatch && Number(appSubdomainMatch[2]) === actualPort) {
      const subAppId = appSubdomainMatch[1];
      if (!isValidCrabAppId(subAppId)) {
        res.writeHead(403, {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        });
        res.end("Forbidden: reserved subdomain");
        return;
      }
      await appRuntime.handleSubdomainRequest({
        appId: subAppId,
        port: actualPort,
        req,
        res,
      });
      return;
    }

    const expectedHost = `127.0.0.1:${actualPort}`;
    const expectedOrigin = `http://127.0.0.1:${actualPort}`;

    if (rawHost !== expectedHost) {
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Forbidden: invalid Host");
      return;
    }

    if (req.headers.origin && req.headers.origin !== expectedOrigin) {
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Forbidden: invalid Origin");
      return;
    }

    let pathname = "/";
    try {
      pathname = decodeURIComponent(
        new URL(req.url ?? "/", expectedOrigin).pathname
      );
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }

    if (req.method === "POST" && pathname === "/harness/invoke") {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let tooLarge = false;

      try {
        await new Promise<void>((resolve, reject) => {
          req.on("data", (chunk: Buffer) => {
            totalBytes += chunk.byteLength;
            if (totalBytes > 2 * 1024 * 1024) {
              tooLarge = true;
              req.resume();
              return;
            }
            chunks.push(chunk);
          });
          req.on("end", () => resolve());
          req.on("error", reject);
        });
      } catch {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "BadRequest", message: "Failed to read request body" },
          })
        );
        return;
      }

      if (tooLarge) {
        res.writeHead(413, {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "PayloadTooLarge", message: "Request body too large" },
          })
        );
        return;
      }

      let parsedBody: unknown;
      try {
        const rawText = Buffer.concat(chunks).toString("utf8");
        parsedBody = rawText.trim() ? JSON.parse(rawText) : {};
      } catch {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "InvalidJson", message: "Malformed JSON body" },
          })
        );
        return;
      }

      const invokeResult = await harnessRuntime.handleHarnessInvoke({
        authHeader: req.headers.authorization,
        body: parsedBody,
      });
      const outBuf = Buffer.from(JSON.stringify(invokeResult.payload), "utf8");
      res.writeHead(invokeResult.httpStatus, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": outBuf.byteLength,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(outBuf);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    if (pathname.startsWith("/crabui-app-icons/")) {
      const rest = pathname.slice("/crabui-app-icons/".length);
      const iconMatch = /^([a-z0-9]+(?:-[a-z0-9]+)*)\/(light|dark)\.svg$/.exec(
        rest
      );
      if (!iconMatch) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }
      const iconAppId = iconMatch[1];
      const iconTheme: "light" | "dark" =
        iconMatch[2] === "dark" ? "dark" : "light";
      const svgBuf =
        (await objectRuntime.readAppIconSvg(iconAppId, iconTheme)) ??
        Buffer.from(
          iconTheme === "dark"
            ? FALLBACK_APP_ICON_DARK
            : FALLBACK_APP_ICON_LIGHT,
          "utf8"
        );
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Content-Length": svgBuf.byteLength,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : svgBuf);
      return;
    }

    if (pathname.startsWith("/crabui-fonts/")) {
      const fontRel = pathname.slice("/crabui-fonts/".length);
      const hit = await readStaticFileWithinRoot(fontsDir, fontRel);
      if (!hit) {
        if (fontRel === "fonts.css") {
          res.writeHead(200, {
            "Content-Type": "text/css; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          });
          res.end("");
          return;
        }
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": resolveMimeType(fontRel),
        "Content-Length": hit.content.byteLength,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : hit.content);
      return;
    }

    const isHtmlEntry = pathname === "/" || pathname === "/index.html";
    if (!isHtmlEntry && l2DistDir) {
      const assetHit = await readStaticFileWithinRoot(l2DistDir, pathname);
      if (assetHit) {
        res.writeHead(200, {
          "Content-Type": resolveMimeType(pathname),
          "Content-Length": assetHit.content.byteLength,
          "X-Content-Type-Options": "nosniff",
        });
        res.end(req.method === "HEAD" ? undefined : assetHit.content);
        return;
      }
    }

    if (!isHtmlEntry && path.extname(pathname) !== "") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const indexHit = l2DistDir
      ? await readStaticFileWithinRoot(l2DistDir, "index.html")
      : null;
    const baseHtml = indexHit
      ? indexHit.content.toString("utf8")
      : "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"/><title>CrabUI</title></head><body><div id=\"root\"></div></body></html>";

    const injected = injectBootTokenIntoHtml(baseHtml, shellBootToken);
    const bodyBuf = Buffer.from(injected, "utf8");
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": bodyBuf.byteLength,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : bodyBuf);
  });

  const activeSockets = new Set<net.Socket>();
  httpServer.on("connection", (socket) => {
    activeSockets.add(socket);
    socket.on("close", () => {
      activeSockets.delete(socket);
    });
  });

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const expectedHost = `127.0.0.1:${actualPort}`;
    const expectedOrigin = `http://127.0.0.1:${actualPort}`;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url ?? "/", expectedOrigin);
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (parsedUrl.pathname !== "/ws/bridge") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const validHost = req.headers.host === expectedHost;
    const validOrigin = req.headers.origin === expectedOrigin;
    const validToken = verifyBootToken(
      parsedUrl.searchParams.get("token"),
      shellBootToken
    );

    if (!validHost || !validOrigin || !validToken) {
      socket.write(
        "HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nForbidden"
      );
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      const attached = hub.attachPeer({
        get isOpen() {
          return ws.readyState === ws.OPEN;
        },
        send(data: string, onFlushed?: () => void) {
          ws.send(data, () => {
            onFlushed?.();
          });
        },
        close(code?: number, reason?: string) {
          if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
            ws.close(code, reason);
          }
        },
      });

      ws.on("message", (rawData) => {
        const str =
          typeof rawData === "string"
            ? rawData
            : Buffer.isBuffer(rawData)
              ? rawData.toString("utf8")
              : Array.isArray(rawData)
                ? Buffer.concat(rawData).toString("utf8")
                : Buffer.from(rawData).toString("utf8");
        attached.onMessage(str);
      });

      ws.on("close", () => {
        for (const task of transfers.values()) if (task.owner === attached.peer) task.abort.abort();
        attached.onClose();
      });
    });
  });

  const requestedPort = options.port ?? 19720;
  if (options.explicitPort) {
    actualPort = await listenOnce(httpServer, requestedPort);
  } else {
    let candidate = requestedPort;
    let bound = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        actualPort = await listenOnce(httpServer, candidate);
        bound = true;
        break;
      } catch (err) {
        const errno = err as NodeJS.ErrnoException;
        if (errno.code === "EADDRINUSE") {
          candidate++;
          continue;
        }
        throw err;
      }
    }
    if (!bound) {
      throw new Error(`Unable to find available port starting from ${requestedPort}`);
    }
  }

  let closed = false;

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    hub,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      updateChecker.close();
      unsubscribePref();
      unsubscribeWs();
      unsubscribeDesktop();
      unsubscribeFs();
      unsubscribeNotif();
      unsubscribePerm();
      unsubscribeRecent();
      hub.closeAll();

      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });

      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        for (const sock of activeSockets) {
          sock.destroy();
        }
      });
    },
  };
}
