import path from "node:path";
import type { AppConsoleLogEntry, HostPreferenceSummary } from "@crabui/l1";
import hostPackage from "../package.json";
import { selectCore, stageCore, stagedVersion, updateError } from "./core-update";
import {
  BrowserWindow,
  dialog,
  utilityProcess,
  Menu,
  Tray,
  app,
  nativeImage,
  nativeTheme,
  shell,
} from "electron";
import { installElectronNetGuard } from "./net-guard";
import { createHostTray, type HostTrayHandle } from "./tray";

// 必须在 Chromium 网络栈初始化前写入回环子域解析与代理旁路开关，确保 <app>.localhost 直连本机 L1
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.localhost 127.0.0.1");
app.commandLine.appendSwitch("proxy-bypass-list", "<-loopback>");

interface HostPaths {
  worker: string;
  assetsRoot: string;
  l2DistDir: string;
  trayIconsDir: string;
}

function resolveHostPaths(): HostPaths {
  if (app.isPackaged) {
    return {
      worker: path.join(process.resourcesPath, "core.cjs"),
      assetsRoot: path.join(process.resourcesPath, "assets"),
      l2DistDir: path.join(process.resourcesPath, "l2-shell"),
      trayIconsDir: path.join(process.resourcesPath, "tray-icons"),
    };
  }

  const appPath = path.resolve(app.getAppPath());
  const normalizedSuffix = path.join("dist", "app");
  const hostPkgDir = appPath.endsWith(normalizedSuffix)
    ? path.resolve(appPath, "..", "..")
    : appPath;
  const mainRoot = path.resolve(hostPkgDir, "..", "..");

  return {
    worker: path.join(hostPkgDir, "dist", "core.cjs"),
    assetsRoot: path.join(mainRoot, "assets"),
    l2DistDir: path.join(mainRoot, "packages", "l2-shell", "dist"),
    trayIconsDir: path.join(hostPkgDir, "dist", "tray-icons"),
  };
}

let mainWindow: BrowserWindow | null = null;
let runtime: { close(): Promise<void> } | null = null;
let trayHandle: HostTrayHandle | null = null;
let detachNetGuard: (() => void) | null = null;
let l1Closed = false;
let shuttingDown = false;

async function shutdownHostAndQuit(restart = false): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;


  detachNetGuard?.();
  detachNetGuard = null;

  trayHandle?.destroy();
  trayHandle = null;

  if (runtime && !l1Closed) {
    try {
      await runtime.close();
    } finally {
      l1Closed = true;
    }
  } else {
    l1Closed = true;
  }

  if (restart) {
    const image = process.platform === "linux" && process.env.APPIMAGE;
    // Electron drops the original launch flags when only execPath is overridden.
    app.relaunch(image && path.isAbsolute(image) ? { execPath: image, args: process.argv.slice(1) } : {});
  }
  app.quit();
}

function showFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write("CrabUI Core: " + message + "\n");
  dialog.showErrorBox("CrabUI Core", message);
  app.exit(1);
}

async function launchCore() {
  const paths = resolveHostPaths();
  const dir = path.join(app.getPath("userData"), "core");
  const installed = app.isPackaged ? await selectCore(dir, app.getVersion(), hostPackage.version) : undefined;
  const running = installed ? path.basename(installed) : app.getVersion();
  if (installed) {
    paths.assetsRoot = path.join(installed, "assets");
    paths.l2DistDir = path.join(installed, "l2-shell");
    paths.worker = path.join(installed, "core.cjs");
  }
  const child = utilityProcess.fork(paths.worker, [], { serviceName: "CrabUI Core" });
  let closing = false;
  const exit = new Promise<void>(resolve => child.once("exit", code => {
    resolve();
    if (!closing && !shuttingDown) showFailure("Core exited with code " + code);
  }));
  runtime = {
    async close() {
      closing = true;
      child.postMessage({ type: "close" });
      const timeout = setTimeout(() => child.kill(), 10000);
      await exit;
      clearTimeout(timeout);
    },
  };
  return new Promise<{ port: number; url: string; pref: HostPreferenceSummary;
    appendAppConsoleLog(entry: AppConsoleLogEntry): void }>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Core startup timed out")), 60000);
    let chain = Promise.resolve();
    let downloaded: string | undefined;
    let restartApproved = false;
    child.on("message", msg => {
      if (msg.type === "ready") {
        clearTimeout(timeout);
        resolve({ ...msg, appendAppConsoleLog: (entry: AppConsoleLogEntry) => child.postMessage({ type: "log", entry }) });
      } else if (msg.type === "error") {
        reject(new Error(msg.message));
      } else if (msg.type === "quit") {
        void shutdownHostAndQuit(restartApproved && msg.restart === true);
      } else if (msg.type === "prepareRestart" && app.isPackaged) {
        chain = chain.then(async () => {
          const version = await stagedVersion(dir, running, hostPackage.version).catch(() => undefined);
          restartApproved = Boolean(version && version === downloaded && version === msg.version && !shuttingDown);
          if (!closing) child.postMessage({ type: "restartPrepared", accepted: restartApproved });
        });
      } else if (msg.type === "preference") {
        trayHandle?.updatePreference(msg.pref);
      } else if (msg.type === "open" && /^https?:\/\//i.test(msg.url)) {
        void shell.openExternal(msg.url);
      } else if (msg.type === "update" && app.isPackaged) {
        chain = chain.then(async () => {
          if (closing || restartApproved) return;
          const info = await stageCore(dir, running, hostPackage.version, msg.info)
            .catch(err => ({ ...msg.info, mode: "failed", error: updateError(err) }));
          if (info.mode === "ready") {
            downloaded = info.latest_version;
            info.can_restart = true;
          }
          if (!closing) child.postMessage({ type: "updated", info });
        });
      }
    });
    child.postMessage({ type: "start", paths: { ...paths, automatic: app.isPackaged, canRestart: app.isPackaged, running } });
  });
}

async function bootElectronHost(): Promise<void> {
  Menu.setApplicationMenu(null);
  if (process.platform === "win32") app.setAppUserModelId("dev.crabui.desktop");

  const { trayIconsDir } = resolveHostPaths();
  const l1 = await launchCore();

  const win = new BrowserWindow({
    title: "CrabUI",
    ...(process.platform === "win32" && app.isPackaged
      ? { icon: path.join(process.resourcesPath, "icon.ico") }
      : {}),
    show: false,
    fullscreen: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#0B0C0E",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow = win;

  detachNetGuard = installElectronNetGuard(
    win.webContents.session,
    win.webContents,
    l1.port,
    (entry) => l1.appendAppConsoleLog(entry)
  );

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (!targetUrl.startsWith(l1.url)) {
      event.preventDefault();
    }
  });

  win.on("closed", () => {
    mainWindow = null;
  });

  trayHandle = createHostTray({
    electronApi: {
      Menu,
      Tray,
      nativeImage,
      nativeTheme,
    },
    trayIconsDir,
    initialPreference: l1.pref,
    getMainWindow: () => mainWindow,
    onRequestQuit: () => {
      void shutdownHostAndQuit();
    },
  });


  await win.loadURL(l1.url);
  if (!win.isDestroyed()) {
    win.show();
    win.focus();
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  l1Closed = true;
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.on("before-quit", (event) => {
    if (!l1Closed) {
      event.preventDefault();
      void shutdownHostAndQuit();
    }
  });

  app.on("window-all-closed", () => {
    void shutdownHostAndQuit();
  });

  void app.whenReady().then(bootElectronHost).catch(showFailure);
}
