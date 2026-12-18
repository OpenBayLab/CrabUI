import { useDeleteConfirm } from "../../shell/DeletionProvider";
import React, { useState } from "react";
import {
  AppWindow as AppWindowIcon,
  ArrowSquareOut,
  ArrowUpRight,
  CaretDown,
  CaretRight,
  FolderOpen,
  FolderPlus,
  LockSimple,
  PencilSimpleLine,
  Plus,
  Trash,
} from "@phosphor-icons/react";
import type {
  ChatSessionRecord,
  WorkspaceSummary,
} from "@crabui/shell-bridge";
import {
  Button,
  CircleButton,
  InlineRenameInput,
  SidebarToggleButton,
  Superellipse,
  SurfaceBox,
  clientToStagePoint,
  formatShortClockOrRelative,
  useInlineRename,
  useTheme,
  type ContextMenuItem,
} from "@crabui/ui";
import { WorkspaceHeaderActions } from "../../primitives/AddWorkspaceModal";
import { useI18n, useShellStore } from "../../state/shellStore";
import { useWindowTitlebarDrag } from "../../wm/AppWindow";
import { WindowControls } from "../../wm/WindowControls";

export function AgentWorkspaceSidebar({
  winId,
  hasRightPane,
  activeSession,
  currentHarnessId,
  currentWorkspaceId,
  collapsedWorkspaces,
  setCollapsedWorkspaces,
  onCollapseSidebar,
  onCancelHeaderRename,
  onOpenWorkspaceModal,
  onOpenContextMenu,
}: {
  winId: string;
  hasRightPane: boolean;
  activeSession: ChatSessionRecord | null;
  currentHarnessId: string;
  currentWorkspaceId: string;
  collapsedWorkspaces: Record<string, boolean>;
  setCollapsedWorkspaces: React.Dispatch<
    React.SetStateAction<Record<string, boolean>>
  >;
  onCollapseSidebar: () => void;
  onCancelHeaderRename: () => void;
  onOpenWorkspaceModal: (mode: "create" | "mount") => void;
  onOpenContextMenu: (menu: {
    x: number;
    y: number;
    items: ContextMenuItem[];
  }) => void;
}) {
  const requestDelete = useDeleteConfirm();
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    onTitlebarPointerDown,
    onTitlebarDoubleClick,
    isResizeLocked,
  } = useWindowTitlebarDrag();
  const {
    workspaces,
    removeWorkspace,
    createDesktopShortcut,
    sessions,
    setActiveSessionId,
    startNewSession,
    renameSession,
    deleteSession,
    clearWorkspaceSessions,
    openWorkspaceDirectory,
    openApp,
    harnesses,
  } = useShellStore();

  const [hoveredSessionId, setHoveredSessionId] = useState<string | null>(null);
  const {
    renamingId: renamingRowSessionId,
    renameDraft: rowRenameDraft,
    setRenameDraft: setRowRenameDraft,
    beginRename: beginRowRename,
    commitRename: commitRowRename,
    cancelRename: cancelRowRename,
  } = useInlineRename((id, nextTitle) => {
    void renameSession(id, nextTitle);
  });

  const openWorkspaceContextMenu = (
    e: React.MouseEvent,
    ws: WorkspaceSummary,
    sessionCount: number,
    isCollapsed: boolean
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToStagePoint(e.clientX, e.clientY);
    const items: ContextMenuItem[] = [
      {
        id: "new-ws-session",
        label: t("新建会话", "New Session"),
        icon: <Plus size={15} weight="bold" aria-hidden="true" />,
        onClick: () => {
          onCancelHeaderRename();
          setCollapsedWorkspaces((prev) => ({ ...prev, [ws.id]: false }));
          startNewSession(currentHarnessId, ws.id);
        },
      },
      {
        id: "create-workspace",
        label: t("新建工作区...", "New Workspace..."),
        icon: <FolderPlus size={15} weight="duotone" aria-hidden="true" />,
        dividerBefore: true,
        onClick: () => onOpenWorkspaceModal("create"),
      },
      {
        id: "mount-workspace",
        label: t("添加工作区...", "Add Workspace..."),
        icon: <FolderOpen size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => onOpenWorkspaceModal("mount"),
      },
      {
        id: "open-ws-right",
        label: t("在会话右侧打开目录", "Open Folder in Right Pane"),
        icon: <ArrowUpRight size={15} weight="bold" aria-hidden="true" />,
        dividerBefore: true,
        onClick: () => openWorkspaceDirectory(ws.id),
      },
      {
        id: "open-ws-fm",
        label: t("在「文件」窗口打开", "Open in Files"),
        icon: <AppWindowIcon size={15} weight="duotone" aria-hidden="true" />,
        onClick: () =>
          openApp("files", {
            dirPath: `workspaces/${ws.name}`,
            location: "desktop",
          }),
      },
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
        id: "toggle-ws-collapse",
        label: isCollapsed
          ? t("展开工作区分组", "Expand Workspace Group")
          : t("折叠工作区分组", "Collapse Workspace Group"),
        icon: isCollapsed ? (
          <CaretRight size={14} weight="bold" aria-hidden="true" />
        ) : (
          <CaretDown size={14} weight="bold" aria-hidden="true" />
        ),
        dividerBefore: true,
        onClick: () =>
          setCollapsedWorkspaces((prev) => ({
            ...prev,
            [ws.id]: !prev[ws.id],
          })),
      },
      {
        id: "clear-ws-sessions",
        label: t("清空工作区会话", "Clear Workspace Sessions"),
        icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
        danger: true,
        disabled: sessionCount === 0,
        dividerBefore: true,
        onClick: () => {
          requestDelete({ kind: "sessions", names: [ws.name], execute: () => clearWorkspaceSessions(ws.id) });
        },
      },
      {
        id: "delete-workspace",
        label: t("删除工作区", "Delete Workspace"),
        icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
        danger: true,
        disabled: Boolean(ws.locked) || workspaces.length <= 1,
        onClick: () => {
          requestDelete({ kind: ws.source === "mounted" ? "mounted" : "workspace", names: [ws.name], execute: () => removeWorkspace(ws.id) });
        },
      },
    ];
    onOpenContextMenu({ x: pt.x, y: pt.y, items });
  };

  const openSessionContextMenu = (
    e: React.MouseEvent,
    s: ChatSessionRecord
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToStagePoint(e.clientX, e.clientY);
    const items: ContextMenuItem[] = [
      {
        id: "rename-session",
        label: t("重命名会话", "Rename Session"),
        icon: <PencilSimpleLine size={15} weight="duotone" aria-hidden="true" />,
        onClick: () => {
          setCollapsedWorkspaces((prev) => ({
            ...prev,
            [s.workspace_id]: false,
          }));
          beginRowRename(s.id, s.title);
        },
      },
      {
        id: "new-in-same-ws",
        label: t("在该工作区新建会话", "New Session in Workspace"),
        icon: <Plus size={15} weight="bold" aria-hidden="true" />,
        onClick: () => {
          onCancelHeaderRename();
          setCollapsedWorkspaces((prev) => ({
            ...prev,
            [s.workspace_id]: false,
          }));
          startNewSession(s.harness_id, s.workspace_id);
        },
      },
      {
        id: "delete-session",
        label: t("删除会话", "Delete Session"),
        icon: <Trash size={15} weight="duotone" aria-hidden="true" />,
        danger: true,
        dividerBefore: true,
        onClick: () => {
          requestDelete({ kind: "session", names: [s.title], execute: () => deleteSession(s.id) });
        },
      },
    ];
    onOpenContextMenu({ x: pt.x, y: pt.y, items });
  };

  return (
    <aside
      aria-label={t("会话侧边栏", "Session Sidebar")}
      data-agent-chat-sidebar="true"
      style={{
        width: hasRightPane ? 232 : 248,
        height: "100%",
        flexShrink: 0,
        padding: "11px 14px 18px 18px",
        display: "flex",
        flexDirection: "column",
        gap: 13,
      }}
    >
      <div
        onPointerDown={onTitlebarPointerDown}
        onDoubleClick={onTitlebarDoubleClick}
        style={{
          height: 26,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          cursor: isResizeLocked ? "default" : "grab",
        }}
      >
        <WindowControls winId={winId} />
        <SidebarToggleButton
          collapsed={false}
          label={t("收起侧栏", "Collapse Sidebar")}
          onToggle={onCollapseSidebar}
        />
      </div>

      <Button
        variant="primary"
        size="lg"
        fullWidth
        icon={<Plus size={15.5} weight="bold" aria-hidden="true" />}
        onClick={() => {
          onCancelHeaderRename();
          startNewSession(currentHarnessId, currentWorkspaceId);
        }}
      >
        {t("新建会话", "New Session")}
      </Button>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 4px 0 6px",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 720,
            color: theme.textMuted,
            letterSpacing: "0.02em",
          }}
        >
          {t("工作区", "Workspaces")}
        </span>
        <WorkspaceHeaderActions onOpenMode={onOpenWorkspaceModal} />
      </div>

      <nav
        aria-label={t("会话工作区列表", "Session Workspaces")}
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          gap: 11,
          overflowY: "auto",
        }}
      >
        {workspaces.map((ws) => {
          const groupSessions = sessions.filter(
            (s) => s.workspace_id === ws.id
          );
          const isCollapsed = Boolean(collapsedWorkspaces[ws.id]);
          const isCurrentDraftWs =
            activeSession === null && currentWorkspaceId === ws.id;

          return (
            <div
              key={ws.id}
              data-workspace-group={ws.id}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                flexShrink: 0,
              }}
            >
              <div
                data-workspace-header={ws.id}
                onContextMenu={(e) =>
                  openWorkspaceContextMenu(
                    e,
                    ws,
                    groupSessions.length,
                    isCollapsed
                  )
                }
                style={{
                  height: 26,
                  padding: "0 4px 0 6px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  aria-label={t(`工作区 ${ws.name}`, `Workspace ${ws.name}`)}
                  onClick={() =>
                    setCollapsedWorkspaces((prev) => ({
                      ...prev,
                      [ws.id]: !prev[ws.id],
                    }))
                  }
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  {isCollapsed ? (
                    <CaretRight
                      size={11}
                      weight="bold"
                      color={theme.textMuted}
                      aria-hidden="true"
                    />
                  ) : (
                    <CaretDown
                      size={11}
                      weight="bold"
                      color={theme.textMuted}
                      aria-hidden="true"
                    />
                  )}
                  <FolderOpen
                    size={13.5}
                    weight="duotone"
                    color={
                      isCurrentDraftWs ? theme.textPrimary : theme.textSecondary
                    }
                    aria-hidden="true"
                  />
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 740,
                      color: isCurrentDraftWs
                        ? theme.textPrimary
                        : theme.textSecondary,
                      fontFamily: "var(--crabui-font-mono)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {ws.name}
                  </span>
                  {ws.locked && (
                    <LockSimple
                      size={10.5}
                      weight="fill"
                      color={theme.textMuted}
                      aria-hidden="true"
                      style={{ flexShrink: 0 }}
                    />
                  )}
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 660,
                      color: theme.textMuted,
                      flexShrink: 0,
                    }}
                  >
                    {groupSessions.length}
                  </span>
                </button>

                <CircleButton
                  size={20}
                  title={t(
                    `在 ${ws.name} 工作区新建会话`,
                    `New session in ${ws.name}`
                  )}
                  aria-label={t(
                    `在 ${ws.name} 工作区新建会话`,
                    `New session in ${ws.name}`
                  )}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelHeaderRename();
                    setCollapsedWorkspaces((prev) => ({
                      ...prev,
                      [ws.id]: false,
                    }));
                    startNewSession(currentHarnessId, ws.id);
                  }}
                  style={{ color: theme.textMuted }}
                >
                  <Plus size={11} weight="bold" aria-hidden="true" />
                </CircleButton>
              </div>

              {!isCollapsed && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 5,
                    paddingLeft: 6,
                  }}
                >
                  {groupSessions.length === 0 ? (
                    <div
                      style={{
                        padding: "5px 10px",
                        fontSize: 12,
                        color: theme.textMuted,
                      }}
                    >
                      {t("暂无历史会话", "No sessions yet")}
                    </div>
                  ) : (
                    groupSessions.map((s) => {
                      const active = activeSession?.id === s.id;
                      const hovered = hoveredSessionId === s.id;
                      const isRowRenaming = renamingRowSessionId === s.id;
                      const hInfo =
                        harnesses.find((h) => h.id === s.harness_id) ??
                        harnesses[0];
                      const harnessDisplayName = hInfo?.name ?? s.harness_id;

                      if (isRowRenaming) {
                        return (
                          <SurfaceBox
                            key={s.id}
                            data-session-item={s.id}
                            token={
                              active ? theme.sidebarCardActive : theme.inputWell
                            }
                            radius={theme.radii.sessionItem}
                            innerStyle={{
                              padding: "8px 11px 8px 12px",
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                            }}
                          >
                            <InlineRenameInput
                              ariaLabel={t("重命名会话", "Rename Session")}
                              value={rowRenameDraft}
                              onChange={setRowRenameDraft}
                              onCommit={commitRowRename}
                              onCancel={cancelRowRename}
                              style={{
                                width: "100%",
                                fontSize: 12.6,
                                fontWeight: 700,
                                padding: "1px 6px",
                              }}
                            />
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                fontSize: 12,
                                color: theme.textMuted,
                              }}
                            >
                              <span>{harnessDisplayName}</span>
                              <span>
                                {formatShortClockOrRelative(
                                  s.updated_at,
                                  locale
                                )}
                              </span>
                            </div>
                          </SurfaceBox>
                        );
                      }

                      const rowBody = (
                        <>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              minHeight: 20,
                              width: "100%",
                            }}
                          >
                            <div
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: active ? 13 : 12.6,
                                fontWeight: active ? 740 : 590,
                                color: active
                                  ? theme.textPrimary
                                  : theme.textSecondary,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                textAlign: "left",
                              }}
                            >
                              {s.title}
                            </div>
                          </div>

                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              fontSize: 12,
                              width: "100%",
                              color: active
                                ? theme.textSecondary
                                : theme.textMuted,
                            }}
                          >
                            <span>{harnessDisplayName}</span>
                            <span>
                              {formatShortClockOrRelative(s.updated_at, locale)}
                            </span>
                          </div>
                        </>
                      );

                      return (
                        <button
                          key={s.id}
                          type="button"
                          data-session-item={s.id}
                          aria-label={s.title}
                          aria-current={active ? "true" : undefined}
                          onMouseEnter={() => setHoveredSessionId(s.id)}
                          onMouseLeave={() => setHoveredSessionId(null)}
                          onClick={() => {
                            onCancelHeaderRename();
                            setActiveSessionId(s.id);
                          }}
                          onContextMenu={(e) => openSessionContextMenu(e, s)}
                          style={{
                            width: "100%",
                            padding: 0,
                            cursor: "pointer",
                            flexShrink: 0,
                            textAlign: "left",
                          }}
                        >
                          {active ? (
                            <SurfaceBox
                              radius={theme.radii.sessionItem}
                              token={theme.sidebarCardActive}
                              innerStyle={{
                                padding: "9px 11px 9px 12px",
                                display: "flex",
                                flexDirection: "column",
                                gap: 4,
                              }}
                            >
                              {rowBody}
                            </SurfaceBox>
                          ) : (
                            <Superellipse
                              radius={theme.radii.sessionItem}
                              fill={hovered ? theme.hoverBg : "transparent"}
                              rim={false}
                              innerStyle={{
                                padding: "8px 11px 8px 12px",
                                display: "flex",
                                flexDirection: "column",
                                gap: 3.5,
                              }}
                            >
                              {rowBody}
                            </Superellipse>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
