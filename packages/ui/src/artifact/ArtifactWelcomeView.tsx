import { useState } from "react";
import { FileKindIcon, type AppId, type FileVisualKind } from "../primitives/AppIconBadge";
import { ArtifactFrame } from "../primitives/ArtifactToolbar";
import { Superellipse } from "../primitives/Superellipse";
import { useTheme } from "../theme/themeTokens";
import { formatShortClockOrRelative } from "../utils/i18n";
import type { LocaleId } from "../utils/presets";

export interface ArtifactWelcomeRecord {
  id: string;
  path: string;
  name: string;
  dir_label: string;
  visual_kind: FileVisualKind;
  opened_at: string;
}

export function ArtifactWelcomeView({
  appId,
  records,
  locale = "zh-CN",
  embedded = false,
  onOpenRecord,
}: {
  appId: AppId;
  records: ReadonlyArray<ArtifactWelcomeRecord>;
  locale?: LocaleId;
  embedded?: boolean;
  onOpenRecord: (path: string) => void;
}) {
  const theme = useTheme();
  const [hoveredRecId, setHoveredRecId] = useState<string | null>(null);
  const isEn = locale === "en-US";
  const headingLabel = isEn ? "Recent" : "最近打开";

  return (
    <ArtifactFrame
      embedded={embedded}
      rootProps={{ "data-artifact-welcome": appId }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 640,
          margin: "0 auto",
          flex: 1,
          minHeight: 0,
          padding: embedded ? "20px 20px 18px" : "26px 32px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 740,
            color: theme.textSecondary,
            padding: "0 10px",
            flexShrink: 0,
          }}
        >
          {headingLabel}
        </div>

        <div
          role="list"
          aria-label={headingLabel}
          data-welcome-recent-list="true"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          {records.length === 0 ? (
            <div
              role="status"
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 12.5,
                color: theme.textMuted,
              }}
            >
              {isEn ? "No recent items" : "暂无最近打开记录"}
            </div>
          ) : (
            records.map((rec) => {
              const hovered = hoveredRecId === rec.id;
              return (
                <div key={rec.id} role="listitem">
                  <button
                    type="button"
                    aria-label={`${rec.name} (${rec.dir_label})`}
                    data-welcome-recent-item={rec.path}
                    onMouseEnter={() => setHoveredRecId(rec.id)}
                    onMouseLeave={() => setHoveredRecId(null)}
                    onClick={() => onOpenRecord(rec.path)}
                    style={{
                      width: "100%",
                      padding: 0,
                      border: "none",
                      background: "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <Superellipse
                      radius={10}
                      fill={hovered ? theme.hoverBg : "transparent"}
                      rim={false}
                      innerStyle={{
                        padding: "10px 12px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 14,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 11,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <FileKindIcon kind={rec.visual_kind} size={22} />

                        <div
                          style={{
                            minWidth: 0,
                            flex: 1,
                            display: "flex",
                            flexDirection: "column",
                            gap: 2,
                          }}
                        >
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 680,
                              color: theme.textPrimary,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {rec.name}
                          </div>

                          <div
                            style={{
                              fontSize: 12,
                              fontFamily: "var(--crabui-font-mono)",
                              color: theme.textMuted,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {rec.dir_label}
                          </div>
                        </div>
                      </div>

                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 580,
                          color: hovered ? theme.textSecondary : theme.textMuted,
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                        }}
                      >
                        {formatShortClockOrRelative(rec.opened_at, locale)}
                      </span>
                    </Superellipse>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </ArtifactFrame>
  );
}
