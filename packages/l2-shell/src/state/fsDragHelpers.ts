import type {
  ChatPathAttachment,
  FsEntryItem,
  WorkspaceSummary,
} from "@crabui/shell-bridge";
import {
  TOPBAR_HEIGHT,
  clientToStagePoint,
  getFsItemDisplayName,
  type AppId,
  type FileVisualKind,
  type LocaleId,
} from "@crabui/ui";
import { DESKTOP_GRID, getDesktopGridLimits } from "./windowHelpers";

export interface FsClipboardState {
  mode: "copy" | "cut";
  sourcePaths: string[];
  displayName: string;
}

export type FsDragHoverTarget =
  | { location: "desktop"; col: number; row: number }
  | {
      location: "desktop-folder";
      desktopItemName: string;
      targetDirPath: string;
    }
  | {
      location: "fm";
      winId: string;
      targetDirPath: string;
    }
  | {
      location: "fm-folder";
      winId: string;
      targetDirPath: string;
    }
  | { location: "agent-input" }
  | null;

export interface ActiveFsDrag {
  source: {
    location: "desktop" | "fm";
    sourceWinId?: string;
    sourceDirPath: string;
    sourcePaths: string[];
    desktopNames?: string[];
  };
  name: string;
  kind: FileVisualKind;
  shortcutAppId?: AppId;
  isShortcut?: boolean;
  count: number;
  stageX: number;
  stageY: number;
  hoverTarget: FsDragHoverTarget;
}

function isSelfOrDescendantTarget(
  sourcePaths: readonly string[],
  targetDirPath: string
): boolean {
  for (const src of sourcePaths) {
    if (targetDirPath === src || targetDirPath.startsWith(`${src}/`)) {
      return true;
    }
  }
  return false;
}

export function resolveCrossSurfaceHoverTarget(
  clientX: number,
  clientY: number,
  opts: {
    sourcePaths: readonly string[];
    sourceDirPath: string;
    agentInputOnly?: boolean;
    excludeFmWinId?: string;
    excludeDesktopNames?: ReadonlySet<string>;
  }
): FsDragHoverTarget {
  if (typeof document === "undefined") return null;
  const els = document.elementsFromPoint(clientX, clientY);

  for (const el of els) {
    if (!(el instanceof HTMLElement)) continue;
    if (
      el.closest('[role="banner"]') ||
      el.closest('[data-taskbar="true"]')
    ) {
      return null;
    }

    if (!opts.agentInputOnly) {
      const fmFolder = el.closest<HTMLElement>("[data-fm-folder-path]");
      if (fmFolder) {
        const folderPath = fmFolder.dataset.fmFolderPath ?? "";
        if (
          folderPath &&
          !isSelfOrDescendantTarget(opts.sourcePaths, folderPath)
        ) {
          return {
            location: "fm-folder",
            winId: fmFolder.dataset.fmFolderWin ?? "",
            targetDirPath: folderPath,
          };
        }
      }

      const fmSidebarDir = el.closest<HTMLElement>("[data-fm-sidebar-dir]");
      if (fmSidebarDir) {
        const sidebarDirPath = fmSidebarDir.dataset.fmSidebarDir ?? "";
        if (
          sidebarDirPath &&
          !isSelfOrDescendantTarget(opts.sourcePaths, sidebarDirPath) &&
          !(
            opts.excludeFmWinId &&
            fmSidebarDir.dataset.fmSidebarWin === opts.excludeFmWinId &&
            sidebarDirPath === opts.sourceDirPath
          )
        ) {
          return {
            location: "fm",
            winId: fmSidebarDir.dataset.fmSidebarWin ?? "",
            targetDirPath: sidebarDirPath,
          };
        }
      }

      const fmZone = el.closest<HTMLElement>("[data-fm-dropzone]");
      if (fmZone) {
        const targetWinId = fmZone.dataset.fmDropzone ?? "";
        const targetDirPath = fmZone.dataset.fmDir ?? "";
        if (
          opts.excludeFmWinId &&
          targetWinId === opts.excludeFmWinId &&
          targetDirPath === opts.sourceDirPath
        ) {
          return null;
        }
        if (
          targetDirPath &&
          !isSelfOrDescendantTarget(opts.sourcePaths, targetDirPath)
        ) {
          return {
            location: "fm",
            winId: targetWinId,
            targetDirPath,
          };
        }
        return null;
      }
    }

    if (el.closest("[data-agent-composer-dropzone]")) {
      return { location: "agent-input" };
    }

    if (el.hasAttribute("data-window-root")) {
      return null;
    }

    if (!opts.agentInputOnly) {
      const deskFolder = el.closest<HTMLElement>(
        "[data-desktop-folder-target]"
      );
      if (deskFolder) {
        const deskName = deskFolder.dataset.desktopItemName ?? "";
        const targetDirPath = deskFolder.dataset.desktopFolderTarget ?? "";
        if (
          deskName &&
          targetDirPath &&
          !opts.excludeDesktopNames?.has(deskName) &&
          !isSelfOrDescendantTarget(opts.sourcePaths, targetDirPath)
        ) {
          return {
            location: "desktop-folder",
            desktopItemName: deskName,
            targetDirPath,
          };
        }
      }
    }
  }

  if (opts.agentInputOnly) {
    return null;
  }

  const pt = clientToStagePoint(clientX, clientY);
  const { cols, rows } = getDesktopGridLimits();
  const rawCol = Math.round(
    (pt.x - DESKTOP_GRID.originX - 46) / DESKTOP_GRID.cellW
  );
  const rawRow = Math.round(
    (pt.y - TOPBAR_HEIGHT - DESKTOP_GRID.originY - 46) / DESKTOP_GRID.cellH
  );
  return {
    location: "desktop",
    col: Math.max(0, Math.min(cols - 1, rawCol)),
    row: Math.max(0, Math.min(rows - 1, rawRow)),
  };
}

export function entriesToPathAttachments(
  entries: readonly FsEntryItem[],
  workspaces: readonly WorkspaceSummary[],
  locale: LocaleId
): Array<Omit<ChatPathAttachment, "id">> {
  const result: Array<Omit<ChatPathAttachment, "id">> = [];
  for (const entry of entries) {
    if (entry.crablink?.kind === "app") {
      continue;
    }
    if (entry.crablink?.kind === "workspace") {
      const ws = workspaces.find(
        (w) =>
          w.id === entry.crablink?.target_id ||
          w.name === entry.crablink?.target_id
      );
      if (ws) {
        result.push({
          kind: "folder",
          name: ws.name,
          path: `workspaces/${ws.name}`,
        });
      }
      continue;
    }
    result.push({
      kind: entry.isDirectory ? "folder" : "file",
      name: getFsItemDisplayName(entry, locale),
      path: entry.relPath,
    });
  }
  return result;
}
