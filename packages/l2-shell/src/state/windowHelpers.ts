import type {
  AppCatalogEntry,
  DesktopGridCell,
  WindowTarget,
} from "@crabui/shell-bridge";
import {
  TASKBAR_HEIGHT,
  TOPBAR_HEIGHT,
  getStageViewport,
  type AppId,
} from "@crabui/ui";

export type SnapZone = "left" | "right" | "max" | "center";
export type OnboardingStage = "setup" | "waiting" | "failed" | "done";
export type SettingsSection =
  | "appearance"
  | "typography"
  | "harness"
  | "apps"
  | "storage";

export interface AgentRightTab {
  id: string;
  winId: string;
  appId: AppId;
}

export const L0_SECOND_LEVEL_DIRS = [
  "apps",
  "configs",
  "sessions",
  "logs",
] as const;

export interface GridCoord {
  col: number;
  row: number;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowOpenOptions {
  dirPath?: string;
  targetPath?: string;
  target?: WindowTarget | null;
  selectRelPath?: string;
  location?: "desktop" | "agent_right" | "headless";
  newWindow?: boolean;
  explicitWinId?: string;
  reload?: boolean;
  forceVibeMode?: boolean;
}

export interface WindowActiveToolCall {
  toolName: string;
  harnessLabel: string;
}

export interface WindowInstance {
  winId: string;
  appId: AppId;
  isOpen: boolean;
  isMinimized: boolean;
  isFullscreen: boolean;
  attachedToAgent?: boolean;
  isHeadless?: boolean;
  snapZone: SnapZone | null;
  bounds: WindowBounds;
  restoreBounds: WindowBounds;
  zIndex: number;
  createdOrder: number;
  runId: string;
  reloadNonce: number;
  closeGuard?: boolean;
  helpOpen?: boolean;
  dirPath?: string;
  targetPath?: string;
  target?: WindowTarget | null;
  selectRelPath?: string;
  customTitle?: string;
  vibeMode?: boolean;
  toolsReady?: boolean;
  activeToolCall?: WindowActiveToolCall | null;
}

export const DESKTOP_GRID = {
  originX: 14,
  originY: 18,
  cellW: 96,
  cellH: 104,
} as const;

const FIXED_WINDOW_WIDTH = 860;
const FIXED_WINDOW_HEIGHT = 580;

export const L2_BUILTIN_SYSTEM_APPS: readonly AppId[] = [
  "agent-chat",
  "files",
  "settings",
];

export function isL2BuiltinApp(appId: AppId): boolean {
  return (
    appId === "agent-chat" || appId === "files" || appId === "settings"
  );
}

export function isCrabAppId(appId: AppId): boolean {
  return !isL2BuiltinApp(appId);
}

export function windowHasOpenTarget(
  win: Pick<WindowInstance, "appId" | "dirPath" | "targetPath" | "target">
): boolean {
  if (win.appId === "files") {
    return Boolean(win.dirPath);
  }
  return Boolean(
    win.targetPath ||
      win.target?.path ||
      (win.target?.params && Object.keys(win.target.params).length > 0)
  );
}

export function resolveWasdZone(key: string): SnapZone | null {
  const k = key.toLowerCase();
  if (k === "a") return "left";
  if (k === "d") return "right";
  if (k === "w") return "max";
  if (k === "s") return "center";
  return null;
}

export function getDesktopGridLimits(): { cols: number; rows: number } {
  const { vw, vh } = getStageViewport();
  const workH = vh - TOPBAR_HEIGHT - TASKBAR_HEIGHT;
  return {
    cols: Math.max(
      4,
      Math.floor((vw - DESKTOP_GRID.originX * 2) / DESKTOP_GRID.cellW)
    ),
    rows: Math.max(
      5,
      Math.floor((workH - DESKTOP_GRID.originY * 2) / DESKTOP_GRID.cellH)
    ),
  };
}

export function findNearestFreeDesktopCell(
  occupiedMap: Record<string, DesktopGridCell | GridCoord>,
  activeNames: ReadonlySet<string>,
  preferredCol = 0,
  preferredRow = 0
): GridCoord {
  const { cols, rows } = getDesktopGridLimits();
  const clampedCol = Math.max(0, Math.min(cols - 1, preferredCol));
  const clampedRow = Math.max(0, Math.min(rows - 1, preferredRow));
  const used = new Set<string>();
  activeNames.forEach((name) => {
    const pos = occupiedMap[name];
    if (pos) used.add(`${pos.col},${pos.row}`);
  });
  if (!used.has(`${clampedCol},${clampedRow}`)) {
    return { col: clampedCol, row: clampedRow };
  }
  let best: GridCoord = { col: 0, row: 0 };
  let bestDist = Number.POSITIVE_INFINITY;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      if (!used.has(`${c},${r}`)) {
        const d = Math.hypot(c - clampedCol, r - clampedRow);
        if (d < bestDist) {
          bestDist = d;
          best = { col: c, row: r };
        }
      }
    }
  }
  return best;
}

export function computeFixedWindowBounds(cascadeIndex = 0): WindowBounds {
  const { vw, vh } = getStageViewport();
  const workH = vh - TOPBAR_HEIGHT - TASKBAR_HEIGHT;
  const winW = Math.min(FIXED_WINDOW_WIDTH, Math.max(580, vw - 24));
  const winH = Math.min(FIXED_WINDOW_HEIGHT, Math.max(380, workH - 20));
  const leftClear =
    vw >= 1360
      ? 316
      : vw >= 1120
        ? 216
        : Math.max(12, Math.floor((vw - winW) / 2));
  const maxX = Math.max(12, vw - winW - 12);
  const minX = Math.min(leftClear, maxX);
  const baseX = Math.max(
    minX,
    Math.round(minX + (vw - minX - winW) / 2 - 36)
  );
  const maxY = Math.max(
    TOPBAR_HEIGHT + 10,
    vh - TASKBAR_HEIGHT - winH - 12
  );
  const minY = Math.min(TOPBAR_HEIGHT + 14, maxY);
  const baseY = Math.max(
    minY,
    Math.round(TOPBAR_HEIGHT + (workH - winH) / 2 - 26)
  );
  const step = cascadeIndex % 6;
  const x = Math.min(maxX, baseX + step * 28);
  const y = Math.min(maxY, baseY + step * 24);
  return {
    x,
    y,
    width: winW,
    height: winH,
  };
}

export function computeSnapBounds(zone: SnapZone): WindowBounds {
  const { vw, vh } = getStageViewport();
  const pad = 10;
  const gap = 10;
  const areaX = pad;
  const areaY = TOPBAR_HEIGHT + pad;
  const areaW = Math.max(560, vw - pad * 2);
  const areaH = Math.max(380, vh - TOPBAR_HEIGHT - TASKBAR_HEIGHT - pad * 2);
  const halfW = Math.floor((areaW - gap) / 2);

  switch (zone) {
    case "left":
      return { x: areaX, y: areaY, width: halfW, height: areaH };
    case "right":
      return {
        x: areaX + halfW + gap,
        y: areaY,
        width: areaW - halfW - gap,
        height: areaH,
      };
    case "max":
      return { x: areaX, y: areaY, width: areaW, height: areaH };
    case "center":
    default: {
      const w = Math.min(FIXED_WINDOW_WIDTH, areaW);
      const h = Math.min(FIXED_WINDOW_HEIGHT, areaH);
      return {
        x: Math.round(areaX + (areaW - w) / 2),
        y: Math.round(areaY + (areaH - h) / 2),
        width: w,
        height: h,
      };
    }
  }
}

export function createWindowRunId(): string {
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildInitialWindows(): WindowInstance[] {
  const agentBounds = computeSnapBounds("center");
  const settingsBounds = computeFixedWindowBounds(1);
  return [
    {
      winId: "win-agent-chat",
      appId: "agent-chat",
      isOpen: true,
      isMinimized: false,
      isFullscreen: false,
      snapZone: null,
      bounds: agentBounds,
      restoreBounds: agentBounds,
      zIndex: 12,
      createdOrder: 1,
      runId: "run-agent-chat",
      reloadNonce: 0,
    },
    {
      winId: "win-settings",
      appId: "settings",
      isOpen: false,
      isMinimized: false,
      isFullscreen: false,
      snapZone: null,
      bounds: settingsBounds,
      restoreBounds: settingsBounds,
      zIndex: 10,
      createdOrder: 2,
      runId: "run-settings",
      reloadNonce: 0,
    },
  ];
}

const EXTENSION_TO_APP: Record<string, AppId> = {
  ".docx": "docs",
  ".pdf": "pdf",
  ".pptx": "slides",
  ".xlsx": "sheets",
  ".csv": "sheets",
  ".mmd": "vector",
  ".mermaid": "vector",
  ".svg": "vector",
  ".glb": "model-3d",
  ".html": "web",
  ".htm": "web",
  ".md": "editor",
  ".markdown": "editor",
  ".txt": "editor",
  ".ts": "editor",
  ".tsx": "editor",
  ".js": "editor",
  ".jsx": "editor",
  ".json": "editor",
  ".yaml": "editor",
  ".yml": "editor",
  ".toml": "editor",
  ".py": "editor",
  ".css": "editor",
  ".sh": "editor",
  ".png": "images",
  ".jpg": "images",
  ".jpeg": "images",
  ".webp": "images",
  ".gif": "images",
  ".bmp": "images",
  ".mp4": "videos",
  ".webm": "videos",
  ".mov": "videos",
  ".mp3": "audio",
  ".wav": "audio",
  ".ogg": "audio",
  ".m4a": "audio",
  ".flac": "audio",
};

export function resolveCrabAppForFilename(
  filename: string,
  appCatalog?: ReadonlyArray<AppCatalogEntry>
): AppId | null {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return null;
  const extWithDot = lower.slice(dot);
  const cleanExt = extWithDot.slice(1);

  if (appCatalog && appCatalog.length > 0 && cleanExt) {
    const installedMatches = appCatalog.filter(
      (item) => item.installed && item.file_extensions.includes(cleanExt)
    );
    if (installedMatches.length > 0) {
      installedMatches.sort((a, b) => {
        if (a.is_official !== b.is_official) {
          return a.is_official ? -1 : 1;
        }
        const ta = a.installed_at_ms ?? Number.MAX_SAFE_INTEGER;
        const tb = b.installed_at_ms ?? Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
        return a.app_id.localeCompare(b.app_id);
      });
      return installedMatches[0].app_id;
    }

    const uninstalledMatches = appCatalog.filter(
      (item) => !item.installed && item.file_extensions.includes(cleanExt)
    );
    if (uninstalledMatches.length > 0) {
      return uninstalledMatches[0].app_id;
    }
  }

  return EXTENSION_TO_APP[extWithDot] ?? null;
}
