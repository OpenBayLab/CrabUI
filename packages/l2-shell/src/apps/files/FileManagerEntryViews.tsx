import React from "react";
import type { FsEntryItem, WorkspaceSummary } from "@crabui/shell-bridge";
import {
  FsEntryIcon,
  InlineRenameInput,
  SurfaceBox,
  formatBytesLabel,
  getFsItemDisplayName,
  getFsKindLabel,
  solidRim,
  useTheme,
  type AppId,
} from "@crabui/ui";
import type { FsClipboardState } from "../../state/fsDragHelpers";
import { useI18n, useShellStore } from "../../state/shellStore";

export function FileManagerEntryViews({
  winId,
  workspaces,
  viewMode,
  visibleEntries,
  selectedRelPaths,
  hoveredFolderTargetPath,
  fsClipboard,
  renamingRelPath,
  renameDraft,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onBeginEntryDrag,
  onSelectEntry,
  onActivateEntry,
  onRequestRename,
  onContextMenuEntry,
}: {
  winId: string;
  workspaces: WorkspaceSummary[];
  viewMode: "list" | "grid";
  visibleEntries: FsEntryItem[];
  selectedRelPaths: string[];
  hoveredFolderTargetPath: string | null;
  fsClipboard: FsClipboardState | null;
  renamingRelPath: string | null;
  renameDraft: string;
  onRenameDraftChange: (next: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onBeginEntryDrag: (
    e: React.PointerEvent<HTMLDivElement>,
    entry: FsEntryItem
  ) => void;
  onSelectEntry: (
    e: React.MouseEvent<HTMLDivElement>,
    entry: FsEntryItem
  ) => void;
  onActivateEntry: (entry: FsEntryItem) => void;
  onRequestRename: (entry: FsEntryItem, displayName: string) => void;
  onContextMenuEntry: (
    e: React.MouseEvent<HTMLDivElement>,
    entry: FsEntryItem
  ) => void;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const { resolveAppTitle, resolveAppCategoryLabel } = useShellStore();
  const isList = viewMode === "list";

  return (
    <div
      role="grid"
      aria-label={t("目录内容", "Directory Contents")}
      style={
        visibleEntries.length === 0
          ? {
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }
          : isList
            ? { flex: 1, display: "flex", flexDirection: "column", gap: 4 }
            : {
                flex: 1,
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))",
                alignContent: "start",
                gap: 10,
              }
      }
    >
      {visibleEntries.length === 0 ? (
        <div
          style={{
            fontSize: 12,
            color: theme.textMuted,
          }}
        >
          {t(
            "当前目录为空 · 可右键新建或拖入文件与文件夹",
            "Empty folder · Right-click to create or drag items here"
          )}
        </div>
      ) : (
        visibleEntries.map((entry) => {
          const displayName = getFsItemDisplayName(
            entry,
            locale,
            resolveAppTitle
          );
          const normalSelected = selectedRelPaths.includes(entry.relPath);
          const folderTargetPath = entry.isDirectory
            ? entry.relPath
            : entry.crablink?.kind === "workspace"
              ? (() => {
                  const ws = workspaces.find(
                    (w) =>
                      w.id === entry.crablink?.target_id ||
                      w.name === entry.crablink?.target_id
                  );
                  return ws ? `workspaces/${ws.name}` : undefined;
                })()
              : undefined;

          const folderDropHovered =
            Boolean(folderTargetPath) &&
            hoveredFolderTargetPath === folderTargetPath;
          const highlighted = normalSelected || folderDropHovered;
          const isCut =
            fsClipboard?.mode === "cut" &&
            fsClipboard.sourcePaths.includes(entry.relPath);
          const isRenaming = renamingRelPath === entry.relPath;

          const shortcutAppId =
            entry.crablink?.kind === "app"
              ? (entry.crablink.target_id as AppId)
              : undefined;

          const metaText = folderDropHovered
            ? t("松开移入此文件夹", "Drop into folder")
            : entry.isDirectory
              ? t(
                  `${entry.childCount ?? 0} 个子项`,
                  `${entry.childCount ?? 0} item(s)`
                )
              : entry.crablink?.kind === "workspace"
                ? t("工作区快捷方式", "Workspace Shortcut")
                : shortcutAppId
                  ? `${getFsKindLabel("shortcut", locale)} · ${resolveAppCategoryLabel(shortcutAppId, locale)}`
                  : `${getFsKindLabel(entry.visualKind, locale)} · ${formatBytesLabel(entry.sizeBytes)}`;

          return (
            <div
              key={entry.relPath}
              role="row"
              tabIndex={0}
              aria-label={displayName}
              aria-selected={normalSelected}
              data-fm-entry={entry.name}
              data-fm-entry-display={displayName}
              data-fm-folder-path={folderTargetPath}
              data-fm-folder-win={folderTargetPath ? winId : undefined}
              onPointerDown={(e) => onBeginEntryDrag(e, entry)}
              onClick={(e) => onSelectEntry(e, entry)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (!isRenaming) onActivateEntry(entry);
              }}
              onKeyDown={(e) => {
                if (isRenaming) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  onActivateEntry(entry);
                } else if (e.key === "F2") {
                  e.preventDefault();
                  e.stopPropagation();
                  onRequestRename(entry, displayName);
                }
              }}
              onContextMenu={(e) => onContextMenuEntry(e, entry)}
              style={{
                cursor: "pointer",
                opacity: isCut ? 0.52 : 1,
              }}
            >
              <SurfaceBox
                token={{
                  fill: folderDropHovered
                    ? theme.dangerSoftBg
                    : highlighted
                      ? theme.hoverBg
                      : isList
                        ? "transparent"
                        : theme.inputWell.fill,
                  rimStops: solidRim(
                    folderDropHovered
                      ? theme.accentCoral
                      : isList
                        ? normalSelected
                          ? theme.divider
                          : "transparent"
                        : theme.divider
                  ),
                  rimWidth: folderDropHovered ? 1.6 : 1,
                }}
                radius={isList ? 10 : 12}
                innerStyle={
                  isList
                    ? {
                        padding: "9px 12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                      }
                    : {
                        padding: "13px 8px 11px",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 7,
                        textAlign: "center",
                      }
                }
              >
                {isList ? (
                  <>
                    <div
                      role="gridcell"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 9,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <FsEntryIcon
                        kind={entry.visualKind}
                        shortcutAppId={shortcutAppId}
                        isShortcut={Boolean(entry.crablink)}
                        appVariant="taskbar"
                        fileSize={17}
                      />

                      {isRenaming ? (
                        <InlineRenameInput
                          ariaLabel={t("重命名输入框", "Rename Input")}
                          value={renameDraft}
                          onChange={onRenameDraftChange}
                          onCommit={onCommitRename}
                          onCancel={onCancelRename}
                          style={{
                            width: 210,
                            fontSize: 12.5,
                            fontWeight: 680,
                          }}
                        />
                      ) : (
                        <span
                          style={{
                            fontSize: 12.6,
                            fontWeight: highlighted ? 730 : 610,
                            color: folderDropHovered
                              ? theme.accentCoral
                              : theme.textPrimary,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {displayName}
                        </span>
                      )}
                    </div>

                    <div
                      role="gridcell"
                      style={{
                        fontSize: 12,
                        color: folderDropHovered
                          ? theme.accentCoral
                          : theme.textMuted,
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                      }}
                    >
                      {metaText}
                    </div>
                  </>
                ) : (
                  <div
                    role="gridcell"
                    style={{
                      width: "100%",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <FsEntryIcon
                      kind={entry.visualKind}
                      shortcutAppId={shortcutAppId}
                      isShortcut={Boolean(entry.crablink)}
                      appVariant="fm-grid"
                      fileSize={27}
                    />
                    {isRenaming ? (
                      <InlineRenameInput
                        ariaLabel={t("重命名输入框", "Rename Input")}
                        value={renameDraft}
                        onChange={onRenameDraftChange}
                        onCommit={onCommitRename}
                        onCancel={onCancelRename}
                        fill={theme.windowInnerSheet.fill}
                        style={{
                          width: "92%",
                          fontSize: 12,
                          fontWeight: 660,
                          textAlign: "center",
                          padding: "1px 4px",
                        }}
                      />
                    ) : (
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 680,
                          color: folderDropHovered
                            ? theme.accentCoral
                            : theme.textPrimary,
                          width: "100%",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {displayName}
                      </span>
                    )}
                  </div>
                )}
              </SurfaceBox>
            </div>
          );
        })
      )}
    </div>
  );
}
