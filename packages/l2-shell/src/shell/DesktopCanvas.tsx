import { HostTransferModal, transferMenuItem, type TransferTarget } from "../primitives/HostTransferModal";
import { useDeleteConfirm } from "../shell/DeletionProvider";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindow as AppWindowIcon,
  ArrowsClockwise,
  Copy,
  ImageSquare,
  Moon,
  Scissors,
  SlidersHorizontal,
  Sun,
  Trash,
} from "@phosphor-icons/react";
import type { FsEntryItem } from "@crabui/shell-bridge";
import {
  APP_CATALOG_META,
  AppIconBadge,
  ContextMenu,
  DesktopFsIcon,
  FsEntryIcon,
  InlineRenameInput,
  PropertiesModal,
  Superellipse,
  TASKBAR_HEIGHT,
  TOPBAR_HEIGHT,
  beginWindowPointerDrag,
  clientToStagePoint,
  formatBytesLabel,
  formatModifiedTimeLabel,
  getAppCategory,
  getAppName,
  getFsItemDisplayName,
  getFsKindLabel,
  getStageViewport,
  getUiScaleFactor,
  resolveWallpaperUrl,
  useInlineRename,
  useTheme,
  type AppId,
  type ContextMenuItem,
} from "@crabui/ui";
import {
  buildFsSurfaceBaseMenuItems,
  buildSingleFsEntryMenuItems,
} from "../primitives/fsContextMenus";
import {
  entriesToPathAttachments,
  resolveCrossSurfaceHoverTarget,
  type FsDragHoverTarget,
} from "../state/fsDragHelpers";
import { useI18n, useShellStore } from "../state/shellStore";
import { DESKTOP_GRID, getDesktopGridLimits } from "../state/windowHelpers";

interface MultiIconDragState {
  dragNames: string[];
  dx: number;
  dy: number;
  targetCol: number;
  targetRow: number;
}

interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function DesktopCanvas() {
  const requestDelete = useDeleteConfirm();
  const [transfer, setTransfer] = useState<TransferTarget | null>(null);
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    workspaces,
    installedAppIds,
    desktopItems,
    desktopLayout,
    fsClipboard,
    activeFsDrag,
    setActiveFsDrag,
    refreshDesktop,
    createDesktopEntry,
    renameEntry,
    deleteEntries,
    copyToClipboard,
    cutToClipboard,
    pasteToDirectory,
    moveEntriesToDirectory,
    moveDesktopIconsByDelta,
    appendPathAttachments,
    activateFsEntry,
    requestUninstallApp,
    resolveAppTitle,
    isAppMultiWindow,
    resolveWorkspacePhysicalPath,
    unfocusAllWindows,
    resetWindowLayout,
    toggleThemeMode,
    themeMode,
    wallpaperId,
    openSettingsTo,
  } = useShellStore();

  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const [propertiesItemName, setPropertiesItemName] = useState<string | null>(
    null
  );
  const [dragState, setDragState] = useState<MultiIconDragState | null>(null);
  const [dropTargetFolderName, setDropTargetFolderName] = useState<
    string | null
  >(null);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  const handleCommitRename = useCallback(
    (relPath: string, draft: string) => {
      void renameEntry(relPath, draft).then((renamed) => {
        if (renamed) {
          setSelectedNames([renamed.name]);
        }
      });
    },
    [renameEntry]
  );

  const {
    renamingId: renamingRelPath,
    renameDraft,
    setRenameDraft,
    beginRename,
    commitRename,
    cancelRename,
  } = useInlineRename(handleCommitRename);

  const selectedSet = useMemo(() => new Set(selectedNames), [selectedNames]);
  const draggingSet = useMemo(
    () => new Set(dragState?.dragNames ?? []),
    [dragState]
  );
  const suppressClickRef = useRef(false);

  useEffect(() => {
    setSelectedNames((prev) => {
      if (prev.length === 0) return prev;
      const valid = new Set(desktopItems.map((i) => i.name));
      const filtered = prev.filter((name) => valid.has(name));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [desktopItems]);

  const resolveFolderDropTargetPath = useCallback(
    (item: FsEntryItem): string | undefined => {
      if (item.isDirectory) {
        return item.relPath;
      }
      if (item.crablink?.kind === "workspace") {
        const ws = workspaces.find(
          (w) =>
            w.id === item.crablink?.target_id ||
            w.name === item.crablink?.target_id
        );
        return ws ? `workspaces/${ws.name}` : undefined;
      }
      return undefined;
    },
    [workspaces]
  );

  const buildSingleMenu = (item: FsEntryItem): ContextMenuItem[] => {
    const displayName = getFsItemDisplayName(item, locale, resolveAppTitle);
    const menu = buildSingleFsEntryMenuItems({
      entry: item,
      t,
      isAppMultiWindow,
      isAppInstalled: (appId) => installedAppIds.includes(appId),
      onOpen: () => activateFsEntry(item, { surface: "desktop" }),
      onRename: () => beginRename(item.relPath, displayName),
      onCopy: () => copyToClipboard([item]),
      onCut: () => cutToClipboard([item]),
      onDelete: () => {
        requestDelete({ kind: item.crablink ? "shortcut" : item.isDirectory ? "folder" : "file", names: [displayName], execute: () => deleteEntries([item.relPath]) });
      },
      onUninstallApp: (appId) => requestUninstallApp(appId),
      onProperties: () => setPropertiesItemName(item.name),
    });
    menu.splice(1, 0, transferMenuItem({ workspaceDir: "workspaces/desktop", download: [item.name] }, setTransfer, t));
    return menu;
  };

  const buildBatchMenu = (names: string[]): ContextMenuItem[] => {
    const items = names
      .map((n) => desktopItems.find((i) => i.name === n))
      .filter((i): i is FsEntryItem => Boolean(i));
    const count = items.length;
    const allShortcuts = items.every((i) => Boolean(i.crablink));

    return [
      {
        id: "open-batch",
        label: t(`打开所选项目 (${count})`, `Open Selected (${count})`),
        icon: <AppWindowIcon size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => {
          items.forEach((i) => activateFsEntry(i, { surface: "desktop" }));
        },
      },
      transferMenuItem({ workspaceDir: "workspaces/desktop", download: items.map(item => item.name) }, setTransfer, t),
      {
        id: "copy-batch",
        label: t(`复制 (${count})`, `Copy (${count})`),
        icon: <Copy size={15} weight="duotone" aria-hidden="true" />,
        dividerBefore: true,
        onClick: () => copyToClipboard(items),
      },
      {
        id: "cut-batch",
        label: t(`剪切 (${count})`, `Cut (${count})`),
        icon: <Scissors size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => cutToClipboard(items),
      },
      {
        id: "delete-batch",
        label: allShortcuts
          ? t(`删除所选快捷方式 (${count})`, `Delete Shortcuts (${count})`)
          : t(`删除所选项目 (${count})`, `Delete Selected (${count})`),
        icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
        danger: !allShortcuts,
        dividerBefore: true,
        onClick: () => {
          requestDelete({ kind: allShortcuts ? "shortcut" : "items", names: items.map(i => i.displayName), execute: async () => {
            await deleteEntries(items.map((i) => i.relPath));
            setSelectedNames([]);
          } });
        },
      },
    ];
  };

  const beginMarqueeSelection = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement;
    if (!targetEl.hasAttribute("data-desktop-surface")) return;

    if (renamingRelPath) commitRename();
    setCtxMenu(null);
    unfocusAllWindows();

    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const baseSelection = additive ? selectedNames : [];
    if (!additive && selectedNames.length > 0) {
      setSelectedNames([]);
    }

    const scale0 = getUiScaleFactor();
    const startX = e.clientX / scale0;
    const startY = e.clientY / scale0 - TOPBAR_HEIGHT;

    beginWindowPointerDrag(e, {
      threshold: 4 * scale0,
      suppressClickRef,
      onMove: (ev) => {
        const s = getUiScaleFactor();
        const { vw, vh } = getStageViewport();
        const workH = vh - TOPBAR_HEIGHT - TASKBAR_HEIGHT;
        const curX = Math.max(0, Math.min(vw, ev.clientX / s));
        const curY = Math.max(
          0,
          Math.min(workH, ev.clientY / s - TOPBAR_HEIGHT)
        );

        const left = Math.min(startX, curX);
        const top = Math.min(startY, curY);
        const width = Math.abs(curX - startX);
        const height = Math.abs(curY - startY);
        const right = left + width;
        const bottom = top + height;

        setMarqueeRect({ left, top, width, height });

        const hits: string[] = [];
        for (const item of desktopItems) {
          const pos = desktopLayout[item.name] ?? { col: 0, row: 0 };
          const iLeft = DESKTOP_GRID.originX + pos.col * DESKTOP_GRID.cellW + 6;
          const iTop = DESKTOP_GRID.originY + pos.row * DESKTOP_GRID.cellH + 6;
          const iRight = iLeft + 80;
          const iBottom = iTop + 78;
          if (
            left < iRight &&
            right > iLeft &&
            top < iBottom &&
            bottom > iTop
          ) {
            hits.push(item.name);
          }
        }

        if (additive) {
          setSelectedNames(Array.from(new Set([...baseSelection, ...hits])));
        } else {
          setSelectedNames(hits);
        }
      },
      onEnd: () => {
        setMarqueeRect(null);
      },
    });
  };

  const beginIconPointerDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    anchorItem: FsEntryItem
  ) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement;
    if (targetEl.tagName === "INPUT") return;

    e.stopPropagation();
    setCtxMenu(null);
    unfocusAllWindows();

    if (e.metaKey || e.ctrlKey) {
      return;
    }

    const activeDragNames = selectedSet.has(anchorItem.name)
      ? selectedNames
      : [anchorItem.name];
    if (!selectedSet.has(anchorItem.name)) {
      setSelectedNames([anchorItem.name]);
    }

    const activeDragItems = activeDragNames
      .map((n) => desktopItems.find((i) => i.name === n))
      .filter((i): i is FsEntryItem => Boolean(i));
    const sourcePaths = activeDragItems.map((i) => i.relPath);
    const excludeDeskSet = new Set(activeDragNames);

    const anchorPos = desktopLayout[anchorItem.name] ?? { col: 0, row: 0 };
    const originLeft =
      DESKTOP_GRID.originX + anchorPos.col * DESKTOP_GRID.cellW;
    const originTop = DESKTOP_GRID.originY + anchorPos.row * DESKTOP_GRID.cellH;
    const scale0 = getUiScaleFactor();
    const startX = e.clientX / scale0;
    const startY = e.clientY / scale0;

    const shortcutAppId =
      anchorItem.crablink?.kind === "app"
        ? (anchorItem.crablink.target_id as AppId)
        : undefined;

    let latestCol = anchorPos.col;
    let latestRow = anchorPos.row;
    let latestCrossHover: FsDragHoverTarget = null;
    let latestDeskFolderTargetPath: string | null = null;

    beginWindowPointerDrag(e, {
      threshold: 5 * scale0,
      suppressClickRef,
      onMove: (ev) => {
        const s = getUiScaleFactor();
        const rawDx = ev.clientX / s - startX;
        const rawDy = ev.clientY / s - startY;

        const hover = resolveCrossSurfaceHoverTarget(ev.clientX, ev.clientY, {
          sourcePaths,
          sourceDirPath: "workspaces/desktop",
          excludeDesktopNames: excludeDeskSet,
        });

        if (
          hover?.location === "fm" ||
          hover?.location === "fm-folder" ||
          hover?.location === "desktop-folder" ||
          hover?.location === "agent-input"
        ) {
          latestCrossHover = hover;
          latestDeskFolderTargetPath = null;
          setDropTargetFolderName(
            hover.location === "desktop-folder" ? hover.desktopItemName : null
          );
          const stagePt = clientToStagePoint(ev.clientX, ev.clientY);
          setActiveFsDrag({
            source: {
              location: "desktop",
              sourceDirPath: "workspaces/desktop",
              sourcePaths,
              desktopNames: activeDragNames,
            },
            name: getFsItemDisplayName(anchorItem, locale),
            kind: anchorItem.visualKind,
            shortcutAppId,
            isShortcut: Boolean(anchorItem.crablink),
            count: activeDragItems.length,
            stageX: stagePt.x,
            stageY: stagePt.y,
            hoverTarget: hover,
          });
          setDragState(null);
          return;
        }

        latestCrossHover = null;
        setActiveFsDrag(null);

        const { cols, rows } = getDesktopGridLimits();
        const minX = DESKTOP_GRID.originX;
        const maxX = DESKTOP_GRID.originX + (cols - 1) * DESKTOP_GRID.cellW;
        const minY = DESKTOP_GRID.originY;
        const maxY = DESKTOP_GRID.originY + (rows - 1) * DESKTOP_GRID.cellH;

        const clampedX = Math.max(
          minX,
          Math.min(maxX, Math.round(originLeft + rawDx))
        );
        const clampedY = Math.max(
          minY,
          Math.min(maxY, Math.round(originTop + rawDy))
        );

        latestCol = Math.max(
          0,
          Math.min(
            cols - 1,
            Math.round((clampedX - DESKTOP_GRID.originX) / DESKTOP_GRID.cellW)
          )
        );
        latestRow = Math.max(
          0,
          Math.min(
            rows - 1,
            Math.round((clampedY - DESKTOP_GRID.originY) / DESKTOP_GRID.cellH)
          )
        );

        const occupantFolder = desktopItems.find((cand) => {
          if (excludeDeskSet.has(cand.name)) return false;
          const folderTarget = resolveFolderDropTargetPath(cand);
          if (!folderTarget) return false;
          const cPos = desktopLayout[cand.name];
          return cPos?.col === latestCol && cPos?.row === latestRow;
        });
        latestDeskFolderTargetPath = occupantFolder
          ? resolveFolderDropTargetPath(occupantFolder) ?? null
          : null;
        setDropTargetFolderName(occupantFolder?.name ?? null);

        setDragState({
          dragNames: activeDragNames,
          dx: clampedX - originLeft,
          dy: clampedY - originTop,
          targetCol: latestCol,
          targetRow: latestRow,
        });
      },
      onEnd: (_ev, didMove) => {
        setDropTargetFolderName(null);
        setActiveFsDrag(null);
        setDragState(null);
        if (!didMove) return;

        if (latestCrossHover?.location === "agent-input") {
          appendPathAttachments(
            entriesToPathAttachments(activeDragItems, workspaces, locale)
          );
        } else if (
          latestCrossHover?.location === "fm" ||
          latestCrossHover?.location === "fm-folder" ||
          latestCrossHover?.location === "desktop-folder"
        ) {
          void moveEntriesToDirectory(
            sourcePaths,
            latestCrossHover.targetDirPath
          );
          setSelectedNames([]);
        } else if (latestDeskFolderTargetPath) {
          void moveEntriesToDirectory(sourcePaths, latestDeskFolderTargetPath);
          setSelectedNames([]);
        } else {
          moveDesktopIconsByDelta(
            activeDragNames,
            latestCol - anchorPos.col,
            latestRow - anchorPos.row
          );
        }
      },
    });
  };

  const handleItemContextMenu = (e: React.MouseEvent, item: FsEntryItem) => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToStagePoint(e.clientX, e.clientY);
    if (selectedSet.has(item.name) && selectedNames.length > 1) {
      setCtxMenu({
        x: pt.x,
        y: pt.y,
        items: buildBatchMenu(selectedNames),
      });
      return;
    }
    setSelectedNames([item.name]);
    setCtxMenu({ x: pt.x, y: pt.y, items: buildSingleMenu(item) });
  };

  const handleDesktopContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setSelectedNames([]);
    unfocusAllWindows();
    const pt = clientToStagePoint(e.clientX, e.clientY);
    const preferredCol = Math.max(
      0,
      Math.floor((pt.x - DESKTOP_GRID.originX) / DESKTOP_GRID.cellW)
    );
    const preferredRow = Math.max(
      0,
      Math.floor(
        (pt.y - TOPBAR_HEIGHT - DESKTOP_GRID.originY) / DESKTOP_GRID.cellH
      )
    );

    const items: ContextMenuItem[] = [
      ...buildFsSurfaceBaseMenuItems({
        clipName: fsClipboard?.displayName,
        hasClipboard: Boolean(fsClipboard),
        t,
        onRefresh: () => {
          void refreshDesktop();
        },
        onNewFile: () => {
          void createDesktopEntry("file", {
            col: preferredCol,
            row: preferredRow,
          }).then((created) => {
            if (created) setSelectedNames([created.name]);
          });
        },
        onNewFolder: () => {
          void createDesktopEntry("folder", {
            col: preferredCol,
            row: preferredRow,
          }).then((created) => {
            if (created) setSelectedNames([created.name]);
          });
        },
        onPaste: () => {
          void pasteToDirectory("workspaces/desktop", {
            col: preferredCol,
            row: preferredRow,
          });
        },
      }),
      {
        id: "reset-layout",
        label: t("重置默认窗口排布", "Reset Window Layout"),
        icon: <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />,
        dividerBefore: true,
        onClick: () => resetWindowLayout(),
      },
      {
        id: "toggle-theme",
        label:
          themeMode === "light"
            ? t("切换至深色主题", "Switch to Dark Theme")
            : t("切换至浅色主题", "Switch to Light Theme"),
        icon:
          themeMode === "light" ? (
            <Moon size={15} weight="duotone" aria-hidden="true" />
          ) : (
            <Sun size={15} weight="duotone" aria-hidden="true" />
          ),
        onClick: () => toggleThemeMode(),
      },
      {
        id: "wallpaper",
        label: t("更换桌面壁纸...", "Change Wallpaper..."),
        icon: <ImageSquare size={15} weight="duotone" aria-hidden="true" />,
        dividerBefore: true,
        onClick: () => openSettingsTo("appearance"),
      },
      {
        id: "settings",
        label: t("打开设置...", "Open Settings..."),
        icon: (
          <SlidersHorizontal size={15} weight="duotone" aria-hidden="true" />
        ),
        onClick: () => openSettingsTo("appearance"),
      },
    ];
    setCtxMenu({ x: pt.x, y: pt.y, items });
  };

  const propertiesItem = propertiesItemName
    ? desktopItems.find((i) => i.name === propertiesItemName) ?? null
    : null;
  const propertiesDisplayName = propertiesItem
    ? getFsItemDisplayName(propertiesItem, locale)
    : "";

  const selectedFill = theme.isDarkText
    ? "rgba(18, 24, 38, 0.1)"
    : "rgba(255, 255, 255, 0.14)";
  const selectedRimColor = theme.isDarkText
    ? "rgba(18, 24, 38, 0.24)"
    : "rgba(255, 255, 255, 0.3)";
  const iconLabelShadow = theme.isDarkText
    ? "0 1px 2px rgba(255, 255, 255, 0.76)"
    : "0 1px 3px rgba(0, 0, 0, 0.68)";

  const fmHoverSlot =
    activeFsDrag?.hoverTarget?.location === "desktop"
      ? activeFsDrag.hoverTarget
      : null;
  const activeDesktopFolderDropName =
    dropTargetFolderName ??
    (activeFsDrag?.hoverTarget?.location === "desktop-folder"
      ? activeFsDrag.hoverTarget.desktopItemName
      : null);
  const activeGridPreview = activeDesktopFolderDropName
    ? null
    : dragState
      ? { col: dragState.targetCol, row: dragState.targetRow }
      : fmHoverSlot
        ? { col: fmHoverSlot.col, row: fmHoverSlot.row }
        : null;

  return (
    <main
      role="main"
      aria-label={t("桌面画布", "Desktop")}
      data-desktop-canvas="true"
      data-desktop-surface="true"
      data-wallpaper-id={wallpaperId}
      data-drop-active={fmHoverSlot ? "true" : undefined}
      onPointerDown={beginMarqueeSelection}
      onClick={() => {
        if (suppressClickRef.current) return;
        setSelectedNames([]);
        if (renamingRelPath) commitRename();
        unfocusAllWindows();
      }}
      onContextMenu={handleDesktopContextMenu}
      style={{
        position: "fixed",
        top: TOPBAR_HEIGHT,
        bottom: TASKBAR_HEIGHT,
        left: 0,
        right: 0,
        zIndex: 1,
        background: theme.desktopBg,
        overflow: "hidden",
        userSelect: "none",
      }}
    >
      <img
        src={resolveWallpaperUrl(wallpaperId, themeMode)}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          pointerEvents: "none",
          zIndex: 0,
        }}
      />

      {activeGridPreview && (
        <Superellipse
          aria-hidden="true"
          radius={14}
          fill={
            theme.isDarkText
              ? "rgba(232, 93, 69, 0.1)"
              : "rgba(255, 118, 94, 0.14)"
          }
          rim
          rimColor={
            theme.isDarkText
              ? "rgba(232, 93, 69, 0.5)"
              : "rgba(255, 118, 94, 0.56)"
          }
          rimWidth={1.4}
          style={{
            position: "absolute",
            left:
              DESKTOP_GRID.originX +
              activeGridPreview.col * DESKTOP_GRID.cellW,
            top:
              DESKTOP_GRID.originY +
              activeGridPreview.row * DESKTOP_GRID.cellH,
            width: 92,
            height: 94,
            pointerEvents: "none",
            zIndex: 2,
          }}
        />
      )}

      <div
        role="grid"
        aria-label={t("桌面图标网格", "Desktop Icon Grid")}
        aria-multiselectable="true"
        data-desktop-surface="true"
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 3,
        }}
      >
        {desktopItems.map((item) => {
          const displayName = getFsItemDisplayName(
            item,
            locale,
            resolveAppTitle
          );
          const selected = selectedSet.has(item.name);
          const isCut =
            fsClipboard?.mode === "cut" &&
            fsClipboard.sourcePaths.includes(item.relPath);
          const isRenaming = renamingRelPath === item.relPath;
          const pos = desktopLayout[item.name] ?? { col: 0, row: 0 };
          const isDragging = draggingSet.has(item.name);
          const isCrossDragging =
            activeFsDrag?.source.location === "desktop" &&
            activeFsDrag.source.sourcePaths.includes(item.relPath);
          const isFolderDropTarget = activeDesktopFolderDropName === item.name;
          const baseLeft =
            DESKTOP_GRID.originX + pos.col * DESKTOP_GRID.cellW;
          const baseTop =
            DESKTOP_GRID.originY + pos.row * DESKTOP_GRID.cellH;
          const left =
            isDragging && dragState ? baseLeft + dragState.dx : baseLeft;
          const top =
            isDragging && dragState ? baseTop + dragState.dy : baseTop;

          const shortcutAppId =
            item.crablink?.kind === "app"
              ? (item.crablink.target_id as AppId)
              : undefined;
          const folderDropTarget = resolveFolderDropTargetPath(item);

          return (
            <div
              key={item.name}
              role="row"
              tabIndex={0}
              aria-label={displayName}
              aria-selected={selected}
              data-desktop-item-name={item.name}
              data-desktop-fs={displayName}
              data-desktop-selected={selected ? "true" : undefined}
              data-desktop-folder-target={folderDropTarget}
              onPointerDown={(e) => {
                if (!isRenaming) beginIconPointerDrag(e, item);
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (suppressClickRef.current) return;
                if (e.metaKey || e.ctrlKey || e.shiftKey) {
                  setSelectedNames((prev) =>
                    prev.includes(item.name)
                      ? prev.filter((k) => k !== item.name)
                      : [...prev, item.name]
                  );
                } else {
                  setSelectedNames([item.name]);
                }
                unfocusAllWindows();
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (!isRenaming) {
                  activateFsEntry(item, { surface: "desktop" });
                }
              }}
              onKeyDown={(e) => {
                if (isRenaming) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  activateFsEntry(item, { surface: "desktop" });
                } else if (e.key === "F2") {
                  e.preventDefault();
                  e.stopPropagation();
                  beginRename(item.relPath, displayName);
                }
              }}
              onContextMenu={(e) => handleItemContextMenu(e, item)}
              style={{
                position: "absolute",
                left,
                top,
                width: 92,
                cursor: isDragging ? "grabbing" : "pointer",
                opacity: isCut || isCrossDragging ? 0.46 : 1,
                zIndex: isDragging ? 6 : 3,
                userSelect: "none",
              }}
            >
              <div role="gridcell">
                <Superellipse
                  radius={14}
                  fill={
                    isFolderDropTarget
                      ? theme.dangerSoftBg
                      : selected || isDragging
                        ? selectedFill
                        : "transparent"
                  }
                  rim={isFolderDropTarget || selected || isDragging}
                  rimColor={
                    isFolderDropTarget
                      ? theme.accentCoral
                      : selected || isDragging
                        ? selectedRimColor
                        : undefined
                  }
                  rimWidth={isFolderDropTarget ? 1.8 : 1.15}
                  innerStyle={{
                    padding: "8px 4px",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 7,
                  }}
                >
                  {shortcutAppId ? (
                    <AppIconBadge
                      appId={shortcutAppId}
                      variant="desktop"
                      shortcut
                    />
                  ) : (
                    <DesktopFsIcon
                      kind={
                        item.visualKind === "shortcut" ? "doc" : item.visualKind
                      }
                      shortcut={Boolean(item.crablink)}
                    />
                  )}

                  {isRenaming ? (
                    <InlineRenameInput
                      ariaLabel={t("重命名输入框", "Rename Input")}
                      value={renameDraft}
                      onChange={setRenameDraft}
                      onCommit={commitRename}
                      onCancel={cancelRename}
                      fill={theme.windowInnerSheet.fill}
                      style={{
                        width: 86,
                        fontSize: 12,
                        fontWeight: 650,
                        textAlign: "center",
                        padding: "2px 4px",
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        maxWidth: 88,
                        fontSize: 12,
                        fontWeight: 650,
                        color: theme.textPrimary,
                        textShadow: iconLabelShadow,
                        letterSpacing: "-0.01em",
                        textAlign: "center",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {displayName}
                    </span>
                  )}
                </Superellipse>
              </div>
            </div>
          );
        })}
      </div>

      {marqueeRect && (
        <div
          aria-hidden="true"
          data-desktop-marquee="true"
          style={{
            position: "absolute",
            left: marqueeRect.left,
            top: marqueeRect.top,
            width: marqueeRect.width,
            height: marqueeRect.height,
            background: theme.isDarkText
              ? "rgba(37, 99, 235, 0.14)"
              : "rgba(96, 165, 250, 0.17)",
            border: theme.isDarkText
              ? "1px solid rgba(37, 99, 235, 0.68)"
              : "1px solid rgba(147, 197, 253, 0.78)",
            pointerEvents: "none",
            zIndex: 8,
          }}
        />
      )}

      {transfer && <HostTransferModal target={transfer} onClose={() => setTransfer(null)} />}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          ariaLabel={t("桌面菜单", "Desktop Menu")}
          items={ctxMenu.items}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {propertiesItem && (
        <PropertiesModal
          title={t(
            `「${propertiesDisplayName}」属性`,
            `"${propertiesDisplayName}" Properties`
          )}
          name={propertiesDisplayName}
          subtitle={
            propertiesItem.crablink?.kind === "workspace"
              ? t("工作区快捷方式", "Workspace Shortcut")
              : getFsKindLabel(propertiesItem.visualKind, locale)
          }
          openLabel={t("打开", "Open")}
          okLabel={t("确定", "OK")}
          closeLabel={t("关闭", "Close")}
          icon={
            <FsEntryIcon
              kind={propertiesItem.visualKind}
              shortcutAppId={
                propertiesItem.crablink?.kind === "app" &&
                propertiesItem.crablink.target_id in APP_CATALOG_META
                  ? (propertiesItem.crablink.target_id as AppId)
                  : undefined
              }
              isShortcut={Boolean(propertiesItem.crablink)}
              appVariant="list"
              fileSize={26}
            />
          }
          rows={[
            {
              label: t("项目类型", "Type"),
              value:
                propertiesItem.crablink?.kind === "workspace"
                  ? t("工作区快捷方式", "Workspace Shortcut")
                  : getFsKindLabel(propertiesItem.visualKind, locale),
            },
            ...(propertiesItem.crablink?.kind === "app"
              ? [
                  {
                    label: t("指向应用", "Target App"),
                    value:
                      propertiesItem.crablink.target_id in APP_CATALOG_META
                        ? `${getAppName(propertiesItem.crablink.target_id as AppId, locale)} (${getAppCategory(propertiesItem.crablink.target_id as AppId, locale)})`
                        : propertiesItem.crablink.target_id,
                  },
                ]
              : propertiesItem.crablink?.kind === "workspace"
                ? (() => {
                    const targetWs = workspaces.find(
                      (w) =>
                        w.id === propertiesItem.crablink?.target_id ||
                        w.name === propertiesItem.crablink?.target_id
                    );
                    return [
                      {
                        label: t("目标工作区", "Target Workspace"),
                        value: targetWs
                          ? resolveWorkspacePhysicalPath(targetWs)
                          : propertiesItem.crablink.target_id,
                        mono: true,
                      },
                    ];
                  })()
                : propertiesItem.isDirectory
                  ? [
                      {
                        label: t("包含项目", "Items"),
                        value: t(
                          `${propertiesItem.childCount ?? 0} 个子项`,
                          `${propertiesItem.childCount ?? 0} item(s)`
                        ),
                      },
                    ]
                  : [
                      {
                        label: t("文件大小", "Size"),
                        value: formatBytesLabel(propertiesItem.sizeBytes),
                      },
                    ]),
            {
              label: t("相对路径", "Relative Path"),
              value: propertiesItem.relPath,
              mono: true,
            },
            {
              label: t("磁盘路径", "Location"),
              value: propertiesItem.hostPath,
              mono: true,
            },
            {
              label: t("修改时间", "Modified"),
              value: formatModifiedTimeLabel(propertiesItem.mtimeMs, locale),
            },
          ]}
          onOpen={() => activateFsEntry(propertiesItem, { surface: "desktop" })}
          onClose={() => setPropertiesItemName(null)}
        />
      )}
    </main>
  );
}
