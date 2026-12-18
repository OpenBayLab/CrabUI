import React from "react";
import {
  ArrowLeft,
  CaretRight,
  ListBullets,
  LockSimple,
  SquaresFour,
} from "@phosphor-icons/react";
import {
  ArtifactToolbar,
  CircleButton,
  SidebarToggleButton,
  useTheme,
} from "@crabui/ui";
import { useI18n } from "../../state/shellStore";

export function FileManagerToolbar({
  winId,
  workspaceName,
  subSegments,
  sidebarCollapsed,
  viewMode,
  onToggleSidebar,
  onGoUp,
  onNavigateRelDir,
  onChangeViewMode,
}: {
  winId: string;
  workspaceName: string;
  subSegments: string[];
  sidebarCollapsed: boolean;
  viewMode: "list" | "grid";
  onToggleSidebar: () => void;
  onGoUp: () => void;
  onNavigateRelDir: (nextRelDir: string) => void;
  onChangeViewMode: (mode: "list" | "grid") => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  const hasSubfolder = subSegments.length > 0;
  const wsRootRel = `workspaces/${workspaceName}`;

  const upBtnTitle = !hasSubfolder
    ? t(
        "已位于工作区根目录边界，不可向上访问父级目录",
        "At workspace root boundary; parent directories are inaccessible"
      )
    : t("返回上级子目录", "Up One Subfolder");
  const upBtnAriaLabel = t("返回上级子目录", "Up One Subfolder");
  const listLabel = t("列表视图", "List View");
  const gridLabel = t("图标网格视图", "Grid View");

  return (
    <ArtifactToolbar
      left={
        <>
          <SidebarToggleButton
            collapsed={sidebarCollapsed}
            label={
              sidebarCollapsed
                ? t("展开左侧栏", "Expand Sidebar")
                : t("收起左侧栏", "Collapse Sidebar")
            }
            onToggle={onToggleSidebar}
          />

          <CircleButton
            data-fm-up-btn="true"
            size={24}
            fill="transparent"
            borderColor="transparent"
            disabled={!hasSubfolder}
            title={upBtnTitle}
            aria-label={upBtnAriaLabel}
            onClick={onGoUp}
            style={{
              color: hasSubfolder ? theme.textPrimary : theme.textMuted,
              opacity: hasSubfolder ? 1 : 0.38,
            }}
          >
            <ArrowLeft size={12} weight="bold" aria-hidden="true" />
          </CircleButton>

          <nav
            aria-label={t("目录面包屑", "Directory Breadcrumb")}
            data-fm-breadcrumb="true"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              fontSize: 12,
              fontFamily: "var(--crabui-font-mono)",
              minWidth: 0,
              overflowX: "auto",
            }}
          >
            <LockSimple
              size={11}
              weight="fill"
              aria-hidden="true"
              color={theme.textMuted}
              style={{ flexShrink: 0 }}
            />
            <button
              type="button"
              data-fm-root-crumb={workspaceName}
              data-fm-sidebar-dir={hasSubfolder ? wsRootRel : undefined}
              data-fm-sidebar-win={hasSubfolder ? winId : undefined}
              aria-current={!hasSubfolder ? "location" : undefined}
              onClick={() => {
                if (hasSubfolder) onNavigateRelDir(wsRootRel);
              }}
              style={{
                padding: "0 2px",
                fontWeight: hasSubfolder ? 620 : 760,
                color: hasSubfolder ? theme.textSecondary : theme.textPrimary,
                cursor: hasSubfolder ? "pointer" : "default",
                whiteSpace: "nowrap",
              }}
            >
              {workspaceName}
            </button>
            {subSegments.map((seg, idx) => {
              const isCurrent = idx === subSegments.length - 1;
              const crumbRelDir = `${wsRootRel}/${subSegments.slice(0, idx + 1).join("/")}`;
              return (
                <React.Fragment key={crumbRelDir}>
                  <CaretRight
                    size={10.5}
                    weight="bold"
                    aria-hidden="true"
                    color={theme.textMuted}
                    style={{ flexShrink: 0 }}
                  />
                  <button
                    type="button"
                    data-fm-sub-crumb={seg}
                    data-fm-sidebar-dir={!isCurrent ? crumbRelDir : undefined}
                    data-fm-sidebar-win={!isCurrent ? winId : undefined}
                    aria-current={isCurrent ? "location" : undefined}
                    onClick={() => {
                      if (!isCurrent) onNavigateRelDir(crumbRelDir);
                    }}
                    style={{
                      padding: "0 2px",
                      fontWeight: isCurrent ? 760 : 620,
                      color: isCurrent
                        ? theme.textPrimary
                        : theme.textSecondary,
                      cursor: isCurrent ? "default" : "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {seg}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        </>
      }
      right={
        <>
          <CircleButton
            size={24}
            fill={viewMode === "list" ? theme.hoverBg : "transparent"}
            borderColor="transparent"
            title={listLabel}
            aria-label={listLabel}
            aria-pressed={viewMode === "list"}
            onClick={() => onChangeViewMode("list")}
            style={{
              color:
                viewMode === "list" ? theme.textPrimary : theme.textMuted,
            }}
          >
            <ListBullets size={13} weight="bold" aria-hidden="true" />
          </CircleButton>
          <CircleButton
            size={24}
            fill={viewMode === "grid" ? theme.hoverBg : "transparent"}
            borderColor="transparent"
            title={gridLabel}
            aria-label={gridLabel}
            aria-pressed={viewMode === "grid"}
            onClick={() => onChangeViewMode("grid")}
            style={{
              color:
                viewMode === "grid" ? theme.textPrimary : theme.textMuted,
            }}
          >
            <SquaresFour size={13} weight="duotone" aria-hidden="true" />
          </CircleButton>
        </>
      }
    />
  );
}
