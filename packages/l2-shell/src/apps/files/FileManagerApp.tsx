import { HostTransferModal, transferMenuItem, type TransferTarget } from "../../primitives/HostTransferModal";
import { useDeleteConfirm } from "../../shell/DeletionProvider";
import { joinHostPath } from "../../hostPath";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowsClockwise,
  ArrowSquareOut,
  FolderOpen,
  FolderPlus,
  Trash,
} from "@phosphor-icons/react";
import type { DirectoryListingResult, FsEntryItem, WorkspaceSummary } from "@crabui/shell-bridge";
import {
  APP_CATALOG_META,
  ArtifactFrame,
  ArtifactStatusBar,
  ContextMenu,
  FsEntryIcon,
  PropertiesModal,
  SurfaceBox,
  beginWindowPointerDrag,
  clientToStagePoint,
  formatBytesLabel,
  formatModifiedTimeLabel,
  getAppCategory,
  getAppName,
  getFsItemDisplayName,
  getFsKindLabel,
  solidRim,
  useInlineRename,
  useTheme,
  type AppId,
  type ContextMenuItem,
} from "@crabui/ui";
import {
  WorkspaceActionModal,
  type WorkspaceModalMode,
} from "../../primitives/AddWorkspaceModal";
import {
  buildFsSurfaceBaseMenuItems,
  buildSingleFsEntryMenuItems,
} from "../../primitives/fsContextMenus";
import {
  entriesToPathAttachments,
  resolveCrossSurfaceHoverTarget,
  type FsDragHoverTarget,
} from "../../state/fsDragHelpers";
import { useI18n, useShellStore } from "../../state/shellStore";
import { FileManagerEntryViews } from "./FileManagerEntryViews";
import { FileManagerToolbar } from "./FileManagerToolbar";
import { FileManagerWorkspaceSidebar } from "./FileManagerWorkspaceSidebar";

const emptyEntries: FsEntryItem[] = [];

export function FileManagerApp({
  winId,
  embedded = false,
}: {
  winId: string;
  embedded?: boolean;
}) {
  const requestDelete = useDeleteConfirm();
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    workspaces,
    installedAppIds,
    getWindowById,
    updateWindowDirPath,
    clearWindowSelectRelPath,
    resolveWorkspacePhysicalPath,
    removeWorkspace,
    createDesktopShortcut,
    listDirectory,
    createDirectoryEntry,
    renameEntry,
    deleteEntries,
    copyToClipboard,
    cutToClipboard,
    pasteToDirectory,
    moveEntriesToDirectory,
    appendPathAttachments,
    activateFsEntry,
    requestUninstallApp,
    resolveAppTitle,
    isAppMultiWindow,
    fsChangeVersion,
    fsClipboard,
    activeFsDrag,
    setActiveFsDrag,
  } = useShellStore();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [listing, setListing] = useState<DirectoryListingResult | null>(null);
  const [selectedRelPaths, setSelectedRelPaths] = useState<string[]>([]);
  const [transfer, setTransfer] = useState<TransferTarget | null>(null);
  const setSelectedRelPath = (value: string | null) => setSelectedRelPaths(value ? [value] : []);
  const [propertiesEntry, setPropertiesEntry] = useState<FsEntryItem | null>(
    null
  );
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const [manualRefreshTick, setManualRefreshTick] = useState(0);
  const [workspaceModalMode, setWorkspaceModalMode] =
    useState<WorkspaceModalMode>(null);

  const suppressClickRef = useRef(false);
  const loadSeqRef = useRef(0);

  const win = getWindowById(winId);
  const rawDirPath = win?.dirPath ?? "workspaces/desktop";

  const { activeWorkspace, subSegments, currentRelDir } = useMemo(() => {
    const parts = rawDirPath.split("/").filter(Boolean);
    const wsCandidateName = parts[0] === "workspaces" ? parts[1] : undefined;
    const matchedWs =
      workspaces.find((w) => w.name === wsCandidateName) ??
      workspaces[0] ?? {
        id: "ws-desktop",
        name: "desktop",
        source: "crabui" as const,
        locked: true,
      };
    const subs =
      wsCandidateName && matchedWs.name === wsCandidateName
        ? parts.slice(2)
        : [];
    const rel =
      subs.length > 0
        ? `workspaces/${matchedWs.name}/${subs.join("/")}`
        : `workspaces/${matchedWs.name}`;
    return {
      activeWorkspace: matchedWs,
      subSegments: subs,
      currentRelDir: rel,
    };
  }, [rawDirPath, workspaces]);
  const currentListing = listing?.path === currentRelDir ? listing : null;
  const visibleEntries = currentListing?.entries ?? emptyEntries;
  const currentHostPath = currentListing?.hostPath ?? "";

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    void listDirectory(currentRelDir)
      .then((res) => {
        if (seq !== loadSeqRef.current) return;
        setListing(res);
      })
      .catch(() => {
        if (seq !== loadSeqRef.current) return;
        if (subSegments.length > 0) {
          updateWindowDirPath(winId, `workspaces/${activeWorkspace.name}`);
        } else {
          setListing(null);
        }
      });
  }, [
    activeWorkspace.name,
    currentRelDir,
    fsChangeVersion,
    listDirectory,
    manualRefreshTick,
    subSegments.length,
    updateWindowDirPath,
    winId,
  ]);

  useEffect(() => {
    const requestedSelect = win?.selectRelPath;
    if (
      requestedSelect &&
      visibleEntries.some((e) => e.relPath === requestedSelect)
    ) {
      setSelectedRelPath(requestedSelect);
      clearWindowSelectRelPath(winId);
      return;
    }
    setSelectedRelPaths(prev => prev.filter(p => visibleEntries.some(e => e.relPath === p)));
  }, [clearWindowSelectRelPath, visibleEntries, win?.selectRelPath, winId]);

  const handleCommitRename = useCallback(
    (relPath: string, draft: string) => {
      void renameEntry(relPath, draft).then((renamed) => {
        if (renamed) {
          setSelectedRelPath(renamed.relPath);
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

  const handleManualRefresh = () => {
    setManualRefreshTick((n) => n + 1);
    setSelectedRelPath(null);
    setJustRefreshed(true);
    window.setTimeout(() => setJustRefreshed(false), 900);
  };

  const handleGoUp = () => {
    if (subSegments.length === 0) return;
    const parentSubs = subSegments.slice(0, -1);
    const nextRel =
      parentSubs.length > 0
        ? `workspaces/${activeWorkspace.name}/${parentSubs.join("/")}`
        : `workspaces/${activeWorkspace.name}`;
    updateWindowDirPath(winId, nextRel);
  };

  const displayDirPath = useMemo(() => {
    const basePhysical = resolveWorkspacePhysicalPath(activeWorkspace);
    return subSegments.length > 0
      ? joinHostPath(basePhysical, ...subSegments)
      : basePhysical;
  }, [activeWorkspace, resolveWorkspacePhysicalPath, subSegments]);

  const isPaneDropTargetHere =
    activeFsDrag?.hoverTarget?.location === "fm" &&
    activeFsDrag.hoverTarget.winId === winId &&
    activeFsDrag.hoverTarget.targetDirPath === currentRelDir;
  const hoveredFolderTargetPath =
    activeFsDrag?.hoverTarget?.location === "fm-folder" &&
    activeFsDrag.hoverTarget.winId === winId
      ? activeFsDrag.hoverTarget.targetDirPath
      : null;

  const openWorkspaceSidebarContextMenu = (
    e: React.MouseEvent,
    ws: WorkspaceSummary
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToStagePoint(e.clientX, e.clientY);
    const items: ContextMenuItem[] = [
      {
        id: "open-ws-root",
        label: t("浏览工作区根目录", "Open Workspace Root"),
        icon: <FolderOpen size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => updateWindowDirPath(winId, `workspaces/${ws.name}`),
      },
      transferMenuItem({ workspaceDir: `workspaces/${ws.name}` }, setTransfer, t),
      {
        id: "add-ws-shortcut",
        label: t("添加快捷方式到桌面", "Add Shortcut to Desktop"),
        icon: <ArrowSquareOut size={15} weight="duotone" aria-hidden="true" />,
        disabled: Boolean(ws.locked),
        onClick: () => {
          void createDesktopShortcut("workspace", ws.id);
        },
      },
      {
        id: "create-ws",
        label: t("新建工作区...", "New Workspace..."),
        icon: <FolderPlus size={15} weight="duotone" aria-hidden="true" />,
        dividerBefore: true,
        onClick: () => setWorkspaceModalMode("create"),
      },
      {
        id: "mount-ws",
        label: t("添加工作区...", "Add Workspace..."),
        icon: <FolderOpen size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => setWorkspaceModalMode("mount"),
      },
      {
        id: "delete-ws",
        label: t("移除工作区", "Remove Workspace"),
        icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
        danger: true,
        disabled: Boolean(ws.locked) || workspaces.length <= 1,
        dividerBefore: true,
        onClick: () => {
          requestDelete({ kind: ws.source === "mounted" ? "mounted" : "workspace", names: [ws.name], execute: () => removeWorkspace(ws.id) });
        },
      },
    ];
    setCtxMenu({ x: pt.x, y: pt.y, items });
  };

  const openWorkspaceSidebarBlankContextMenu = (
    e: React.MouseEvent<HTMLElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToStagePoint(e.clientX, e.clientY);
    const items: ContextMenuItem[] = [
      {
        id: "create-ws-blank",
        label: t("新建工作区...", "New Workspace..."),
        icon: <FolderPlus size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => setWorkspaceModalMode("create"),
      },
      {
        id: "mount-ws-blank",
        label: t("添加工作区...", "Add Workspace..."),
        icon: <FolderOpen size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => setWorkspaceModalMode("mount"),
      },
      {
        id: "refresh-ws-blank",
        label: t("刷新", "Refresh"),
        icon: <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />,
        dividerBefore: true,
        onClick: handleManualRefresh,
      },
    ];
    setCtxMenu({ x: pt.x, y: pt.y, items });
  };

  const handleSelectEntry = (
    e: React.MouseEvent<HTMLDivElement>,
    entry: FsEntryItem
  ) => {
    e.stopPropagation();
    if (suppressClickRef.current) return;
    if (renamingRelPath && renamingRelPath !== entry.relPath) {
      commitRename();
    }
    if (e.metaKey || e.ctrlKey) {
      setSelectedRelPaths(prev => prev.includes(entry.relPath) ? prev.filter(p => p !== entry.relPath) : [...prev, entry.relPath]);
    } else setSelectedRelPath(entry.relPath);
  };

  const beginEntryPointerDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    entry: FsEntryItem
  ) => {
    if (renamingRelPath === entry.relPath) return;
    const sourcePaths = [entry.relPath];
    const shortcutAppId =
      entry.crablink?.kind === "app" &&
      entry.crablink.target_id in APP_CATALOG_META
        ? (entry.crablink.target_id as AppId)
        : undefined;
    let latestHover: FsDragHoverTarget = null;

    beginWindowPointerDrag(e, {
      threshold: 6,
      ignoreSelector: "input, button",
      suppressClickRef,
      onMove: (ev) => {
        const stagePt = clientToStagePoint(ev.clientX, ev.clientY);
        latestHover = resolveCrossSurfaceHoverTarget(ev.clientX, ev.clientY, {
          sourcePaths,
          sourceDirPath: currentRelDir,
          excludeFmWinId: winId,
        });
        setActiveFsDrag({
          source: {
            location: "fm",
            sourceWinId: winId,
            sourceDirPath: currentRelDir,
            sourcePaths,
          },
          name: getFsItemDisplayName(entry, locale),
          kind: entry.visualKind,
          shortcutAppId,
          isShortcut: Boolean(entry.crablink),
          count: 1,
          stageX: stagePt.x,
          stageY: stagePt.y,
          hoverTarget: latestHover,
        });
      },
      onEnd: (_ev, didMove) => {
        setActiveFsDrag(null);
        if (!didMove || !latestHover) return;

        if (latestHover.location === "agent-input") {
          appendPathAttachments(
            entriesToPathAttachments([entry], workspaces, locale)
          );
        } else if (latestHover.location === "desktop") {
          void moveEntriesToDirectory(sourcePaths, "workspaces/desktop", {
            col: latestHover.col,
            row: latestHover.row,
          });
        } else if (
          latestHover.location === "desktop-folder" ||
          latestHover.location === "fm" ||
          latestHover.location === "fm-folder"
        ) {
          void moveEntriesToDirectory(sourcePaths, latestHover.targetDirPath);
        }
      },
    });
  };

  const beginWorkspacePointerDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    ws: WorkspaceSummary
  ) => {
    const wsRelDir = `workspaces/${ws.name}`;
    let latestHover: FsDragHoverTarget = null;

    beginWindowPointerDrag(e, {
      threshold: 6,
      suppressClickRef,
      onMove: (ev) => {
        const stagePt = clientToStagePoint(ev.clientX, ev.clientY);
        latestHover = resolveCrossSurfaceHoverTarget(ev.clientX, ev.clientY, {
          sourcePaths: [wsRelDir],
          sourceDirPath: wsRelDir,
          agentInputOnly: true,
        });
        setActiveFsDrag({
          source: {
            location: "fm",
            sourceWinId: winId,
            sourceDirPath: wsRelDir,
            sourcePaths: [wsRelDir],
          },
          name: ws.name,
          kind: "folder",
          count: 1,
          stageX: stagePt.x,
          stageY: stagePt.y,
          hoverTarget: latestHover,
        });
      },
      onEnd: (_ev, didMove) => {
        setActiveFsDrag(null);
        if (!didMove || latestHover?.location !== "agent-input") return;
        appendPathAttachments([
          {
            kind: "folder",
            name: ws.name,
            path: wsRelDir,
          },
        ]);
      },
    });
  };

  const openEntryContextMenu = (
    e: React.MouseEvent,
    entry: FsEntryItem
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const batch = selectedRelPaths.includes(entry.relPath)
      ? visibleEntries.filter(item => selectedRelPaths.includes(item.relPath)) : [entry];
    if (batch.length < 2) setSelectedRelPath(entry.relPath);
    const download = transferMenuItem({ workspaceDir: currentRelDir, download: batch.map(item => item.name) }, setTransfer, t);
    if (batch.length > 1) {
      const pt = clientToStagePoint(e.clientX, e.clientY);
      setCtxMenu({ ...pt, items: [download, {
        id: "delete-selected", label: t("删除所选项目", "Delete selected items"), danger: true,
        icon: <Trash size={15} />, onClick: () => requestDelete({
          kind: batch.every(i => i.crablink) ? "shortcut" : "items", names: batch.map(i => i.displayName),
          execute: () => deleteEntries(batch.map(i => i.relPath)),
        }),
      }] });
      return;
    }
    const displayName = getFsItemDisplayName(entry, locale, resolveAppTitle);
    const items = buildSingleFsEntryMenuItems({
      entry,
      t,
      isAppMultiWindow,
      isAppInstalled: (appId) => installedAppIds.includes(appId),
      onOpen: () => activateFsEntry(entry, { surface: "files", winId }),
      onRename: () => beginRename(entry.relPath, displayName),
      onCopy: () => copyToClipboard([entry]),
      onCut: () => cutToClipboard([entry]),
      onDelete: () => {
        requestDelete({ kind: entry.crablink ? "shortcut" : entry.isDirectory ? "folder" : "file", names: [displayName], execute: () => deleteEntries([entry.relPath]) });
      },
      onUninstallApp: (appId) => requestUninstallApp(appId),
      onProperties: () => setPropertiesEntry(entry),
    });
    items.splice(1, 0, download);
    const pt = clientToStagePoint(e.clientX, e.clientY);
    setCtxMenu({ x: pt.x, y: pt.y, items });
  };

  const openBlankContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedRelPath(null);
    const items = buildFsSurfaceBaseMenuItems({
      clipName: fsClipboard?.displayName,
      hasClipboard: Boolean(fsClipboard),
      t,
      onRefresh: handleManualRefresh,
      onNewFile: () => {
        void createDirectoryEntry(currentRelDir, "file").then((created) => {
          if (created) setSelectedRelPath(created.relPath);
        });
      },
      onNewFolder: () => {
        void createDirectoryEntry(currentRelDir, "folder").then((created) => {
          if (created) setSelectedRelPath(created.relPath);
        });
      },
      onPaste: () => {
        void pasteToDirectory(currentRelDir);
      },
    });
    const pt = clientToStagePoint(e.clientX, e.clientY);
    items.unshift(transferMenuItem({ workspaceDir: currentRelDir }, setTransfer, t));
    setCtxMenu({ x: pt.x, y: pt.y, items });
  };

  const propertiesDisplayName = propertiesEntry
    ? getFsItemDisplayName(propertiesEntry, locale)
    : "";

  return (
    <ArtifactFrame
      embedded={embedded}
      token={
        isPaneDropTargetHere
          ? {
              fill: theme.windowInnerSheet.fill,
              rimStops: solidRim(theme.accentCoral),
              rimWidth: 1.8,
            }
          : theme.windowInnerSheet
      }
    >
      <FileManagerToolbar
        winId={winId}
        workspaceName={activeWorkspace.name}
        subSegments={subSegments}
        sidebarCollapsed={sidebarCollapsed}
        viewMode={viewMode}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onGoUp={handleGoUp}
        onNavigateRelDir={(nextRel) => updateWindowDirPath(winId, nextRel)}
        onChangeViewMode={setViewMode}
      />

      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <FileManagerWorkspaceSidebar
          winId={winId}
          embedded={embedded}
          collapsed={sidebarCollapsed}
          workspaces={workspaces}
          activeWorkspaceName={activeWorkspace.name}
          activeFsDrag={activeFsDrag}
          onSelectWorkspaceName={(wsName) => {
            if (suppressClickRef.current) return;
            updateWindowDirPath(winId, `workspaces/${wsName}`);
          }}
          onBeginWorkspaceDrag={beginWorkspacePointerDrag}
          onContextMenuWorkspace={openWorkspaceSidebarContextMenu}
          onContextMenuBlank={openWorkspaceSidebarBlankContextMenu}
          onOpenWorkspaceModal={setWorkspaceModalMode}
        />

        <div
          data-fm-dropzone={winId}
          data-fm-dir={currentRelDir}
          data-drop-active={isPaneDropTargetHere ? "true" : undefined}
          onClick={() => {
            setSelectedRelPath(null);
            if (renamingRelPath) commitRename();
          }}
          onContextMenu={openBlankContextMenu}
          style={{
            flex: 1,
            minWidth: 0,
            padding: "12px 14px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 10,
            background: isPaneDropTargetHere
              ? theme.isDarkText
                ? "rgba(255, 77, 45, 0.045)"
                : "rgba(255, 85, 54, 0.08)"
              : "transparent",
          }}
        >
          {isPaneDropTargetHere && (
            <SurfaceBox
              token={theme.dangerAction}
              radius={9}
              style={{ height: 30, flexShrink: 0 }}
              innerStyle={{
                padding: "0 12px",
                display: "flex",
                alignItems: "center",
                fontSize: 12,
                fontWeight: 720,
                color: theme.accentCoral,
              }}
            >
              {t(
                `松开鼠标即可移入 ${currentRelDir}`,
                `Release to move into ${currentRelDir}`
              )}
            </SurfaceBox>
          )}

          <FileManagerEntryViews
            winId={winId}
            workspaces={workspaces}
            viewMode={viewMode}
            visibleEntries={visibleEntries}
            selectedRelPaths={selectedRelPaths}
            hoveredFolderTargetPath={hoveredFolderTargetPath}
            fsClipboard={fsClipboard}
            renamingRelPath={renamingRelPath}
            renameDraft={renameDraft}
            onRenameDraftChange={setRenameDraft}
            onCommitRename={commitRename}
            onCancelRename={cancelRename}
            onBeginEntryDrag={beginEntryPointerDrag}
            onSelectEntry={handleSelectEntry}
            onActivateEntry={(entry) =>
              activateFsEntry(entry, { surface: "files", winId })
            }
            onRequestRename={(entry, display) =>
              beginRename(entry.relPath, display)
            }
            onContextMenuEntry={openEntryContextMenu}
          />
        </div>
      </div>

      <ArtifactStatusBar
        left={
          <>
            {t(
              `${visibleEntries.length} 个项目 · ${currentHostPath || displayDirPath}`,
              `${visibleEntries.length} item(s) · ${currentHostPath || displayDirPath}`
            )}
            {justRefreshed ? t(" · 已刷新", " · Refreshed") : ""}
          </>
        }
        right={
          activeWorkspace.source === "crabui"
            ? t(
                "CrabUI 托管工作区 · 仅限当前工作目录及子目录",
                "CrabUI Managed · Scoped to workspace & subfolders"
              )
            : t(
                "外部挂载工作区 · 仅限当前工作目录及子目录",
                "Mounted Host Folder · Scoped to workspace & subfolders"
              )
        }
      />

      {transfer && <HostTransferModal target={transfer} onClose={() => setTransfer(null)} />}
      <WorkspaceActionModal
        mode={workspaceModalMode}
        onClose={() => setWorkspaceModalMode(null)}
        onSuccess={(created) => {
          updateWindowDirPath(winId, `workspaces/${created.name}`);
          setWorkspaceModalMode(null);
        }}
      />

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          ariaLabel={t("文件管理器菜单", "Files Menu")}
          items={ctxMenu.items}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {propertiesEntry && (
        <PropertiesModal
          title={t(
            `「${propertiesDisplayName}」属性`,
            `"${propertiesDisplayName}" Properties`
          )}
          name={propertiesDisplayName}
          subtitle={
            propertiesEntry.crablink?.kind === "workspace"
              ? t("工作区快捷方式", "Workspace Shortcut")
              : getFsKindLabel(propertiesEntry.visualKind, locale)
          }
          openLabel={t("打开", "Open")}
          okLabel={t("确定", "OK")}
          closeLabel={t("关闭", "Close")}
          icon={
            <FsEntryIcon
              kind={propertiesEntry.visualKind}
              shortcutAppId={
                propertiesEntry.crablink?.kind === "app" &&
                propertiesEntry.crablink.target_id in APP_CATALOG_META
                  ? (propertiesEntry.crablink.target_id as AppId)
                  : undefined
              }
              isShortcut={Boolean(propertiesEntry.crablink)}
              appVariant="list"
              fileSize={26}
            />
          }
          rows={[
            {
              label: t("文件类型", "Type"),
              value:
                propertiesEntry.crablink?.kind === "workspace"
                  ? t("工作区快捷方式", "Workspace Shortcut")
                  : getFsKindLabel(propertiesEntry.visualKind, locale),
            },
            ...(propertiesEntry.crablink?.kind === "app"
              ? [
                  {
                    label: t("指向应用", "Target App"),
                    value:
                      propertiesEntry.crablink.target_id in APP_CATALOG_META
                        ? `${getAppName(propertiesEntry.crablink.target_id as AppId, locale)} (${getAppCategory(propertiesEntry.crablink.target_id as AppId, locale)})`
                        : propertiesEntry.crablink.target_id,
                  },
                ]
              : propertiesEntry.isDirectory
                ? [
                    {
                      label: t("包含项目", "Items"),
                      value: t(
                        `${propertiesEntry.childCount ?? 0} 个子项`,
                        `${propertiesEntry.childCount ?? 0} item(s)`
                      ),
                    },
                  ]
                : [
                    {
                      label: t("文件大小", "Size"),
                      value: formatBytesLabel(propertiesEntry.sizeBytes),
                    },
                  ]),
            {
              label: t("相对路径", "Relative Path"),
              value: propertiesEntry.relPath,
              mono: true,
            },
            {
              label: t("所在位置", "Location"),
              value: propertiesEntry.hostPath,
              mono: true,
            },
            {
              label: t("修改时间", "Modified"),
              value: formatModifiedTimeLabel(propertiesEntry.mtimeMs, locale),
            },
          ]}
          onOpen={() =>
            activateFsEntry(propertiesEntry, { surface: "files", winId })
          }
          onClose={() => setPropertiesEntry(null)}
        />
      )}
    </ArtifactFrame>
  );
}
