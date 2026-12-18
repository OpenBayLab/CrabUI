import React from "react";
import {
  FolderOpen,
  FolderPlus,
  Folders,
  LockSimple,
} from "@phosphor-icons/react";
import type { WorkspaceSummary } from "@crabui/shell-bridge";
import {
  ArtifactSidebar,
  Button,
  Superellipse,
  SurfaceBox,
  solidRim,
  useTheme,
} from "@crabui/ui";
import type { ActiveFsDrag } from "../../state/fsDragHelpers";
import { useI18n, useShellStore } from "../../state/shellStore";

export function FileManagerWorkspaceSidebar({
  winId,
  embedded = false,
  collapsed,
  workspaces,
  activeWorkspaceName,
  activeFsDrag,
  onSelectWorkspaceName,
  onBeginWorkspaceDrag,
  onContextMenuWorkspace,
  onContextMenuBlank,
  onOpenWorkspaceModal,
}: {
  winId: string;
  embedded?: boolean;
  collapsed: boolean;
  workspaces: WorkspaceSummary[];
  activeWorkspaceName: string;
  activeFsDrag: ActiveFsDrag | null;
  onSelectWorkspaceName: (wsName: string) => void;
  onBeginWorkspaceDrag?: (
    e: React.PointerEvent<HTMLDivElement>,
    ws: WorkspaceSummary
  ) => void;
  onContextMenuWorkspace: (
    e: React.MouseEvent<HTMLDivElement>,
    ws: WorkspaceSummary
  ) => void;
  onContextMenuBlank: (e: React.MouseEvent<HTMLElement>) => void;
  onOpenWorkspaceModal: (mode: "create" | "mount") => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const { resolveWorkspacePhysicalPath } = useShellStore();

  return (
    <ArtifactSidebar
      collapsed={collapsed}
      embedded={embedded}
      width={embedded ? 236 : 248}
      navLabel={t("工作区导航", "Workspaces")}
      treeLabel={t("工作区列表", "Workspace Tree")}
      onContextMenu={onContextMenuBlank}
      header={
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            paddingBottom: 10,
            marginBottom: 4,
            borderBottom: `1px solid ${theme.divider}`,
            flexShrink: 0,
          }}
        >
          <Button
            data-fm-create-workspace="true"
            variant="primary"
            size="sm"
            fullWidth
            style={{ height: 30 }}
            icon={<FolderPlus size={14} weight="bold" aria-hidden="true" />}
            onClick={() => onOpenWorkspaceModal("create")}
          >
            {t("新建工作区", "New Workspace")}
          </Button>
          <Button
            data-fm-mount-workspace="true"
            variant="secondary"
            size="sm"
            fullWidth
            style={{ height: 30 }}
            icon={<FolderOpen size={14} weight="duotone" aria-hidden="true" />}
            onClick={() => onOpenWorkspaceModal("mount")}
          >
            {t("添加工作区", "Add Workspace")}
          </Button>
        </div>
      }
    >
      {workspaces.map((ws) => {
        const wsRelDir = `workspaces/${ws.name}`;
        const active = ws.name === activeWorkspaceName;
        const physicalPath = resolveWorkspacePhysicalPath(ws);
        const sidebarDropActive =
          activeFsDrag?.hoverTarget?.location === "fm" &&
          activeFsDrag.hoverTarget.winId === winId &&
          activeFsDrag.hoverTarget.targetDirPath === wsRelDir;

        const body = (
          <>
            {active || sidebarDropActive ? (
              <Folders
                size={15.5}
                weight="duotone"
                aria-hidden="true"
                color={
                  sidebarDropActive ? theme.accentCoral : theme.textPrimary
                }
                style={{ flexShrink: 0 }}
              />
            ) : (
              <FolderOpen
                size={15}
                weight="duotone"
                aria-hidden="true"
                color={theme.textSecondary}
                style={{ flexShrink: 0 }}
              />
            )}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 1.5,
                minWidth: 0,
                flex: 1,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                }}
              >
                <span
                  data-fm-ws-name="true"
                  style={{
                    fontSize: 12.5,
                    fontWeight: active || sidebarDropActive ? 730 : 600,
                    color: sidebarDropActive
                      ? theme.accentCoral
                      : active
                        ? theme.textPrimary
                        : theme.textSecondary,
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
                    aria-hidden="true"
                    color={theme.textMuted}
                    style={{ flexShrink: 0 }}
                  />
                )}
              </div>
              <span
                aria-hidden="true"
                data-fm-ws-path="true"
                style={{
                  fontSize: 11.5,
                  color: theme.textMuted,
                  fontFamily: "var(--crabui-font-mono)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {physicalPath}
              </span>
            </div>
          </>
        );

        return (
          <div
            key={ws.id}
            role="treeitem"
            tabIndex={0}
            aria-label={ws.name}
            aria-selected={active}
            data-fm-sidebar-dir={wsRelDir}
            data-fm-sidebar-ws={ws.id}
            data-fm-sidebar-win={winId}
            title={physicalPath}
            onPointerDown={(e) => onBeginWorkspaceDrag?.(e, ws)}
            onClick={() => onSelectWorkspaceName(ws.name)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectWorkspaceName(ws.name);
              }
            }}
            onContextMenu={(e) => onContextMenuWorkspace(e, ws)}
            style={{
              cursor: "pointer",
              flexShrink: 0,
              userSelect: "none",
            }}
          >
            {active || sidebarDropActive ? (
              <SurfaceBox
                radius={10}
                token={
                  sidebarDropActive
                    ? {
                        fill: theme.dangerSoftBg,
                        rimStops: solidRim(theme.accentCoral),
                        rimWidth: 1.5,
                      }
                    : theme.sidebarCardActive
                }
                innerStyle={{
                  padding: "7px 9px",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                {body}
              </SurfaceBox>
            ) : (
              <Superellipse
                radius={10}
                fill="transparent"
                rim={false}
                innerStyle={{
                  padding: "7px 9px",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                {body}
              </Superellipse>
            )}
          </div>
        );
      })}
    </ArtifactSidebar>
  );
}
