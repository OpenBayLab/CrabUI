import path from "node:path";
import type {
  SystemUpdateInfo,
  PermissionDecision,
  PermissionPromptPayload,
} from "@crabui/shell-bridge";
import { createAppRuntime } from "./app-runtime/index";
import { createHarnessRuntime } from "./harness-runtime/index";
import { createObjectRuntime } from "./object-runtime/index";
import { startL1Server, type L1ServerHandle } from "./server/index";
import { createSshRuntime } from "./ssh-runtime/index";
import { createToolRuntime } from "./tool-runtime/index";

export interface BootstrapL1Options {
  dataRoot: string;
  assetsRoot: string;
  homedir?: string;
  port?: number;
  explicitPort?: boolean;
  l2DistDir?: string;
  onUpdate?: (info: SystemUpdateInfo, done: (info: SystemUpdateInfo) => void) => void;
  currentVersion?: string;
  onRestartForUpdate?: (version: string) => Promise<boolean>;
  onQuit?: (restart?: boolean) => void | Promise<void>;
  onPermissionPromptOverride?: (
    payload: PermissionPromptPayload
  ) => PermissionDecision | void | Promise<PermissionDecision | void>;
  onOpenExternalUrl?: (url: string) => void | Promise<void>;
}

export interface AppConsoleLogEntry {
  appId: string;
  runId?: string;
  level: string;
  text: string;
  timestamp?: string;
}

export interface HostPreferenceSummary {
  theme: "light" | "dark";
  locale: "zh-CN" | "en-US";
}

export interface L1RuntimeInstance {
  readonly port: number;
  readonly url: string;
  readonly dataRoot: string;
  readonly defaultDataRoot: string;
  readonly assetsRoot: string;
  appendAppConsoleLog(entry: AppConsoleLogEntry): Promise<void>;
  getPreferenceSummary(): HostPreferenceSummary;
  onPreferenceSummaryChanged(
    listener: (pref: HostPreferenceSummary) => void
  ): () => void;
  close(): Promise<void>;
}

export async function bootstrapL1(
  options: BootstrapL1Options
): Promise<L1RuntimeInstance> {
  const dataRoot = path.resolve(options.dataRoot);
  const assetsRoot = path.resolve(options.assetsRoot);
  const objectRuntime = createObjectRuntime({
    dataRoot,
    assetsRoot,
    homedir: options.homedir,
  });
  await objectRuntime.init();

  const sshRuntime = createSshRuntime({ objectRuntime });

  let serverRef: L1ServerHandle | null = null;
  let broadcastFn: ((method: string, params?: unknown) => void) | null = null;

  const toolRuntime = createToolRuntime({
    objectRuntime,
    sshRuntime,
    onPromptPermission: async (payload) => {
      if (options.onPermissionPromptOverride) {
        return options.onPermissionPromptOverride(payload);
      }
      if (!serverRef || !serverRef.hub.hasActivePeer()) {
        throw new Error("No active L2 Shell connection to prompt user");
      }
      serverRef.hub.broadcast("permission.prompt", payload);
    },
    onPermissionBlocked: (evt) => {
      broadcastFn?.("permission.blocked", evt);
    },
    onOpenExternalUrl: options.onOpenExternalUrl,
    onNotifyShellExternalUrl: (evt) => {
      broadcastFn?.("system.openExternalUrl", evt);
    },
  });

  const appRuntime = createAppRuntime({
    objectRuntime,
    toolRuntime,
    sshRuntime,
    onAppsChanged: (evt) => {
      void objectRuntime
        .syncAllWorkspacesCrabuiFiles(evt.appCatalog)
        .catch(() => undefined);
      broadcastFn?.("apps.changed", evt);
    },
    onNotificationsPushed: (evt) => {
      broadcastFn?.("notifications.pushed", evt);
    },
  });
  await appRuntime.init();
  await objectRuntime.syncAllWorkspacesCrabuiFiles(appRuntime.listCatalog());

  const harnessRuntime = createHarnessRuntime({
    objectRuntime,
    onHarnessesChanged: (harnesses) => {
      broadcastFn?.("harnesses.changed", { harnesses });
    },
    onSessionsChanged: (sessions) => {
      broadcastFn?.("sessions.changed", { sessions });
    },
    onProgress: (evt) => broadcastFn?.("session.turnProgress", evt),
    onStreamChunk: (evt) => {
      broadcastFn?.("session.streamChunk", evt);
    },
    onArtifactsDelivered: (evt) => {
      broadcastFn?.("session.artifactsDelivered", evt);
    },
    onTurnCompleted: (evt) => {
      broadcastFn?.("session.turnCompleted", evt);
    },
    onNotificationsPushed: (evt) => {
      broadcastFn?.("notifications.pushed", evt);
    },
  });
  await harnessRuntime.init();

  harnessRuntime.attachAppCollaborationHandlers({
    listApps: (args) => appRuntime.listAppsForHarness(args),
    listAppWindows: (args) => appRuntime.listAppWindowsForHarness(args),
    openAppWindow: (args) => appRuntime.openAppWindowForHarness(args),
    callAppTool: (args, harnessLabel) =>
      appRuntime.callAppToolForHarness(args, harnessLabel),
    closeAppWindow: (args) => appRuntime.closeAppWindowForHarness(args),
  });

  let closingPromise: Promise<void> | null = null;

  const closeAll = async (): Promise<void> => {
    if (closingPromise) return closingPromise;
    closingPromise = (async () => {
      await harnessRuntime.close();
      await sshRuntime.closeAll();
      toolRuntime.close();
      await appRuntime.close();
      if (serverRef) {
        await serverRef.close();
      }
      await objectRuntime.close();
    })();
    return closingPromise;
  };

  const server = await startL1Server({
    port: options.port,
    explicitPort: options.explicitPort,
    objectRuntime,
    toolRuntime,
    appRuntime,
    harnessRuntime,
    sshRuntime,
    l2DistDir: options.l2DistDir ? path.resolve(options.l2DistDir) : undefined,
    onUpdate: options.onUpdate,
    currentVersion: options.currentVersion,
    onRestartForUpdate: options.onRestartForUpdate,
    onSystemQuit: async (restart) => {
      await closeAll();
      await options.onQuit?.(restart);
    },
  });
  serverRef = server;

  toolRuntime.setSelfLoopbackPort(server.port);
  harnessRuntime.setApiUrl(server.url);
  broadcastFn = (method: string, params?: unknown) => {
    server.hub.broadcast(method, params);
  };

  return {
    port: server.port,
    url: server.url,
    get dataRoot() {
      return objectRuntime.dataRoot;
    },
    get defaultDataRoot() {
      return objectRuntime.defaultDataRoot;
    },
    assetsRoot,
    appendAppConsoleLog: (entry) => appRuntime.appendExternalConsoleLog(entry),
    getPreferenceSummary() {
      const pref = objectRuntime.getPreference();
      return {
        theme: pref.theme,
        locale: pref.locale,
      };
    },
    onPreferenceSummaryChanged(listener) {
      return objectRuntime.onPreferenceChanged((pref) => {
        listener({
          theme: pref.theme,
          locale: pref.locale,
        });
      });
    },
    close: closeAll,
  };
}
