import path from "node:path";
import {
  bootstrapL1,
  resolveBootstrapDataRoot,
  type L1RuntimeInstance,
} from "@crabui/l1";
import {
  BrowserWindow,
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
  assetsRoot: string;
  l2DistDir: string;
  trayIconsDir: string;
}

function resolveHostPaths(): HostPaths {
  if (app.isPackaged) {
    return {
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
    assetsRoot: path.join(mainRoot, "assets"),
    l2DistDir: path.join(mainRoot, "packages", "l2-shell", "dist"),
    trayIconsDir: path.join(hostPkgDir, "dist", "tray-icons"),
  };
}

let mainWindow: BrowserWindow | null = null;
let runtime: L1RuntimeInstance | null = null;
let trayHandle: HostTrayHandle | null = null;
let detachNetGuard: (() => void) | null = null;
let unsubscribePref: (() => void) | null = null;
let l1Closed = false;
let shuttingDown = false;

async function shutdownHostAndQuit(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  unsubscribePref?.();
  unsubscribePref = null;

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

  app.quit();
}

async function bootElectronHost(): Promise<void> {
  Menu.setApplicationMenu(null);
  if (process.platform === "win32") app.setAppUserModelId("dev.crabui.desktop");

  const explicitDataDir = process.env.CRABUI_DATA_DIR?.trim() || undefined;
  const { dataRoot } = await resolveBootstrapDataRoot({ explicitDataDir });
  const { assetsRoot, l2DistDir, trayIconsDir } = resolveHostPaths();

  const l1 = await bootstrapL1({
    dataRoot,
    assetsRoot,
    l2DistDir,
    onOpenExternalUrl: async (url) => {
      await shell.openExternal(url);
    },
    onQuit: () => {
      l1Closed = true;
      void shutdownHostAndQuit();
    },
  });
  runtime = l1;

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
    initialPreference: l1.getPreferenceSummary(),
    getMainWindow: () => mainWindow,
    onRequestQuit: () => {
      void shutdownHostAndQuit();
    },
  });

  unsubscribePref = l1.onPreferenceSummaryChanged((pref) => {
    trayHandle?.updatePreference(pref);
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

  void app.whenReady().then(bootElectronHost).catch((err) => {
    process.stderr.write(
      `CrabUI Electron host failed to start: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`
    );
    l1Closed = true;
    app.exit(1);
  });
}
