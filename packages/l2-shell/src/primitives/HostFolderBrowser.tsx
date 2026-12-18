import React from "react";
import {
  ArrowLeft,
  CaretRight,
  Desktop,
  DownloadSimple,
  Folder,
  File,
  FolderOpen,
  Folders,
  HardDrive,
  House,
} from "@phosphor-icons/react";
import type { HostFsDirEntry, HostFsLocation } from "@crabui/shell-bridge";
import {
  CircleButton,
  Superellipse,
  SurfaceBox,
  solidRim,
  useTheme,
} from "@crabui/ui";
import { useI18n } from "../state/shellStore";

function getLocationIcon(
  kind: HostFsLocation["kind"],
  iconBlue: string
): React.ReactNode {
  switch (kind) {
    case "home":
      return <House size={14} weight="duotone" aria-hidden="true" />;
    case "projects":
      return (
        <FolderOpen
          size={14}
          weight="duotone"
          color="#F59E0B"
          aria-hidden="true"
        />
      );
    case "desktop":
      return <Desktop size={14} weight="duotone" aria-hidden="true" />;
    case "documents":
      return <Folders size={14} weight="duotone" aria-hidden="true" />;
    case "downloads":
      return <DownloadSimple size={14} weight="duotone" aria-hidden="true" />;
    case "root":
    default:
      return (
        <HardDrive
          size={14}
          weight="duotone"
          color={iconBlue}
          aria-hidden="true"
        />
      );
  }
}

export function HostFolderBrowser({
  currentSegments,
  entries,
  locations,
  loading,
  selectedChildName,
  selectedNames,
  onSelectChildName,
  onNavigateSegments,
  height,
  rowHeight = 34,
  emptyHint,
}: {
  currentSegments: string[];
  entries: HostFsDirEntry[];
  locations: HostFsLocation[];
  loading: boolean;
  selectedChildName: string | null;
  selectedNames?: string[];
  onSelectChildName: (name: string | null) => void;
  onNavigateSegments: (nextSegments: string[]) => void;
  height: number;
  rowHeight?: number;
  emptyHint: string;
}) {
  const theme = useTheme();
  const { t } = useI18n();

  const getLocationLabel = (loc: HostFsLocation): string => {
    switch (loc.kind) {
      case "home":
        return t("主目录", "Home");
      case "desktop":
        return t("桌面", "Desktop");
      case "documents":
        return t("文稿", "Documents");
      case "downloads":
        return t("下载", "Downloads");
      case "root":
        return t("系统根目录", "System Root");
      default:
        return loc.name;
    }
  };

  const upLabel = t("返回上级目录", "Up One Level");

  return (
    <>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
        }}
      >
        <CircleButton
          data-host-browser-up="true"
          size={26}
          fill={theme.inputWell.fill}
          borderColor={theme.divider}
          disabled={currentSegments.length === 0}
          title={upLabel}
          aria-label={upLabel}
          onClick={() => {
            if (currentSegments.length === 0) return;
            onNavigateSegments(currentSegments.slice(0, -1));
          }}
          style={{
            color:
              currentSegments.length > 0 ? theme.textPrimary : theme.textMuted,
            opacity: currentSegments.length > 0 ? 1 : 0.4,
            flexShrink: 0,
          }}
        >
          <ArrowLeft size={12.5} weight="bold" aria-hidden="true" />
        </CircleButton>

        <SurfaceBox
          token={theme.inputWell}
          radius={9}
          style={{ flex: 1, height: 28, minWidth: 0 }}
          innerStyle={{
            padding: "0 10px",
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 12,
            fontFamily: "var(--crabui-font-mono)",
            overflowX: "auto",
          }}
        >
          <button
            type="button"
            aria-label={t("系统根目录 /", "Root /")}
            onClick={() => onNavigateSegments([])}
            style={{
              padding: "0 2px",
              cursor: currentSegments.length > 0 ? "pointer" : "default",
              fontWeight: currentSegments.length === 0 ? 740 : 600,
              color:
                currentSegments.length === 0
                  ? theme.textPrimary
                  : theme.textMuted,
              flexShrink: 0,
            }}
          >
            /
          </button>
          {currentSegments.map((seg, idx) => {
            const isLast = idx === currentSegments.length - 1;
            return (
              <React.Fragment key={`${seg}-${idx}`}>
                {idx > 0 && (
                  <CaretRight
                    size={9.5}
                    weight="bold"
                    aria-hidden="true"
                    color={theme.textMuted}
                    style={{ flexShrink: 0 }}
                  />
                )}
                <button
                  type="button"
                  data-host-crumb={seg}
                  onClick={() => {
                    if (!isLast) {
                      onNavigateSegments(currentSegments.slice(0, idx + 1));
                    } else {
                      onSelectChildName(null);
                    }
                  }}
                  style={{
                    padding: "0 2px",
                    cursor: "pointer",
                    fontWeight: isLast ? 740 : 600,
                    color: isLast ? theme.textPrimary : theme.textSecondary,
                    whiteSpace: "nowrap",
                  }}
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </SurfaceBox>
      </div>

      <SurfaceBox
        token={theme.inputWell}
        radius={14}
        style={{ height }}
        innerStyle={{
          display: "flex",
          minHeight: 0,
        }}
      >
        <nav
          role="navigation"
          aria-label={t("此设备位置", "Device Locations")}
          style={{
            width: 140,
            borderRight: `1px solid ${theme.divider}`,
            padding: "8px 7px",
            display: "flex",
            flexDirection: "column",
            gap: 2,
            flexShrink: 0,
            overflowY: "auto",
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 720,
              color: theme.textMuted,
              padding: "2px 7px 4px",
            }}
          >
            {t("此设备位置", "Locations")}
          </div>
          {locations.map((loc) => {
            const activeLoc =
              currentSegments.join("/") === loc.segments.join("/");
            const locLabel = getLocationLabel(loc);
            return (
              <button
                key={loc.id}
                type="button"
                data-host-location={loc.id}
                aria-current={activeLoc ? "location" : undefined}
                onClick={() => onNavigateSegments(loc.segments)}
                style={{
                  height: 29,
                  width: "100%",
                  padding: 0,
                  cursor: "pointer",
                  flexShrink: 0,
                  textAlign: "left",
                }}
              >
                <Superellipse
                  radius={8}
                  fill={activeLoc ? theme.hoverBg : "transparent"}
                  rim={false}
                  style={{ height: "100%" }}
                  innerStyle={{
                    padding: "0 8px",
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                    fontSize: 12,
                    fontWeight: activeLoc ? 730 : 590,
                    color: activeLoc ? theme.textPrimary : theme.textSecondary,
                  }}
                >
                  {getLocationIcon(loc.kind, theme.iconBlue)}
                  <span
                    style={{
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {locLabel}
                  </span>
                </Superellipse>
              </button>
            );
          })}
        </nav>

        <div
          role="tree"
          aria-multiselectable={Boolean(selectedNames)}
          aria-label={t("设备目录树", "Host Directories")}
          onClick={() => onSelectChildName(null)}
          style={{
            flex: 1,
            minWidth: 0,
            padding: "8px 9px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          {loading && entries.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 12,
                color: theme.textMuted,
              }}
            >
              {t("正在读取目录...", "Loading directories...")}
            </div>
          ) : entries.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 12,
                color: theme.textMuted,
              }}
            >
              {emptyHint}
            </div>
          ) : (
            entries.map((folder) => {
              const selected = selectedNames?.includes(folder.name) ?? (selectedChildName === folder.name);
              const Icon = folder.isFile ? File : Folder;
              const subMeta = folder.isFile ? t("文件", "File") : selectedNames || folder.mountable
                ? t("文件夹", "Folder")
                : t("系统受保护目录", "Protected Root");
              return (
                <div
                  key={folder.name}
                  role="treeitem"
                  tabIndex={0}
                  aria-label={folder.name}
                  aria-selected={selected}
                  aria-expanded={folder.hasSubdirectories ? false : undefined}
                  data-host-folder={folder.name}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectChildName(folder.name);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (!folder.isFile) onNavigateSegments(folder.segments);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "ArrowRight") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!folder.isFile) onNavigateSegments(folder.segments);
                    } else if (e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectChildName(folder.name);
                    }
                  }}
                  style={{ height: rowHeight, cursor: "pointer", flexShrink: 0 }}
                >
                  <SurfaceBox
                    token={{
                      fill: selected ? theme.hoverBg : "transparent",
                      rimStops: solidRim(
                        selected ? theme.accentCoral : "transparent"
                      ),
                      rimWidth: selected ? 1.35 : 1,
                    }}
                    radius={9}
                    style={{ height: "100%" }}
                    innerStyle={{
                      padding: "0 10px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <Icon
                        size={15.5}
                        weight="fill"
                        aria-hidden="true"
                        color={folder.isFile ? theme.iconBlue : "#F59E0B"}
                        style={{ flexShrink: 0 }}
                      />
                      <span
                        style={{
                          fontSize: 12.5,
                          fontWeight: selected ? 730 : 610,
                          color: theme.textPrimary,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {folder.name}
                      </span>
                    </div>

                    <div
                      aria-hidden="true"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexShrink: 0,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12,
                          color: theme.textMuted,
                        }}
                      >
                        {subMeta}
                      </span>
                      {folder.hasSubdirectories && (
                        <span
                          data-host-enter={folder.name}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!folder.isFile) onNavigateSegments(folder.segments);
                          }}
                          style={{
                            width: 19,
                            height: 19,
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: theme.textMuted,
                          }}
                        >
                          <CaretRight size={10.5} weight="bold" />
                        </span>
                      )}
                    </div>
                  </SurfaceBox>
                </div>
              );
            })
          )}
        </div>
      </SurfaceBox>
    </>
  );
}
