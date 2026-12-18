import path from "node:path";
import type { HostPreferenceSummary } from "@crabui/l1";
import type {
  BrowserWindow,
  Menu as ElectronMenu,
  NativeImage,
  NativeTheme,
  Tray as ElectronTray,
} from "electron";

export interface TrayIconVariant {
  filename: string;
  isTemplate: boolean;
}

export interface TrayMenuLabels {
  tooltip: string;
  showLabel: string;
  quitLabel: string;
}

export interface ElectronTrayRuntimeApi {
  Menu: Pick<typeof ElectronMenu, "buildFromTemplate">;
  Tray: new (image: NativeImage | string) => Pick<
    ElectronTray,
    "setImage" | "setToolTip" | "setContextMenu" | "on" | "destroy"
  >;
  nativeImage: {
    createFromPath(filePath: string): NativeImage;
    createEmpty(): NativeImage;
  };
  nativeTheme: Pick<NativeTheme, "shouldUseDarkColors" | "on" | "off">;
}

export function resolveTrayIconVariant(
  platform: NodeJS.Platform,
  theme: "light" | "dark"
): TrayIconVariant {
  if (platform === "darwin") {
    return {
      filename: "tray-templateTemplate.png",
      isTemplate: true,
    };
  }
  return {
    filename: theme === "dark" ? "tray-dark.png" : "tray-light.png",
    isTemplate: false,
  };
}

export function buildTrayMenuLabels(
  locale: "zh-CN" | "en-US"
): TrayMenuLabels {
  if (locale === "en-US") {
    return {
      tooltip: "CrabUI",
      showLabel: "Show CrabUI",
      quitLabel: "Quit CrabUI",
    };
  }
  return {
    tooltip: "CrabUI",
    showLabel: "显示 CrabUI",
    quitLabel: "退出 CrabUI",
  };
}

function loadTrayNativeImage(
  nativeImageApi: ElectronTrayRuntimeApi["nativeImage"],
  trayIconsDir: string,
  variant: TrayIconVariant
): NativeImage {
  const iconPath = path.join(trayIconsDir, variant.filename);
  let img = nativeImageApi.createFromPath(iconPath);
  if (img.isEmpty()) {
    img = nativeImageApi.createEmpty();
  }
  if (variant.isTemplate) {
    img.setTemplateImage(true);
  }
  return img;
}

export interface CreateHostTrayOptions {
  electronApi: ElectronTrayRuntimeApi;
  trayIconsDir: string;
  initialPreference: HostPreferenceSummary;
  getMainWindow: () => BrowserWindow | null;
  onRequestQuit: () => void;
}

export interface HostTrayHandle {
  updatePreference(pref: HostPreferenceSummary): void;
  destroy(): void;
}

export function createHostTray(options: CreateHostTrayOptions): HostTrayHandle {
  const { Menu, Tray, nativeImage, nativeTheme } = options.electronApi;
  let currentPref: HostPreferenceSummary = { ...options.initialPreference };

  const resolveEffectiveTheme = (): "light" | "dark" => {
    if (process.platform === "win32" || process.platform === "linux") {
      return nativeTheme.shouldUseDarkColors ? "dark" : currentPref.theme;
    }
    return currentPref.theme;
  };

  const revealMainWindow = () => {
    const win = options.getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) {
      win.restore();
    }
    if (!win.isVisible()) {
      win.show();
    }
    if (!win.isFullScreen()) {
      win.setFullScreen(true);
    }
    win.focus();
  };

  const initialVariant = resolveTrayIconVariant(
    process.platform,
    resolveEffectiveTheme()
  );
  const tray = new Tray(
    loadTrayNativeImage(nativeImage, options.trayIconsDir, initialVariant)
  );

  const refreshTrayUi = () => {
    const variant = resolveTrayIconVariant(
      process.platform,
      resolveEffectiveTheme()
    );
    tray.setImage(
      loadTrayNativeImage(nativeImage, options.trayIconsDir, variant)
    );

    const labels = buildTrayMenuLabels(currentPref.locale);
    tray.setToolTip(labels.tooltip);
    const contextMenu = Menu.buildFromTemplate([
      {
        label: labels.showLabel,
        click: revealMainWindow,
      },
      { type: "separator" },
      {
        label: labels.quitLabel,
        click: () => {
          options.onRequestQuit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
  };

  refreshTrayUi();

  if (process.platform !== "darwin") {
    tray.on("click", revealMainWindow);
  }

  const onNativeThemeUpdated = () => {
    refreshTrayUi();
  };
  nativeTheme.on("updated", onNativeThemeUpdated);

  return {
    updatePreference(pref: HostPreferenceSummary) {
      currentPref = { ...pref };
      refreshTrayUi();
    },
    destroy() {
      nativeTheme.off("updated", onNativeThemeUpdated);
      tray.destroy();
    },
  };
}
